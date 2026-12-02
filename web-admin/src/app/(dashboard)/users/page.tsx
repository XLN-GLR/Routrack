"use client";

import React, { useState, useEffect, useCallback, useMemo } from "react";
import { z } from "zod";
import {
  Users,
  UserPlus,
  Search,
  Shield,
  ShieldAlert,
  CheckCircle2,
  XCircle,
  Edit2,
  RefreshCw,
  RotateCcw,
  Phone,
  Mail,
  X,
  Eye,
  EyeOff,
  AlertTriangle,
  Power,
} from "lucide-react";
import { createClient as createSupabaseClient } from "@/lib/supabase/client";
import { useAuth } from "@/hooks/useAuth";
import type { UserRole } from "@/types/auth";

interface TeamMember {
  id: string;
  organizacion_id: string;
  rol: UserRole;
  nombre_completo: string;
  email: string;
  telefono: string | null;
  activo: boolean;
  created_at?: string;
  updated_at?: string;
}

const RoleSchema = z.enum(["ADMIN", "SUPERVISOR", "VENDEDOR"], {
  message: "Debe seleccionar un rol operativo válido (ADMIN, SUPERVISOR o VENDEDOR).",
});

const createUserFormSchema = z.object({
  email: z
    .string({ message: "El correo electrónico es obligatorio." })
    .trim()
    .toLowerCase()
    .email("Ingrese un correo electrónico válido (ej. asesor@empresa.ec)."),
  password: z
    .string({ message: "La contraseña inicial es obligatoria." })
    .min(10, "La contraseña debe tener al menos 10 caracteres por requisitos de seguridad.")
    .max(128, "La contraseña no puede superar los 128 caracteres.")
    .refine(
      (val) => /[A-Za-z]/.test(val) && /[0-9!@#$%^&*()_+\-=[\]{};':"\\|,.<>/?]/.test(val),
      "Debe combinar letras con al menos un número o símbolo."
    ),
  nombre_completo: z
    .string({ message: "El nombre completo es obligatorio." })
    .trim()
    .min(3, "El nombre completo debe tener al menos 3 caracteres.")
    .max(120, "El nombre completo no puede superar los 120 caracteres."),
  telefono: z
    .string()
    .trim()
    .regex(/^[0-9+() -]{7,20}$/, "Teléfono inválido (entre 7 y 20 dígitos o símbolos + -).")
    .optional()
    .or(z.literal("")),
  rol: RoleSchema,
  activo: z.boolean().default(true),
});

const updateUserFormSchema = z.object({
  nombre_completo: z
    .string({ message: "El nombre completo es obligatorio." })
    .trim()
    .min(3, "El nombre completo debe tener al menos 3 caracteres.")
    .max(120, "El nombre completo no puede superar los 120 caracteres."),
  telefono: z
    .string()
    .trim()
    .regex(/^[0-9+() -]{7,20}$/, "Teléfono inválido (entre 7 y 20 dígitos o símbolos + -).")
    .optional()
    .or(z.literal("")),
  rol: RoleSchema,
  activo: z.boolean(),
});

interface UserFormState {
  email: string;
  password: string;
  nombre_completo: string;
  telefono: string;
  rol: UserRole;
  activo: boolean;
}

const INITIAL_FORM_STATE: UserFormState = {
  email: "",
  password: "",
  nombre_completo: "",
  telefono: "",
  rol: "VENDEDOR",
  activo: true,
};

async function extractEdgeFunctionError(
  data: unknown,
  error: unknown
): Promise<string> {
  if (typeof data === "object" && data !== null && "error" in data) {
    const errVal = (data as { error?: unknown }).error;
    if (typeof errVal === "string" && errVal.trim().length > 0) {
      return errVal;
    }
  }

  if (typeof error === "object" && error !== null) {
    const errObj = error as { context?: unknown; message?: unknown };
    if (errObj.context instanceof Response) {
      try {
        const cloned = errObj.context.clone();
        const jsonBody = (await cloned.json()) as { error?: unknown; message?: unknown };
        if (typeof jsonBody.error === "string" && jsonBody.error.trim().length > 0) {
          return jsonBody.error;
        }
        if (typeof jsonBody.message === "string" && jsonBody.message.trim().length > 0) {
          return jsonBody.message;
        }
      } catch {
        // Ignorar si el cuerpo no es JSON
      }
    }
    if (typeof errObj.message === "string" && errObj.message.trim().length > 0) {
      return errObj.message;
    }
  }

  return "No fue posible procesar la operación en la función administrativa.";
}

function getRoleBadgeConfig(rol: UserRole): { label: string; className: string } {
  switch (rol) {
    case "ADMIN":
      return {
        label: "ADMIN",
        className: "bg-purple-50 text-purple-700 border-purple-200",
      };
    case "SUPERVISOR":
      return {
        label: "SUPERVISOR",
        className: "bg-blue-50 text-blue-700 border-blue-200",
      };
    case "VENDEDOR":
    default:
      return {
        label: "VENDEDOR",
        className: "bg-emerald-50 text-emerald-700 border-emerald-200",
      };
  }
}

/**
 * 1. Estado Cargando (docs/DESIGN.md § 5.1)
 */
function UsersSkeletonLoader() {
  return (
    <div className="space-y-6">
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        {[1, 2, 3, 4].map((i) => (
          <div
            key={i}
            className="rounded-xl border border-slate-200 bg-white p-4 space-y-2.5"
          >
            <div className="h-3 w-24 rounded-sm bg-slate-200 animate-pulse" />
            <div className="h-7 w-16 rounded-md bg-slate-200 animate-pulse" />
            <div className="h-3 w-32 rounded-sm bg-slate-100 animate-pulse" />
          </div>
        ))}
      </div>

      <div className="rounded-xl border border-slate-200 bg-white p-4 space-y-3">
        <div className="h-10 w-full rounded-lg bg-slate-200 animate-pulse" />
        {[1, 2, 3, 4, 5].map((row) => (
          <div
            key={row}
            className="h-12 w-full rounded-md bg-slate-100 animate-pulse"
          />
        ))}
      </div>
    </div>
  );
}

/**
 * 2. Estado Error (docs/DESIGN.md § 5.2)
 */
function UsersErrorState({
  errorMessage,
  onRetry,
}: {
  errorMessage: string;
  onRetry: () => void;
}) {
  return (
    <div className="rounded-xl border-l-4 border-red-500 bg-red-50 p-6 shadow-xs space-y-3">
      <div className="flex items-start gap-3">
        <div className="p-2 rounded-lg bg-red-100 text-red-700">
          <AlertTriangle className="h-6 w-6" />
        </div>
        <div>
          <h3 className="text-sm font-bold text-red-900">
            No fue posible cargar la lista de equipo y vendedores
          </h3>
          <p className="text-xs text-red-700 mt-1">
            Se produjo un error al consultar los perfiles registrados de tu organización.
          </p>
          <p className="text-[11px] font-mono text-red-600 mt-1 bg-red-100/60 p-2 rounded-md">
            Detalle técnico: {errorMessage}
          </p>
        </div>
      </div>

      <div className="pt-2">
        <button
          onClick={onRetry}
          className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-red-600 hover:bg-red-700 text-white text-xs font-semibold shadow-xs transition-colors"
        >
          <RefreshCw className="h-3.5 w-3.5" />
          <span>Reintentar Conexión</span>
        </button>
      </div>
    </div>
  );
}

/**
 * 3. Estado Vacío (docs/DESIGN.md § 5.3)
 */
function UsersEmptyState({
  hasActiveFilters,
  onResetFilters,
  onOpenCreate,
}: {
  hasActiveFilters: boolean;
  onResetFilters: () => void;
  onOpenCreate: () => void;
}) {
  return (
    <div className="rounded-xl border border-slate-200 bg-white p-12 text-center shadow-xs flex flex-col items-center justify-center">
      <div className="flex h-16 w-16 items-center justify-center rounded-2xl bg-slate-100 text-slate-400 mb-4">
        <Users className="h-8 w-8" />
      </div>
      <h3 className="text-base font-semibold text-slate-900">
        {hasActiveFilters
          ? "No se encontraron miembros con los filtros aplicados"
          : "Aún no hay vendedores o supervisores registrados"}
      </h3>
      <p className="text-xs text-slate-500 max-w-md mt-1 leading-relaxed">
        {hasActiveFilters
          ? "Prueba limpiando los criterios de búsqueda o el filtro de rol y estado."
          : "Crea las cuentas de tus vendedores de campo y supervisores para que puedan iniciar sesión en la aplicación Android y en el panel web."}
      </p>
      <div className="mt-4 flex items-center gap-3">
        {hasActiveFilters ? (
          <button
            onClick={onResetFilters}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-medium transition-colors shadow-xs"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            <span>Restablecer Filtros</span>
          </button>
        ) : (
          <button
            onClick={onOpenCreate}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-medium transition-colors shadow-xs"
          >
            <UserPlus className="h-3.5 w-3.5" />
            <span>Registrar Primer Miembro</span>
          </button>
        )}
      </div>
    </div>
  );
}

export default function UsersPage() {
  const { user: authUser, isLoading: authLoading } = useAuth();

  const [members, setMembers] = useState<TeamMember[]>([]);
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const [searchQuery, setSearchQuery] = useState<string>("");
  const [roleFilter, setRoleFilter] = useState<"TODOS" | UserRole>("TODOS");
  const [statusFilter, setStatusFilter] = useState<"TODOS" | "ACTIVOS" | "INACTIVOS">("TODOS");

  // Estado del modal de creación / edición
  const [isModalOpen, setIsModalOpen] = useState<boolean>(false);
  const [editingMember, setEditingMember] = useState<TeamMember | null>(null);
  const [formState, setFormState] = useState<UserFormState>(INITIAL_FORM_STATE);
  const [formErrors, setFormErrors] = useState<Record<string, string>>({});
  const [isSubmitting, setIsSubmitting] = useState<boolean>(false);
  const [showPassword, setShowPassword] = useState<boolean>(false);
  const [togglingUserId, setTogglingUserId] = useState<string | null>(null);

  const [notification, setNotification] = useState<{
    type: "success" | "error";
    message: string;
  } | null>(null);

  useEffect(() => {
    if (!notification) return;
    const timer = setTimeout(() => setNotification(null), 5000);
    return () => clearTimeout(timer);
  }, [notification]);

  // Cargar miembros de la organización
  const loadMembers = useCallback(async () => {
    setIsLoading(true);
    setErrorMessage(null);

    try {
      const supabase = createSupabaseClient();
      const { data, error } = await supabase
        .from("perfiles")
        .select("id, organizacion_id, rol, nombre_completo, email, telefono, activo, created_at, updated_at")
        .order("nombre_completo", { ascending: true });

      if (error) {
        setErrorMessage(
          error.message || "Error al consultar perfiles de la organización en la base de datos."
        );
        setMembers([]);
        return;
      }

      setMembers((data || []) as TeamMember[]);
    } catch (err: unknown) {
      setErrorMessage(
        err instanceof Error
          ? err.message
          : "Timeout de red al conectar con la base de datos."
      );
      setMembers([]);
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    if (authLoading) return;
    if (authUser && authUser.role !== "ADMIN") {
      setIsLoading(false);
      return;
    }
    loadMembers();
  }, [authLoading, authUser, loadMembers]);

  // Cerrar modal con Escape
  useEffect(() => {
    if (!isModalOpen) return;
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape" && !isSubmitting) {
        setIsModalOpen(false);
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [isModalOpen, isSubmitting]);

  const filteredMembers = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return members.filter((m) => {
      if (roleFilter !== "TODOS" && m.rol !== roleFilter) return false;
      if (statusFilter === "ACTIVOS" && !m.activo) return false;
      if (statusFilter === "INACTIVOS" && m.activo) return false;

      if (q) {
        const matchName = m.nombre_completo.toLowerCase().includes(q);
        const matchEmail = m.email.toLowerCase().includes(q);
        const matchPhone = (m.telefono || "").toLowerCase().includes(q);
        if (!matchName && !matchEmail && !matchPhone) return false;
      }
      return true;
    });
  }, [members, roleFilter, statusFilter, searchQuery]);

  const kpis = useMemo(() => {
    const total = members.length;
    const vendedoresActivos = members.filter(
      (m) => m.rol === "VENDEDOR" && m.activo
    ).length;
    const supervisionCount = members.filter(
      (m) => (m.rol === "ADMIN" || m.rol === "SUPERVISOR") && m.activo
    ).length;
    const inactivos = members.filter((m) => !m.activo).length;
    return { total, vendedoresActivos, supervisionCount, inactivos };
  }, [members]);

  const handleOpenCreateModal = () => {
    setEditingMember(null);
    setFormState(INITIAL_FORM_STATE);
    setFormErrors({});
    setShowPassword(false);
    setIsModalOpen(true);
  };

  const handleOpenEditModal = (member: TeamMember) => {
    setEditingMember(member);
    setFormState({
      email: member.email,
      password: "",
      nombre_completo: member.nombre_completo,
      telefono: member.telefono || "",
      rol: member.rol,
      activo: member.activo,
    });
    setFormErrors({});
    setIsModalOpen(true);
  };

  const handleSubmitForm = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setFormErrors({});

    if (!editingMember) {
      const parsed = createUserFormSchema.safeParse(formState);
      if (!parsed.success) {
        const errs: Record<string, string> = {};
        for (const issue of parsed.error.issues) {
          const field = issue.path[0] ? String(issue.path[0]) : "global";
          if (!errs[field]) errs[field] = issue.message;
        }
        setFormErrors(errs);
        return;
      }

      setIsSubmitting(true);
      try {
        const supabase = createSupabaseClient();
        const { data, error } = await supabase.functions.invoke("admin-users", {
          body: {
            action: "create",
            email: parsed.data.email,
            password: parsed.data.password,
            nombre_completo: parsed.data.nombre_completo,
            telefono: parsed.data.telefono || null,
            rol: parsed.data.rol,
            activo: parsed.data.activo,
          },
        });

        const payload = data as { success?: boolean; user?: TeamMember; error?: string } | null;
        if (error || !payload?.success || !payload.user) {
          const msg = await extractEdgeFunctionError(data, error);
          setFormErrors({ global: msg });
          return;
        }

        setMembers((prev) =>
          [...prev, payload.user as TeamMember].sort((a, b) =>
            a.nombre_completo.localeCompare(b.nombre_completo, "es")
          )
        );
        setIsModalOpen(false);
        setNotification({
          type: "success",
          message: `Usuario "${payload.user.nombre_completo}" creado con rol ${payload.user.rol}.`,
        });
      } catch (err: unknown) {
        setFormErrors({
          global:
            err instanceof Error
              ? err.message
              : "Error inesperado al invocar la función admin-users.",
        });
      } finally {
        setIsSubmitting(false);
      }
      return;
    }

    // Modo Edición
    const parsed = updateUserFormSchema.safeParse({
      nombre_completo: formState.nombre_completo,
      telefono: formState.telefono,
      rol: formState.rol,
      activo: formState.activo,
    });

    if (!parsed.success) {
      const errs: Record<string, string> = {};
      for (const issue of parsed.error.issues) {
        const field = issue.path[0] ? String(issue.path[0]) : "global";
        if (!errs[field]) errs[field] = issue.message;
      }
      setFormErrors(errs);
      return;
    }

    setIsSubmitting(true);
    try {
      const supabase = createSupabaseClient();
      const { data, error } = await supabase.functions.invoke("admin-users", {
        body: {
          action: "update",
          user_id: editingMember.id,
          nombre_completo: parsed.data.nombre_completo,
          telefono: parsed.data.telefono || null,
          rol: parsed.data.rol,
          activo: parsed.data.activo,
        },
      });

      const payload = data as { success?: boolean; user?: TeamMember; error?: string } | null;
      if (error || !payload?.success || !payload.user) {
        const msg = await extractEdgeFunctionError(data, error);
        setFormErrors({ global: msg });
        return;
      }

      setMembers((prev) =>
        prev
          .map((m) => (m.id === payload.user?.id ? payload.user : m))
          .sort((a, b) => a.nombre_completo.localeCompare(b.nombre_completo, "es"))
      );
      setIsModalOpen(false);
      setNotification({
        type: "success",
        message: `Perfil de "${payload.user.nombre_completo}" actualizado correctamente.`,
      });
    } catch (err: unknown) {
      setFormErrors({
        global:
          err instanceof Error
            ? err.message
            : "Error inesperado al actualizar el miembro del equipo.",
      });
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleToggleActive = async (member: TeamMember) => {
    if (authUser && member.id === authUser.id) {
      setNotification({
        type: "error",
        message: "No puedes desactivar tu propia cuenta administrativa activa.",
      });
      return;
    }

    const nextActive = !member.activo;
    setTogglingUserId(member.id);

    try {
      const supabase = createSupabaseClient();
      const { data, error } = await supabase.functions.invoke("admin-users", {
        body: {
          action: "update",
          user_id: member.id,
          activo: nextActive,
        },
      });

      const payload = data as { success?: boolean; user?: TeamMember; error?: string } | null;
      if (error || !payload?.success || !payload.user) {
        const msg = await extractEdgeFunctionError(data, error);
        setNotification({ type: "error", message: msg });
        return;
      }

      setMembers((prev) =>
        prev.map((m) => (m.id === member.id ? (payload.user as TeamMember) : m))
      );
      setNotification({
        type: "success",
        message: `La cuenta de "${member.nombre_completo}" ha sido ${
          nextActive ? "ACTIVADA" : "DESACTIVADA"
        }.`,
      });
    } catch (err: unknown) {
      setNotification({
        type: "error",
        message:
          err instanceof Error
            ? err.message
            : "Error de red al cambiar el estado de la cuenta.",
      });
    } finally {
      setTogglingUserId(null);
    }
  };

  const handleResetFilters = () => {
    setSearchQuery("");
    setRoleFilter("TODOS");
    setStatusFilter("TODOS");
  };

  const hasActiveFilters =
    Boolean(searchQuery.trim()) || roleFilter !== "TODOS" || statusFilter !== "TODOS";

  // Control estricto de acceso RBAC en UI (docs/SECURITY.md § 2.2)
  if (!authLoading && authUser && authUser.role !== "ADMIN") {
    return (
      <div className="rounded-xl border-l-4 border-amber-500 bg-amber-50 p-6 shadow-xs space-y-2">
        <div className="flex items-start gap-3">
          <ShieldAlert className="h-6 w-6 text-amber-600 shrink-0 mt-0.5" />
          <div>
            <h1 className="text-base font-bold text-amber-900">
              Acceso Restringido a Administradores
            </h1>
            <p className="text-xs text-amber-800 mt-1 leading-relaxed">
              Tu rol actual es <strong>{authUser.role}</strong>. La creación de cuentas, cambio de roles y desactivación de vendedores está reservada exclusivamente para usuarios con rol <strong>ADMIN</strong>.
            </p>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Cabecera Principal */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-blue-600">
            <Users className="h-4 w-4" />
            <span>Administración de Fuerza Comercial</span>
          </div>
          <h1 className="text-xl sm:text-2xl font-bold tracking-tight text-slate-900 mt-1">
            Equipo y Vendedores
          </h1>
          <p className="text-xs text-slate-500 mt-1">
            Alta segura de vendedores de campo, supervisores y administradores con aislamiento organizacional y control de permisos por rol.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto self-start sm:self-auto">
          <button
            type="button"
            onClick={loadMembers}
            disabled={isLoading}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 transition-colors disabled:opacity-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${isLoading ? "animate-spin" : ""}`} />
            <span>Actualizar</span>
          </button>

          <button
            type="button"
            onClick={handleOpenCreateModal}
            className="inline-flex items-center gap-2 rounded-lg bg-blue-600 px-4 py-2 text-xs font-bold text-white shadow-xs hover:bg-blue-700 active:scale-[0.98] transition-all"
          >
            <UserPlus className="h-4 w-4" />
            <span>Nuevo Miembro</span>
          </button>
        </div>
      </div>

      {/* Notificación de estado */}
      {notification && (
        <div
          className={`flex items-center justify-between gap-3 rounded-xl border p-3.5 text-xs ${
            notification.type === "success"
              ? "bg-emerald-50 border-emerald-200 text-emerald-800"
              : "bg-red-50 border-red-200 text-red-800"
          }`}
        >
          <div className="flex items-center gap-2">
            {notification.type === "success" ? (
              <CheckCircle2 className="h-4 w-4 text-emerald-600 shrink-0" />
            ) : (
              <AlertTriangle className="h-4 w-4 text-red-600 shrink-0" />
            )}
            <span className="font-medium">{notification.message}</span>
          </div>
          <button
            type="button"
            onClick={() => setNotification(null)}
            className="p-1 rounded hover:bg-black/5"
            aria-label="Cerrar notificación"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {/* Barra de Búsqueda y Filtros */}
      <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-xs">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex flex-1 flex-col sm:flex-row sm:flex-wrap items-stretch sm:items-center gap-3">
            <div className="relative min-w-0 w-full sm:min-w-[220px] sm:flex-1">
              <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
              <input
                type="text"
                placeholder="Buscar por nombre, correo o teléfono..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className="w-full rounded-lg border border-slate-200 bg-slate-50/50 pl-9 pr-3 py-2 text-xs text-slate-800 placeholder-slate-400 focus:border-blue-500 focus:bg-white focus:outline-hidden"
              />
            </div>

            <select
              value={roleFilter}
              onChange={(e) => setRoleFilter(e.target.value as "TODOS" | UserRole)}
              aria-label="Filtrar por rol"
              className="w-full sm:w-auto rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-700 focus:border-blue-500 focus:outline-hidden"
            >
              <option value="TODOS">Todos los Roles</option>
              <option value="VENDEDOR">Vendedor</option>
              <option value="SUPERVISOR">Supervisor</option>
              <option value="ADMIN">Administrador</option>
            </select>

            <select
              value={statusFilter}
              onChange={(e) =>
                setStatusFilter(e.target.value as "TODOS" | "ACTIVOS" | "INACTIVOS")
              }
              aria-label="Filtrar por estado"
              className="w-full sm:w-auto rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-700 focus:border-blue-500 focus:outline-hidden"
            >
              <option value="TODOS">Todos los Estados</option>
              <option value="ACTIVOS">Solo Activos</option>
              <option value="INACTIVOS">Solo Inactivos</option>
            </select>
          </div>

          {hasActiveFilters && (
            <button
              type="button"
              onClick={handleResetFilters}
              className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-600 hover:text-slate-900 px-3 py-1.5 rounded-lg border border-slate-200 hover:bg-slate-50 transition-colors"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              <span>Limpiar</span>
            </button>
          )}
        </div>
      </div>

      {/* Manejo de los 4 Estados Obligatorios */}
      {isLoading || authLoading ? (
        <UsersSkeletonLoader />
      ) : errorMessage ? (
        <UsersErrorState errorMessage={errorMessage} onRetry={loadMembers} />
      ) : (
        <>
          {/* Tarjetas KPI */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-xs">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                  Total Miembros
                </span>
                <div className="p-2 rounded-lg bg-blue-50 text-blue-600">
                  <Users className="h-4 w-4" />
                </div>
              </div>
              <div className="mt-2 text-2xl font-bold text-slate-900">{kpis.total}</div>
              <p className="mt-1 text-[11px] text-slate-500">Cuentas en tu organización</p>
            </div>

            <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-xs">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                  Vendedores Activos
                </span>
                <div className="p-2 rounded-lg bg-emerald-50 text-emerald-600">
                  <CheckCircle2 className="h-4 w-4" />
                </div>
              </div>
              <div className="mt-2 text-2xl font-bold text-emerald-700">
                {kpis.vendedoresActivos}
              </div>
              <p className="mt-1 text-[11px] text-slate-500">Habilitados en app móvil</p>
            </div>

            <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-xs">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                  Supervisores y Admins
                </span>
                <div className="p-2 rounded-lg bg-purple-50 text-purple-600">
                  <Shield className="h-4 w-4" />
                </div>
              </div>
              <div className="mt-2 text-2xl font-bold text-slate-900">
                {kpis.supervisionCount}
              </div>
              <p className="mt-1 text-[11px] text-slate-500">Acceso al panel web</p>
            </div>

            <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-xs">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                  Cuentas Inactivas
                </span>
                <div className="p-2 rounded-lg bg-slate-100 text-slate-600">
                  <XCircle className="h-4 w-4" />
                </div>
              </div>
              <div className="mt-2 text-2xl font-bold text-slate-700">{kpis.inactivos}</div>
              <p className="mt-1 text-[11px] text-slate-500">Acceso revocado o pausado</p>
            </div>
          </div>

          {filteredMembers.length === 0 ? (
            <UsersEmptyState
              hasActiveFilters={hasActiveFilters}
              onResetFilters={handleResetFilters}
              onOpenCreate={handleOpenCreateModal}
            />
          ) : (
            <div className="rounded-xl border border-slate-200 bg-white shadow-xs overflow-hidden">
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="bg-slate-50 border-b border-slate-200 text-[11px] font-semibold text-slate-600 uppercase tracking-wider">
                      <th className="py-3 px-4">Miembro</th>
                      <th className="py-3 px-4">Contacto</th>
                      <th className="py-3 px-4 text-center">Rol Operativo</th>
                      <th className="py-3 px-4 text-center">Estado</th>
                      <th className="py-3 px-4 text-right">Acciones</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 text-xs">
                    {filteredMembers.map((m) => {
                      const roleBadge = getRoleBadgeConfig(m.rol);
                      const isSelf = authUser?.id === m.id;
                      const isToggling = togglingUserId === m.id;

                      return (
                        <tr key={m.id} className="hover:bg-slate-50/80 transition-colors">
                          <td className="py-3 px-4 whitespace-nowrap">
                            <div className="flex items-center gap-2.5">
                              <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-slate-100 text-xs font-bold text-slate-700 border border-slate-200">
                                {m.nombre_completo.slice(0, 2).toUpperCase()}
                              </div>
                              <div>
                                <p className="font-semibold text-slate-900">
                                  {m.nombre_completo}
                                  {isSelf && (
                                    <span className="ml-1.5 text-[10px] font-bold text-blue-600 bg-blue-50 px-1.5 py-0.5 rounded">
                                      Tú
                                    </span>
                                  )}
                                </p>
                                <p className="text-[11px] font-mono text-slate-400">
                                  ID: {m.id.slice(0, 8)}…
                                </p>
                              </div>
                            </div>
                          </td>

                          <td className="py-3 px-4 whitespace-nowrap">
                            <div className="space-y-0.5">
                              <p className="flex items-center gap-1.5 text-slate-700 font-mono text-[11px]">
                                <Mail className="h-3 w-3 text-slate-400" />
                                {m.email}
                              </p>
                              <p className="flex items-center gap-1.5 text-slate-500 text-[11px]">
                                <Phone className="h-3 w-3 text-slate-400" />
                                {m.telefono || "Sin teléfono"}
                              </p>
                            </div>
                          </td>

                          <td className="py-3 px-4 whitespace-nowrap text-center">
                            <span
                              className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-[11px] font-bold uppercase tracking-wider ${roleBadge.className}`}
                            >
                              <Shield className="h-3 w-3" />
                              {roleBadge.label}
                            </span>
                          </td>

                          <td className="py-3 px-4 whitespace-nowrap text-center">
                            {m.activo ? (
                              <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 border border-emerald-200 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-700">
                                <CheckCircle2 className="h-3 w-3" />
                                Activo
                              </span>
                            ) : (
                              <span className="inline-flex items-center gap-1 rounded-full bg-slate-100 border border-slate-200 px-2.5 py-0.5 text-[11px] font-semibold text-slate-600">
                                <XCircle className="h-3 w-3" />
                                Inactivo
                              </span>
                            )}
                          </td>

                          <td className="py-3 px-4 whitespace-nowrap text-right">
                            <div className="inline-flex items-center gap-2">
                              <button
                                type="button"
                                onClick={() => handleOpenEditModal(m)}
                                className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-semibold text-slate-700 hover:bg-slate-50 transition-colors"
                              >
                                <Edit2 className="h-3 w-3" />
                                <span>Editar</span>
                              </button>

                              <button
                                type="button"
                                disabled={isSelf || isToggling}
                                onClick={() => handleToggleActive(m)}
                                title={
                                  isSelf
                                    ? "No puedes desactivar tu propia cuenta"
                                    : m.activo
                                    ? "Desactivar cuenta"
                                    : "Reactivar cuenta"
                                }
                                className={`inline-flex items-center gap-1 rounded-md border px-2.5 py-1 text-[11px] font-semibold transition-colors disabled:opacity-40 disabled:cursor-not-allowed ${
                                  m.activo
                                    ? "border-red-200 bg-red-50 text-red-700 hover:bg-red-100"
                                    : "border-emerald-200 bg-emerald-50 text-emerald-700 hover:bg-emerald-100"
                                }`}
                              >
                                <Power className="h-3 w-3" />
                                <span>{m.activo ? "Desactivar" : "Activar"}</span>
                              </button>
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </>
      )}

      {/* Modal de Creación / Edición de Miembro */}
      {isModalOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="user-modal-title"
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-xs"
        >
          <div className="w-full max-w-lg max-h-[90vh] overflow-y-auto rounded-2xl bg-white shadow-2xl border border-slate-200">
            <div className="flex items-center justify-between px-6 py-4 border-b border-slate-100 bg-slate-50/70">
              <div>
                <h2 id="user-modal-title" className="text-base font-bold text-slate-900">
                  {editingMember ? "Editar Miembro del Equipo" : "Registrar Nuevo Miembro"}
                </h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  {editingMember
                    ? "Actualiza nombre, teléfono, rol operativo o estado de acceso."
                    : "Se creará el usuario en el sistema de acceso vinculado automáticamente a tu organización."}
                </p>
              </div>
              <button
                type="button"
                disabled={isSubmitting}
                onClick={() => setIsModalOpen(false)}
                className="p-1.5 text-slate-400 hover:text-slate-700 rounded-lg hover:bg-slate-100"
                aria-label="Cerrar ventana"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <form onSubmit={handleSubmitForm} noValidate className="p-6 space-y-4">
              {formErrors.global && (
                <div className="rounded-lg border-l-4 border-red-500 bg-red-50 p-3 text-xs text-red-800">
                  {formErrors.global}
                </div>
              )}

              <div>
                <label
                  htmlFor="user_nombre_completo"
                  className="block text-xs font-semibold text-slate-700 mb-1"
                >
                  Nombre Completo *
                </label>
                <input
                  id="user_nombre_completo"
                  type="text"
                  value={formState.nombre_completo}
                  onChange={(e) =>
                    setFormState((prev) => ({ ...prev, nombre_completo: e.target.value }))
                  }
                  placeholder="Ej. María Fernanda López"
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs text-slate-900 focus:border-blue-500 focus:outline-hidden"
                />
                {formErrors.nombre_completo && (
                  <p className="text-[11px] text-red-600 mt-1">{formErrors.nombre_completo}</p>
                )}
              </div>

              <div>
                <label
                  htmlFor="user_email"
                  className="block text-xs font-semibold text-slate-700 mb-1"
                >
                  Correo Electrónico Corporativo *
                </label>
                <input
                  id="user_email"
                  type="email"
                  disabled={Boolean(editingMember)}
                  value={formState.email}
                  onChange={(e) =>
                    setFormState((prev) => ({ ...prev, email: e.target.value }))
                  }
                  placeholder="vendedor@empresa.ec"
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs text-slate-900 focus:border-blue-500 focus:outline-hidden disabled:bg-slate-100 disabled:text-slate-500"
                />
                {formErrors.email && (
                  <p className="text-[11px] text-red-600 mt-1">{formErrors.email}</p>
                )}
              </div>

              {!editingMember && (
                <div>
                  <label
                    htmlFor="user_password"
                    className="block text-xs font-semibold text-slate-700 mb-1"
                  >
                    Contraseña Inicial (mín. 10 caracteres) *
                  </label>
                  <div className="relative">
                    <input
                      id="user_password"
                      type={showPassword ? "text" : "password"}
                      value={formState.password}
                      onChange={(e) =>
                        setFormState((prev) => ({ ...prev, password: e.target.value }))
                      }
                      placeholder="Mínimo 10 caracteres alfanuméricos"
                      className="w-full rounded-lg border border-slate-300 pl-3 pr-9 py-2 text-xs text-slate-900 focus:border-blue-500 focus:outline-hidden"
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword((prev) => !prev)}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
                      aria-label={showPassword ? "Ocultar contraseña" : "Mostrar contraseña"}
                    >
                      {showPassword ? (
                        <EyeOff className="h-4 w-4" />
                      ) : (
                        <Eye className="h-4 w-4" />
                      )}
                    </button>
                  </div>
                  {formErrors.password && (
                    <p className="text-[11px] text-red-600 mt-1">{formErrors.password}</p>
                  )}
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label
                    htmlFor="user_telefono"
                    className="block text-xs font-semibold text-slate-700 mb-1"
                  >
                    Teléfono (opcional)
                  </label>
                  <input
                    id="user_telefono"
                    type="text"
                    value={formState.telefono}
                    onChange={(e) =>
                      setFormState((prev) => ({ ...prev, telefono: e.target.value }))
                    }
                    placeholder="0991234567"
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs text-slate-900 focus:border-blue-500 focus:outline-hidden"
                  />
                  {formErrors.telefono && (
                    <p className="text-[11px] text-red-600 mt-1">{formErrors.telefono}</p>
                  )}
                </div>

                <div>
                  <label
                    htmlFor="user_rol"
                    className="block text-xs font-semibold text-slate-700 mb-1"
                  >
                    Rol Operativo *
                  </label>
                  <select
                    id="user_rol"
                    value={formState.rol}
                    onChange={(e) =>
                      setFormState((prev) => ({
                        ...prev,
                        rol: e.target.value as UserRole,
                      }))
                    }
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:border-blue-500 focus:outline-hidden"
                  >
                    <option value="VENDEDOR">VENDEDOR (App Móvil)</option>
                    <option value="SUPERVISOR">SUPERVISOR (Panel Web)</option>
                    <option value="ADMIN">ADMIN (Control Total)</option>
                  </select>
                  {formErrors.rol && (
                    <p className="text-[11px] text-red-600 mt-1">{formErrors.rol}</p>
                  )}
                </div>
              </div>

              <div className="flex items-center justify-between rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2.5">
                <div>
                  <p className="text-xs font-semibold text-slate-800">Cuenta Activa</p>
                  <p className="text-[11px] text-slate-500">
                    Las cuentas desactivadas no podrán iniciar sesión.
                  </p>
                </div>
                <input
                  id="user_activo"
                  type="checkbox"
                  checked={formState.activo}
                  onChange={(e) =>
                    setFormState((prev) => ({ ...prev, activo: e.target.checked }))
                  }
                  disabled={Boolean(editingMember && authUser?.id === editingMember.id)}
                  className="h-4 w-4 rounded border-slate-300 text-blue-600 focus:ring-blue-500"
                />
              </div>

              <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100">
                <button
                  type="button"
                  disabled={isSubmitting}
                  onClick={() => setIsModalOpen(false)}
                  className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={isSubmitting}
                  className="inline-flex items-center gap-2 rounded-lg bg-blue-600 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-700 disabled:opacity-50"
                >
                  {isSubmitting
                    ? "Guardando..."
                    : editingMember
                    ? "Guardar Cambios"
                    : "Crear Usuario"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
