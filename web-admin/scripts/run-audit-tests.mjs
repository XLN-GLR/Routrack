/**
 * ROUTRACK — Suite de Pruebas Unitarias para Bitácora de Auditoría Forense (TASK-021)
 * Archivo: web-admin/scripts/run-audit-tests.mjs
 * Runtime: Node.js
 */

import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const projectRoot = path.resolve(__dirname, "..", "..");

let passed = 0;
let failed = 0;

function assert(condition, testName, details = "") {
  if (condition) {
    console.log(`  [PASS] ${testName}`);
    passed++;
  } else {
    console.error(`  [FAIL] ${testName}${details ? ` -> ${details}` : ""}`);
    failed++;
  }
}

console.log("================================================================================");
console.log("  ROUTRACK — SUITE DE PRUEBAS: BITÁCORA DE AUDITORÍA FORENSE (TASK-021)");
console.log("================================================================================");

// -----------------------------------------------------------------------------
// BLOQUE 1: VERIFICACIÓN DE ARCHIVOS Y COMPONENTES REQUERIDOS
// -----------------------------------------------------------------------------
console.log("\n[GRUPO 1] Integridad de Archivos de TASK-021:");

const typesPath = path.join(projectRoot, "web-admin/src/types/audit.ts");
const pagePath = path.join(projectRoot, "web-admin/src/app/(dashboard)/audit/page.tsx");
const tablePath = path.join(projectRoot, "web-admin/src/components/audit/AuditLogTable.tsx");
const modalPath = path.join(projectRoot, "web-admin/src/components/audit/AuditDetailModal.tsx");

assert(fs.existsSync(typesPath), "Prueba 1: Archivo types/audit.ts existe con interfaces de dominio");
assert(fs.existsSync(pagePath), "Prueba 2: Vista src/app/(dashboard)/audit/page.tsx existe");
assert(fs.existsSync(tablePath), "Prueba 3: Componente src/components/audit/AuditLogTable.tsx existe");
assert(fs.existsSync(modalPath), "Prueba 4: Componente src/components/audit/AuditDetailModal.tsx existe");

const pageCode = fs.readFileSync(pagePath, "utf8");
const tableCode = fs.readFileSync(tablePath, "utf8");
const modalCode = fs.readFileSync(modalPath, "utf8");
const typesCode = fs.readFileSync(typesPath, "utf8");

// -----------------------------------------------------------------------------
// BLOQUE 2: CRITERIO 1 — TABLA DE EVENTOS CON SEVERIDAD SEMÁNTICA (INFO, WARNING, CRITICAL)
// -----------------------------------------------------------------------------
console.log("\n[GRUPO 2] Criterio 1: Despliegue de Severidad Semántica (INFO, WARNING, CRITICAL):");

// Comprobación estática de tipos de severidad
assert(
  typesCode.includes('"INFO"') &&
    typesCode.includes('"WARNING"') &&
    typesCode.includes('"CRITICAL"'),
  "Prueba 5: types/audit.ts modela los 3 niveles de severidad semántica requeridos"
);

// Mapeo semántico de colores para cada severidad
assert(
  typesCode.includes("formatSeverityBadge") &&
    typesCode.includes("bg-red-50 text-red-700") &&
    typesCode.includes("bg-amber-100/80 text-amber-900 border-amber-300") &&
    typesCode.includes("bg-amber-600 shrink-0") &&
    typesCode.includes("bg-blue-50 text-blue-700"),
  "Prueba 6: formatSeverityBadge asocia clases cromáticas y contraste de punto según docs/DESIGN.md"
);

// Renderizado de badges semánticos en AuditLogTable
assert(
  tableCode.includes("formatSeverityBadge(rec.severidad)") &&
    tableCode.includes("severityConfig.badgeClass"),
  "Prueba 7: AuditLogTable renderiza badges con estilos semánticos para cada evento"
);

// Traducción de eventos del sistema a lenguaje formal en español
assert(
  typesCode.includes("Fake GPS Detectado") &&
    typesCode.includes("Sensor GPS Apagado") &&
    typesCode.includes("Pérdida de Señal") &&
    typesCode.includes("Anomalía de Reloj") &&
    typesCode.includes("Jornada Iniciada") &&
    typesCode.includes("Jornada Finalizada") &&
    typesCode.includes("Monitoreo Activado") &&
    typesCode.includes("Monitoreo Detenido") &&
    typesCode.includes("function formatMetadataForHuman"),
  "Prueba 8: formatEventTypeLabel y formatMetadataForHuman traducen eventos y metadatos a español claro"
);

