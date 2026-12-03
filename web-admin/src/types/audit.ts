/**
 * ROUTRACK — Modelo de Dominio y Tipos de Auditoría e Inmutabilidad (TASK-021)
 * Archivo: web-admin/src/types/audit.ts
 *
 * Define los contratos TypeScript estrictos para la bitácora inmutable de eventos
 * del sistema, severidades semánticas, cálculo de continuidad de custodia HMAC-SHA256
 * y métricas forenses según docs/SECURITY.md § 6 y docs/DESIGN.md § 2.
 */

export type AuditSeverity = "INFO" | "WARNING" | "CRITICAL";

export type AuditEventType =
  | "GPS_DISABLED"
  | "SIGNAL_LOST"
  | "MOCK_LOCATION_DETECTED"
  | "TIME_ANOMALY_DETECTED"
  | "SHIFT_OPENED"
  | "SHIFT_CLOSED"
  | "JORNADA_INICIADA"
  | "JORNADA_FINALIZADA"
  | "SERVICE_STARTED"
  | "SERVICE_STOPPED"
  | "SYNC_BATCH_REJECTED"
  | "HMAC_CHAIN_TAMPERED"
  | string;

export interface AuditLogLocation {
  lat: number;
  lng: number;
}

export interface AuditLogRecord {
  id: string | number;
  organizacion_id: string;
  usuario_id: string | null;
  vendedor_nombre?: string;
  vendedor_email?: string;
  tipo_evento: AuditEventType;
  severidad: AuditSeverity;
  metadatos: Record<string, unknown>;
  ubicacion?: AuditLogLocation | null;
  hmac_hash: string;
  previous_hash: string;
  created_at: string;
  chain_link_status?: "VALID" | "BROKEN" | "SEED";
}

export interface AuditFilters {
  vendedorId: string;
  tipoEvento: string;
  severidad: string;
  fecha: string;
  busqueda: string;
}

export interface AuditIntegritySummary {
  totalEventos: number;
  eventosInfo: number;
  eventosWarning: number;
  eventosCritical: number;
  isChainIntact: boolean;
  discontinuitiesCount: number;
  brokenIndices: number[];
  brokenRecordIds: (string | number)[];
  lastVerifiedHash: string;
}

/**
 * Trunca una cadena de hash HMAC de 64 caracteres para visualización legible en tablas.
 */
export function truncateHash(hash: string, head = 8, tail = 6): string {
  if (!hash || hash.length <= head + tail) return hash || "—";
  return `${hash.slice(0, head)}…${hash.slice(-tail)}`;
}

/**
 * Mapeo oficial de severidades a clases Tailwind y etiquetas legibles en español.
 */
export function formatSeverityBadge(severity: AuditSeverity): {
  label: string;
  badgeClass: string;
  dotClass: string;
  borderClass: string;
} {
  switch (severity) {
    case "CRITICAL":
      return {
        label: "Crítico",
        badgeClass: "bg-red-50 text-red-700 border-red-200",
        dotClass: "bg-red-600 shrink-0",
        borderClass: "border-l-4 border-red-600",
      };
    case "WARNING":
      return {
        label: "Advertencia",
        badgeClass: "bg-amber-100/80 text-amber-900 border-amber-300",
        dotClass: "bg-amber-600 shrink-0",
        borderClass: "border-l-4 border-amber-500",
      };
    case "INFO":
    default:
      return {
        label: "Informativo",
        badgeClass: "bg-blue-50 text-blue-700 border-blue-200",
        dotClass: "bg-blue-600 shrink-0",
        borderClass: "border-l-4 border-blue-600",
      };
  }
}

export interface EventTypeLabelConfig {
  label: string;
  description: string;
  badgeClass: string;
}

