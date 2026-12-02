"use client";

import React, { useState, useEffect, useCallback, useMemo } from "react";
import Link from "next/link";
import {
  FileText,
  Download,
  Calendar,
  User,
  Search,
  CheckCircle2,
  Route,
  DollarSign,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  AlertTriangle,
  Info,
  MessageSquare,
  ArrowRight,
} from "lucide-react";
import {
  ReportShiftRow,
  buildReportFileName,
  generateShiftsCsv,
  downloadCsvFile,
} from "@/lib/export/exportCsv";
import {
  buildXlsxFileName,
  generateShiftsXlsx,
  downloadXlsxFile,
} from "@/lib/export/exportXlsx";
import { createClient as createSupabaseClient } from "@/lib/supabase/client";
import { parsePostgisPoint, haversineDistance, LatLngPair } from "@/lib/geo/spatial";
import { TextInteractionsTable } from "@/components/audit/TextInteractionsTable";
import { TextInteractionRecord } from "@/types/text-interactions";

interface ReportShiftViewRow extends ReportShiftRow {
  id: string;
  vendedor_id: string;
}

interface ProfileLookup {
  id: string;
  nombre_completo: string;
  email: string;
}

interface RawJornadaRow {
  id: string;
  vendedor_id: string;
  estado: string | null;
  distancia_total_km: number | string | null;
  fecha_inicio: string;
  fecha_fin: string | null;
}

interface RawVisitaRow {
  id: string;
  jornada_id: string;
  estado: string;
  precios_pactados_compromisos: unknown;
}

interface RawGpsRow {
  jornada_id: string;
  ubicacion: unknown;
  registrado_en: string;
  es_simulado: boolean | null;
}