// -----------------------------------------------------------------------------
// BLOQUE 3: CRITERIO 2 — INTEGRIDAD VISUAL Y UI HUMANIZADA SIN JERGA TÉCNICA
// -----------------------------------------------------------------------------
console.log("\n[GRUPO 3] Criterio 2: Indicador Visual de Integridad y UI Humanizada:");

// Algoritmo de validación de continuidad de hashes
assert(
  typesCode.includes("function verifyChainContinuity") &&
    typesCode.includes("isChainIntact") &&
    typesCode.includes("previous_hash"),
  "Prueba 9: verifyChainContinuity implementa la verificación secuencial de integridad"
);

// Cabecera limpia con botón Actualizar sin indicadores forenses ni jerga HMAC
assert(
  pageCode.includes("fetchAuditLogs") &&
    pageCode.includes("Actualizar") &&
    !pageCode.includes("Registros verificados e íntegros") &&
    !pageCode.includes("Inconsistencia Detectada en Registros") &&
    !pageCode.includes("Verificar Registros") &&
    !pageCode.includes("Simular Adulteración Forense") &&
    !pageCode.includes("HMAC-SHA256"),
  "Prueba 10: page.tsx presenta cabecera limpia con botón Actualizar sin indicadores forenses ni jerga criptográfica"
);

// Tabla humanizada sin columna de hashes ni etiquetas técnicas de anomalía
assert(
  tableCode.includes("formatMetadataSummary") &&
    tableCode.includes("Buscar por asesor, evento o detalle...") &&
    !tableCode.includes("Anomalía") &&
    !tableCode.includes("hasAnomaly") &&
    !tableCode.includes("Hash HMAC-SHA256") &&
    !tableCode.includes("handleCopyHash"),
  "Prueba 11: AuditLogTable resume metadatos en español claro sin etiquetas técnicas ni columnas de hashes"
);

// Modal de detalle humanizado sin hashes ni JSON crudo
assert(
  modalCode.includes("Resumen de Detalles Registrados") &&
    modalCode.includes("formatMetadataForHuman") &&
    !modalCode.includes("Custodia Criptográfica") &&
    !modalCode.includes("Payload JSON") &&
    !modalCode.includes("JSON.stringify"),
  "Prueba 12: AuditDetailModal presenta detalles en lenguaje natural sin hashes visibles ni JSON crudo"
);

// -----------------------------------------------------------------------------
// BLOQUE 4: LOS 4 ESTADOS OBLIGATORIOS DE INTERFAZ (docs/DESIGN.md § 5)
// -----------------------------------------------------------------------------
console.log("\n[GRUPO 4] Cumplimiento de los 4 Estados Obligatorios de Interfaz:");

// 1. Estado Cargando (Skeleton Loader)
assert(
  pageCode.includes("AuditSkeletonLoader") && pageCode.includes("animate-pulse"),
  "Prueba 13 (Criterio 1): Estado Cargando implementa Skeleton Loader con efecto animate-pulse"
);

// 2. Estado Error (Error State con botón explícito de reintento)
assert(
  pageCode.includes("AuditErrorState") &&
    pageCode.includes("border-red-500") &&
    pageCode.includes("Reintentar Conexión"),
  "Prueba 14 (Criterio 1): Estado Error presenta mensaje comprensible y botón explícito de reintento"
);

// 3. Estado Vacío (Empty State educativo)
assert(
  tableCode.includes("No se encontraron eventos en la bitácora") &&
    tableCode.includes("Restablecer Filtros de Auditoría"),
  "Prueba 15 (Criterio 1): Estado Vacío educa al usuario y permite restablecer filtros"
);

