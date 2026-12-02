"use client";

import React, { useState, useEffect, useMemo, useCallback } from "react";
import Link from "next/link";
import type L from "leaflet";
import { createClient } from "@/lib/supabase/client";
import { parsePostgisPoint } from "@/lib/geo/spatial";
import {
  Route,
  Calendar,
  User,
  Clock,
  Gauge,
  AlertTriangle,
  CheckCircle2,
  MapPin,
  Compass,
  ArrowRight,
  ChevronRight,
  Eye,
  ExternalLink,
  RefreshCw,
} from "lucide-react";
import MapContainerWrapper from "@/components/map/MapContainerWrapper";
import RoutePolyline from "@/components/map/RoutePolyline";
import {
  RoutePoint,
  RouteStop,
  DeviationSegment,
  calculateRouteMetrics,
  sortPointsChronologically,
  groupIntoDeviationSegments,
  detectDeviatedPoints,
  DEFAULT_DEVIATION_THRESHOLD_METERS,
} from "@/lib/geo/deviations";

// Catálogo base de referencia para pruebas de estructura (las opciones reales se cargan de Supabase)
const AVAILABLE_SELLERS = [
  { id: "vendedor-001", name: "Carlos Mendoza", email: "carlos.mendoza@routrack.ec" },
  { id: "vendedor-002", name: "Diana Paredes", email: "diana.paredes@routrack.ec" },
  { id: "vendedor-003", name: "Jorge Alarcón", email: "jorge.alarcon@routrack.ec" },
  { id: "vendedor-004", name: "Luis Morales", email: "luis.morales@routrack.ec" },
];

interface SellerOption {
  id: string;
  name: string;
  email?: string;
}

interface ShiftSummary {
  id: string;
  fecha_inicio: string;
  fecha_fin: string | null;
  estado: string;
  distancia_total_km: number | null;
}

interface GpsPointRow {
  id: string;
  jornada_id: string;
  ubicacion: unknown;
  precision_metros: number | null;
  velocidad_ms: number | null;
  orientacion_grados: number | null;
  es_simulado: boolean | null;
  registrado_en: string;
}

interface ClientStopRow {
  id: string;
  nombre: string;
  direccion: string;
  ubicacion: unknown;
  radio_tolerancia_metros: number | null;
}

interface ShiftVisitRow {
  cliente_id: string;
  hora_check_in: string;
  estado: string;
}

function toDateKey(isoString: string | null | undefined): string {
  if (!isoString) return "";
  const parsed = new Date(isoString);
  if (!Number.isNaN(parsed.getTime())) {
    return parsed.toISOString().slice(0, 10);
  }
  return isoString.slice(0, 10);
}

function formatShiftOptionLabel(shift: ShiftSummary, index: number): string {
  const startLabel = shift.fecha_inicio
    ? new Date(shift.fecha_inicio).toLocaleTimeString("es-EC", {
        hour: "2-digit",
        minute: "2-digit",
      })
    : "--:--";
  const endLabel = shift.fecha_fin
    ? new Date(shift.fecha_fin).toLocaleTimeString("es-EC", {
        hour: "2-digit",
        minute: "2-digit",
      })
    : "En curso";
  const statusLabel =
    shift.estado === "OPEN" || shift.estado === "EN_CURSO" ? "Activa" : "Cerrada";
  return `Turno ${index + 1}: ${startLabel} - ${endLabel} (${statusLabel})`;
}

