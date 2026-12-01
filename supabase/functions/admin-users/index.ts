/**
 * ROUTRACK — Edge Function: admin-users
 * Archivo: supabase/functions/admin-users/index.ts
 * Runtime: Deno / TypeScript (strict)
 *
 * Gestión segura de miembros del equipo (listar, crear, editar rol/perfil, activar/desactivar)
 * verificando JWT del invocador y comprobando que sea ADMIN activo en public.perfiles
 * dentro de la misma organización antes de emplear privilegios administrativos.
 */

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.45.0';
import { z } from 'https://esm.sh/zod@3.23.8';

const corsHeaders: Record<string, string> = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

const RoleEnum = z.enum(['ADMIN', 'SUPERVISOR', 'VENDEDOR']);

const ListUsersSchema = z.object({
  action: z.literal('list'),
});

const CreateUserSchema = z.object({
  action: z.literal('create'),
  email: z
    .string({ message: 'El correo electrónico es obligatorio.' })
    .trim()
    .toLowerCase()
    .email('Debe ingresar un correo electrónico corporativo válido.'),
  password: z
    .string({ message: 'La contraseña inicial es obligatoria.' })
    .min(10, 'La contraseña debe tener al menos 10 caracteres (estándar NIST).')
    .max(128, 'La contraseña no puede superar 128 caracteres.')
    .refine(
      (val) => /[A-Za-z]/.test(val) && /[0-9!@#$%^&*()_+\-=[\]{};':"\\|,.<>/?]/.test(val),
      'La contraseña debe combinar letras con al menos un número o símbolo.'
    ),
  nombre_completo: z
    .string({ message: 'El nombre completo es obligatorio.' })
    .trim()
    .min(3, 'El nombre completo debe tener al menos 3 caracteres.')
    .max(120, 'El nombre completo no puede superar los 120 caracteres.'),
  telefono: z
    .string()
    .trim()
    .regex(/^[0-9+() -]{7,20}$/, 'Formato de teléfono inválido (7 a 20 caracteres).')
    .optional()
    .nullable()
    .or(z.literal('')),
  rol: RoleEnum,
  activo: z.boolean().optional().default(true),
});

const UpdateUserSchema = z.object({
  action: z.literal('update'),
  user_id: z
    .string({ message: 'El identificador de usuario es obligatorio.' })
    .uuid('El identificador de usuario debe ser un UUID válido.'),
  nombre_completo: z
    .string()
    .trim()
    .min(3, 'El nombre completo debe tener al menos 3 caracteres.')
    .max(120, 'El nombre completo no puede superar los 120 caracteres.')
    .optional(),
  telefono: z
    .string()
    .trim()
    .regex(/^[0-9+() -]{7,20}$/, 'Formato de teléfono inválido (7 a 20 caracteres).')
    .optional()
    .nullable()
    .or(z.literal('')),
  rol: RoleEnum.optional(),
  activo: z.boolean().optional(),
});

const AdminUsersPayloadSchema = z.discriminatedUnion('action', [
  ListUsersSchema,
  CreateUserSchema,
  UpdateUserSchema,
]);

interface PerfilRow {
  id: string;
  organizacion_id: string;
  rol: 'ADMIN' | 'SUPERVISOR' | 'VENDEDOR';
  nombre_completo: string;
  email: string;
  telefono: string | null;
  activo: boolean;
  created_at?: string;
  updated_at?: string;
}

function jsonResponse(body: Record<string, unknown>, status: number): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  });
}

