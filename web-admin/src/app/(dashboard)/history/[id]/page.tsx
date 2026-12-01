"use client";

import React, { useState, useEffect, useCallback, useMemo } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import {
  ArrowLeft,
  Calendar,
  Clock,
  User,
  ShieldCheck,
  ShieldAlert,
  MapPin,
  CheckCircle2,
  XCircle,
  AlertTriangle,
  MessageSquare,
  Route,
  RefreshCw,
  Battery,
  DollarSign,
  Link as LinkIcon,
  Unlink,
} from "lucide-react";
import { TextInteractionsTable } from "@/components/audit/TextInteractionsTable";
import {
  TextInteractionRecord,
  calculateTextInteractionSummary,
} from "@/types/text-interactions";
import {
  AuditLogRecord,
  AuditSeverity,
  verifyChainContinuity,
  truncateHash,
  formatAuditTimestamp,
} from "@/types/audit";
import { createClient as createSupabaseClient } from "@/lib/supabase/client";
import { parsePostgisPoint, haversineDistance, LatLngPair } from "@/lib/geo/spatial";

interface ShiftRecord {
  id: string;
  organizacion_id: string;
  vendedor_id: string;
  fecha_inicio: string;
  fecha_fin: string | null;
  estado: string;
  distancia_total_km: number | string | null;
  bateria_inicio: number | null;
  bateria_fin: number | null;
  ubicacion_inicio: unknown;
  ubicacion_fin: unknown;
}

interface SellerProfile {
  id: string;
  nombre_completo: string;
  email: string;
  telefono: string | null;
}

interface GpsPointItem {
  id: string;
  lat: number | null;
  lng: number | null;
  registrado_en: string;
  velocidad_ms: number | null;
  nivel_bateria: number | null;
  es_simulado: boolean;
  previous_hash: string;
  hmac_hash: string;
}

interface RawGpsRow {
  id: string;
  ubicacion: unknown;
  registrado_en: string;
  velocidad_ms: number | null;
  nivel_bateria: number | null;
  es_simulado: boolean | null;
  previous_hash: string;
  hmac_hash: string;
}

function extractClienteDetails(rawClientes: unknown): {
  nombre: string;
  direccion: string;
} {
  const obj = Array.isArray(rawClientes) ? rawClientes[0] : rawClientes;
  if (typeof obj === "object" && obj !== null) {
    const rec = obj as { nombre?: unknown; direccion?: unknown };
    return {
      nombre:
        typeof rec.nombre === "string" && rec.nombre
          ? rec.nombre
          : "Cliente comercial",
      direccion:
        typeof rec.direccion === "string" && rec.direccion
          ? rec.direccion
          : "Dirección no registrada",
    };
  }
  return {
    nombre: "Cliente comercial",
    direccion: "Dirección no registrada",
  };
}

interface ShiftVisitItem {
  id: string;
  cliente_id: string;
  cliente_nombre: string;
  cliente_direccion: string;
  hora_check_in: string;
  hora_check_out: string | null;
  distancia_cliente_metros: number;
  estado: string;
  observaciones: string | null;
  monto_pactado_usd: number;
  hmac_hash: string;
}

interface RawTextRow {
  id: string;
  organizacion_id: string;
  jornada_id: string;
  vendedor_id: string;
  paquete_aplicacion: string;
  nombre_aplicacion: string | null;
  texto_capturado: string;
  registrado_en: string;
  previous_hash: string;
  hmac_hash: string;
  creado_en?: string;
}

interface RawAuditRow {
  id: string | number;
  organizacion_id: string;
  usuario_id: string | null;
  tipo_evento: string;
  severidad: string;
  metadatos: Record<string, unknown> | null;
  ubicacion: unknown;
  hmac_hash: string;
  previous_hash: string;
  created_at: string;
}

function formatDuration(startIso: string, endIso: string | null): string {
  if (!endIso) return "En curso";
  const start = new Date(startIso).getTime();
  const end = new Date(endIso).getTime();
  if (!Number.isFinite(start) || !Number.isFinite(end) || end < start) return "—";
  const totalMinutes = Math.floor((end - start) / 60000);
  const h = Math.floor(totalMinutes / 60);
  const m = totalMinutes % 60;
  return `${h}h ${m}m`;
}

function formatTime(iso: string | null, fallback = "—"): string {
  if (!iso) return fallback;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return fallback;
  return d.toLocaleTimeString("es-EC", {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  });
}

function formatLongDate(iso: string | null): string {
  if (!iso) return "Fecha no disponible";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return new Intl.DateTimeFormat("es-EC", {
    day: "numeric",
    month: "long",
    year: "numeric",
  }).format(d);
}

