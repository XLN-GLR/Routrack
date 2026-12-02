-- =============================================================================
-- ROUTRACK — Migración: Políticas RLS de Administración de Equipo y Cálculo
--            Automático de Distancia en Jornadas Laborales
-- Archivo: supabase/migrations/20261201000000_admin_and_distance_fixes.sql
-- Motor: PostgreSQL 15+ / PostGIS 3.3+ (Supabase)
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. REFUERZO DE POLÍTICAS RLS EN public.perfiles (AISLAMIENTO POR ORGANIZACIÓN)
-- -----------------------------------------------------------------------------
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

-- -----------------------------------------------------------------------------
-- 2. FUNCIÓN POSTGIS PARA RECALCULAR DISTANCIA REAL DE JORNADA (EN KM)
-- -----------------------------------------------------------------------------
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

-- -----------------------------------------------------------------------------
-- 3. TRIGGERS AUTOMÁTICOS PARA MANTENER distancia_total_km ACTUALIZADA
-- -----------------------------------------------------------------------------

-- 3.1. Al cerrar o abortar una jornada, recalcula si distancia_total_km viene en 0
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

-- 3.2. Al insertar puntos GPS reales, actualiza distancia_total_km si crece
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

-- -----------------------------------------------------------------------------
-- 4. SANEAMIENTO RETROACTIVO DE JORNADAS EXISTENTES CON distancia_total_km = 0
-- -----------------------------------------------------------------------------
UPDATE public.jornadas_laborales j
SET distancia_total_km = public.recalcular_distancia_jornada(j.id)
WHERE COALESCE(j.distancia_total_km, 0) = 0;