Deno.serve(async (req: Request): Promise<Response> => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders });
  }

  if (req.method !== 'POST') {
    return jsonResponse(
      { success: false, error: 'Método HTTP no permitido. Utilice POST.' },
      405
    );
  }

  try {
    // 1. Verificar cabecera Authorization con JWT del invocador
    const authHeader = req.headers.get('Authorization');
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      return jsonResponse(
        { success: false, error: 'Token de autorización ausente o inválido.' },
        401
      );
    }

    const supabaseUrl = Deno.env.get('SUPABASE_URL') || '';
    const supabaseAnonKey = Deno.env.get('SUPABASE_ANON_KEY') || '';
    const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || '';

    if (!supabaseUrl || !supabaseAnonKey || !serviceRoleKey) {
      return jsonResponse(
        { success: false, error: 'Configuración incompleta en el entorno del servidor.' },
        500
      );
    }

    // 2. Validar JWT con el cliente autenticado del usuario
    const userClient = createClient(supabaseUrl, supabaseAnonKey, {
      global: { headers: { Authorization: authHeader } },
    });

    const {
      data: { user: callerUser },
      error: authError,
    } = await userClient.auth.getUser();

    if (authError || !callerUser) {
      return jsonResponse(
        { success: false, error: 'Sesión expirada o usuario no autenticado.' },
        401
      );
    }

    // 3. Instanciar cliente administrativo únicamente en backend Deno
    const adminClient = createClient(supabaseUrl, serviceRoleKey, {
      auth: { autoRefreshToken: false, persistSession: false },
    });

    // 4. Comprobar en public.perfiles que el invocador sea ADMIN activo con organización
    const { data: callerProfileData, error: callerProfileError } = await adminClient
      .from('perfiles')
      .select('id, organizacion_id, rol, nombre_completo, email, telefono, activo')
      .eq('id', callerUser.id)
      .maybeSingle();

    if (callerProfileError || !callerProfileData) {
      return jsonResponse(
        { success: false, error: 'No se encontró el perfil del usuario autenticado.' },
        403
      );
    }

    const callerProfile = callerProfileData as PerfilRow;
    if (!callerProfile.activo || callerProfile.rol !== 'ADMIN') {
      return jsonResponse(
        {
          success: false,
          error: 'Acceso denegado. Solo un Administrador activo puede gestionar el equipo.',
        },
        403
      );
    }

    const orgId = callerProfile.organizacion_id;

    // 5. Parsear y validar payload con Zod
    let rawBody: unknown;
    try {
      rawBody = await req.json();
    } catch {
      return jsonResponse(
        { success: false, error: 'El cuerpo de la solicitud JSON está malformado.' },
        400
      );
    }

    const parsed = AdminUsersPayloadSchema.safeParse(rawBody);
    if (!parsed.success) {
      const firstError = parsed.error.issues[0]?.message || 'Datos de entrada inválidos.';
      return jsonResponse(
        {
          success: false,
          error: firstError,
          issues: parsed.error.issues.map((i) => ({
            path: i.path.join('.'),
            message: i.message,
          })),
        },
        400
      );
    }

    const payload = parsed.data;

    // 6. Ejecutar acción autorizada dentro de la organización del ADMIN
    if (payload.action === 'list') {
      const { data: usersList, error: listError } = await adminClient
        .from('perfiles')
        .select('id, organizacion_id, rol, nombre_completo, email, telefono, activo, created_at, updated_at')
        .eq('organizacion_id', orgId)
        .order('nombre_completo', { ascending: true });

      if (listError) {
        return jsonResponse(
          { success: false, error: `Error al listar usuarios: ${listError.message}` },
          500
        );
      }

      return jsonResponse({ success: true, users: usersList || [] }, 200);
    }

    if (payload.action === 'create') {
      const cleanPhone = payload.telefono && payload.telefono.trim().length > 0
        ? payload.telefono.trim()
        : null;

      const { data: createdAuth, error: createAuthError } =
        await adminClient.auth.admin.createUser({
          email: payload.email,
          password: payload.password,
          email_confirm: true,
          app_metadata: {
            organization_id: orgId,
            organizacion_id: orgId,
            role: payload.rol,
            rol: payload.rol,
          },
          user_metadata: {
            nombre_completo: payload.nombre_completo,
            full_name: payload.nombre_completo,
            telefono: cleanPhone,
            rol: payload.rol,
            organization_id: orgId,
          },
          ban_duration: payload.activo ? 'none' : '876000h',
        });

      if (createAuthError || !createdAuth.user) {
        const msg = createAuthError?.message || 'No fue posible registrar el usuario en Auth.';
        const status = msg.toLowerCase().includes('already') ? 409 : 400;
        return jsonResponse({ success: false, error: msg }, status);
      }

      const newUserId = createdAuth.user.id;
      const nowIso = new Date().toISOString();

      const { data: upsertedProfile, error: profileUpsertError } = await adminClient
        .from('perfiles')
        .upsert(
          {
            id: newUserId,
            organizacion_id: orgId,
            rol: payload.rol,
            nombre_completo: payload.nombre_completo,
            email: payload.email,
            telefono: cleanPhone,
            activo: payload.activo,
            updated_at: nowIso,
          },
          { onConflict: 'id' }
        )
        .select('id, organizacion_id, rol, nombre_completo, email, telefono, activo, created_at, updated_at')
        .single();

      if (profileUpsertError) {
        // Revertir creación en Auth para evitar usuarios huérfanos
        await adminClient.auth.admin.deleteUser(newUserId);
        return jsonResponse(
          {
            success: false,
            error: `Error al aprovisionar perfil en base de datos: ${profileUpsertError.message}`,
          },
          500
        );
      }

      return jsonResponse({ success: true, user: upsertedProfile }, 201);
    }

    // payload.action === 'update'
    const { data: targetProfileData, error: targetFetchError } = await adminClient
      .from('perfiles')
      .select('id, organizacion_id, rol, nombre_completo, email, telefono, activo')
      .eq('id', payload.user_id)
      .maybeSingle();

    if (targetFetchError || !targetProfileData) {
      return jsonResponse(
        { success: false, error: 'El usuario indicado no existe.' },
        404
      );
    }

    const targetProfile = targetProfileData as PerfilRow;
    if (targetProfile.organizacion_id !== orgId) {
      return jsonResponse(
        {
          success: false,
          error: 'No tiene permisos para modificar usuarios de otra organización.',
        },
        403
      );
    }

    // Guardia de seguridad: evitar que el administrador se desactive o degrade a sí mismo
    if (
      targetProfile.id === callerProfile.id &&
      (payload.activo === false || (payload.rol && payload.rol !== 'ADMIN'))
    ) {
      return jsonResponse(
        {
          success: false,
          error: 'No puedes desactivar ni retirar el rol ADMIN de tu propia cuenta activa.',
        },
        400
      );
    }

    const nextName = payload.nombre_completo ?? targetProfile.nombre_completo;
    const nextPhone =
      payload.telefono === undefined
        ? targetProfile.telefono
        : payload.telefono && payload.telefono.trim().length > 0
        ? payload.telefono.trim()
        : null;
    const nextRol = payload.rol ?? targetProfile.rol;
    const nextActivo = payload.activo ?? targetProfile.activo;

    const { error: authUpdateError } = await adminClient.auth.admin.updateUserById(
      targetProfile.id,
      {
        app_metadata: {
          organization_id: orgId,
          organizacion_id: orgId,
          role: nextRol,
          rol: nextRol,
        },
        user_metadata: {
          nombre_completo: nextName,
          full_name: nextName,
          telefono: nextPhone,
          rol: nextRol,
          organization_id: orgId,
        },
        ban_duration: nextActivo ? 'none' : '876000h',
      }
    );

    if (authUpdateError) {
      return jsonResponse(
        {
          success: false,
          error: `Error al sincronizar credenciales en Auth: ${authUpdateError.message}`,
        },
        500
      );
    }

    const { data: updatedProfile, error: profileUpdateError } = await adminClient
      .from('perfiles')
      .update({
        nombre_completo: nextName,
        telefono: nextPhone,
        rol: nextRol,
        activo: nextActivo,
        updated_at: new Date().toISOString(),
      })
      .eq('id', targetProfile.id)
      .eq('organizacion_id', orgId)
      .select('id, organizacion_id, rol, nombre_completo, email, telefono, activo, created_at, updated_at')
      .single();

    if (profileUpdateError) {
      return jsonResponse(
        {
          success: false,
          error: `Error al actualizar perfil en base de datos: ${profileUpdateError.message}`,
        },
        500
      );
    }

    return jsonResponse({ success: true, user: updatedProfile }, 200);
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Error interno inesperado.';
    return jsonResponse({ success: false, error: message }, 500);
  }
});