function extractAmountUsd(rawPayload: unknown): number {
  if (!rawPayload) return 0;
  let parsed: unknown = rawPayload;
  if (typeof rawPayload === "string") {
    try {
      parsed = JSON.parse(rawPayload);
    } catch {
      return 0;
    }
  }
  if (typeof parsed === "object" && parsed !== null && !Array.isArray(parsed)) {
    const obj = parsed as Record<string, unknown>;
    if (obj.total_amount !== undefined && obj.total_amount !== null) {
      const val = Number(obj.total_amount);
      if (Number.isFinite(val)) return val;
    }
    if (obj.monto_total !== undefined && obj.monto_total !== null) {
      const val = Number(obj.monto_total);
      if (Number.isFinite(val)) return val;
    }
    if (Array.isArray(obj.agreements)) {
      return obj.agreements.reduce<number>((sum, item) => {
        if (typeof item === "object" && item !== null) {
          const rec = item as Record<string, unknown>;
          const sub = Number(rec.subtotal ?? 0);
          return sum + (Number.isFinite(sub) ? sub : 0);
        }
        return sum;
      }, 0);
    }
  }
  return 0;
}

function normalizeSeverity(raw: string): AuditSeverity {
  const upper = (raw || "").toUpperCase();
  if (upper === "CRITICAL" || upper === "WARNING" || upper === "INFO") {
    return upper;
  }
  return "INFO";
}

function getShiftBadgeConfig(estado: string | undefined): {
  label: string;
  className: string;
} {
  switch ((estado || "").toUpperCase()) {
    case "CLOSED":
      return {
        label: "FINALIZADA",
        className: "bg-emerald-50 text-emerald-700 border-emerald-200",
      };
    case "OPEN":
      return {
        label: "EN JORNADA",
        className: "bg-blue-50 text-blue-700 border-blue-200",
      };
    case "ABORTED":
      return {
        label: "ABORTADA",
        className: "bg-red-50 text-red-700 border-red-200",
      };
    default:
      return {
        label: estado || "SIN ESTADO",
        className: "bg-slate-100 text-slate-700 border-slate-200",
      };
  }
}

