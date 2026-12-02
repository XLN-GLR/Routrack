-- =============================================================================
-- ROUTRACK — SCRIPT CONSOLIDADO PENDIENTE DE EJECUTAR EN PRODUCCIÓN (SUPABASE)
-- =============================================================================
-- Instrucciones:
--   1. Abrir Supabase Dashboard > SQL Editor > New query.
--   2. Pegar y ejecutar este archivo completo en una sola corrida (es idempotente).
--   3. Incluye en orden estricto:
--      - Parte 1: 20261126000000_fix_rls_jwt_claims_fallback.sql
--      - Parte 2: 20261201000000_admin_and_distance_fixes.sql
--   4. No requiere reiniciar servicios; aplica inmediatamente sobre PostgreSQL/PostGIS.
-- =============================================================================

-- =============================================================================
-- PARTE 1: Corrección de RLS y Fallback a public.perfiles para JWT Claims
-- Fuente: supabase/migrations/20261126000000_fix_rls_jwt_claims_fallback.sql
-- =============================================================================

-- 1. Función public.jwt_organizacion_id() con fallback resiliente
CREATE OR REPLACE FUNCTION public.jwt_organizacion_id()
RETURNS UUID AS $fn_jwt_org$
DECLARE
  v_org_id UUID;
BEGIN
  -- 1. Intentar obtener desde claims del token JWT (app_metadata)
  v_org_id := NULLIF(
    COALESCE(
      (auth.jwt() -> 'app_metadata' ->> 'organization_id'),
      (auth.jwt() -> 'app_metadata' ->> 'organizacion_id'),
      current_setting('request.jwt.claims', true)::jsonb -> 'app_metadata' ->> 'organization_id',
      current_setting('request.jwt.claims', true)::jsonb -> 'app_metadata' ->> 'organizacion_id'
    ),
    ''
  )::UUID;

  -- 2. Si no viene en el token JWT, consultar directamente la tabla public.perfiles
  IF v_org_id IS NULL AND auth.uid() IS NOT NULL THEN
    SELECT p.organizacion_id INTO v_org_id
    FROM public.perfiles p
    WHERE p.id = auth.uid()
    LIMIT 1;
  END IF;

  RETURN v_org_id;
END;
$fn_jwt_org$ LANGUAGE plpgsql STABLE SECURITY DEFINER;

-- 2. Función public.jwt_rol() con fallback resiliente
CREATE OR REPLACE FUNCTION public.jwt_rol()
RETURNS TEXT AS $fn_jwt_rol$
DECLARE
  v_rol TEXT;
BEGIN
  -- 1. Intentar obtener desde claims del token JWT (app_metadata)
  v_rol := NULLIF(
    COALESCE(
      (auth.jwt() -> 'app_metadata' ->> 'role'),
      (auth.jwt() -> 'app_metadata' ->> 'rol'),
      current_setting('request.jwt.claims', true)::jsonb -> 'app_metadata' ->> 'role',
      current_setting('request.jwt.claims', true)::jsonb -> 'app_metadata' ->> 'rol'
    ),
    ''
  );

  -- 2. Si no viene en el token JWT, consultar directamente la tabla public.perfiles
  IF v_rol IS NULL AND auth.uid() IS NOT NULL THEN
    SELECT p.rol INTO v_rol
    FROM public.perfiles p
    WHERE p.id = auth.uid()
    LIMIT 1;
  END IF;

  RETURN COALESCE(v_rol, 'VENDEDOR');
END;
$fn_jwt_rol$ LANGUAGE plpgsql STABLE SECURITY DEFINER;

-- 3. Asegurar que todos los usuarios registrados en auth.users tengan su perfil en public.perfiles
INSERT INTO public.perfiles (id, organizacion_id, rol, nombre_completo, email, activo)
SELECT 
    u.id, 
    COALESCE(
        (SELECT id FROM public.organizaciones LIMIT 1),
        '11111111-1111-4111-8111-111111111111'::UUID
    ), 
    'VENDEDOR', 
    COALESCE(
        u.raw_user_meta_data->>'nombre_completo', 
        u.raw_user_meta_data->>'name', 
        split_part(u.email, '@', 1)
    ), 
    COALESCE(u.email, 'sin-email@routrack.local'), 
    TRUE