interface RawTextInteractionRow {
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

function formatShiftDuration(startIso: string, endIso: string | null): string {
  if (!endIso) return "En curso";
  const start = new Date(startIso).getTime();
  const end = new Date(endIso).getTime();
  if (!Number.isFinite(start) || !Number.isFinite(end) || end < start) {
    return "—";
  }
  const totalMinutes = Math.floor((end - start) / 60000);
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  return `${hours}h ${minutes}m`;
}

function formatShiftTime(iso: string | null, fallback: string): string {
  if (!iso) return fallback;
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return fallback;
  return date.toLocaleTimeString("es-EC", {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  });
}

function extractAgreedAmountUsd(rawPayload: unknown): number {
  if (!rawPayload) return 0;

  let parsed: unknown = rawPayload;
  if (typeof rawPayload === "string") {
    try {
      parsed = JSON.parse(rawPayload);
    } catch {
      return 0;
    }
  }

  if (Array.isArray(parsed)) {
    return parsed.reduce<number>((sum, item) => {
      if (typeof item === "object" && item !== null) {
        const rec = item as Record<string, unknown>;
        const sub = Number(rec.subtotal ?? rec.total_amount ?? 0);
        return sum + (Number.isFinite(sub) ? sub : 0);
      }
      return sum;
    }, 0);
  }

  if (typeof parsed === "object" && parsed !== null) {
    const obj = parsed as Record<string, unknown>;
    if (obj.total_amount !== undefined && obj.total_amount !== null) {
      const total = Number(obj.total_amount);
      if (Number.isFinite(total)) return total;
    }
    if (obj.monto_total !== undefined && obj.monto_total !== null) {
      const total = Number(obj.monto_total);
      if (Number.isFinite(total)) return total;
    }
    if (Array.isArray(obj.agreements)) {
      return obj.agreements.reduce<number>((sum, item) => {
        if (typeof item === "object" && item !== null) {
          const rec = item as Record<string, unknown>;
          const explicitSub = Number(rec.subtotal);
          if (Number.isFinite(explicitSub) && explicitSub > 0) {
            return sum + explicitSub;
          }
          const qty = Number(rec.quantity ?? 0);
          const price = Number(rec.agreed_unit_price ?? 0);
          const discount = Number(rec.discount_percentage ?? 0);
          const computed = qty * price * (1 - discount / 100);
          return sum + (Number.isFinite(computed) ? computed : 0);
        }
        return sum;
      }, 0);
    }
  }

  return 0;
}

function mapShiftStatusLabel(rawStatus: string | null): string {
  switch ((rawStatus || "").toUpperCase()) {
    case "CLOSED":
    case "FINALIZADO":
      return "FINALIZADO";
    case "OPEN":
      return "EN CURSO";
    case "ABORTED":
      return "ABORTADO";
    default:
      return rawStatus || "FINALIZADO";
  }
}

function calculateHaversineKm(points: RawGpsRow[]): number {
  const validCoords: LatLngPair[] = [];
  for (const pt of points) {
    if (pt.es_simulado) continue;
    const coords = parsePostgisPoint(pt.ubicacion);
    if (coords) {
      validCoords.push(coords);
    }
  }
  if (validCoords.length < 2) return 0;

  let meters = 0;
  for (let i = 1; i < validCoords.length; i++) {
    meters += haversineDistance(validCoords[i - 1], validCoords[i]);
  }
  return Math.round((meters / 1000) * 100) / 100;
}

/**
 * 1. Estado Cargando: Skeleton Loader anatómico con animate-pulse (docs/DESIGN.md § 5.1)
 */
function ReportsSkeletonLoader() {
  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div className="space-y-2 w-full sm:w-auto">
          <div className="h-4 w-full max-w-[11rem] rounded-md bg-slate-200 animate-pulse" />
          <div className="h-7 w-full max-w-[16rem] rounded-md bg-slate-200 animate-pulse" />
          <div className="h-3.5 w-full max-w-xs rounded-md bg-slate-200 animate-pulse" />
        </div>
        <div className="h-9 w-36 rounded-lg bg-slate-200 animate-pulse" />
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        {[1, 2, 3, 4].map((i) => (
          <div
            key={i}
            className="rounded-xl border border-slate-200 bg-white p-4 space-y-2.5"
          >
            <div className="h-3 w-24 rounded-sm bg-slate-200 animate-pulse" />
            <div className="h-7 w-20 rounded-md bg-slate-200 animate-pulse" />
            <div className="h-3 w-32 rounded-sm bg-slate-200 animate-pulse" />
          </div>
        ))}
      </div>

      <div className="rounded-xl border border-slate-200 bg-white p-4 space-y-3">
        <div className="h-10 w-full rounded-lg bg-slate-200 animate-pulse" />
        {[1, 2, 3, 4].map((row) => (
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
 * 2. Estado Error: Mensaje claro en español y botón explícito de reintento (docs/DESIGN.md § 5.2)
 */
function ReportsErrorState({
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
            No fue posible generar los reportes de jornada
          </h3>
          <p className="text-xs text-red-700 mt-1">
            Error al consultar la base de datos de actividades comerciales.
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
 * 3. Estado Vacío: Cuando los filtros no devuelven registros (docs/DESIGN.md § 5.3)
 */
function ReportsEmptyState({ onReset }: { onReset: () => void }) {
  return (
    <div className="rounded-xl border border-slate-200 bg-white p-12 text-center shadow-xs flex flex-col items-center justify-center">
      <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-slate-100 text-slate-400 mb-4">
        <FileText className="h-7 w-7" />
      </div>
      <h3 className="text-base font-semibold text-slate-900">
        No hay registros de jornada para los criterios seleccionados
      </h3>
      <p className="text-xs text-slate-500 max-w-sm mt-1 leading-relaxed">
        No se encontraron turnos laborales archivados para la fecha o el asesor comercial indicado.
      </p>
      <button
        onClick={onReset}
        className="mt-4 inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-medium transition-colors shadow-xs"
      >
        <RotateCcw className="h-3.5 w-3.5" />
        <span>Restablecer Filtros de Búsqueda</span>
      </button>
    </div>
  );
}

export default function ReportsPage() {
  const [activeReportTab, setActiveReportTab] = useState<"shifts" | "texts">("shifts");
  const [selectedDate, setSelectedDate] = useState<string>(() => {
    return new Date().toISOString().slice(0, 10);
  });
  const [selectedSeller, setSelectedSeller] = useState<string>("TODOS");
  const [searchQuery, setSearchQuery] = useState<string>("");
  const [rows, setRows] = useState<ReportShiftViewRow[]>([]);
  const [profiles, setProfiles] = useState<ProfileLookup[]>([]);
  const [textInteractions, setTextInteractions] = useState<TextInteractionRecord[]>([]);
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [isLoadingTexts, setIsLoadingTexts] = useState<boolean>(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [textErrorMessage, setTextErrorMessage] = useState<string | null>(null);
  const [isExporting, setIsExporting] = useState<boolean>(false);
  const [exportNotice, setExportNotice] = useState<string | null>(null);

  const loadProfilesMap = useCallback(async (): Promise<Map<string, ProfileLookup>> => {
    const supabase = createSupabaseClient();
    const { data: perfilesData } = await supabase
      .from("perfiles")
      .select("id, nombre_completo, email")
      .order("nombre_completo", { ascending: true });

    const map = new Map<string, ProfileLookup>();
    const list: ProfileLookup[] = [];
    if (perfilesData) {
      for (const p of perfilesData as ProfileLookup[]) {
        map.set(p.id, p);
        list.push(p);
      }
      setProfiles(list);
    }
    return map;
  }, []);

  // Consulta de interacciones de texto corporativo consolidadas
  const loadTextInteractions = useCallback(async () => {
    setIsLoadingTexts(true);
    setTextErrorMessage(null);
    try {
      const supabase = createSupabaseClient();
      const [profileMap, textsRes] = await Promise.all([
        loadProfilesMap(),
        supabase
          .from("interacciones_texto")
          .select("*")
          .order("registrado_en", { ascending: false }),
      ]);

      if (textsRes.error) {
        setTextErrorMessage(
          textsRes.error.message || "Error al consultar la base de datos."
        );
        setTextInteractions([]);
        return;
      }

      const rawRows = (textsRes.data || []) as RawTextInteractionRow[];
      const mapped: TextInteractionRecord[] = rawRows.map((d) => {
        const profile = profileMap.get(d.vendedor_id);
        return {
          id: String(d.id),
          organizacion_id: String(d.organizacion_id),
          jornada_id: String(d.jornada_id),
          vendedor_id: String(d.vendedor_id),
          vendedor_nombre: profile?.nombre_completo || "Asesor sin perfil",
          vendedor_email: profile?.email || "",
          paquete_aplicacion: String(d.paquete_aplicacion),
          nombre_aplicacion: d.nombre_aplicacion || null,
          texto_capturado: String(d.texto_capturado),
          registrado_en: String(d.registrado_en),
          previous_hash: String(d.previous_hash),
          hmac_hash: String(d.hmac_hash),
          created_at: d.creado_en ? String(d.creado_en) : undefined,
        };
      });
      setTextInteractions(mapped);
    } catch (err: unknown) {
      setTextErrorMessage(
        err instanceof Error
          ? err.message
          : "Error de conexión al consultar interacciones de texto."
      );
      setTextInteractions([]);
    } finally {
      setIsLoadingTexts(false);
    }
  }, [loadProfilesMap]);

  useEffect(() => {
    loadTextInteractions();
  }, [loadTextInteractions]);

  // Consulta real de jornadas, perfiles, visitas y telemetría GPS en Supabase
  const loadReports = useCallback(async () => {
    setIsLoading(true);
    setErrorMessage(null);

    try {
      const supabase = createSupabaseClient();
      const dayStart = new Date(`${selectedDate}T00:00:00`).toISOString();
      const dayEnd = new Date(`${selectedDate}T23:59:59.999`).toISOString();

      const [profileMap, jornadasRes] = await Promise.all([
        loadProfilesMap(),
        supabase
          .from("jornadas_laborales")
          .select("id, vendedor_id, estado, distancia_total_km, fecha_inicio, fecha_fin")
          .gte("fecha_inicio", dayStart)
          .lte("fecha_inicio", dayEnd)
          .order("fecha_inicio", { ascending: false }),
      ]);

      if (jornadasRes.error) {
        setErrorMessage(
          jornadasRes.error.message || "Error al consultar la base de datos."
        );
        setRows([]);
        return;
      }

      const jornadas = (jornadasRes.data || []) as RawJornadaRow[];
      if (jornadas.length === 0) {
        setRows([]);
        return;
      }

      const jornadaIds = jornadas.map((j) => j.id);
      const needsGpsFallbackIds = jornadas
        .filter((j) => !j.distancia_total_km || Number(j.distancia_total_km) <= 0)
        .map((j) => j.id);

      const [visitasRes, gpsRes] = await Promise.all([
        supabase
          .from("actividades_comerciales")
          .select("id, jornada_id, estado, precios_pactados_compromisos")
          .in("jornada_id", jornadaIds),
        needsGpsFallbackIds.length > 0
          ? supabase
              .from("ubicaciones_gps")
              .select("jornada_id, ubicacion, registrado_en, es_simulado")
              .in("jornada_id", needsGpsFallbackIds)
              .order("registrado_en", { ascending: true })
              .range(0, 4999)
          : Promise.resolve({ data: [] as RawGpsRow[], error: null }),
      ]);

      const visitas = (visitasRes.data || []) as RawVisitaRow[];
      const gpsPoints = (gpsRes.data || []) as RawGpsRow[];

      const gpsByShift = new Map<string, RawGpsRow[]>();
      for (const pt of gpsPoints) {
        const arr = gpsByShift.get(pt.jornada_id) || [];
        arr.push(pt);
        gpsByShift.set(pt.jornada_id, arr);
      }

      const mapped: ReportShiftViewRow[] = jornadas.map((j) => {
        const profile = profileMap.get(j.vendedor_id);
        const sellerVisits = visitas.filter((v) => v.jornada_id === j.id);
        const verif = sellerVisits.filter((v) => v.estado === "VERIFIED").length;
        const outRange = sellerVisits.filter((v) => v.estado === "OUT_OF_RANGE").length;
        const totalV = sellerVisits.length;
        const pct = totalV > 0 ? `${((verif / totalV) * 100).toFixed(1)}%` : "0.0%";

        const dbKm = Number(j.distancia_total_km || 0);
        const shiftGps = gpsByShift.get(j.id) || [];
        const realKm = dbKm > 0 ? Math.round(dbKm * 100) / 100 : calculateHaversineKm(shiftGps);

        const realMontoUsd = sellerVisits.reduce((sum, v) => {
          return sum + extractAgreedAmountUsd(v.precios_pactados_compromisos);
        }, 0);

        return {
          id: j.id,
          vendedor_id: j.vendedor_id,
          fecha: selectedDate,
          vendedor: profile?.nombre_completo || "Asesor sin perfil",
          email: profile?.email || "Sin correo registrado",
          hora_inicio: formatShiftTime(j.fecha_inicio, "—"),
          hora_fin: formatShiftTime(j.fecha_fin, "En jornada"),
          duracion_horas: formatShiftDuration(j.fecha_inicio, j.fecha_fin),
          kilometros: realKm,
          visitas_totales: totalV,
          visitas_verificadas: verif,
          visitas_fuera_rango: outRange,
          efectividad_porcentaje: pct,
          monto_pactado_usd: Math.round(realMontoUsd * 100) / 100,
          estado_turno: mapShiftStatusLabel(j.estado),
        };
      });

      setRows(mapped);
    } catch (err: unknown) {
      setErrorMessage(
        err instanceof Error
          ? err.message
          : "Error al consultar la base de datos."
      );
      setRows([]);
    } finally {
      setIsLoading(false);
    }
  }, [selectedDate, loadProfilesMap]);

  useEffect(() => {
    loadReports();
  }, [loadReports]);

  // Filtrado reactivo en cliente
  const filteredRows = useMemo(() => {
    return rows.filter((r) => {
      if (selectedSeller !== "TODOS" && r.vendedor !== selectedSeller) {
        return false;
      }
      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase();
        const matchesName = r.vendedor.toLowerCase().includes(q);
        const matchesEmail = r.email.toLowerCase().includes(q);
        if (!matchesName && !matchesEmail) return false;
      }
      return true;
    });
  }, [rows, selectedSeller, searchQuery]);

  // Lista única de vendedores para el selector de jornadas
  const availableSellers = useMemo(() => {
    return Array.from(new Set(rows.map((r) => r.vendedor)));
  }, [rows]);

  // Lista de vendedores (id + nombre) para la pestaña de interacciones de texto
  const textSellersCatalog = useMemo(() => {
    const map = new Map<string, string>();
    for (const p of profiles) {
      map.set(p.id, p.nombre_completo);
    }
    for (const ti of textInteractions) {
      if (!map.has(ti.vendedor_id)) {
        map.set(ti.vendedor_id, ti.vendedor_nombre || "Asesor sin perfil");
      }
    }
    return Array.from(map.entries()).map(([id, nombre]) => ({ id, nombre }));
  }, [profiles, textInteractions]);

  // Métricas agregadas de la tabla
  const totals = useMemo(() => {
    let km = 0;
    let verif = 0;
    let out = 0;
    let totalVisitas = 0;
    let monto = 0;

    for (const r of filteredRows) {
      km += r.kilometros;
      verif += r.visitas_verificadas;
      out += r.visitas_fuera_rango;
      totalVisitas += r.visitas_totales;
      monto += r.monto_pactado_usd;
    }

    const eff = totalVisitas > 0 ? (verif / totalVisitas) * 100 : 0;

    return {
      totalAsesores: filteredRows.length,
      kilometrosTotales: Math.round(km * 10) / 10,
      visitasTotales: totalVisitas,
      visitasVerificadas: verif,
      visitasFueraRango: out,
      efectividadPromedio: eff.toFixed(1),
      montoTotalUSD: monto,
    };
  }, [filteredRows]);

  // Manejador de exportación nativa a Excel (.xlsx)
  const handleExportXlsx = () => {
    if (filteredRows.length === 0) return;

    setIsExporting(true);
    const fileName = buildXlsxFileName(selectedDate);
    const xlsxBytes = generateShiftsXlsx(filteredRows);
    const success = downloadXlsxFile(xlsxBytes, fileName);

    if (success) {
      setExportNotice(`Descargado con éxito: ${fileName}`);
      setTimeout(() => setExportNotice(null), 4000);
    }
    setIsExporting(false);
  };

  // Manejador de exportación formal a CSV (Criterio 1 y Criterio 2)
  const handleExportCsv = () => {
    if (filteredRows.length === 0) return;

    setIsExporting(true);
    const fileName = buildReportFileName(selectedDate);
    const csvContent = generateShiftsCsv(filteredRows);
    const success = downloadCsvFile(csvContent, fileName);

    if (success) {
      setExportNotice(`Descargado con éxito: ${fileName}`);
      setTimeout(() => setExportNotice(null), 4000);
    }
    setIsExporting(false);
  };

  const handleResetFilters = () => {
    setSelectedSeller("TODOS");
    setSearchQuery("");
    setSelectedDate(new Date().toISOString().slice(0, 10));
  };

  return (
    <div className="space-y-6">
      {/* Cabecera Principal y Botón de Exportación */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-blue-600">
            <FileText className="h-4 w-4" />
            <span>Consolidación y Exportación Formal</span>
          </div>
          <h1 className="text-xl sm:text-2xl font-bold tracking-tight text-slate-900 mt-1">
            Reportes de Jornada y Desempeño
          </h1>
          <p className="text-xs text-slate-500 mt-1">
            Totalización de horas efectivas, kilometraje acumulado, cobertura de visitas y exportación compatible con Excel y Google Sheets (.xlsx / .csv).
          </p>
        </div>

        {/* Botones de Descarga (.xlsx primario y .csv secundario) */}
        <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2 w-full sm:w-auto">
          <button
            onClick={handleExportXlsx}
            disabled={filteredRows.length === 0 || isExporting}
            className="inline-flex w-full sm:w-auto items-center justify-center gap-2 rounded-lg bg-emerald-600 px-4 py-2.5 text-xs font-bold text-white shadow-xs hover:bg-emerald-700 active:scale-98 transition-all disabled:opacity-50 disabled:cursor-not-allowed"
            title="Exportación nativa compatible con Microsoft Excel y Google Sheets (.xlsx)"
          >
            <Download className="h-4 w-4" />
            <span>Exportar Excel (.xlsx)</span>
          </button>

          <button
            onClick={handleExportCsv}
            disabled={filteredRows.length === 0 || isExporting}
            className="inline-flex w-full sm:w-auto items-center justify-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2.5 text-xs font-semibold text-slate-700 shadow-xs hover:bg-slate-50 active:scale-98 transition-all disabled:opacity-50 disabled:cursor-not-allowed"
            title="Exportación en texto plano separado por comas (.csv)"
          >
            <FileText className="h-3.5 w-3.5 text-slate-500" />
            <span>CSV</span>
          </button>
        </div>
      </div>

      {/* Notificación flotante de descarga exitosa */}
      {exportNotice && (
        <div className="flex items-center gap-2 p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-xs text-emerald-800 animate-fadeIn">
          <ShieldCheck className="h-4 w-4 text-emerald-600 shrink-0" />
          <span className="font-medium">{exportNotice}</span>
        </div>
      )}

      {/* Selector de Pestañas del Módulo */}
      <div className="border-b border-slate-200 overflow-x-auto">
        <nav className="flex space-x-6 min-w-max">
          <button
            onClick={() => setActiveReportTab("shifts")}
            className={`pb-3 px-1 text-xs font-semibold border-b-2 flex items-center gap-2 transition-colors ${
              activeReportTab === "shifts"
                ? "border-blue-600 text-blue-700"
                : "border-transparent text-slate-500 hover:text-slate-700"
            }`}
          >
            <FileText className="w-4 h-4" />
            Jornadas y Rendimiento ({filteredRows.length})
          </button>

          <button
            onClick={() => setActiveReportTab("texts")}
            className={`pb-3 px-1 text-xs font-semibold border-b-2 flex items-center gap-2 transition-colors ${
              activeReportTab === "texts"
                ? "border-emerald-600 text-emerald-700"
                : "border-transparent text-slate-500 hover:text-slate-700"
            }`}
          >
            <MessageSquare className="w-4 h-4" />
            Auditoría de Textos Corporativos
            <span
              className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                activeReportTab === "texts"
                  ? "bg-emerald-100 text-emerald-800"
                  : "bg-slate-100 text-slate-600"
              }`}
            >
              {textInteractions.length}
            </span>
          </button>
        </nav>
      </div>

      {/* Vista de Auditoría de Textos Corporativos */}
      {activeReportTab === "texts" ? (
        <TextInteractionsTable
          records={textInteractions}
          isLoading={isLoadingTexts}
          error={textErrorMessage}
          onRetry={loadTextInteractions}
          vendedoresList={textSellersCatalog}
          title="Auditoría Consolidada de Textos y Acuerdos Comerciales"
          description="Histórico centralizado de interacciones capturadas en terminales móviles durante jornadas laborales."
        />
      ) : (
        <>
          {/* Barra de Filtros Interactivos */}
          <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-xs">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div className="flex flex-1 flex-col sm:flex-row sm:flex-wrap items-stretch sm:items-center gap-3">
                {/* Buscador predictivo */}
                <div className="relative min-w-0 w-full sm:min-w-[200px] sm:flex-1">
                  <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                  <input
                    type="text"
                    placeholder="Buscar por vendedor o correo..."
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    className="w-full rounded-lg border border-slate-200 bg-slate-50/50 pl-9 pr-3 py-2 text-xs text-slate-800 placeholder-slate-400 focus:border-blue-500 focus:bg-white focus:outline-hidden"
                  />
                </div>

                {/* Selector de Asesor */}
                <div className="flex items-center gap-1.5 w-full sm:w-auto sm:min-w-[170px]">
                  <User className="h-4 w-4 text-slate-400 shrink-0" />
                  <select
                    value={selectedSeller}
                    onChange={(e) => setSelectedSeller(e.target.value)}
                    aria-label="Filtrar por Asesor"
                    className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-2 text-xs text-slate-700 focus:border-blue-500 focus:outline-hidden"
                  >
                    <option value="TODOS">Todos los Asesores</option>
                    {availableSellers.map((name) => (
                      <option key={name} value={name}>
                        {name}
                      </option>
                    ))}
                  </select>
                </div>

                {/* Selector de Fecha de Jornada */}
                <div className="flex items-center gap-1.5 w-full sm:w-auto">
                  <Calendar className="h-4 w-4 text-slate-400 shrink-0" />
                  <input
                    type="date"
                    value={selectedDate}
                    onChange={(e) => setSelectedDate(e.target.value)}
                    aria-label="Filtrar por Fecha de Jornada"
                    className="w-full sm:w-auto rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-700 focus:border-blue-500 focus:outline-hidden"
                  />
                </div>
              </div>

              {(searchQuery || selectedSeller !== "TODOS") && (
                <button
                  onClick={handleResetFilters}
                  className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-600 hover:text-slate-900 px-3 py-1.5 rounded-lg border border-slate-200 hover:bg-slate-50 transition-colors"
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                  <span>Limpiar</span>
                </button>
              )}
            </div>
          </div>

          {/* Manejo de los 4 Estados Obligatorios de Interfaz */}
          {isLoading ? (
            <ReportsSkeletonLoader />
          ) : errorMessage ? (
            <ReportsErrorState
              errorMessage={errorMessage}
              onRetry={loadReports}
            />
          ) : filteredRows.length === 0 ? (
            <ReportsEmptyState onReset={handleResetFilters} />
          ) : (
            <>
              {/* Tarjetas KPI Resumen del Reporte */}
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-xs">
                  <div className="flex items-center justify-between">
                    <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                      Asesores en Jornada
                    </span>
                    <div className="p-2 rounded-lg bg-blue-50 text-blue-600">
                      <User className="h-4 w-4" />
                    </div>
                  </div>
                  <div className="mt-2 flex items-baseline gap-2">
                    <span className="text-2xl font-bold text-slate-900">
                      {totals.totalAsesores}
                    </span>
                    <span className="text-xs text-slate-500">registrados</span>
                  </div>
                  <p className="mt-1 text-[11px] text-slate-500">Fuerza comercial auditada</p>
                </div>

                <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-xs">
                  <div className="flex items-center justify-between">
                    <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                      Kilómetros Totales
                    </span>
                    <div className="p-2 rounded-lg bg-indigo-50 text-indigo-600">
                      <Route className="h-4 w-4" />
                    </div>
                  </div>
                  <div className="mt-2 flex items-baseline gap-2">
                    <span className="text-2xl font-bold text-slate-900">
                      {totals.kilometrosTotales.toFixed(1)} km
                    </span>
                  </div>
                  <p className="mt-1 text-[11px] text-slate-500">Trazado total acumulado</p>
                </div>

                <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-xs">
                  <div className="flex items-center justify-between">
                    <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                      Efectividad de Visitas
                    </span>
                    <div className="p-2 rounded-lg bg-emerald-50 text-emerald-600">
                      <CheckCircle2 className="h-4 w-4" />
                    </div>
                  </div>
                  <div className="mt-2 flex items-baseline gap-2">
                    <span className="text-2xl font-bold text-slate-900">
                      {totals.efectividadPromedio}%
                    </span>
                    <span className="text-xs text-emerald-600 font-semibold">
                      ({totals.visitasVerificadas} de {totals.visitasTotales})
                    </span>
                  </div>
                  <p className="mt-1 text-[11px] text-slate-500">
                    {totals.visitasFueraRango} fuera de geocerca
                  </p>
                </div>

                <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-xs">
                  <div className="flex items-center justify-between">
                    <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                      Compromisos Pactados
                    </span>
                    <div className="p-2 rounded-lg bg-purple-50 text-purple-600">
                      <DollarSign className="h-4 w-4" />
                    </div>
                  </div>
                  <div className="mt-2 flex items-baseline gap-2">
                    <span className="text-2xl font-bold text-slate-900">
                      ${totals.montoTotalUSD.toLocaleString("es-EC", {
                        minimumFractionDigits: 2,
                        maximumFractionDigits: 2,
                      })}
                    </span>
                  </div>
                  <p className="mt-1 text-[11px] text-slate-500">Total en pedidos pactados</p>
                </div>
              </div>

              {/* Tabla de Vista Previa del Reporte */}
              <div className="rounded-xl border border-slate-200 bg-white shadow-xs overflow-hidden">
                <div className="p-4 border-b border-slate-100 flex flex-col sm:flex-row sm:items-center justify-between gap-2 bg-slate-50/50">
                  <div>
                    <h3 className="text-xs font-bold uppercase tracking-wider text-slate-800">
                      Vista Previa del Reporte a Exportar ({filteredRows.length} filas)
                    </h3>
                    <p className="text-[11px] text-slate-500">
                      Archivo de salida: <code className="font-mono text-blue-600 font-bold">{buildReportFileName(selectedDate)}</code>
                    </p>
                  </div>
                  <div className="flex items-center gap-1.5 text-xs text-slate-500">
                    <Info className="h-4 w-4 text-blue-500" />
                    <span>Exportación compatible con Excel (.csv)</span>
                  </div>
                </div>

                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse">
                    <thead>
                      <tr className="bg-slate-50 border-b border-slate-200 text-[11px] font-semibold text-slate-600 uppercase tracking-wider">
                        <th className="py-3 px-4">Fecha</th>
                        <th className="py-3 px-4">Vendedor</th>
                        <th className="py-3 px-4">Horario</th>
                        <th className="py-3 px-4">Duración</th>
                        <th className="py-3 px-4 text-right">Kilómetros</th>
                        <th className="py-3 px-4 text-center">Visitas</th>
                        <th className="py-3 px-4 text-center">Efectividad</th>
                        <th className="py-3 px-4 text-right">Monto Pactado</th>
                        <th className="py-3 px-4 text-center">Estado</th>
                        <th className="py-3 px-4 text-center">Auditoría</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 text-xs">
                      {filteredRows.map((r) => (
                        <tr
                          key={r.id}
                          className="hover:bg-slate-50/80 transition-colors"
                        >
                          <td className="py-3 px-4 whitespace-nowrap text-slate-700 font-mono text-[11px]">
                            {r.fecha}
                          </td>
                          <td className="py-3 px-4 whitespace-nowrap">
                            <div>
                              <p className="font-semibold text-slate-900">{r.vendedor}</p>
                              <p className="text-[11px] text-slate-400 font-mono">{r.email}</p>
                            </div>
                          </td>
                          <td className="py-3 px-4 whitespace-nowrap text-slate-700 font-mono text-[11px]">
                            {r.hora_inicio} - {r.hora_fin}
                          </td>
                          <td className="py-3 px-4 whitespace-nowrap text-slate-600">
                            {r.duracion_horas}
                          </td>
                          <td className="py-3 px-4 whitespace-nowrap text-right font-mono font-bold text-slate-800">
                            {r.kilometros.toFixed(1)} km
                          </td>
                          <td className="py-3 px-4 whitespace-nowrap text-center">
                            <span className="inline-flex items-center gap-1">
                              <span className="text-emerald-700 font-semibold">{r.visitas_verificadas}</span>
                              <span className="text-slate-400">/</span>
                              <span className="text-slate-600">{r.visitas_totales}</span>
                            </span>
                          </td>
                          <td className="py-3 px-4 whitespace-nowrap text-center">
                            <span
                              className={`inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-bold ${
                                r.visitas_fuera_rango === 0
                                  ? "bg-emerald-50 text-emerald-700 border border-emerald-200"
                                  : "bg-amber-50 text-amber-800 border border-amber-200"
                              }`}
                            >
                              {r.efectividad_porcentaje}
                            </span>
                          </td>
                          <td className="py-3 px-4 whitespace-nowrap text-right font-mono font-bold text-purple-700">
                            ${r.monto_pactado_usd.toFixed(2)}
                          </td>
                          <td className="py-3 px-4 whitespace-nowrap text-center">
                            <span
                              className={`inline-flex items-center px-2 py-0.5 rounded-md text-[10px] font-bold uppercase tracking-wider ${
                                r.estado_turno === "FINALIZADO"
                                  ? "bg-slate-100 text-slate-700"
                                  : r.estado_turno === "ABORTADO"
                                  ? "bg-red-100 text-red-700"
                                  : "bg-blue-100 text-blue-700"
                              }`}
                            >
                              {r.estado_turno}
                            </span>
                          </td>
                          <td className="py-3 px-4 whitespace-nowrap text-center">
                            <Link
                              href={`/history/${r.id}`}
                              className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-700 hover:text-emerald-800 bg-emerald-50 px-2.5 py-1 rounded-md border border-emerald-200 hover:bg-emerald-100 transition-colors"
                              title="Inspeccionar detalle histórico e interacciones de texto"
                            >
                              <MessageSquare className="w-3 h-3" />
                              <span>Ver</span>
                              <ArrowRight className="w-3 h-3" />
                            </Link>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </>
          )}
        </>
      )}
    </div>
  );
}