export default function ShiftHistoryDetailPage() {
  const params = useParams();
  const shiftId = typeof params?.id === "string" ? params.id : "";

  const [activeTab, setActiveTab] = useState<"route" | "visits" | "texts" | "chain">("texts");
  const [shift, setShift] = useState<ShiftRecord | null>(null);
  const [seller, setSeller] = useState<SellerProfile | null>(null);
  const [gpsPoints, setGpsPoints] = useState<GpsPointItem[]>([]);
  const [visits, setVisits] = useState<ShiftVisitItem[]>([]);
  const [interactions, setInteractions] = useState<TextInteractionRecord[]>([]);
  const [auditEvents, setAuditEvents] = useState<AuditLogRecord[]>([]);
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [fetchError, setFetchError] = useState<string | null>(null);
  const [shiftNotFound, setShiftNotFound] = useState<boolean>(false);

  const loadShiftDetails = useCallback(async () => {
    if (!shiftId) {
      setShiftNotFound(true);
      setIsLoading(false);
      return;
    }

    setIsLoading(true);
    setFetchError(null);
    setShiftNotFound(false);

    try {
      const supabase = createSupabaseClient();

      // 1. Consultar cabecera de jornada laboral
      const { data: shiftRow, error: shiftError } = await supabase
        .from("jornadas_laborales")
        .select(
          "id, organizacion_id, vendedor_id, fecha_inicio, fecha_fin, estado, distancia_total_km, bateria_inicio, bateria_fin, ubicacion_inicio, ubicacion_fin"
        )
        .eq("id", shiftId)
        .maybeSingle();

      if (shiftError) {
        throw new Error(shiftError.message || "Error al consultar la jornada laboral.");
      }

      if (!shiftRow) {
        setShift(null);
        setSeller(null);
        setGpsPoints([]);
        setVisits([]);
        setInteractions([]);
        setAuditEvents([]);
        setShiftNotFound(true);
        return;
      }

      const typedShift = shiftRow as ShiftRecord;
      setShift(typedShift);

      // 2. Consultar en paralelo perfil, GPS, visitas, textos y eventos de auditoría
      const [profileRes, gpsRes, visitsRes, textsRes, auditRes] = await Promise.all([
        supabase
          .from("perfiles")
          .select("id, nombre_completo, email, telefono")
          .eq("id", typedShift.vendedor_id)
          .maybeSingle(),
        supabase
          .from("ubicaciones_gps")
          .select(
            "id, ubicacion, registrado_en, velocidad_ms, nivel_bateria, es_simulado, previous_hash, hmac_hash"
          )
          .eq("jornada_id", shiftId)
          .order("registrado_en", { ascending: true })
          .range(0, 4999),
        supabase
          .from("actividades_comerciales")
          .select(
            "id, cliente_id, hora_check_in, hora_check_out, distancia_cliente_metros, estado, observaciones, precios_pactados_compromisos, hmac_hash, clientes (nombre, direccion)"
          )
          .eq("jornada_id", shiftId)
          .order("hora_check_in", { ascending: true }),
        supabase
          .from("interacciones_texto")
          .select("*")
          .eq("jornada_id", shiftId)
          .order("registrado_en", { ascending: true }),
        supabase
          .from("bitacora_auditoria")
          .select(
            "id, organizacion_id, usuario_id, tipo_evento, severidad, metadatos, ubicacion, hmac_hash, previous_hash, created_at"
          )
          .eq("usuario_id", typedShift.vendedor_id)
          .gte("created_at", typedShift.fecha_inicio)
          .order("created_at", { ascending: true })
          .limit(200),
      ]);

      const sellerProfile = (profileRes.data as SellerProfile | null) || null;
      setSeller(sellerProfile);

      // Mapear puntos GPS decodificando PostGIS
      const rawGps = (gpsRes.data || []) as RawGpsRow[];
      const mappedGps: GpsPointItem[] = rawGps.map((pt) => {
        const coords = parsePostgisPoint(pt.ubicacion);
        return {
          id: pt.id,
          lat: coords ? coords[0] : null,
          lng: coords ? coords[1] : null,
          registrado_en: pt.registrado_en,
          velocidad_ms: pt.velocidad_ms,
          nivel_bateria: pt.nivel_bateria,
          es_simulado: Boolean(pt.es_simulado),
          previous_hash: pt.previous_hash || "",
          hmac_hash: pt.hmac_hash || "",
        };
      });
      setGpsPoints(mappedGps);

      // Mapear visitas comerciales
      const mappedVisits: ShiftVisitItem[] = (visitsRes.data || []).map((v) => {
        const clienteInfo = extractClienteDetails(v.clientes);
        return {
          id: String(v.id),
          cliente_id: String(v.cliente_id),
          cliente_nombre: clienteInfo.nombre,
          cliente_direccion: clienteInfo.direccion,
          hora_check_in: String(v.hora_check_in),
          hora_check_out: v.hora_check_out ? String(v.hora_check_out) : null,
          distancia_cliente_metros: Number(v.distancia_cliente_metros || 0),
          estado: String(v.estado),
          observaciones: v.observaciones ? String(v.observaciones) : null,
          monto_pactado_usd: extractAmountUsd(v.precios_pactados_compromisos),
          hmac_hash: v.hmac_hash ? String(v.hmac_hash) : "",
        };
      });
      setVisits(mappedVisits);

      // Mapear interacciones de texto
      const rawTexts = (textsRes.data || []) as RawTextRow[];
      const mappedTexts: TextInteractionRecord[] = rawTexts.map((d) => ({
        id: String(d.id),
        organizacion_id: String(d.organizacion_id),
        jornada_id: String(d.jornada_id),
        vendedor_id: String(d.vendedor_id),
        vendedor_nombre: sellerProfile?.nombre_completo || "Asesor Comercial",
        vendedor_email: sellerProfile?.email || "",
        paquete_aplicacion: String(d.paquete_aplicacion),
        nombre_aplicacion: d.nombre_aplicacion || null,
        texto_capturado: String(d.texto_capturado),
        registrado_en: String(d.registrado_en),
        previous_hash: String(d.previous_hash),
        hmac_hash: String(d.hmac_hash),
        created_at: d.creado_en ? String(d.creado_en) : undefined,
      }));
      setInteractions(mappedTexts);

      // Filtrar eventos de auditoría asociados a esta jornada (por metadatos.shift_id/jornada_id o rango de fecha)
      const rawAudit = (auditRes.data || []) as RawAuditRow[];
      const shiftEndMs = typedShift.fecha_fin
        ? new Date(typedShift.fecha_fin).getTime() + 60_000
        : Number.POSITIVE_INFINITY;

      const filteredAudit = rawAudit.filter((ev) => {
        const meta = ev.metadatos || {};
        const metaShiftId = meta.shift_id || meta.jornada_id;
        if (metaShiftId) {
          return String(metaShiftId) === shiftId;
        }
        const evMs = new Date(ev.created_at).getTime();
        return evMs <= shiftEndMs;
      });

      const mappedAudit: AuditLogRecord[] = filteredAudit.map((ev) => {
        const coords = parsePostgisPoint(ev.ubicacion);
        return {
          id: ev.id,
          organizacion_id: String(ev.organizacion_id),
          usuario_id: ev.usuario_id,
          vendedor_nombre: sellerProfile?.nombre_completo || "Asesor Comercial",
          vendedor_email: sellerProfile?.email || undefined,
          tipo_evento: String(ev.tipo_evento),
          severidad: normalizeSeverity(ev.severidad),
          metadatos: ev.metadatos || {},
          ubicacion: coords ? { lat: coords[0], lng: coords[1] } : null,
          hmac_hash: String(ev.hmac_hash || ""),
          previous_hash: String(ev.previous_hash || ""),
          created_at: String(ev.created_at),
        };
      });
      setAuditEvents(mappedAudit);
    } catch (err: unknown) {
      setFetchError(
        err instanceof Error
          ? err.message
          : "No fue posible cargar el detalle histórico de la jornada."
      );
    } finally {
      setIsLoading(false);
    }
  }, [shiftId]);

  useEffect(() => {
    loadShiftDetails();
  }, [loadShiftDetails]);

  const summary = useMemo(() => {
    return calculateTextInteractionSummary(interactions);
  }, [interactions]);

  // Distancia recorrida: distancia_total_km o suma Haversine sobre puntos válidos
  const distanceKm = useMemo(() => {
    const dbKm = Number(shift?.distancia_total_km || 0);
    if (dbKm > 0) return Math.round(dbKm * 100) / 100;

    const coords: LatLngPair[] = [];
    for (const pt of gpsPoints) {
      if (!pt.es_simulado && pt.lat !== null && pt.lng !== null) {
        coords.push([pt.lat, pt.lng]);
      }
    }
    if (coords.length < 2) return 0;

    let meters = 0;
    for (let i = 1; i < coords.length; i++) {
      meters += haversineDistance(coords[i - 1], coords[i]);
    }
    return Math.round((meters / 1000) * 100) / 100;
  }, [shift, gpsPoints]);

  // Métricas de visitas
  const visitMetrics = useMemo(() => {
    const total = visits.length;
    const verified = visits.filter((v) => v.estado === "VERIFIED").length;
    const outOfRange = visits.filter((v) => v.estado === "OUT_OF_RANGE").length;
    const totalUsd = visits.reduce((sum, v) => sum + v.monto_pactado_usd, 0);
    const effectiveness = total > 0 ? ((verified / total) * 100).toFixed(1) : "0.0";
    return { total, verified, outOfRange, totalUsd, effectiveness };
  }, [visits]);

  // Evaluación real de continuidad HMAC sobre eventos y textos de la jornada
  const chainEvaluation = useMemo(() => {
    const combined: AuditLogRecord[] = [
      ...auditEvents,
      ...interactions.map((ti) => ({
        id: ti.id,
        organizacion_id: ti.organizacion_id,
        usuario_id: ti.vendedor_id,
        vendedor_nombre: ti.vendedor_nombre,
        vendedor_email: ti.vendedor_email,
        tipo_evento: `TEXTO_${ti.nombre_aplicacion || ti.paquete_aplicacion}`,
        severidad: "INFO" as const,
        metadatos: {
          paquete: ti.paquete_aplicacion,
          texto: ti.texto_capturado,
        },
        ubicacion: null,
        hmac_hash: ti.hmac_hash,
        previous_hash: ti.previous_hash,
        created_at: ti.registrado_en,
      })),
    ];

    const summaryResult = verifyChainContinuity(combined);
    const ordered = [...combined].sort(
      (a, b) => new Date(a.created_at).getTime() - new Date(b.created_at).getTime()
    );
    return {
      summary: summaryResult,
      orderedRecords: ordered,
    };
  }, [auditEvents, interactions]);

  const badgeConfig = getShiftBadgeConfig(shift?.estado);
  const mockPointsCount = useMemo(
    () => gpsPoints.filter((pt) => pt.es_simulado).length,
    [gpsPoints]
  );

  return (
    <div className="space-y-6">
      {/* Navegación y Cabecera Dinámica de la Jornada */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-4 border-b border-slate-200">
        <div className="flex items-center gap-3">
          <Link
            href="/routes"
            className="p-2 rounded-lg border border-slate-200 text-slate-500 hover:text-slate-800 hover:bg-slate-50 transition-colors"
            title="Volver a Rutas e Histórico"
          >
            <ArrowLeft className="w-5 h-5" />
          </Link>
          <div>
            <div className="flex items-center gap-2 flex-wrap">
              <h1 className="text-xl font-bold text-slate-900 tracking-tight">
                Detalle Histórico de Jornada
              </h1>
              <span className="font-mono text-xs px-2.5 py-0.5 rounded-full bg-slate-100 text-slate-600 border border-slate-200 font-semibold">
                #{shiftId ? `${shiftId.slice(0, 12)}` : "—"}
              </span>
              {shift && (
                <span
                  className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-medium border ${badgeConfig.className}`}
                >
                  <CheckCircle2 className="w-3 h-3" />
                  {badgeConfig.label}
                </span>
              )}
            </div>

            {isLoading ? (
              <div className="mt-2 h-4 w-72 rounded bg-slate-200 animate-pulse" />
            ) : shift ? (
              <p className="text-xs text-slate-500 mt-1 flex items-center gap-4 flex-wrap">
                <span className="inline-flex items-center gap-1">
                  <User className="w-3.5 h-3.5 text-slate-400" />
                  {seller?.nombre_completo || "Asesor Comercial"}
                  {seller?.email ? ` (${seller.email})` : ""}
                </span>
                <span className="inline-flex items-center gap-1">
                  <Calendar className="w-3.5 h-3.5 text-slate-400" />
                  {formatLongDate(shift.fecha_inicio)}
                </span>
                <span className="inline-flex items-center gap-1">
                  <Clock className="w-3.5 h-3.5 text-slate-400" />
                  {formatTime(shift.fecha_inicio)} -{" "}
                  {formatTime(shift.fecha_fin, "En curso")} (
                  {formatDuration(shift.fecha_inicio, shift.fecha_fin)})
                </span>
              </p>
            ) : (
              <p className="text-xs text-slate-500 mt-1">
                Consulta de auditoría por identificador de turno
              </p>
            )}
          </div>
        </div>

        <div className="flex items-center gap-2 self-end sm:self-auto">
          <button
            onClick={loadShiftDetails}
            disabled={isLoading}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 text-xs font-medium text-slate-700 hover:bg-slate-50 transition-colors disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isLoading ? "animate-spin" : ""}`} />
            Actualizar
          </button>
        </div>
      </div>

      {/* Estado de Error o Jornada No Encontrada */}
      {fetchError && (
        <div className="rounded-xl border-l-4 border-red-500 bg-red-50 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-start gap-3">
            <AlertTriangle className="h-5 w-5 text-red-600 shrink-0 mt-0.5" />
            <div>
              <h3 className="text-xs font-bold text-red-900">
                No fue posible cargar la jornada desde Supabase
              </h3>
              <p className="text-xs text-red-700 mt-0.5">{fetchError}</p>
            </div>
          </div>
          <button
            onClick={loadShiftDetails}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-red-600 hover:bg-red-700 text-white text-xs font-semibold shrink-0"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            Reintentar Conexión
          </button>
        </div>
      )}

      {!isLoading && !fetchError && shiftNotFound && (
        <div className="rounded-xl border border-amber-200 bg-amber-50 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-start gap-3">
            <AlertTriangle className="h-5 w-5 text-amber-600 shrink-0 mt-0.5" />
            <div>
              <h3 className="text-xs font-bold text-amber-900">
                No se encontró el registro de la jornada #{shiftId}
              </h3>
              <p className="text-xs text-amber-800 mt-0.5">
                Verifica que el identificador exista en tu organización o vuelve al listado histórico.
              </p>
            </div>
          </div>
          <Link
            href="/reports"
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white border border-amber-300 text-amber-900 text-xs font-semibold hover:bg-amber-100 shrink-0"
          >
            Volver a Reportes
          </Link>
        </div>
      )}

      {/* Tarjetas de Métricas Reales de la Jornada */}
      {isLoading ? (
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
          {[1, 2, 3, 4].map((i) => (
            <div key={i} className="p-4 rounded-xl border border-slate-200 bg-white space-y-2">
              <div className="h-3 w-24 rounded bg-slate-200 animate-pulse" />
              <div className="h-6 w-20 rounded bg-slate-200 animate-pulse" />
              <div className="h-3 w-32 rounded bg-slate-100 animate-pulse" />
            </div>
          ))}
        </div>
      ) : (
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
          <div className="p-4 rounded-xl border border-slate-200 bg-white shadow-sm">
            <div className="text-slate-500 text-xs font-medium flex items-center gap-1.5">
              <Route className="w-3.5 h-3.5 text-emerald-600" />
              Recorrido Total
            </div>
            <div className="text-xl font-bold text-slate-900 mt-1">
              {distanceKm.toFixed(2)} km
            </div>
            <div className="text-[11px] text-slate-400 mt-0.5">
              {gpsPoints.length} puntos GPS
              {mockPointsCount > 0 ? ` · ${mockPointsCount} simulados` : ""}
            </div>
          </div>

          <div className="p-4 rounded-xl border border-slate-200 bg-white shadow-sm">
            <div className="text-slate-500 text-xs font-medium flex items-center gap-1.5">
              <MapPin className="w-3.5 h-3.5 text-sky-600" />
              Visitas Comerciales
            </div>
            <div className="text-xl font-bold text-slate-900 mt-1">
              {visitMetrics.verified} / {visitMetrics.total} Verificadas
            </div>
            <div className="text-[11px] text-emerald-600 font-medium mt-0.5">
              {visitMetrics.total > 0
                ? `${visitMetrics.effectiveness}% Efectividad · $${visitMetrics.totalUsd.toFixed(2)}`
                : "Sin visitas registradas"}
            </div>
          </div>

          <div className="p-4 rounded-xl border border-slate-200 bg-white shadow-sm">
            <div className="text-slate-500 text-xs font-medium flex items-center gap-1.5">
              <MessageSquare className="w-3.5 h-3.5 text-indigo-600" />
              Interacciones de Texto
            </div>
            <div className="text-xl font-bold text-slate-900 mt-1">
              {summary.totalInteractions} mensajes
            </div>
            <div className="text-[11px] text-slate-400 mt-0.5">
              {summary.totalWhatsApp} WhatsApp · {summary.totalMessaging} SMS
            </div>
          </div>

          <div className="p-4 rounded-xl border border-slate-200 bg-white shadow-sm">
            <div className="text-slate-500 text-xs font-medium flex items-center gap-1.5">
              {chainEvaluation.summary.isChainIntact ? (
                <ShieldCheck className="w-3.5 h-3.5 text-emerald-600" />
              ) : (
                <ShieldAlert className="w-3.5 h-3.5 text-red-600" />
              )}
              Cadena Criptográfica
            </div>
            <div
              className={`text-xl font-bold mt-1 ${
                chainEvaluation.summary.totalEventos === 0
                  ? "text-slate-500"
                  : chainEvaluation.summary.isChainIntact
                  ? "text-emerald-600"
                  : "text-red-600"
              }`}
            >
              {chainEvaluation.summary.totalEventos === 0
                ? "Sin registros"
                : chainEvaluation.summary.isChainIntact
                ? "100% Válida"
                : `${chainEvaluation.summary.discontinuitiesCount} Rupturas`}
            </div>
            <div className="text-[11px] text-slate-400 mt-0.5">
              {chainEvaluation.summary.totalEventos === 0
                ? "Sin eventos o textos firmados"
                : chainEvaluation.summary.isChainIntact
                ? `${chainEvaluation.summary.totalEventos} eslabones HMAC-SHA256`
                : "Discontinuidad en hashes previos"}
            </div>
          </div>
        </div>
      )}

      {/* Selector de Pestañas */}
      <div className="border-b border-slate-200 overflow-x-auto">
        <nav className="flex space-x-6 min-w-max">
          <button
            onClick={() => setActiveTab("texts")}
            className={`pb-3 px-1 text-xs font-semibold border-b-2 flex items-center gap-2 transition-colors ${
              activeTab === "texts"
                ? "border-emerald-600 text-emerald-700"
                : "border-transparent text-slate-500 hover:text-slate-700"
            }`}
          >
            <MessageSquare className="w-4 h-4" />
            Auditoría de Textos Corporativos
            <span
              className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                activeTab === "texts"
                  ? "bg-emerald-100 text-emerald-800"
                  : "bg-slate-100 text-slate-600"
              }`}
            >
              {summary.totalInteractions}
            </span>
          </button>

          <button
            onClick={() => setActiveTab("route")}
            className={`pb-3 px-1 text-xs font-semibold border-b-2 flex items-center gap-2 transition-colors ${
              activeTab === "route"
                ? "border-emerald-600 text-emerald-700"
                : "border-transparent text-slate-500 hover:text-slate-700"
            }`}
          >
            <Route className="w-4 h-4" />
            Ruta y Telemetría GPS ({gpsPoints.length})
          </button>

          <button
            onClick={() => setActiveTab("visits")}
            className={`pb-3 px-1 text-xs font-semibold border-b-2 flex items-center gap-2 transition-colors ${
              activeTab === "visits"
                ? "border-emerald-600 text-emerald-700"
                : "border-transparent text-slate-500 hover:text-slate-700"
            }`}
          >
            <MapPin className="w-4 h-4" />
            Visitas Comerciales ({visits.length})
          </button>

          <button
            onClick={() => setActiveTab("chain")}
            className={`pb-3 px-1 text-xs font-semibold border-b-2 flex items-center gap-2 transition-colors ${
              activeTab === "chain"
                ? "border-emerald-600 text-emerald-700"
                : "border-transparent text-slate-500 hover:text-slate-700"
            }`}
          >
            <ShieldCheck className="w-4 h-4" />
            Custodia Criptográfica ({chainEvaluation.summary.totalEventos})
          </button>
        </nav>
      </div>

      {/* Pestaña 1: Textos Corporativos */}
      {activeTab === "texts" && (
        <div className="space-y-4">
          <TextInteractionsTable
            records={interactions}
            isLoading={isLoading}
            error={fetchError}
            onRetry={loadShiftDetails}
            showSellerColumn={false}
            title="Interacciones de Texto Registradas en el Turno"
            description="Textos digitados por el asesor en WhatsApp y apps de mensajería durante el horario laboral activo de esta jornada."
          />
        </div>
      )}

      {/* Pestaña 2: Ruta y Telemetría GPS */}
      {activeTab === "route" && (
        <div className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden">
          <div className="p-5 border-b border-slate-100 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h3 className="text-sm font-semibold text-slate-900">
                Telemetría GPS de la Jornada
              </h3>
              <p className="text-xs text-slate-500 mt-0.5">
                {gpsPoints.length} puntos capturados · {distanceKm.toFixed(2)} km calculados
                {shift?.bateria_inicio !== null && shift?.bateria_inicio !== undefined
                  ? ` · Batería inicio: ${shift.bateria_inicio}%`
                  : ""}
                {shift?.bateria_fin !== null && shift?.bateria_fin !== undefined
                  ? ` / fin: ${shift.bateria_fin}%`
                  : ""}
              </p>
            </div>
            <Link
              href="/routes"
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg text-xs font-medium text-emerald-700 bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 self-start sm:self-auto"
            >
              <Route className="w-3.5 h-3.5" />
              Ir al mapa interactivo de rutas
            </Link>
          </div>

          {gpsPoints.length === 0 ? (
            <div className="p-10 text-center space-y-2">
              <Route className="w-8 h-8 text-slate-400 mx-auto" />
              <p className="text-sm font-semibold text-slate-800">
                No hay puntos GPS registrados para esta jornada
              </p>
              <p className="text-xs text-slate-500 max-w-md mx-auto">
                Los puntos de ubicación aparecerán aquí cuando el dispositivo móvil sincronice su trazado.
              </p>
            </div>
          ) : (
            <div className="overflow-x-auto max-h-96">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 text-[11px] font-semibold text-slate-600 uppercase tracking-wider sticky top-0">
                    <th className="py-2.5 px-4">Hora</th>
                    <th className="py-2.5 px-4">Coordenadas (WGS84)</th>
                    <th className="py-2.5 px-4 text-right">Velocidad</th>
                    <th className="py-2.5 px-4 text-center">Batería</th>
                    <th className="py-2.5 px-4 text-center">Integridad GPS</th>
                    <th className="py-2.5 px-4">HMAC</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-xs">
                  {gpsPoints.slice(0, 100).map((pt) => (
                    <tr key={pt.id} className="hover:bg-slate-50/70">
                      <td className="py-2.5 px-4 font-mono text-[11px] text-slate-700 whitespace-nowrap">
                        {formatTime(pt.registrado_en)}
                      </td>
                      <td className="py-2.5 px-4 font-mono text-[11px] text-slate-700 whitespace-nowrap">
                        {pt.lat !== null && pt.lng !== null
                          ? `${pt.lat.toFixed(6)}, ${pt.lng.toFixed(6)}`
                          : "Sin coordenadas"}
                      </td>
                      <td className="py-2.5 px-4 text-right font-mono text-[11px] text-slate-600 whitespace-nowrap">
                        {pt.velocidad_ms !== null
                          ? `${(pt.velocidad_ms * 3.6).toFixed(1)} km/h`
                          : "—"}
                      </td>
                      <td className="py-2.5 px-4 text-center whitespace-nowrap">
                        {pt.nivel_bateria !== null ? (
                          <span className="inline-flex items-center gap-1 text-[11px] text-slate-600">
                            <Battery className="w-3 h-3 text-slate-400" />
                            {pt.nivel_bateria}%
                          </span>
                        ) : (
                          "—"
                        )}
                      </td>
                      <td className="py-2.5 px-4 text-center whitespace-nowrap">
                        {pt.es_simulado ? (
                          <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-bold bg-red-50 text-red-700 border border-red-200">
                            MOCK DETECTADO
                          </span>
                        ) : (
                          <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200">
                            GPS Real
                          </span>
                        )}
                      </td>
                      <td className="py-2.5 px-4 font-mono text-[11px] text-slate-500 whitespace-nowrap">
                        {truncateHash(pt.hmac_hash, 6, 6)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {gpsPoints.length > 100 && (
                <div className="p-3 bg-slate-50 border-t border-slate-100 text-center text-[11px] text-slate-500">
                  Mostrando los primeros 100 puntos de {gpsPoints.length} totales. Visualiza el trazado completo en el módulo de Rutas.
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* Pestaña 3: Visitas Comerciales */}
      {activeTab === "visits" && (
        <div className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden">
          <div className="p-5 border-b border-slate-100 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h3 className="text-sm font-semibold text-slate-900">
                Visitas Comerciales de la Jornada ({visits.length})
              </h3>
              <p className="text-xs text-slate-500 mt-0.5">
                {visitMetrics.verified} verificadas en geocerca · {visitMetrics.outOfRange} fuera de rango · ${visitMetrics.totalUsd.toFixed(2)} USD acordados
              </p>
            </div>
            <Link
              href="/visits"
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg text-xs font-medium text-sky-700 bg-sky-50 hover:bg-sky-100 border border-sky-200 self-start sm:self-auto"
            >
              Ver detalle en módulo de visitas
            </Link>
          </div>

          {visits.length === 0 ? (
            <div className="p-10 text-center space-y-2">
              <MapPin className="w-8 h-8 text-slate-400 mx-auto" />
              <p className="text-sm font-semibold text-slate-800">
                No se registraron visitas comerciales en esta jornada
              </p>
              <p className="text-xs text-slate-500 max-w-md mx-auto">
                Cuando el vendedor realice check-in en clientes durante este turno, las visitas validadas por PostGIS aparecerán aquí.
              </p>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 text-[11px] font-semibold text-slate-600 uppercase tracking-wider">
                    <th className="py-3 px-4">Cliente</th>
                    <th className="py-3 px-4">Check-in / Check-out</th>
                    <th className="py-3 px-4 text-right">Distancia Geocerca</th>
                    <th className="py-3 px-4 text-center">Estado</th>
                    <th className="py-3 px-4 text-right">Monto Acordado</th>
                    <th className="py-3 px-4">Observaciones</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-xs">
                  {visits.map((v) => (
                    <tr key={v.id} className="hover:bg-slate-50/70">
                      <td className="py-3 px-4">
                        <p className="font-semibold text-slate-900">{v.cliente_nombre}</p>
                        <p className="text-[11px] text-slate-400">{v.cliente_direccion}</p>
                      </td>
                      <td className="py-3 px-4 whitespace-nowrap font-mono text-[11px] text-slate-700">
                        {formatTime(v.hora_check_in)} - {formatTime(v.hora_check_out, "Abierta")}
                      </td>
                      <td className="py-3 px-4 whitespace-nowrap text-right font-mono text-slate-700">
                        {v.distancia_cliente_metros.toFixed(1)} m
                      </td>
                      <td className="py-3 px-4 whitespace-nowrap text-center">
                        {v.estado === "VERIFIED" ? (
                          <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200">
                            <CheckCircle2 className="w-3 h-3" />
                            Verificada
                          </span>
                        ) : v.estado === "OUT_OF_RANGE" ? (
                          <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-red-50 text-red-700 border border-red-200">
                            <XCircle className="w-3 h-3" />
                            Fuera de Rango
                          </span>
                        ) : (
                          <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-slate-100 text-slate-600 border border-slate-200">
                            {v.estado}
                          </span>
                        )}
                      </td>
                      <td className="py-3 px-4 whitespace-nowrap text-right font-mono font-bold text-purple-700">
                        <span className="inline-flex items-center gap-0.5">
                          <DollarSign className="w-3 h-3" />
                          {v.monto_pactado_usd.toFixed(2)}
                        </span>
                      </td>
                      <td className="py-3 px-4 text-slate-600 max-w-xs truncate">
                        {v.observaciones || <span className="text-slate-400 italic">Sin observaciones</span>}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* Pestaña 4: Custodia Criptográfica */}
      {activeTab === "chain" && (
        <div className="bg-white p-6 rounded-xl border border-slate-200 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-sm font-semibold text-slate-800">
              {chainEvaluation.summary.isChainIntact ? (
                <ShieldCheck className="w-5 h-5 text-emerald-600" />
              ) : (
                <ShieldAlert className="w-5 h-5 text-red-600" />
              )}
              Certificado de Integridad de la Jornada #{shiftId}
            </div>
            <span
              className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-bold border self-start ${
                chainEvaluation.summary.totalEventos === 0
                  ? "bg-slate-50 text-slate-600 border-slate-200"
                  : chainEvaluation.summary.isChainIntact
                  ? "bg-emerald-50 text-emerald-700 border-emerald-200"
                  : "bg-red-50 text-red-700 border-red-200"
              }`}
            >
              {chainEvaluation.summary.totalEventos === 0
                ? "Sin eslabones registrados"
                : chainEvaluation.summary.isChainIntact
                ? `Cadena Íntegra (${chainEvaluation.summary.totalEventos} eslabones)`
                : `${chainEvaluation.summary.discontinuitiesCount} Discontinuidades Detectadas`}
            </span>
          </div>

          <p className="text-xs text-slate-600 leading-relaxed">
            Cada punto de telemetría, evento de auditoría e interacción de texto registrada durante esta jornada cuenta con una firma digital encadenada mediante el algoritmo <b>HMAC-SHA256</b> (docs/SECURITY.md § 6). La semilla inicial del turno es:
          </p>

          <div className="p-3 bg-slate-50 rounded-lg border border-slate-200 font-mono text-xs text-slate-700 break-all">
            Semilla Inicial: ROUTRACK-SHIFT-INIT|{shiftId}
          </div>

          {chainEvaluation.orderedRecords.length > 0 ? (
            <div className="overflow-x-auto border border-slate-200 rounded-lg">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 text-[11px] font-semibold text-slate-600 uppercase tracking-wider">
                    <th className="py-2.5 px-3">Timestamp</th>
                    <th className="py-2.5 px-3">Tipo</th>
                    <th className="py-2.5 px-3 text-center">Enlace</th>
                    <th className="py-2.5 px-3">Previous Hash</th>
                    <th className="py-2.5 px-3">HMAC Hash</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-xs">
                  {chainEvaluation.orderedRecords.map((rec) => {
                    const isValid =
                      rec.chain_link_status === "VALID" ||
                      rec.chain_link_status === "SEED";
                    return (
                      <tr key={String(rec.id)} className="hover:bg-slate-50/70">
                        <td className="py-2 px-3 whitespace-nowrap text-slate-700">
                          {formatAuditTimestamp(rec.created_at)}
                        </td>
                        <td className="py-2 px-3 whitespace-nowrap font-medium text-slate-800">
                          {rec.tipo_evento}
                        </td>
                        <td className="py-2 px-3 text-center">
                          {isValid ? (
                            <span
                              title="Eslabón válido"
                              className="inline-flex items-center justify-center h-6 w-6 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200"
                            >
                              <LinkIcon className="w-3 h-3" />
                            </span>
                          ) : (
                            <span
                              title="Discontinuidad en previous_hash"
                              className="inline-flex items-center justify-center h-6 w-6 rounded-full bg-red-50 text-red-700 border border-red-200"
                            >
                              <Unlink className="w-3 h-3" />
                            </span>
                          )}
                        </td>
                        <td className="py-2 px-3 font-mono text-[11px] text-slate-500">
                          {truncateHash(rec.previous_hash, 8, 6)}
                        </td>
                        <td className="py-2 px-3 font-mono text-[11px] text-slate-700">
                          {truncateHash(rec.hmac_hash, 8, 6)}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          ) : (
            <div className="text-xs text-slate-500 flex items-center gap-1.5">
              <AlertTriangle className="w-4 h-4 text-slate-400" />
              Aún no se han sincronizado eventos de auditoría o interacciones de texto para esta jornada.
            </div>
          )}
        </div>
      )}
    </div>
  );
}