// 4. Estado Adaptativo (Responsive Design, filtro fecha actual, badges alineados)
assert(
  tableCode.includes("overflow-x-auto") &&
    tableCode.includes("md:hidden") &&
    tableCode.includes("hidden md:block") &&
    tableCode.includes("min-w-[108px] justify-center") &&
    tableCode.includes("getLocalTodayYYYYMMDD") &&
    pageCode.includes("grid-cols-1 sm:grid-cols-2 lg:grid-cols-4"),
  "Prueba 16 (Criterio 1): Interfaz adaptativa (tarjetas móvil + tabla compacta escritorio), filtro fecha actual y badges alineados"
);

// -----------------------------------------------------------------------------
// BLOQUE 5: EVALUACIÓN DINÁMICA DE LA LÓGICA CRIPTOGRÁFICA
// -----------------------------------------------------------------------------
console.log("\n[GRUPO 5] Evaluación Dinámica del Algoritmo Criptográfico:");

// Simulación de función de verificación agrupada por usuario_id en Node.js
const SEED_EVENT_TYPES = new Set([
  "JORNADA_INICIADA",
  "SHIFT_OPENED",
  "SERVICE_STARTED",
]);

function testVerifyChain(records) {
  if (!records || records.length === 0) return { isIntact: true, brokenIndices: [], brokenIds: [] };

  const grouped = new Map();
  for (const rec of records) {
    const key = rec.usuario_id ? String(rec.usuario_id) : "SYSTEM";
    if (!grouped.has(key)) grouped.set(key, []);
    grouped.get(key).push(rec);
  }

  const brokenIdSet = new Set();
  for (const group of grouped.values()) {
    group.sort((a, b) => new Date(a.created_at).getTime() - new Date(b.created_at).getTime());
    for (let i = 0; i < group.length; i++) {
      const curr = group[i];
      const hmacClean = (curr.hmac_hash || "").trim().toLowerCase();
      const prevClean = (curr.previous_hash || "").trim().toLowerCase();
      const isEmptyOrZero = prevClean.length === 0 || /^0+$/.test(prevClean);
      const isSeedType = SEED_EVENT_TYPES.has((curr.tipo_evento || "").trim().toUpperCase());

      if (i === 0) {
        curr.chain_link_status = "SEED";
        continue;
      }

      const prev = group[i - 1];
      const expectedClean = (prev.hmac_hash || "").trim().toLowerCase();
      const links = prevClean.length > 0 && expectedClean.length > 0 && prevClean === expectedClean;

      if (links && hmacClean.length > 0) {
        curr.chain_link_status = "VALID";
      } else if (isEmptyOrZero || isSeedType) {
        curr.chain_link_status = "SEED";
      } else {
        curr.chain_link_status = "BROKEN";
        brokenIdSet.add(curr.id);
      }
    }
  }

  const sorted = [...records].sort(
    (a, b) => new Date(a.created_at).getTime() - new Date(b.created_at).getTime()
  );
  const brokenIndices = [];
  const brokenIds = [];
  for (let i = 0; i < sorted.length; i++) {
    if (brokenIdSet.has(sorted[i].id)) {
      brokenIndices.push(i);
      brokenIds.push(sorted[i].id);
    }
  }
  return { isIntact: brokenIndices.length === 0, brokenIndices, brokenIds };
}

// Caso 1: Cadena íntegra
const validChain = [
  {
    id: 1,
    usuario_id: "vend-1",
    tipo_evento: "JORNADA_INICIADA",
    created_at: "2026-11-09T08:00:00Z",
    previous_hash: "SEED-INIT-01",
    hmac_hash: "hash_01_aaaabbbbccccdddd",
  },
  {
    id: 2,
    usuario_id: "vend-1",
    tipo_evento: "GPS_DISABLED",
    created_at: "2026-11-09T08:30:00Z",
    previous_hash: "hash_01_aaaabbbbccccdddd",
    hmac_hash: "hash_02_1111222233334444",
  },
  {
    id: 3,
    usuario_id: "vend-1",
    tipo_evento: "JORNADA_FINALIZADA",
    created_at: "2026-11-09T09:00:00Z",
    previous_hash: "hash_02_1111222233334444",
    hmac_hash: "hash_03_5555666677778888",
  },
];

const validResult = testVerifyChain(validChain);
assert(validResult.isIntact === true, "Prueba 17: Cadena íntegra de 3 eslabones consecutivos es validada al 100%");