export const EVENT_TYPE_LABELS: Record<string, EventTypeLabelConfig> = {
  MOCK_LOCATION_DETECTED: {
    label: "Fake GPS Detectado",
    description:
      "Se detectó una aplicación de ubicación simulada o falsa en el dispositivo",
    badgeClass: "bg-red-100 text-red-800 border-red-300",
  },
  GPS_DISABLED: {
    label: "Sensor GPS Apagado",
    description: "El asesor desactivó la ubicación GPS en su teléfono",
    badgeClass: "bg-amber-100 text-amber-800 border-amber-300",
  },
  GPS_ENABLED: {
    label: "GPS Activado",
    description: "El asesor volvió a activar la ubicación GPS en su teléfono",
    badgeClass: "bg-emerald-100 text-emerald-800 border-emerald-300",
  },
  SIGNAL_LOST: {
    label: "Pérdida de Señal",
    description:
      "Interrupción temporal de cobertura móvil o señal satelital GPS",
    badgeClass: "bg-amber-100 text-amber-800 border-amber-300",
  },
  TIME_ANOMALY_DETECTED: {
    label: "Anomalía de Reloj",
    description:
      "La hora del teléfono presenta una diferencia superior a 60 segundos respecto a la hora oficial",
    badgeClass: "bg-purple-100 text-purple-800 border-purple-300",
  },
  SHIFT_OPENED: {
    label: "Turno Iniciado",
    description: "Inicio de jornada laboral registrado correctamente",
    badgeClass: "bg-emerald-100 text-emerald-800 border-emerald-300",
  },
  SHIFT_CLOSED: {
    label: "Turno Finalizado",
    description: "Cierre de jornada laboral registrado correctamente",
    badgeClass: "bg-slate-100 text-slate-800 border-slate-300",
  },
  JORNADA_INICIADA: {
    label: "Jornada Iniciada",
    description: "El asesor inició su jornada laboral en campo",
    badgeClass: "bg-emerald-100 text-emerald-800 border-emerald-300",
  },
  JORNADA_FINALIZADA: {
    label: "Jornada Finalizada",
    description: "El asesor finalizó su jornada laboral en campo",
    badgeClass: "bg-slate-100 text-slate-800 border-slate-300",
  },
  SERVICE_STARTED: {
    label: "Monitoreo Activado",
    description:
      "El seguimiento de ruta en segundo plano se activó correctamente",
    badgeClass: "bg-blue-100 text-blue-800 border-blue-300",
  },
  SERVICE_STOPPED: {
    label: "Monitoreo Detenido",
    description: "El seguimiento de ruta en segundo plano se detuvo",
    badgeClass: "bg-amber-100 text-amber-800 border-amber-300",
  },
  GPS_AVAILABLE: {
    label: "GPS Disponible",
    description: "La señal GPS volvió a estar disponible en el dispositivo",
    badgeClass: "bg-emerald-100 text-emerald-800 border-emerald-300",
  },
  GPS_UNAVAILABLE: {
    label: "GPS No Disponible",
    description: "El dispositivo perdió temporalmente la señal satelital GPS",
    badgeClass: "bg-amber-100 text-amber-800 border-amber-300",
  },
  LOCATION_RESTORED: {
    label: "Ubicación Restablecida",
    description: "El servicio de localización volvió a operar con normalidad",
    badgeClass: "bg-emerald-100 text-emerald-800 border-emerald-300",
  },
  VISIT_CHECK_IN: {
    label: "Inicio de Visita",
    description: "El asesor registró su llegada en el punto del cliente",
    badgeClass: "bg-blue-100 text-blue-800 border-blue-300",
  },
  VISIT_CHECK_OUT: {
    label: "Cierre de Visita",
    description: "El asesor finalizó la visita comercial con el cliente",
    badgeClass: "bg-emerald-100 text-emerald-800 border-emerald-300",
  },
  VISIT_CANCELLED: {
    label: "Visita Descartada",
    description: "El asesor descartó la visita en curso antes de finalizarla",
    badgeClass: "bg-slate-100 text-slate-700 border-slate-200",
  },
  PERMISSION_GRANTED: {
    label: "Permiso Concedido",
    description: "Se habilitó un permiso requerido en el dispositivo",
    badgeClass: "bg-emerald-100 text-emerald-800 border-emerald-300",
  },
  PERMISSION_DENIED: {
    label: "Permiso Denegado",
    description: "Falta habilitar un permiso requerido en el teléfono del asesor",
    badgeClass: "bg-red-100 text-red-800 border-red-300",
  },
  BATTERY_LOW: {
    label: "Batería Baja",
    description: "El dispositivo reportó un nivel crítico de batería",
    badgeClass: "bg-amber-100 text-amber-800 border-amber-300",
  },
  SYNC_COMPLETED: {
    label: "Sincronización Exitosa",
    description: "Los registros pendientes se enviaron correctamente",
    badgeClass: "bg-emerald-100 text-emerald-800 border-emerald-300",
  },
  SYNC_FAILED: {
    label: "Error de Sincronización",
    description: "No fue posible completar el envío de datos al servidor",
    badgeClass: "bg-red-100 text-red-800 border-red-300",
  },
  SYNC_BATCH_REJECTED: {
    label: "Sincronización Rechazada",
    description:
      "Algunos datos enviados no cumplieron con las validaciones de fecha o formato",
    badgeClass: "bg-red-100 text-red-800 border-red-300",
  },
  HMAC_CHAIN_TAMPERED: {
    label: "Inconsistencia de Registro",
    description:
      "Se detectó una alteración o discontinuidad en la secuencia protegida de eventos",
    badgeClass: "bg-red-100 text-red-800 border-red-300",
  },
  SYSTEM_EVENT: {
    label: "Evento del Sistema",
    description: "Actividad general registrada por la plataforma",
    badgeClass: "bg-slate-100 text-slate-700 border-slate-200",
  },
};

