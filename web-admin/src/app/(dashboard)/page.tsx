"use client";

import React, { useState, useEffect, useCallback, useMemo } from "react";
import Link from "next/link";
import {
  Activity,
  Radio,
  Route,
  MapPin,
  CheckCircle2,
  ShieldAlert,
  FileSpreadsheet,
  Compass,
  ArrowRight,
  Calendar,
  RefreshCw,
} from "lucide-react";
import { useAuth } from "@/hooks/useAuth";
import { createClient as createSupabaseClient } from "@/lib/supabase/client";
import { parsePostgisPoint, haversineDistance, LatLngPair } from "@/lib/geo/spatial";
import {
  DashboardKpis,
  SellerPerformanceMetric,
  HourlyDistributionMetric,
  calculateDashboardKpis,
} from "@/types/dashboard";
import { MetricCards, MetricCardsSkeleton } from "@/components/dashboard/MetricCards";
import {
  PerformanceChart,
  PerformanceChartSkeleton,
} from "@/components/dashboard/PerformanceChart";

interface JornadaDashboardRow {
  id: string;
  vendedor_id: string;
  estado: string;
  distancia_total_km: number | null;
  fecha_inicio: string;
}

interface VisitaDashboardRow {
  id: string;
  jornada_id: string;
  estado: string;
  hora_check_in: string | null;
  precios_pactados_compromisos: unknown;
}

interface UbicacionDashboardRow {
  id: string;
  jornada_id: string;
  ubicacion: unknown;
  registrado_en: string;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function toFiniteNumber(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) {
    return value;
  }
  if (typeof value === "string" && value.trim() !== "") {
    const parsed = Number.parseFloat(value);
    if (Number.isFinite(parsed)) {
      return parsed;
    }
  }
  return null;
}

/**
 * Extrae el monto total acordado de `precios_pactados_compromisos`
 * soportando distintos formatos JSON ({ totalAmount, total_amount, total, items, agreements }).
 */
function extractAgreementAmount(raw: unknown): number {
  if (!raw) return 0;

  let parsed: unknown = raw;
  if (typeof raw === "string") {
    try {
      parsed = JSON.parse(raw);
    } catch {
      return 0;
    }
  }

  if (!isRecord(parsed)) return 0;

  const directTotal =
    toFiniteNumber(parsed.totalAmount) ??
    toFiniteNumber(parsed.total_amount) ??
    toFiniteNumber(parsed.total);

  if (directTotal !== null) {
    return Math.max(0, Math.round(directTotal * 100) / 100);
  }

  const rawList = Array.isArray(parsed.agreements)
    ? parsed.agreements
    : Array.isArray(parsed.items)
    ? parsed.items
    : null;

  if (!rawList) return 0;

  let total = 0;
  for (const entry of rawList) {
    if (!isRecord(entry)) continue;

    const itemSubtotal =
      toFiniteNumber(entry.subtotal) ?? toFiniteNumber(entry.total);
    if (itemSubtotal !== null) {
      total += itemSubtotal;
      continue;
    }

    const quantity =
      toFiniteNumber(entry.quantity) ?? toFiniteNumber(entry.cantidad) ?? 0;
    const unitPrice =
      toFiniteNumber(entry.agreed_unit_price) ??
      toFiniteNumber(entry.agreedUnitPrice) ??
      toFiniteNumber(entry.unit_price) ??
      toFiniteNumber(entry.unitPrice) ??
      toFiniteNumber(entry.price) ??
      toFiniteNumber(entry.precio) ??
      0;
    const discountPct =
      toFiniteNumber(entry.discount_percentage) ??
      toFiniteNumber(entry.discountPercentage) ??
      toFiniteNumber(entry.discount) ??
      0;

    const factor = Math.max(0, 1 - discountPct / 100);
    total += quantity * unitPrice * factor;
  }

  return Math.max(0, Math.round(total * 100) / 100);
}