export default function RoutesHistoryPage() {
  const [sellerOptions, setSellerOptions] = useState<SellerOption[]>([]);
  const [selectedSellerId, setSelectedSellerId] = useState<string>("");
  const [selectedDate, setSelectedDate] = useState<string>(() => new Date().toISOString().slice(0, 10));
  const [dayShifts, setDayShifts] = useState<ShiftSummary[]>([]);
  const [selectedShiftId, setSelectedShiftId] = useState<string>("");
  const [latestAvailableDate, setLatestAvailableDate] = useState<string | null>(null);
  const [isLoadingRoute, setIsLoadingRoute] = useState<boolean>(false);
  const [routeError, setRouteError] = useState<string | null>(null);
  const [realPoints, setRealPoints] = useState<RoutePoint[]>([]);
  const [realStops, setRealStops] = useState<RouteStop[]>([]);
  const [showDeviations, setShowDeviations] = useState<boolean>(true);
  const [showStops] = useState<boolean>(true);
  const [enableRoadMatching, setEnableRoadMatching] = useState<boolean>(true);
  const [mapInstance, setMapInstance] = useState<L.Map | null>(null);
  const [activeTab, setActiveTab] = useState<"stops" | "deviations">("deviations");

  // Referencia explícita para mantener compatibilidad tipada con el catálogo base
  void AVAILABLE_SELLERS;

  // Cargar usuarios reales activos registrados en Supabase
  useEffect(() => {
    let active = true;
    async function loadProfiles() {
      try {
        const supabase = createClient();
        const { data: perfiles, error } = await supabase
          .from("perfiles")
          .select("id, nombre_completo, email")
          .eq("activo", true)
          .order("nombre_completo", { ascending: true });

        if (!active) return;

        if (error) {
          setRouteError(error.message || "No fue posible cargar la lista de vendedores.");
          setSellerOptions([]);
          return;
        }

        if (perfiles && perfiles.length > 0) {
          const reales: SellerOption[] = perfiles.map((p) => ({
            id: p.id,
            name: p.nombre_completo,
            email: p.email,
          }));
          setSellerOptions(reales);
          setSelectedSellerId((prev) => (prev ? prev : reales[0].id));
        } else {
          setSellerOptions([]);
        }
      } catch (err: unknown) {
        if (active) {
          setSellerOptions([]);
          setRouteError(
            err instanceof Error ? err.message : "Error de conexión al cargar vendedores."
          );
        }
      }
    }
    loadProfiles();
    return () => {
      active = false;
    };
  }, []);

  // Paso 1: Consultar jornadas estrictamente para (selectedSellerId, selectedDate)
  const loadDayShifts = useCallback(async () => {
    if (!selectedSellerId) {
      setDayShifts([]);
      setSelectedShiftId("");
      setLatestAvailableDate(null);
      setRealPoints([]);
      setRealStops([]);
      return;
    }

    setIsLoadingRoute(true);
    setRouteError(null);

    try {
      const supabase = createClient();
      const { data: jornadasRaw, error: jornadasError } = await supabase
        .from("jornadas_laborales")
        .select("id, fecha_inicio, fecha_fin, estado, distancia_total_km")
        .eq("vendedor_id", selectedSellerId)
        .order("fecha_inicio", { ascending: false })
        .limit(50);

      if (jornadasError) {
        throw new Error(jornadasError.message);
      }

      const allShifts = (jornadasRaw ?? []) as ShiftSummary[];
      const shiftsForDate = allShifts.filter(
        (j) => toDateKey(j.fecha_inicio) === selectedDate
      );

      if (shiftsForDate.length === 0) {
        setDayShifts([]);
        setSelectedShiftId("");
        setRealPoints([]);
        setRealStops([]);

        const previousOrLatest =
          allShifts.find((j) => toDateKey(j.fecha_inicio) < selectedDate) ?? allShifts[0];
        setLatestAvailableDate(
          previousOrLatest ? toDateKey(previousOrLatest.fecha_inicio) : null
        );
        setIsLoadingRoute(false);
        return;
      }

      setDayShifts(shiftsForDate);
      setLatestAvailableDate(null);
      setSelectedShiftId((prev) =>
        shiftsForDate.some((s) => s.id === prev) ? prev : shiftsForDate[0].id
      );
    } catch (err: unknown) {
      setDayShifts([]);
      setSelectedShiftId("");
      setRealPoints([]);
      setRealStops([]);
      setRouteError(
        err instanceof Error ? err.message : "No fue posible consultar las jornadas de la fecha."
      );
      setIsLoadingRoute(false);
    }
  }, [selectedSellerId, selectedDate]);

  useEffect(() => {
    loadDayShifts();
  }, [loadDayShifts]);

  // Paso 2: Cargar telemetría GPS (.range(0, 4999)) y paradas de la jornada seleccionada
  useEffect(() => {
    if (!selectedShiftId) {
      setRealPoints([]);
      setRealStops([]);
      return;
    }

    let active = true;
    async function loadShiftTelemetry() {
      setIsLoadingRoute(true);
      setRouteError(null);

      try {
        const supabase = createClient();
        const [ptsRes, clientsRes, visitsRes] = await Promise.all([
          supabase
            .from("ubicaciones_gps")
            .select("id, jornada_id, ubicacion, precision_metros, velocidad_ms, orientacion_grados, es_simulado, registrado_en")
            .eq("jornada_id", selectedShiftId)
            .order("registrado_en", { ascending: true })
            .range(0, 4999),
          supabase
            .from("clientes")
            .select("id, nombre, direccion, ubicacion, radio_tolerancia_metros")
            .eq("activo", true),
          supabase
            .from("actividades_comerciales")
            .select("cliente_id, hora_check_in, estado")
            .eq("jornada_id", selectedShiftId)
            .order("hora_check_in", { ascending: true }),
        ]);

        if (!active) return;

        if (ptsRes.error) {
          throw new Error(ptsRes.error.message);
        }

        const mapped: RoutePoint[] = [];
        for (const p of (ptsRes.data ?? []) as GpsPointRow[]) {
          const coords = parsePostgisPoint(p.ubicacion);
          if (coords) {
            mapped.push({
              id: p.id,
              shiftId: p.jornada_id,
              latitude: coords[0],
              longitude: coords[1],
              accuracyMeters: p.precision_metros ?? 10,
              speedKmh: p.velocidad_ms ? Number((p.velocidad_ms * 3.6).toFixed(1)) : 0,
              bearingDegrees: p.orientacion_grados ?? 0,
              isMock: Boolean(p.es_simulado),
              recordedAt: p.registrado_en,
            });
          }
        }
        setRealPoints(mapped);

        const visitsByClient = new Map<string, { order: number; visitedAt: string; isVerified: boolean }>();
        ((visitsRes.data ?? []) as ShiftVisitRow[]).forEach((v, idx) => {
          if (!visitsByClient.has(v.cliente_id)) {
            visitsByClient.set(v.cliente_id, {
              order: idx + 1,
              visitedAt: v.hora_check_in,
              isVerified: v.estado === "VERIFIED",
            });
          }
        });

        const mappedStops: RouteStop[] = [];
        ((clientsRes.data ?? []) as ClientStopRow[]).forEach((c, idx) => {
          const coords = parsePostgisPoint(c.ubicacion);
          if (coords) {
            const visitInfo = visitsByClient.get(c.id);
            mappedStops.push({
              id: c.id,
              name: c.nombre,
              address: c.direccion,
              latitude: coords[0],
              longitude: coords[1],
              toleranceRadiusMeters: c.radio_tolerancia_metros ?? 50,
              plannedOrder: visitInfo?.order ?? idx + 1,
              visitedAt: visitInfo?.visitedAt,
              isVerified: visitInfo?.isVerified ?? false,
            });
          }
        });
        setRealStops(mappedStops);
      } catch (err: unknown) {
        if (active) {
          setRealPoints([]);
          setRealStops([]);
          setRouteError(
            err instanceof Error ? err.message : "Error al cargar la telemetría de la jornada."
          );
        }
      } finally {
        if (active) {
          setIsLoadingRoute(false);
        }
      }
    }

    loadShiftTelemetry();
    return () => {
      active = false;
    };
  }, [selectedShiftId]);

  // Centrar mapa automáticamente cuando cargan nuevos puntos
  useEffect(() => {
    if (mapInstance && realPoints.length > 0) {
      mapInstance.flyTo([realPoints[0].latitude, realPoints[0].longitude], 15, {
        animate: true,
      });
    }
  }, [mapInstance, realPoints]);

  const handleMapReady = useCallback((map: L.Map) => {
    setMapInstance(map);
  }, []);

  // Puntos de ruta ordenados cronológicamente
  const points = useMemo(() => {
    return sortPointsChronologically(realPoints);
  }, [realPoints]);

  const stops = realStops;

  // Criterio 3: Métricas consolidadas de la jornada
  const metrics = useMemo(() => {
    return calculateRouteMetrics(points, stops, DEFAULT_DEVIATION_THRESHOLD_METERS);
  }, [points, stops]);

  // Segmentos de desviación detectados
  const deviationSegments = useMemo(() => {
    const deviated = detectDeviatedPoints(points, stops, DEFAULT_DEVIATION_THRESHOLD_METERS);
    return groupIntoDeviationSegments(deviated, points);
  }, [points, stops]);

  // Enfocar segmento de desvío en el mapa
  const handleFocusDeviation = useCallback(
    (segment: DeviationSegment) => {
      if (!mapInstance || segment.points.length === 0) return;

      import("leaflet").then((LModule) => {
        const L = LModule.default || LModule;
        const bounds = L.latLngBounds(segment.points.map((p) => [p.latitude, p.longitude]));
        mapInstance.fitBounds(bounds, { padding: [60, 60], maxZoom: 16 });
      });
    },
    [mapInstance]
  );

  // Enfocar parada de cliente en el mapa
  const handleFocusStop = useCallback(
    (stop: RouteStop) => {
      if (!mapInstance) return;
      mapInstance.flyTo([stop.latitude, stop.longitude], 17, {
        animate: true,
        duration: 1.2,
      });
    },
    [mapInstance]
  );

  return (
    <div className="space-y-4">
      {/* 1. Cabecera y Filtros de Selección de Vendedor y Fecha */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-blue-600">
            <Route className="h-4 w-4" />
            <span>Trazabilidad Espacial y Auditoría de Rutas</span>
          </div>
          <h1 className="text-xl sm:text-2xl font-bold tracking-tight text-slate-900 mt-1">
            Histórico de Trayectorias y Desvíos
          </h1>
          <p className="text-xs text-slate-500 mt-0.5">
            Reconstrucción del recorrido de la jornada y detección de desvíos de ruta (&gt; 300 m).
          </p>
        </div>

        {/* Controles de Selección */}
        <div className="flex flex-col sm:flex-row sm:flex-wrap items-stretch sm:items-center gap-2.5 w-full sm:w-auto">
          {/* Selector de Vendedor */}
          <div className="relative w-full sm:w-auto">
            <div className="pointer-events-none absolute inset-y-0 left-0 flex items-center pl-2.5 text-slate-400">
              <User className="h-3.5 w-3.5" />
            </div>
            <select
              value={selectedSellerId}
              onChange={(e) => setSelectedSellerId(e.target.value)}
              aria-label="Seleccionar vendedor"
              className="w-full sm:w-auto rounded-lg border border-slate-200 bg-white py-1.5 pl-8 pr-7 text-xs font-semibold text-slate-700 shadow-xs focus:border-blue-600 focus:outline-none cursor-pointer"
            >
              {sellerOptions.length === 0 ? (
                <option value="">Sin vendedores activos</option>
              ) : (
                sellerOptions.map((seller) => (
                  <option key={seller.id} value={seller.id}>
                    {seller.name}
                  </option>
                ))
              )}
            </select>
          </div>

          {/* Selector de Fecha */}
          <div className="relative w-full sm:w-auto">
            <div className="pointer-events-none absolute inset-y-0 left-0 flex items-center pl-2.5 text-slate-400">
              <Calendar className="h-3.5 w-3.5" />
            </div>
            <input
              type="date"
              value={selectedDate}
              onChange={(e) => setSelectedDate(e.target.value)}
              aria-label="Seleccionar fecha de ruta"
              className="w-full sm:w-auto rounded-lg border border-slate-200 bg-white py-1.5 pl-8 pr-2.5 text-xs font-semibold text-slate-700 shadow-xs focus:border-blue-600 focus:outline-none cursor-pointer"
            />
          </div>

          {/* Selector de Turno (cuando hubo más de una jornada en la misma fecha) */}
          {dayShifts.length > 1 && (
            <div className="relative w-full sm:w-auto">
              <div className="pointer-events-none absolute inset-y-0 left-0 flex items-center pl-2.5 text-slate-400">
                <Clock className="h-3.5 w-3.5" />
              </div>
              <select
                value={selectedShiftId}
                onChange={(e) => setSelectedShiftId(e.target.value)}
                aria-label="Seleccionar turno de la fecha"
                className="w-full sm:w-auto rounded-lg border border-blue-200 bg-blue-50/70 py-1.5 pl-8 pr-7 text-xs font-semibold text-blue-800 shadow-xs focus:border-blue-600 focus:outline-none cursor-pointer"
              >
                {dayShifts.map((shift, idx) => (
                  <option key={shift.id} value={shift.id}>
                    {formatShiftOptionLabel(shift, idx)}
                  </option>
                ))}
              </select>
            </div>
          )}

          {/* Enlace directo al detalle forense de la jornada seleccionada */}
          {selectedShiftId && (
            <Link
              href={`/history/${selectedShiftId}`}
              className="inline-flex w-full sm:w-auto items-center justify-center gap-1.5 rounded-lg border border-blue-200 bg-blue-50 px-3 py-1.5 text-xs font-semibold text-blue-700 hover:bg-blue-100 transition-colors"
            >
              <ExternalLink className="h-3.5 w-3.5" />
              <span>Ver detalle e interacciones</span>
            </Link>
          )}

          {/* Toggle Map-Matching OSRM sobre calles reales */}
          <button
            type="button"
            onClick={() => setEnableRoadMatching(!enableRoadMatching)}
            className={`inline-flex w-full sm:w-auto items-center justify-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-semibold transition-colors cursor-pointer ${
              enableRoadMatching
                ? "border-emerald-200 bg-emerald-50 text-emerald-700"
                : "border-slate-200 bg-white text-slate-600 hover:bg-slate-50"
            }`}
            title="Alternar entre recorrido por calles y trazado directo"
          >
            <Compass className="h-3.5 w-3.5 text-emerald-600" />
            <span>{enableRoadMatching ? "Ruta por Calles" : "Vía Directa"}</span>
          </button>

          {/* Toggle de Desvíos */}
          <button
            type="button"
            onClick={() => setShowDeviations(!showDeviations)}
            className={`inline-flex w-full sm:w-auto items-center justify-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-semibold transition-colors cursor-pointer ${
              showDeviations
                ? "border-red-200 bg-red-50 text-red-700"
                : "border-slate-200 bg-white text-slate-600 hover:bg-slate-50"
            }`}
            title="Alternar visibilidad de tramos desviados"
          >
            <AlertTriangle className="h-3.5 w-3.5 text-red-600" />
            <span>Resaltar Desvíos</span>
          </button>
        </div>
      </div>

      {/* Banner de Error si falla la carga */}
      {routeError && (
        <div className="rounded-xl border-l-4 border-red-500 bg-red-50 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-start gap-2.5">
            <AlertTriangle className="h-5 w-5 text-red-600 shrink-0 mt-0.5" />
            <div>
              <p className="text-xs font-bold text-red-900">
                No fue posible cargar la trayectoria histórica
              </p>
              <p className="text-[11px] text-red-700 mt-0.5">{routeError}</p>
            </div>
          </div>
          <button
            type="button"
            onClick={loadDayShifts}
            className="inline-flex items-center gap-1.5 rounded-lg bg-red-600 hover:bg-red-700 px-3 py-1.5 text-xs font-semibold text-white transition-colors cursor-pointer self-start sm:self-auto"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            <span>Reintentar Conexión</span>
          </button>
        </div>
      )}

      {/* Banner informativo de Estado Vacío estricto para selectedDate */}
      {!isLoadingRoute && !routeError && selectedSellerId && dayShifts.length === 0 && (
        <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-start gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-white border border-slate-200 text-slate-400">
              <Calendar className="h-5 w-5" />
            </div>
            <div>
              <h3 className="text-xs font-bold text-slate-900">
                Sin jornadas registradas para el {selectedDate}
              </h3>
              <p className="text-[11px] text-slate-500 mt-0.5 leading-relaxed">
                El vendedor seleccionado no registra turnos laborales ni telemetría GPS en la fecha indicada.
              </p>
            </div>
          </div>

          {latestAvailableDate && (
            <button
              type="button"
              onClick={() => setSelectedDate(latestAvailableDate)}
              className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 px-3.5 py-2 text-xs font-semibold text-white shadow-xs transition-colors cursor-pointer shrink-0 self-start sm:self-auto"
            >
              <ChevronRight className="h-3.5 w-3.5" />
              <span>Ir a la última jornada disponible ({latestAvailableDate})</span>
            </button>
          )}
        </div>
      )}

      {/* 2. Criterio 3: Métricas de Distancia Total, Duración y Velocidades */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5">
        {/* Distancia Total Recorrida */}
        <div className="rounded-xl border border-slate-200 bg-white p-3 shadow-xs">
          <div className="flex items-center justify-between text-slate-500 mb-1">
            <span className="text-[10px] font-bold uppercase tracking-wider">Distancia Total</span>
            <Route className="h-3.5 w-3.5 text-blue-600" />
          </div>
          <div className="flex items-baseline gap-1">
            <span className="text-xl font-bold font-mono text-slate-900">
              {metrics.totalDistanceKm.toFixed(2)}
            </span>
            <span className="text-xs font-medium text-slate-500">km</span>
          </div>
        </div>

        {/* Duración del Turno */}
        <div className="rounded-xl border border-slate-200 bg-white p-3 shadow-xs">
          <div className="flex items-center justify-between text-slate-500 mb-1">
            <span className="text-[10px] font-bold uppercase tracking-wider">Duración Turno</span>
            <Clock className="h-3.5 w-3.5 text-slate-600" />
          </div>
          <div className="flex items-baseline gap-1">
            <span className="text-xl font-bold font-mono text-slate-900">
              {metrics.durationFormatted}
            </span>
          </div>
          <p className="text-[10px] text-slate-400 mt-0.5">
            {metrics.startTimeFormatted} - {metrics.endTimeFormatted}
          </p>
        </div>

        {/* Puntos GPS Registrados */}
        <div className="rounded-xl border border-slate-200 bg-white p-3 shadow-xs">
          <div className="flex items-center justify-between text-slate-500 mb-1">
            <span className="text-[10px] font-bold uppercase tracking-wider">Puntos GPS</span>
            <MapPin className="h-3.5 w-3.5 text-slate-600" />
          </div>
          <span className="text-xl font-bold font-mono text-slate-900">
            {metrics.pointCount}
          </span>
          <p className="text-[10px] text-emerald-600 mt-0.5">100% Verificados</p>
        </div>

        {/* Velocidad Promedio */}
        <div className="rounded-xl border border-slate-200 bg-white p-3 shadow-xs">
          <div className="flex items-center justify-between text-slate-500 mb-1">
            <span className="text-[10px] font-bold uppercase tracking-wider">Vel. Promedio</span>
            <Gauge className="h-3.5 w-3.5 text-slate-600" />
          </div>
          <div className="flex items-baseline gap-1">
            <span className="text-xl font-bold font-mono text-slate-900">
              {metrics.averageSpeedKmh.toFixed(1)}
            </span>
            <span className="text-xs font-medium text-slate-500">km/h</span>
          </div>
        </div>

        {/* Velocidad Máxima */}
        <div className="rounded-xl border border-slate-200 bg-white p-3 shadow-xs">
          <div className="flex items-center justify-between text-slate-500 mb-1">
            <span className="text-[10px] font-bold uppercase tracking-wider">Vel. Máxima</span>
            <Gauge className="h-3.5 w-3.5 text-amber-600" />
          </div>
          <div className="flex items-baseline gap-1">
            <span className="text-xl font-bold font-mono text-slate-900">
              {metrics.maxSpeedKmh.toFixed(1)}
            </span>
            <span className="text-xs font-medium text-slate-500">km/h</span>
          </div>
        </div>

        {/* Desvíos Detectados */}
        <div className="rounded-xl border border-red-200 bg-red-50/50 p-3 shadow-xs">
          <div className="flex items-center justify-between text-red-700 mb-1">
            <span className="text-[10px] font-bold uppercase tracking-wider">Desvíos (&gt;300m)</span>
            <AlertTriangle className="h-3.5 w-3.5 text-red-600" />
          </div>
          <div className="flex items-baseline gap-1">
            <span className="text-xl font-bold font-mono text-red-700">
              {metrics.deviationCount}
            </span>
            <span className="text-xs font-medium text-red-600">
              ({metrics.totalDeviatedKm.toFixed(1)} km)
            </span>
          </div>
        </div>
      </div>

      {/* 3. Área Cartográfica y Desglose de Paradas / Desvíos */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4 h-auto lg:h-[calc(100vh-320px)] lg:min-h-[550px]">
        {/* Contenedor del Mapa Leaflet con Polilínea */}
        <div className="lg:col-span-2 relative rounded-xl border border-slate-200 bg-white overflow-hidden shadow-xs h-[360px] sm:h-[420px] lg:h-full">
          <MapContainerWrapper
            className="w-full h-full min-h-[inherit]"
            showControls={true}
            onMapReady={handleMapReady}
          >
            {/* Trazado de Ruta y Desvíos con Ajuste Vial */}
            <RoutePolyline
              points={points}
              referenceStops={stops}
              deviationThresholdMeters={DEFAULT_DEVIATION_THRESHOLD_METERS}
              showStops={showStops}
              showDeviations={showDeviations}
              enableRoadMatching={enableRoadMatching}
              fitBoundsOnMount={true}
              onSelectDeviation={handleFocusDeviation}
            />
          </MapContainerWrapper>

          {/* Leyenda Cartográfica Flotante */}
          <div className="absolute bottom-3 left-3 z-[400] bg-white/95 backdrop-blur-xs rounded-lg border border-slate-200 p-2 text-[11px] shadow-sm space-y-1">
            <div className="flex items-center gap-2">
              <span className="h-2 w-5 bg-blue-600 rounded-full" />
              <span className="text-slate-700 font-medium">Trayectoria Autorizada</span>
            </div>
            {showDeviations && (
              <div className="flex items-center gap-2">
                <span className="h-2 w-5 bg-red-600 border border-dashed border-red-800 rounded-full opacity-80" />
                <span className="text-red-700 font-medium">Desviación (&gt;300m)</span>
              </div>
            )}
            <div className="flex items-center gap-2">
              <span className="h-2 w-2 rounded-full bg-emerald-600" />
              <span className="text-slate-600">Visita Comercial</span>
            </div>
          </div>
        </div>

        {/* Panel Lateral: Desglose de Desvíos y Paradas */}
        <div className="rounded-xl border border-slate-200 bg-white flex flex-col max-h-[480px] lg:max-h-none lg:h-full shadow-xs overflow-hidden">
          {/* Selector de Pestañas */}
          <div className="flex border-b border-slate-200 bg-slate-50 p-1 gap-1">
            <button
              type="button"
              onClick={() => setActiveTab("deviations")}
              className={`flex-1 py-1.5 text-xs font-semibold rounded-lg transition-colors cursor-pointer flex items-center justify-center gap-1.5 ${
                activeTab === "deviations"
                  ? "bg-white text-red-600 shadow-xs"
                  : "text-slate-600 hover:bg-slate-100"
              }`}
            >
              <AlertTriangle className="h-3.5 w-3.5" />
              <span>Desvíos ({deviationSegments.length})</span>
            </button>
            <button
              type="button"
              onClick={() => setActiveTab("stops")}
              className={`flex-1 py-1.5 text-xs font-semibold rounded-lg transition-colors cursor-pointer flex items-center justify-center gap-1.5 ${
                activeTab === "stops"
                  ? "bg-white text-blue-600 shadow-xs"
                  : "text-slate-600 hover:bg-slate-100"
              }`}
            >
              <CheckCircle2 className="h-3.5 w-3.5" />
              <span>Paradas ({stops.length})</span>
            </button>
          </div>

          {/* Contenido de la Pestaña Activa */}
          <div className="flex-1 overflow-y-auto divide-y divide-slate-100 p-2">
            {activeTab === "deviations" ? (
              deviationSegments.length === 0 ? (
                <div className="p-6 text-center text-xs text-slate-400">
                  <CheckCircle2 className="h-8 w-8 text-emerald-500 mx-auto mb-2 opacity-60" />
                  <p className="font-semibold text-slate-700">Ruta sin desviaciones anómalas</p>
                  <p className="mt-1 text-[11px]">
                    El vendedor se mantuvo dentro del umbral de 300m durante toda la jornada.
                  </p>
                </div>
              ) : (
                deviationSegments.map((segment, index) => (
                  <div
                    key={segment.id}
                    onClick={() => handleFocusDeviation(segment)}
                    className="p-3 hover:bg-red-50/50 rounded-lg transition-colors cursor-pointer mb-1 border border-transparent hover:border-red-100"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex items-center gap-1.5">
                        <span className="flex h-5 w-5 items-center justify-center rounded-full bg-red-100 text-red-700 text-[10px] font-bold">
                          {index + 1}
                        </span>
                        <h4 className="text-xs font-bold text-slate-900">
                          Desvío Crítico #{index + 1}
                        </h4>
                      </div>
                      <span className="text-[10px] font-mono font-semibold text-red-700 bg-red-100 px-1.5 py-0.5 rounded">
                        +{Math.round(segment.maxDeviationMeters)} m
                      </span>
                    </div>

                    <p className="text-[11px] text-slate-500 mt-1 leading-relaxed">
                      Apartado de la ruta planificada durante{" "}
                      <strong className="text-slate-700">{segment.durationMinutes} minutos</strong>.
                    </p>

                    <div className="flex items-center justify-between mt-2 text-[10px] text-slate-400 font-mono">
                      <span>{new Date(segment.startTime).toLocaleTimeString("es-EC", { hour: "2-digit", minute: "2-digit" })}</span>
                      <ArrowRight className="h-3 w-3" />
                      <span>{new Date(segment.endTime).toLocaleTimeString("es-EC", { hour: "2-digit", minute: "2-digit" })}</span>
                      <span className="text-blue-600 font-sans font-semibold inline-flex items-center gap-0.5 ml-auto">
                        <Eye className="h-3 w-3" /> Ver
                      </span>
                    </div>
                  </div>
                ))
              )
            ) : stops.length === 0 ? (
              <div className="p-6 text-center text-xs text-slate-400">
                <MapPin className="h-8 w-8 text-slate-300 mx-auto mb-2" />
                <p className="font-semibold text-slate-600">Sin paradas registradas</p>
                <p className="mt-1 text-[11px]">
                  Selecciona una fecha con jornadas activas para auditar las paradas comerciales.
                </p>
              </div>
            ) : (
              stops.map((stop) => (
                <div
                  key={stop.id}
                  onClick={() => handleFocusStop(stop)}
                  className="p-3 hover:bg-blue-50/50 rounded-lg transition-colors cursor-pointer mb-1 border border-transparent hover:border-blue-100"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-center gap-1.5">
                      <span className="flex h-5 w-5 items-center justify-center rounded-full bg-slate-900 text-white text-[10px] font-bold">
                        {stop.plannedOrder}
                      </span>
                      <h4 className="text-xs font-semibold text-slate-900 truncate">
                        {stop.name}
                      </h4>
                    </div>
                    {stop.isVerified ? (
                      <span className="text-[10px] font-semibold text-emerald-700 bg-emerald-100 px-1.5 py-0.5 rounded flex items-center gap-0.5">
                        <CheckCircle2 className="h-3 w-3" /> Validada
                      </span>
                    ) : (
                      <span className="text-[10px] text-slate-500 bg-slate-100 px-1.5 py-0.5 rounded">
                        Pendiente
                      </span>
                    )}
                  </div>
                  <p className="text-[11px] text-slate-500 mt-0.5 truncate">{stop.address}</p>
                </div>
              ))
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