/**
 * Traduce y contextualiza los tipos de evento del sistema a español claro para el usuario final.
 */
export function formatEventTypeLabel(eventType: string): EventTypeLabelConfig {
  const normalized = (eventType || "").trim().toUpperCase();
  if (normalized in EVENT_TYPE_LABELS) {
    return EVENT_TYPE_LABELS[normalized];
  }
  const readable = normalized
    .toLowerCase()
    .replace(/_/g, " ")
    .replace(/\b\w/g, (char) => char.toUpperCase());
  return {
    label: readable || "Evento Operativo",
    description: "Evento operativo registrado en la bitácora",
    badgeClass: "bg-slate-100 text-slate-700 border-slate-200",
  };
}

export interface HumanMetadataItem {
  key: string;
  label: string;
  value: string;
}

const IGNORED_METADATA_KEYS = new Set([
  "jornadaid",
  "jornada_id",
  "shiftid",
  "shift_id",
  "usuarioid",
  "usuario_id",
  "vendedorid",
  "vendedor_id",
  "organizacionid",
  "organizacion_id",
  "hmac",
  "hmachash",
  "hmac_hash",
  "previoushash",
  "previous_hash",
  "hash",
  "id",
]);

const METADATA_KEY_LABELS: Record<string, string> = {
  horainicio: "Hora de inicio",
  hora_inicio: "Hora de inicio",
  starttime: "Hora de inicio",
  start_time: "Hora de inicio",
  fechainicio: "Fecha de inicio",
  fecha_inicio: "Fecha de inicio",
  horafin: "Hora de cierre",
  hora_fin: "Hora de cierre",
  endtime: "Hora de cierre",
  end_time: "Hora de cierre",
  fechafin: "Fecha de cierre",
  fecha_fin: "Fecha de cierre",
  totalpuntos: "Puntos registrados",
  total_puntos: "Puntos registrados",
  pointscount: "Puntos registrados",
  points_count: "Puntos registrados",
  puntos: "Puntos registrados",
  distanciakm: "Distancia recorrida",
  distancia_km: "Distancia recorrida",
  distanciatotalkm: "Distancia recorrida",
  distancia_total_km: "Distancia recorrida",
  motivo: "Motivo",
  reason: "Motivo",
  causa: "Motivo",
  cause: "Motivo",
  detalle: "Detalle",
  detail: "Detalle",
  mensaje: "Detalle",
  message: "Detalle",
  observaciones: "Observaciones",
  observacion: "Observación",
  ismock: "Ubicación simulada",
  is_mock: "Ubicación simulada",
  mockdetected: "Ubicación simulada",
  mock_detected: "Ubicación simulada",
  essimulado: "Ubicación simulada",
  es_simulado: "Ubicación simulada",
  precision: "Precisión GPS",
  accuracy: "Precisión GPS",
  gps_accuracy: "Precisión GPS",
  gpsaccuracy: "Precisión GPS",
  bateria: "Nivel de batería",
  battery: "Nivel de batería",
  batterylevel: "Nivel de batería",
  battery_level: "Nivel de batería",
  nivelbateria: "Nivel de batería",
  nivel_bateria: "Nivel de batería",
  clock_skew_seconds: "Desfase de reloj",
  clockskewseconds: "Desfase de reloj",
  desfasesegundos: "Desfase de reloj",
  desfase_segundos: "Desfase de reloj",
  velocidad: "Velocidad",
  speed: "Velocidad",
  velocidad_ms: "Velocidad",
  proveedor: "Fuente de ubicación",
  provider: "Fuente de ubicación",
  fuente: "Fuente de ubicación",
  source: "Fuente de ubicación",
  estado: "Estado",
  status: "Estado",
  app: "Aplicación",
  aplicacion: "Aplicación",
  nombre_aplicacion: "Aplicación",
  nombreaplicacion: "Aplicación",
  packagename: "Aplicación",
  paquete_aplicacion: "Aplicación",
  version: "Versión",
  appversion: "Versión de la app",
  app_version: "Versión de la app",
  cliente: "Cliente",
  clientenombre: "Cliente",
  cliente_nombre: "Cliente",
  timestamp: "Hora registrada",
  fecha: "Fecha",
  registrado_en: "Fecha de registro",
  registradoen: "Fecha de registro",
  latitud: "Latitud",
  lat: "Latitud",
  latitude: "Latitud",
  longitud: "Longitud",
  lng: "Longitud",
  lon: "Longitud",
  longitude: "Longitud",
};