FROM auth.users u
LEFT JOIN public.perfiles p ON u.id = p.id
WHERE p.id IS NULL
ON CONFLICT (id) DO NOTHING;

-- 4. Sincronizar raw_app_meta_data en auth.users para todos los usuarios existentes
UPDATE auth.users u
SET raw_app_meta_data = COALESCE(u.raw_app_meta_data, '{}'::jsonb) || 
    jsonb_build_object(
        'organization_id', p.organizacion_id,
        'organizacion_id', p.organizacion_id,
        'role', p.rol,
        'rol', p.rol
    )
FROM public.perfiles p
WHERE u.id = p.id;

-- 5. Actualizar el trigger handle_new_user para aprovisionar public.perfiles (AFTER INSERT)
CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS trigger AS $fn_handle_new_user$
DECLARE
    default_org_id UUID;
    user_rol TEXT;
    user_nombre TEXT;
    user_telefono TEXT;
BEGIN
    IF COALESCE(NEW.raw_user_meta_data->>'organization_id', NEW.raw_user_meta_data->>'organizacion_id') IS NOT NULL THEN
        default_org_id := COALESCE(NEW.raw_user_meta_data->>'organization_id', NEW.raw_user_meta_data->>'organizacion_id')::UUID;
    ELSE
        SELECT id INTO default_org_id FROM public.organizaciones LIMIT 1;
        IF default_org_id IS NULL THEN
            default_org_id := '11111111-1111-4111-8111-111111111111'::UUID;
        END IF;
    END IF;

    user_rol := COALESCE(NEW.raw_user_meta_data->>'rol', NEW.raw_user_meta_data->>'role', 'VENDEDOR');
    IF user_rol NOT IN ('ADMIN', 'SUPERVISOR', 'VENDEDOR') THEN
        user_rol := 'VENDEDOR';
    END IF;

    user_nombre := COALESCE(
        NEW.raw_user_meta_data->>'nombre_completo',
        NEW.raw_user_meta_data->>'full_name',
        NEW.raw_user_meta_data->>'name',
        split_part(NEW.email, '@', 1)
    );

    user_telefono := NEW.raw_user_meta_data->>'telefono';

    INSERT INTO public.perfiles (
        id,
        organizacion_id,
        rol,
        nombre_completo,
        email,
        telefono,
        activo
    )
    VALUES (
        NEW.id,
        default_org_id,
        user_rol,
        user_nombre,
        NEW.email,
        user_telefono,
        TRUE
    )
    ON CONFLICT (id) DO UPDATE
    SET 
        organizacion_id = EXCLUDED.organizacion_id,
        rol = EXCLUDED.rol,
        nombre_completo = EXCLUDED.nombre_completo,
        email = EXCLUDED.email,
        telefono = COALESCE(EXCLUDED.telefono, public.perfiles.telefono),
        activo = TRUE;

    RETURN NEW;
END;
$fn_handle_new_user$ LANGUAGE plpgsql SECURITY DEFINER;

DROP TRIGGER IF EXISTS on_auth_user_created ON auth.users;
CREATE TRIGGER on_auth_user_created
    AFTER INSERT ON auth.users
    FOR EACH ROW EXECUTE FUNCTION public.handle_new_user();

-- =============================================================================
-- PARTE 2: RLS para Gestión de Equipo (ADMIN) y Cálculo Automático de Distancias
-- Fuente: supabase/migrations/20261201000000_admin_and_distance_fixes.sql
-- =============================================================================

-- 1. Refuerzo de Políticas RLS en public.perfiles
ALTER TABLE public.perfiles ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "RLS_perfiles_select" ON public.perfiles;
CREATE POLICY "RLS_perfiles_select" ON public.perfiles
FOR SELECT
USING (
    id = auth.uid()
    OR organizacion_id = public.jwt_organizacion_id()
);

DROP POLICY IF EXISTS "RLS_perfiles_admin_mutate" ON public.perfiles;
CREATE POLICY "RLS_perfiles_admin_mutate" ON public.perfiles
FOR ALL
USING (
    organizacion_id = public.jwt_organizacion_id()
    AND public.jwt_rol() = 'ADMIN'
)
WITH CHECK (
    organizacion_id = public.jwt_organizacion_id()
    AND public.jwt_rol() = 'ADMIN'
);

