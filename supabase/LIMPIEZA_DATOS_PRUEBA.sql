-- ============================================================================
-- ROUTRACK — Script de Limpieza de Datos Transaccionales de Prueba
-- ============================================================================
-- Propósito:
--   Reiniciar únicamente las tablas transaccionales generadas durante pruebas
--   de campo (telemetría GPS, visitas comerciales, bitácora, interacciones,
--   jornadas laborales y lotes de sincronización) dejando intactos los datos
--   maestros de la organización.
--
-- Tablas preservadas:
--   - public.organizaciones
--   - public.perfiles
--   - public.clientes (salvo que se descomente la línea opcional al final)
--
-- Instrucciones de uso:
--   1. Abrir el SQL Editor en el panel de Supabase del proyecto ROUTRACK.
--   2. Verificar que estás conectado al entorno correcto antes de ejecutar.
--   3. Copiar y ejecutar este script completo (envuelto en BEGIN; ... COMMIT;).
--   4. Si también deseas reiniciar el catálogo de clientes, descomenta la línea
--      `-- DELETE FROM public.clientes;` antes de ejecutar.
-- ============================================================================

BEGIN;

-- 1. Tablas dependientes de jornadas, actividades y usuarios
DELETE FROM public.ubicaciones_gps;
DELETE FROM public.actividades_comerciales;
DELETE FROM public.bitacora_auditoria;
DELETE FROM public.interacciones_texto;

-- 2. Tablas padre transaccionales
DELETE FROM public.jornadas_laborales;
DELETE FROM public.sync_batches;

-- Opción explícita: descomentar la siguiente línea solo si también se desea
-- reiniciar el catálogo maestro de clientes de prueba.
-- DELETE FROM public.clientes;

COMMIT;