/**
 * Traduce una clave técnica de metadatos a una etiqueta en español comprensible.
 */
export function translateMetadataKey(rawKey: string): string {
  const normalized = rawKey.trim().toLowerCase();
  if (normalized in METADATA_KEY_LABELS) {
    return METADATA_KEY_LABELS[normalized];
  }
  const spaced = rawKey
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .replace(/[_-]+/g, " ")
    .trim();
  if (!spaced) return "Detalle";
  return spaced.charAt(0).toUpperCase() + spaced.slice(1).toLowerCase();
}

const METADATA_VALUE_TRANSLATIONS: Record<string, string> = {
  "gps available": "GPS disponible",
  gps_available: "GPS disponible",
  "gps unavailable": "GPS no disponible",
  gps_unavailable: "GPS no disponible",
  "gps disabled": "GPS apagado",
  gps_disabled: "GPS apagado",
  "gps enabled": "GPS activado",
  gps_enabled: "GPS activado",
  "location available": "Ubicación disponible",
  location_available: "Ubicación disponible",
  "location unavailable": "Ubicación no disponible",
  location_unavailable: "Ubicación no disponible",
  "signal lost": "Pérdida de señal",
  signal_lost: "Pérdida de señal",
  "network unavailable": "Sin conexión a internet",
  network_unavailable: "Sin conexión a internet",
  verified: "Verificada",
  out_of_range: "Fuera de rango",
  "out of range": "Fuera de rango",
  cancelled: "Cancelada",
  canceled: "Cancelada",
  pending: "Pendiente",
  synced: "Sincronizado",
  open: "Activa",
  closed: "Finalizada",
  aborted: "Cancelada",
  enabled: "Activado",
  disabled: "Desactivado",
  active: "Activo",
  inactive: "Inactivo",
  granted: "Concedido",
  denied: "Denegado",
  walking: "Caminando",
  on_foot: "A pie",
  in_vehicle: "En vehículo",
  driving: "En vehículo",
  still: "Detenido",
  stationary: "Detenido",
  tilting: "En movimiento",
  unknown: "Desconocido",
  ok: "Correcto",
  success: "Correcto",
  error: "Error",
  failed: "Fallido",
  true: "Sí",
  false: "No",
  mock_location: "Ubicación simulada",
  "mock location": "Ubicación simulada",
  foreground: "Primer plano",
  background: "Segundo plano",
  fused: "GPS combinado",
  gps: "GPS satelital",
  network: "Red móvil / Wi-Fi",
};