/**
 * 2. Estado Error: Mensaje claro en español y botón explícito de reintento (docs/DESIGN.md § 5.2)
 */
function DashboardErrorState({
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
          <ShieldAlert className="h-6 w-6" />
        </div>
        <div>
          <h3 className="text-sm font-bold text-red-900">
            No fue posible sincronizar el panel de métricas operativas
          </h3>
          <p className="text-xs text-red-700 mt-1">
            Se produjo un error al conectar con la base de datos.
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
 * 3. Estado Vacío: Cuando la fecha seleccionada no contiene registros (docs/DESIGN.md § 5.3)
 */
function DashboardEmptyState({ onResetDate }: { onResetDate: () => void }) {
  return (
    <div className="rounded-xl border border-slate-200 bg-white p-12 text-center shadow-xs flex flex-col items-center justify-center">
      <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-slate-100 text-slate-400 mb-4">
        <Calendar className="h-7 w-7" />
      </div>
      <h3 className="text-base font-semibold text-slate-900">
        No se registran actividades en esta fecha
      </h3>
      <p className="text-xs text-slate-500 max-w-sm mt-1 leading-relaxed">
        No existen jornadas laborales ni visitas comerciales archivadas para el
        día seleccionado. Seleccione otra fecha o consulte la jornada actual.
      </p>
      <button
        onClick={onResetDate}
        className="mt-4 inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-medium transition-colors shadow-xs"
      >
        <RefreshCw className="h-3.5 w-3.5" />
        <span>Ver Jornada de Hoy</span>
      </button>
    </div>
  );
}

export default function DashboardHomePage() {
  const { user } = useAuth();
  const [selectedDate, setSelectedDate] = useState<string>(() => {
    return new Date().toISOString().slice(0, 10);
  });
  const [isLoading, setIsLoading] = useState(true);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [sellers, setSellers] = useState<SellerPerformanceMetric[]>([]);
  const [hourlyData, setHourlyData] = useState<HourlyDistributionMetric[]>([]);
  const [totalClientes, setTotalClientes] = useState(0);

  // Consulta real de jornadas, visitas comerciales y telemetría GPS desde Supabase
  const loadDashboardData = useCallback(async () => {
    setIsLoading(true);
    setErrorMessage(null);

    try {
      const supabase = createSupabaseClient();

      // Consultar conteo de clientes activos de la organización
      const { count: clientCount, error: clientCountError } = await supabase
        .from("clientes")
        .select("*", { count: "exact", head: true })
        .eq("activo", true);

      if (clientCountError) {
        throw new Error(clientCountError.message);
      }

      setTotalClientes(typeof clientCount === "number" ? clientCount : 0);

      // Consultar jornadas laborales del día seleccionado
      const { data: jornadasRaw, error: jornadasError } = await supabase
        .from("jornadas_laborales")
        .select("id, vendedor_id, estado, distancia_total_km, fecha_inicio")
        .gte("fecha_inicio", `${selectedDate}T00:00:00`)
        .lte("fecha_inicio", `${selectedDate}T23:59:59.999`);

      if (jornadasError) {
        throw new Error(jornadasError.message);
      }

      const jornadas = (jornadasRaw ?? []) as JornadaDashboardRow[];
      if (jornadas.length === 0) {
        setSellers([]);
        setHourlyData([]);
        return;
      }

      const vendedorIds = Array.from(new Set(jornadas.map((j) => j.vendedor_id)));
      const jornadaIds = jornadas.map((j) => j.id);

      const [perfilesRes, visitasRes, puntosRes] = await Promise.all([
        supabase
          .from("perfiles")
          .select("id, nombre_completo")
          .in("id", vendedorIds),
        supabase
          .from("actividades_comerciales")
          .select("id, jornada_id, estado, hora_check_in, precios_pactados_compromisos")
          .in("jornada_id", jornadaIds),
        supabase
          .from("ubicaciones_gps")
          .select("id, jornada_id, ubicacion, registrado_en")
          .in("jornada_id", jornadaIds)
          .order("registrado_en", { ascending: true })
          .range(0, 4999),
      ]);

      if (visitasRes.error) {
        throw new Error(visitasRes.error.message);
      }
      if (puntosRes.error) {
        throw new Error(puntosRes.error.message);
      }

      const nombreMap = new Map(
        (perfilesRes.data ?? []).map((p: { id: string; nombre_completo: string }) => [
          p.id,
          p.nombre_completo,
        ])
      );

      const visitas = (visitasRes.data ?? []) as VisitaDashboardRow[];
      const puntos = (puntosRes.data ?? []) as UbicacionDashboardRow[];

      // Calcular distancia real con Haversine y curva horaria de kilómetros por tramo
      const pointsByShift = new Map<string, UbicacionDashboardRow[]>();
      for (const pt of puntos) {
        const list = pointsByShift.get(pt.jornada_id) ?? [];
        list.push(pt);
        pointsByShift.set(pt.jornada_id, list);
      }

      const haversineKmByShift = new Map<string, number>();
      const kmByHour = new Map<number, number>();

      for (const [shiftId, shiftPoints] of Array.from(pointsByShift.entries())) {
        let prevCoords: LatLngPair | null = null;
        let shiftMeters = 0;

        for (const pt of shiftPoints) {
          const coords = parsePostgisPoint(pt.ubicacion);
          if (!coords) continue;

          if (prevCoords) {
            const segmentMeters = haversineDistance(prevCoords, coords);
            shiftMeters += segmentMeters;

            const pointDate = new Date(pt.registrado_en);
            if (!Number.isNaN(pointDate.getTime())) {
              const hour = pointDate.getHours();
              kmByHour.set(hour, (kmByHour.get(hour) ?? 0) + segmentMeters / 1000);
            }
          }
          prevCoords = coords;
        }

        haversineKmByShift.set(shiftId, Math.round((shiftMeters / 1000) * 100) / 100);
      }

      // Agrupar visitas por jornada y por hora para la curva horaria
      const visitsByShift = new Map<string, VisitaDashboardRow[]>();
      const visitasByHour = new Map<number, number>();
      const verificadasByHour = new Map<number, number>();

      for (const v of visitas) {
        const list = visitsByShift.get(v.jornada_id) ?? [];
        list.push(v);
        visitsByShift.set(v.jornada_id, list);

        if (v.hora_check_in) {
          const visitDate = new Date(v.hora_check_in);
          if (!Number.isNaN(visitDate.getTime())) {
            const hour = visitDate.getHours();
            visitasByHour.set(hour, (visitasByHour.get(hour) ?? 0) + 1);
            if (v.estado === "VERIFIED") {
              verificadasByHour.set(hour, (verificadasByHour.get(hour) ?? 0) + 1);
            }
          }
        }
      }

      // Consolidar métricas por vendedor (soporta múltiples turnos en el mismo día)
      const sellerMap = new Map<
        string,
        {
          vendedorId: string;
          nombre: string;
          kilometros: number;
          visitasVerificadas: number;
          visitasFueraRango: number;
          montoAcordado: number;
          hasActiveShift: boolean;
        }
      >();

      for (const j of jornadas) {
        const storedKm =
          typeof j.distancia_total_km === "number" && Number.isFinite(j.distancia_total_km)
            ? j.distancia_total_km
            : 0;
        const calculatedKm = haversineKmByShift.get(j.id) ?? 0;
        const shiftKm = storedKm > 0 ? storedKm : calculatedKm;

        const shiftVisits = visitsByShift.get(j.id) ?? [];
        const verif = shiftVisits.filter((v) => v.estado === "VERIFIED").length;
        const outRange = shiftVisits.filter((v) => v.estado === "OUT_OF_RANGE").length;
        const shiftAmount = shiftVisits.reduce(
          (sum, v) => sum + extractAgreementAmount(v.precios_pactados_compromisos),
          0
        );

        const existing = sellerMap.get(j.vendedor_id);
        const isActive = j.estado === "OPEN" || j.estado === "EN_CURSO";

        if (existing) {
          existing.kilometros += shiftKm;
          existing.visitasVerificadas += verif;
          existing.visitasFueraRango += outRange;
          existing.montoAcordado += shiftAmount;
          existing.hasActiveShift = existing.hasActiveShift || isActive;
        } else {
          sellerMap.set(j.vendedor_id, {
            vendedorId: j.vendedor_id,
            nombre: nombreMap.get(j.vendedor_id) || `Asesor (${j.vendedor_id.slice(0, 8)})`,
            kilometros: shiftKm,
            visitasVerificadas: verif,
            visitasFueraRango: outRange,
            montoAcordado: shiftAmount,
            hasActiveShift: isActive,
          });
        }
      }

      const mappedSellers: SellerPerformanceMetric[] = Array.from(sellerMap.values()).map((s) => {
        const totalV = s.visitasVerificadas + s.visitasFueraRango;
        return {
          vendedorId: s.vendedorId,
          nombre: s.nombre,
          kilometros: Math.round(s.kilometros * 100) / 100,
          visitasVerificadas: s.visitasVerificadas,
          visitasFueraRango: s.visitasFueraRango,
          totalVisitas: totalV,
          tasaEfectividad: totalV > 0 ? (s.visitasVerificadas / totalV) * 100 : 100,
          montoAcordado: Math.round(s.montoAcordado * 100) / 100,
          estadoTurno: s.hasActiveShift ? "EN_RUTA" : "FINALIZADO",
        };
      });

      // Construir curva horaria real (mínimo 08:00 a 18:00, ampliable si hay actividad fuera de horario)
      const observedHours = [
        ...Array.from(kmByHour.keys()),
        ...Array.from(visitasByHour.keys()),
      ];
      const minHour = observedHours.length > 0 ? Math.min(8, ...observedHours) : 8;
      const maxHour = observedHours.length > 0 ? Math.max(18, ...observedHours) : 18;

      const builtHourlyData: HourlyDistributionMetric[] = [];
      for (let hour = minHour; hour <= maxHour; hour++) {
        builtHourlyData.push({
          hora: `${String(hour).padStart(2, "0")}:00`,
          visitas: visitasByHour.get(hour) ?? 0,
          verificadas: verificadasByHour.get(hour) ?? 0,
          kilometros: Math.round((kmByHour.get(hour) ?? 0) * 100) / 100,
        });
      }

      setSellers(mappedSellers);
      setHourlyData(builtHourlyData);
    } catch (err: unknown) {
      setSellers([]);
      setHourlyData([]);
      setErrorMessage(
        err instanceof Error
          ? err.message
          : "No fue posible sincronizar las métricas en tiempo real."
      );
    } finally {
      setIsLoading(false);
    }
  }, [selectedDate]);

  useEffect(() => {
    loadDashboardData();
  }, [loadDashboardData]);

  // Cálculo de KPIs cuantitativos consolidados (Criterio 2)
  const kpis: DashboardKpis = useMemo(() => {
    return calculateDashboardKpis(sellers, totalClientes);
  }, [sellers, totalClientes]);

  const handleResetDate = () => {
    setSelectedDate(new Date().toISOString().slice(0, 10));
  };

  return (
    <div className="space-y-6">
      {/* Banner de Bienvenida y Estado */}
      <section className="rounded-2xl bg-gradient-to-r from-slate-900 via-slate-850 to-slate-800 p-4 sm:p-6 lg:p-8 text-white shadow-md">
        <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-6">
          <div className="max-w-2xl">
            <div className="inline-flex items-center gap-2 rounded-md bg-blue-600/30 px-3 py-1 text-xs font-semibold text-blue-300 border border-blue-500/30 mb-3">
              <Compass className="h-3.5 w-3.5 text-blue-400" />
              <span>SISTEMA DE SUPERVISIÓN Y AUDITORÍA OPERATIVA</span>
            </div>
            <h1 className="text-xl sm:text-2xl lg:text-3xl font-bold tracking-tight">
              Bienvenido, {user?.full_name || "Supervisor"}
            </h1>
            <p className="mt-2 text-sm text-slate-300 leading-relaxed">
              Métricas consolidadas de cobertura comercial, kilómetros recorridos y
              validación automática de geocercas satelitales en tiempo real.
            </p>
          </div>

          {/* Barra de Filtro de Fecha y Actualización */}
          <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5 bg-white/10 p-2.5 rounded-xl backdrop-blur-sm border border-white/10 w-full md:w-auto">
            <div className="flex items-center gap-1.5 px-2 text-xs text-slate-200 min-w-0">
              <Calendar className="h-4 w-4 text-blue-400 shrink-0" />
              <input
                type="date"
                value={selectedDate}
                onChange={(e) => setSelectedDate(e.target.value)}
                aria-label="Seleccionar fecha de jornada"
                className="bg-transparent text-white text-xs font-semibold focus:outline-hidden cursor-pointer w-full sm:w-auto min-w-0"
              />
            </div>
            <button
              onClick={loadDashboardData}
              disabled={isLoading}
              className="inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-xs font-semibold transition-colors shadow-xs"
              title="Actualizar métricas en tiempo real"
            >
              <RefreshCw
                className={`h-3.5 w-3.5 ${isLoading ? "animate-spin" : ""}`}
              />
              <span>Actualizar</span>
            </button>
          </div>
        </div>
      </section>

      {/* Manejo de los 4 Estados Obligatorios de Interfaz */}
      {isLoading ? (
        <>
          <MetricCardsSkeleton />
          <PerformanceChartSkeleton />
        </>
      ) : errorMessage ? (
        <DashboardErrorState
          errorMessage={errorMessage}
          onRetry={loadDashboardData}
        />
      ) : sellers.length === 0 ? (
        <DashboardEmptyState onResetDate={handleResetDate} />
      ) : (
        <>
          {/* Tarjetas de Métricas Cuantitativas (Criterio 1 y 2) */}
          <MetricCards kpis={kpis} isLoading={false} />

          {/* Gráficos de Desempeño con Recharts (Criterio 1 y 2) */}
          <PerformanceChart
            sellers={sellers}
            hourlyData={hourlyData}
            isLoading={false}
          />
        </>
      )}

      {/* Módulos Principales de Navegación Rápida */}
      <section>
        <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-lg font-semibold text-slate-900 flex items-center gap-2">
            <Activity className="h-5 w-5 text-blue-600" />
            Módulos de Supervisión Operativa
          </h2>
          <span className="text-xs text-slate-500">Acceso Directo</span>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          <Link
            href="/live"
            className="group rounded-xl border border-slate-200 bg-white p-5 shadow-xs hover:border-blue-300 hover:shadow-md transition-all duration-150"
          >
            <div className="flex items-center justify-between mb-3">
              <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-blue-50 text-blue-600 group-hover:bg-blue-600 group-hover:text-white transition-colors">
                <Radio className="h-5 w-5" />
              </div>
              <ArrowRight className="h-4 w-4 text-slate-400 group-hover:text-blue-600 group-hover:translate-x-1 transition-all" />
            </div>
            <h3 className="font-semibold text-slate-900">Monitoreo en Vivo</h3>
            <p className="text-xs text-slate-500 mt-1">
              Visualización geográfica en tiempo real con marcadores de estados operativos y telemetría.
            </p>
          </Link>

          <Link
            href="/routes"
            className="group rounded-xl border border-slate-200 bg-white p-5 shadow-xs hover:border-blue-300 hover:shadow-md transition-all duration-150"
          >
            <div className="flex items-center justify-between mb-3">
              <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-blue-50 text-blue-600 group-hover:bg-blue-600 group-hover:text-white transition-colors">
                <Route className="h-5 w-5" />
              </div>
              <ArrowRight className="h-4 w-4 text-slate-400 group-hover:text-blue-600 group-hover:translate-x-1 transition-all" />
            </div>
            <h3 className="font-semibold text-slate-900">Histórico de Rutas</h3>
            <p className="text-xs text-slate-500 mt-1">
              Polilíneas completas de jornada, análisis de kilometraje y detección espacial de desvíos en ruta.
            </p>
          </Link>

          <Link
            href="/clients"
            className="group rounded-xl border border-slate-200 bg-white p-5 shadow-xs hover:border-blue-300 hover:shadow-md transition-all duration-150"
          >
            <div className="flex items-center justify-between mb-3">
              <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-blue-50 text-blue-600 group-hover:bg-blue-600 group-hover:text-white transition-colors">
                <MapPin className="h-5 w-5" />
              </div>
              <ArrowRight className="h-4 w-4 text-slate-400 group-hover:text-blue-600 group-hover:translate-x-1 transition-all" />
            </div>
            <h3 className="font-semibold text-slate-900">Clientes y Geocercas</h3>
            <p className="text-xs text-slate-500 mt-1">
              Catálogo de clientes con coordenadas georreferenciadas y parametrización de radio de tolerancia.
            </p>
          </Link>

          <Link
            href="/visits"
            className="group rounded-xl border border-slate-200 bg-white p-5 shadow-xs hover:border-blue-300 hover:shadow-md transition-all duration-150"
          >
            <div className="flex items-center justify-between mb-3">
              <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-blue-50 text-blue-600 group-hover:bg-blue-600 group-hover:text-white transition-colors">
                <CheckCircle2 className="h-5 w-5" />
              </div>
              <ArrowRight className="h-4 w-4 text-slate-400 group-hover:text-blue-600 group-hover:translate-x-1 transition-all" />
            </div>
            <h3 className="font-semibold text-slate-900">Visitas Comerciales</h3>
            <p className="text-xs text-slate-500 mt-1">
              Supervisión de check-ins, observaciones de campo y precios pactados con validación de geocerca.
            </p>
          </Link>

          <Link
            href="/audit"
            className="group rounded-xl border border-slate-200 bg-white p-5 shadow-xs hover:border-blue-300 hover:shadow-md transition-all duration-150"
          >
            <div className="flex items-center justify-between mb-3">
              <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-blue-50 text-blue-600 group-hover:bg-blue-600 group-hover:text-white transition-colors">
                <ShieldAlert className="h-5 w-5" />
              </div>
              <ArrowRight className="h-4 w-4 text-slate-400 group-hover:text-blue-600 group-hover:translate-x-1 transition-all" />
            </div>
            <h3 className="font-semibold text-slate-900">Bitácora de Auditoría</h3>
            <p className="text-xs text-slate-500 mt-1">
              Historial inmutable de incidentes, apagados de GPS y verificación de sellos de seguridad.
            </p>
          </Link>

          <Link
            href="/reports"
            className="group rounded-xl border border-slate-200 bg-white p-5 shadow-xs hover:border-blue-300 hover:shadow-md transition-all duration-150"
          >
            <div className="flex items-center justify-between mb-3">
              <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-blue-50 text-blue-600 group-hover:bg-blue-600 group-hover:text-white transition-colors">
                <FileSpreadsheet className="h-5 w-5" />
              </div>
              <ArrowRight className="h-4 w-4 text-slate-400 group-hover:text-blue-600 group-hover:translate-x-1 transition-all" />
            </div>
            <h3 className="font-semibold text-slate-900">Reportes de Jornada</h3>
            <p className="text-xs text-slate-500 mt-1">
              Consolidación de métricas de desempeño y exportación de reportes en formato compatible con Excel (.csv).
            </p>
          </Link>
        </div>
      </section>
    </div>
  );
}