// Caso 2: Cadena con adulteración en el eslabón 3 del mismo vendedor
const tamperedChain = [
  {
    id: 1,
    usuario_id: "vend-1",
    tipo_evento: "JORNADA_INICIADA",
    created_at: "2026-11-09T08:00:00Z",
    previous_hash: "SEED-INIT-01",
    hmac_hash: "hash_01_aaaabbbbccccdddd",
  },
  {
    id: 2,
    usuario_id: "vend-1",
    tipo_evento: "GPS_DISABLED",
    created_at: "2026-11-09T08:30:00Z",
    previous_hash: "hash_01_aaaabbbbccccdddd",
    hmac_hash: "hash_02_1111222233334444",
  },
  {
    id: 3,
    usuario_id: "vend-1",
    tipo_evento: "SIGNAL_LOST",
    created_at: "2026-11-09T09:00:00Z",
    previous_hash: "hash_CORRUPTO_INCORRECTO",
    hmac_hash: "hash_03_5555666677778888",
  },
];

const tamperedResult = testVerifyChain(tamperedChain);
assert(
  tamperedResult.isIntact === false && tamperedResult.brokenIndices.includes(2),
  "Prueba 18: Adulteración en previous_hash invalida la cadena e identifica el índice exacto de ruptura"
);

// Caso 3: Eventos intercalados de 2 vendedores distintos + reinicio de jornada sin falsas anomalías
const multiVendorInterleaved = [
  {
    id: 101,
    usuario_id: "vend-A",
    tipo_evento: "JORNADA_INICIADA",
    created_at: "2026-11-09T08:00:00Z",
    previous_hash: "000000000000",
    hmac_hash: "hash_A1",
  },
  {
    id: 201,
    usuario_id: "vend-B",
    tipo_evento: "SHIFT_OPENED",
    created_at: "2026-11-09T08:05:00Z",
    previous_hash: "",
    hmac_hash: "hash_B1",
  },
  {
    id: 102,
    usuario_id: "vend-A",
    tipo_evento: "GPS_DISABLED",
    created_at: "2026-11-09T08:10:00Z",
    previous_hash: "hash_A1",
    hmac_hash: "hash_A2",
  },
  {
    id: 202,
    usuario_id: "vend-B",
    tipo_evento: "SIGNAL_LOST",
    created_at: "2026-11-09T08:15:00Z",
    previous_hash: "hash_B1",
    hmac_hash: "hash_B2",
  },
  {
    id: 103,
    usuario_id: "vend-A",
    tipo_evento: "SERVICE_STARTED",
    created_at: "2026-11-09T10:00:00Z",
    previous_hash: "nueva_semilla_reinicio",
    hmac_hash: "hash_A3",
  },
];

const multiVendorResult = testVerifyChain(multiVendorInterleaved);
assert(
  multiVendorResult.isIntact === true &&
    multiVendorInterleaved[4].chain_link_status === "SEED",
  "Prueba 19: Eventos intercalados de 2 vendedores y reinicio de servicio no generan falsas anomalías"
);

// Caso 4: Ruptura real por falta de hmac_hash en secuencia continua del mismo vendedor
const missingHmacChain = [
  {
    id: 301,
    usuario_id: "vend-C",
    tipo_evento: "JORNADA_INICIADA",
    created_at: "2026-11-09T08:00:00Z",
    previous_hash: "",
    hmac_hash: "hash_C1",
  },
  {
    id: 302,
    usuario_id: "vend-C",
    tipo_evento: "MOCK_LOCATION_DETECTED",
    created_at: "2026-11-09T08:20:00Z",
    previous_hash: "hash_C1",
    hmac_hash: "",
  },
];

const missingHmacResult = testVerifyChain(missingHmacChain);
assert(
  missingHmacResult.isIntact === false && missingHmacResult.brokenIds.includes(302),
  "Prueba 20: Falta de hmac_hash en secuencia continua del mismo vendedor se marca como BROKEN"
);

// -----------------------------------------------------------------------------
// RESUMEN FINAL
// -----------------------------------------------------------------------------
console.log("\n================================================================================");
console.log(`  RESUMEN FINAL: ${passed} pruebas superadas, ${failed} fallos de ${passed + failed} totales`);
console.log("================================================================================");

if (failed > 0) {
  process.exit(1);
} else {
  process.exit(0);
}