function translateMetadataTextValue(rawText: string): string {
  const trimmed = rawText.trim();
  const normalizedSpace = trimmed.toLowerCase().replace(/\s+/g, " ");
  if (normalizedSpace in METADATA_VALUE_TRANSLATIONS) {
    return METADATA_VALUE_TRANSLATIONS[normalizedSpace];
  }
  const normalizedSnake = normalizedSpace.replace(/\s+/g, "_");
  if (normalizedSnake in METADATA_VALUE_TRANSLATIONS) {
    return METADATA_VALUE_TRANSLATIONS[normalizedSnake];
  }
  return trimmed;
}

function formatReadableTimeOnly(isoOrTime: string): string | null {
  if (/^\d{1,2}:\d{2}(:\d{2})?$/.test(isoOrTime.trim())) {
    return isoOrTime.trim().slice(0, 5);
  }
  const parsed = new Date(isoOrTime);
  if (Number.isNaN(parsed.getTime())) return null;
  return new Intl.DateTimeFormat("es-EC", {
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(parsed);
}

function formatMetadataValue(
  rawKey: string,
  rawVal: unknown,
  compact = false
): string | null {
  if (rawVal === null || rawVal === undefined) return null;
  const key = rawKey.trim().toLowerCase();

  if (typeof rawVal === "boolean") {
    return rawVal ? "Sí" : "No";
  }

  if (typeof rawVal === "number") {
    if (!Number.isFinite(rawVal)) return null;
    if (
      key === "precision" ||
      key === "accuracy" ||
      key === "gps_accuracy" ||
      key === "gpsaccuracy"
    ) {
      return `${Math.round(rawVal)} m`;
    }
    if (
      key === "bateria" ||
      key === "battery" ||
      key === "batterylevel" ||
      key === "battery_level" ||
      key === "nivelbateria" ||
      key === "nivel_bateria"
    ) {
      return `${Math.round(rawVal)}%`;
    }
    if (
      key === "clock_skew_seconds" ||
      key === "clockskewseconds" ||
      key === "desfasesegundos" ||
      key === "desfase_segundos"
    ) {
      return `${Math.round(rawVal)} s`;
    }
    if (
      key === "distanciakm" ||
      key === "distancia_km" ||
      key === "distanciatotalkm" ||
      key === "distancia_total_km"
    ) {
      return `${rawVal.toFixed(2)} km`;
    }
    if (key === "velocidad_ms") {
      return `${(rawVal * 3.6).toFixed(1)} km/h`;
    }
    if (
      (key.includes("hora") ||
        key.includes("time") ||
        key.includes("fecha") ||
        key === "timestamp" ||
        key === "registrado_en" ||
        key === "registradoen") &&
      rawVal > 1_000_000_000
    ) {
      const ms = rawVal < 10_000_000_000 ? rawVal * 1000 : rawVal;
      const iso = new Date(ms).toISOString();
      return compact
        ? formatReadableTimeOnly(iso) || formatAuditTimestamp(iso)
        : formatAuditTimestamp(iso);
    }
    return String(rawVal);
  }

  if (typeof rawVal === "string") {
    const trimmed = rawVal.trim();
    if (!trimmed) return null;

    if (
      key === "estado" ||
      key === "status"
    ) {
      return translateMetadataTextValue(trimmed);
    }

    if (
      key.includes("hora") ||
      key.includes("time") ||
      key.includes("fecha") ||
      key === "timestamp" ||
      key === "registrado_en" ||
      key === "registradoen"
    ) {
      if (compact) {
        const shortTime = formatReadableTimeOnly(trimmed);
        if (shortTime) return shortTime;
      }
      if (/^\d{4}-\d{2}-\d{2}T/.test(trimmed)) {
        return formatAuditTimestamp(trimmed);
      }
    }

    return translateMetadataTextValue(trimmed);
  }

  if (Array.isArray(rawVal)) {
    if (rawVal.length === 0) return null;
    const primitives = rawVal
      .filter(
        (v) =>
          typeof v === "string" ||
          typeof v === "number" ||
          typeof v === "boolean"
      )
      .map((v) => (typeof v === "boolean" ? (v ? "Sí" : "No") : String(v)));
    if (primitives.length > 0) return primitives.join(", ");
    return `${rawVal.length} elementos`;
  }

  return null;
}

/**
 * Convierte el objeto de metadatos de un evento en una lista legible de etiquetas y valores en español.
 */
export function formatMetadataForHuman(
  metadatos: Record<string, unknown> | null | undefined,
  compact = false
): HumanMetadataItem[] {
  if (!metadatos || typeof metadatos !== "object") return [];

  const entries = Object.entries(metadatos);
  const items: HumanMetadataItem[] = [];

  const latEntry = entries.find(([k]) =>
    ["latitud", "lat", "latitude"].includes(k.trim().toLowerCase())
  );
  const lngEntry = entries.find(([k]) =>
    ["longitud", "lng", "lon", "longitude"].includes(k.trim().toLowerCase())
  );

  const latNum = latEntry ? Number(latEntry[1]) : Number.NaN;
  const lngNum = lngEntry ? Number(lngEntry[1]) : Number.NaN;
  const hasCombinedCoords =
    Number.isFinite(latNum) && Number.isFinite(lngNum);

  if (hasCombinedCoords) {
    items.push({
      key: "ubicacion",
      label: "Ubicación",
      value: `${latNum.toFixed(5)}, ${lngNum.toFixed(5)}`,
    });
  }

  for (const [rawKey, rawVal] of entries) {
    const normalized = rawKey.trim().toLowerCase();
    if (IGNORED_METADATA_KEYS.has(normalized)) continue;
    if (
      hasCombinedCoords &&
      [
        "latitud",
        "lat",
        "latitude",
        "longitud",
        "lng",
        "lon",
        "longitude",
      ].includes(normalized)
    ) {
      continue;
    }

    const formattedVal = formatMetadataValue(rawKey, rawVal, compact);
    if (!formattedVal) continue;

    items.push({
      key: rawKey,
      label: translateMetadataKey(rawKey),
      value: formattedVal,
    });
  }

  return items;
}

/**
 * Genera un resumen breve en lenguaje natural para celdas de tabla.
 */
export function formatMetadataSummary(
  metadatos: Record<string, unknown> | null | undefined
): string {
  if (!metadatos || typeof metadatos !== "object") {
    return "Sin detalles adicionales";
  }

  const isMockFlag =
    metadatos.is_mock === true ||
    metadatos.isMock === true ||
    metadatos.mockDetected === true ||
    metadatos.mock_detected === true ||
    metadatos.es_simulado === true ||
    metadatos.esSimulado === true;

  if (isMockFlag) {
    return "Ubicación simulada detectada";
  }

  const items = formatMetadataForHuman(metadatos, true);
  if (items.length === 0) {
    return "Sin detalles adicionales";
  }

  const parts = items.slice(0, 2).map((item) => {
    const lowerKey = item.key.trim().toLowerCase();
    if (
      lowerKey === "totalpuntos" ||
      lowerKey === "total_puntos" ||
      lowerKey === "pointscount" ||
      lowerKey === "points_count" ||
      lowerKey === "puntos"
    ) {
      return `${item.value} puntos registrados`;
    }
    if (
      lowerKey === "horafin" ||
      lowerKey === "hora_fin" ||
      lowerKey === "horainicio" ||
      lowerKey === "hora_inicio" ||
      lowerKey === "motivo" ||
      lowerKey === "reason"
    ) {
      return item.value;
    }
    return `${item.label}: ${item.value}`;
  });

  return parts.join(" · ");
}

/**
 * Formatea fechas ISO a formato local comprensible (ej. "09 Nov 2026, 14:32:05").
 */
export function formatAuditTimestamp(isoDate: string): string {
  try {
    const date = new Date(isoDate);
    if (isNaN(date.getTime())) return isoDate;
    return new Intl.DateTimeFormat("es-EC", {
      day: "2-digit",
      month: "short",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hour12: false,
    }).format(date);
  } catch {
    return isoDate;
  }
}

/**
 * Formatea fechas ISO a formato local compacto sin año redundante (ej. "09 nov, 14:32").
 */
export function formatCompactAuditTimestamp(isoDate: string): string {
  try {
    const date = new Date(isoDate);
    if (isNaN(date.getTime())) return isoDate;
    return new Intl.DateTimeFormat("es-EC", {
      day: "2-digit",
      month: "short",
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    }).format(date);
  } catch {
    return isoDate;
  }
}

const CHAIN_SEED_EVENT_TYPES = new Set([
  "JORNADA_INICIADA",
  "SHIFT_OPENED",
  "SERVICE_STARTED",
]);

/**
 * Validador de continuidad de la cadena criptográfica HMAC (Hash Chaining) por asesor.
 *
 * Agrupa los eventos por `usuario_id` ("SYSTEM" si es null) y los ordena cronológicamente
 * dentro de cada grupo para evitar falsas anomalías cuando se intercalan eventos de
 * múltiples asesores o nuevas jornadas/servicios.
 */
export function verifyChainContinuity(records: AuditLogRecord[]): AuditIntegritySummary {
  if (!records || records.length === 0) {
    return {
      totalEventos: 0,
      eventosInfo: 0,
      eventosWarning: 0,
      eventosCritical: 0,
      isChainIntact: true,
      discontinuitiesCount: 0,
      brokenIndices: [],
      brokenRecordIds: [],
      lastVerifiedHash: "—",
    };
  }

  let infoCount = 0;
  let warnCount = 0;
  let critCount = 0;

  // Agrupar por usuario_id ("SYSTEM" si usuario_id es null)
  const groupedByUser = new Map<string, AuditLogRecord[]>();
  for (const rec of records) {
    if (rec.severidad === "CRITICAL") critCount++;
    else if (rec.severidad === "WARNING") warnCount++;
    else infoCount++;

    const groupKey = rec.usuario_id ? String(rec.usuario_id) : "SYSTEM";
    const bucket = groupedByUser.get(groupKey);
    if (bucket) {
      bucket.push(rec);
    } else {
      groupedByUser.set(groupKey, [rec]);
    }
  }

  const brokenIdSet = new Set<string | number>();

  for (const group of Array.from(groupedByUser.values())) {
    group.sort(
      (a: AuditLogRecord, b: AuditLogRecord) =>
        new Date(a.created_at).getTime() - new Date(b.created_at).getTime()
    );

    for (let i = 0; i < group.length; i++) {
      const current = group[i];
      const hmacClean = (current.hmac_hash || "").trim().toLowerCase();
      const prevClean = (current.previous_hash || "").trim().toLowerCase();
      const isEmptyOrZeroPrev = prevClean.length === 0 || /^0+$/.test(prevClean);
      const isSeedEventType = CHAIN_SEED_EVENT_TYPES.has(
        (current.tipo_evento || "").trim().toUpperCase()
      );

      if (i === 0) {
        current.chain_link_status = "SEED";
        continue;
      }

      const previous = group[i - 1];
      const expectedClean = (previous.hmac_hash || "").trim().toLowerCase();
      const linksWithPrevious =
        prevClean.length > 0 &&
        expectedClean.length > 0 &&
        prevClean === expectedClean;

      if (linksWithPrevious && hmacClean.length > 0) {
        current.chain_link_status = "VALID";
      } else if (isEmptyOrZeroPrev || isSeedEventType) {
        current.chain_link_status = "SEED";
      } else {
        current.chain_link_status = "BROKEN";
        brokenIdSet.add(current.id);
      }
    }
  }

  // Ordenar cronológicamente global para índices consistentes y último hash verificado
  const chronological = [...records].sort(
    (a, b) => new Date(a.created_at).getTime() - new Date(b.created_at).getTime()
  );

  const brokenIndices: number[] = [];
  const brokenRecordIds: (string | number)[] = [];
  for (let i = 0; i < chronological.length; i++) {
    if (brokenIdSet.has(chronological[i].id)) {
      brokenIndices.push(i);
      brokenRecordIds.push(chronological[i].id);
    }
  }

  const isIntact = brokenIndices.length === 0;
  const lastRecord = chronological[chronological.length - 1];

  return {
    totalEventos: chronological.length,
    eventosInfo: infoCount,
    eventosWarning: warnCount,
    eventosCritical: critCount,
    isChainIntact: isIntact,
    discontinuitiesCount: brokenIndices.length,
    brokenIndices,
    brokenRecordIds,
    lastVerifiedHash: lastRecord ? lastRecord.hmac_hash : "—",
  };
}