DROP POLICY IF EXISTS "RLS_perfiles_self_update" ON public.perfiles;
CREATE POLICY "RLS_perfiles_self_update" ON public.perfiles
FOR UPDATE
USING (
    id = auth.uid()
    AND organizacion_id = public.jwt_organizacion_id()
)
WITH CHECK (
    id = auth.uid()
    AND organizacion_id = public.jwt_organizacion_id()
    AND rol = (SELECT p.rol FROM public.perfiles p WHERE p.id = auth.uid())
);

-- 2. Función PostGIS para recalcular distancia real (km) desde puntos GPS
CREATE OR REPLACE FUNCTION public.recalcular_distancia_jornada(p_jornada_id UUID)
RETURNS NUMERIC(8, 2)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, extensions, auth
AS $fn_recalcular_distancia$
DECLARE
    v_total_puntos INTEGER;
    v_distancia_metros DOUBLE PRECISION;
BEGIN
    SELECT COUNT(*)
    INTO v_total_puntos
    FROM public.ubicaciones_gps
    WHERE jornada_id = p_jornada_id
      AND COALESCE(es_simulado, FALSE) = FALSE
      AND ubicacion IS NOT NULL;

    IF v_total_puntos < 2 THEN
        RETURN 0.00;
    END IF;

    SELECT ST_Length(
        ST_MakeLine(ubicacion ORDER BY registrado_en ASC)::geography
    )
    INTO v_distancia_metros
    FROM public.ubicaciones_gps
    WHERE jornada_id = p_jornada_id
      AND COALESCE(es_simulado, FALSE) = FALSE
      AND ubicacion IS NOT NULL;

    RETURN ROUND((COALESCE(v_distancia_metros, 0.0) / 1000.0)::numeric, 2)::NUMERIC(8, 2);
END;
$fn_recalcular_distancia$;

-- 3. Triggers automáticos para mantener distancia_total_km actualizada
CREATE OR REPLACE FUNCTION public.trg_fn_jornadas_distancia_al_cerrar()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions, auth
AS $fn_trg_jornadas_distancia$
DECLARE
    v_calculada NUMERIC(8, 2);
BEGIN
    IF NEW.estado IN ('CLOSED', 'ABORTED') AND COALESCE(NEW.distancia_total_km, 0) <= 0 THEN
        v_calculada := public.recalcular_distancia_jornada(NEW.id);
        IF v_calculada > 0 THEN
            NEW.distancia_total_km := v_calculada;
        END IF;
    END IF;
    RETURN NEW;
END;
$fn_trg_jornadas_distancia$;

DROP TRIGGER IF EXISTS trg_jornadas_distancia_al_cerrar ON public.jornadas_laborales;
CREATE TRIGGER trg_jornadas_distancia_al_cerrar
BEFORE UPDATE OF estado, fecha_fin, distancia_total_km
ON public.jornadas_laborales
FOR EACH ROW
EXECUTE FUNCTION public.trg_fn_jornadas_distancia_al_cerrar();

CREATE OR REPLACE FUNCTION public.trg_fn_ubicaciones_actualizar_distancia()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions, auth
AS $fn_trg_ubicaciones_distancia$
DECLARE
    v_calculada NUMERIC(8, 2);
BEGIN
    v_calculada := public.recalcular_distancia_jornada(NEW.jornada_id);
    IF v_calculada > 0 THEN
        UPDATE public.jornadas_laborales
        SET distancia_total_km = GREATEST(COALESCE(distancia_total_km, 0), v_calculada)
        WHERE id = NEW.jornada_id;
    END IF;
    RETURN NEW;
END;
$fn_trg_ubicaciones_distancia$;

DROP TRIGGER IF EXISTS trg_ubicaciones_actualizar_distancia_jornada ON public.ubicaciones_gps;
CREATE TRIGGER trg_ubicaciones_actualizar_distancia_jornada
AFTER INSERT ON public.ubicaciones_gps
FOR EACH ROW
WHEN (COALESCE(NEW.es_simulado, FALSE) = FALSE)
EXECUTE FUNCTION public.trg_fn_ubicaciones_actualizar_distancia();

-- 4. Saneamiento retroactivo de jornadas existentes con distancia_total_km = 0
UPDATE public.jornadas_laborales j
SET distancia_total_km = public.recalcular_distancia_jornada(j.id)
WHERE COALESCE(j.distancia_total_km, 0) = 0;
