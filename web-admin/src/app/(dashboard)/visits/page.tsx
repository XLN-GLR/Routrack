"use client";

import React, { useState, useEffect, useMemo, useCallback } from "react";
import {
  CheckCircle2,
  AlertTriangle,
  Building2,
  DollarSign,
  RefreshCw,
  AlertCircle,
  ShieldCheck,
} from "lucide-react";
import type { VisitRecord, VisitFilters, VisitKpis, VisitAgreementsPayload } from "@/types/visit";
import { parseWKTPoint, parseEwkbHexPoint } from "@/types/client";
import { createClient as createSupabaseClient } from "@/lib/supabase/client";
import VisitTable from "@/components/visits/VisitTable";
import VisitDetailModal from "@/components/visits/VisitDetailModal";

interface SellerOption {
  id: string;
  nombre: string;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function asString(value: unknown, fallback = ""): string {
  return typeof value === "string" ? value : fallback;
}

function asNullableString(value: unknown): string | null {
  return typeof value === "string" ? value : null;
}

function asNumber(value: unknown, fallback = 0): number {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim() !== "") {
    const parsed = Number.parseFloat(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return fallback;
}

function parseGeoCoords(geo: unknown): { lat: number; lng: number } {
  if (!geo) return { lat: 0, lng: 0 };
  if (typeof geo === "string") {
    const p = parseWKTPoint(geo) || parseEwkbHexPoint(geo);
    if (p) return p;
  } else if (isRecord(geo) && Array.isArray(geo.coordinates) && geo.coordinates.length >= 2) {
    const lng = asNumber(geo.coordinates[0], NaN);
    const lat = asNumber(geo.coordinates[1], NaN);
    if (Number.isFinite(lat) && Number.isFinite(lng)) {
      return { lng, lat };
    }
  }
  return { lat: 0, lng: 0 };
}

function normalizeAgreementsPayload(raw: unknown): VisitAgreementsPayload | null {
  if (!raw) return null;
  let parsed: unknown = raw;
  if (typeof raw === "string") {
    try {
      parsed = JSON.parse(raw);
    } catch {
      return null;
    }
  }
  if (!isRecord(parsed)) return null;

  const rawItems = Array.isArray(parsed.agreements)
    ? parsed.agreements
    : Array.isArray(parsed.items)
    ? parsed.items
    : [];

  const agreements = rawItems
    .filter(isRecord)
    .map((item, idx) => {
      const quantity = asNumber(item.quantity ?? item.cantidad, 0);
      const agreedUnitPrice = asNumber(
        item.agreed_unit_price ?? item.agreedUnitPrice ?? item.unit_price ?? item.unitPrice ?? item.price,
        0
      );
      const discountPct = asNumber(item.discount_percentage ?? item.discountPercentage ?? item.discount, 0);
      const computedSubtotal =
        Math.round(quantity * agreedUnitPrice * Math.max(0, 1 - discountPct / 100) * 100) / 100;
      const subtotal = asNumber(item.subtotal ?? item.total, computedSubtotal);

      return {
        id: asString(item.id, `item-${idx + 1}`),
        product_name: asString(item.product_name ?? item.productName ?? item.producto, "Producto"),
        quantity,
        agreed_unit_price: agreedUnitPrice,
        discount_percentage: discountPct,
        subtotal,
      };
    });

  const computedTotal = agreements.reduce((sum, item) => sum + item.subtotal, 0);
  const totalAmount = asNumber(
    parsed.total_amount ?? parsed.totalAmount ?? parsed.total,
    Math.round(computedTotal * 100) / 100
  );

  if (agreements.length === 0 && totalAmount === 0) {
    return null;
  }

  return {
    agreements,
    total_amount: totalAmount,
    total_items: asNumber(parsed.total_items ?? parsed.totalItems, agreements.length),
    promised_delivery_date: asNullableString(
      parsed.promised_delivery_date ?? parsed.promisedDeliveryDate
    ),
    stock_notes: asNullableString(parsed.stock_notes ?? parsed.stockNotes),
  };
}

function mapRawVisitRow(row: unknown): VisitRecord | null {
  if (!isRecord(row)) return null;
  const id = asString(row.id);
  if (!id) return null;

  const clienteRel = Array.isArray(row.clientes)
    ? (isRecord(row.clientes[0]) ? row.clientes[0] : null)
    : isRecord(row.clientes)
    ? row.clientes
    : null;

  const perfilRel = Array.isArray(row.perfiles)
    ? (isRecord(row.perfiles[0]) ? row.perfiles[0] : null)
    : isRecord(row.perfiles)
    ? row.perfiles
    : null;

  const checkIn = parseGeoCoords(row.ubicacion_check_in);
  const checkOut = row.ubicacion_check_out ? parseGeoCoords(row.ubicacion_check_out) : null;
  const clienteLoc = parseGeoCoords(clienteRel?.ubicacion);
  const rawEstado = asString(row.estado, "VERIFIED");
  const estado: VisitRecord["estado"] =
    rawEstado === "OUT_OF_RANGE" || rawEstado === "CANCELLED" ? rawEstado : "VERIFIED";

  return {
    id,
    organizacion_id: asString(row.organizacion_id),
    jornada_id: asString(row.jornada_id),
    cliente_id: asString(row.cliente_id),
    cliente_nombre: asString(clienteRel?.nombre, "Cliente en ruta"),
    cliente_nombre_comercial: asNullableString(clienteRel?.nombre_comercial),
    cliente_identificacion: asString(clienteRel?.identificacion_fiscal),
    cliente_direccion: asString(clienteRel?.direccion, "Dirección no registrada"),
    cliente_lat: clienteLoc.lat,
    cliente_lng: clienteLoc.lng,
    cliente_radio_tolerancia: asNumber(clienteRel?.radio_tolerancia_metros, 50),
    vendedor_id: asString(row.vendedor_id),
    vendedor_nombre: asString(perfilRel?.nombre_completo, "Asesor Comercial"),
    hora_check_in: asString(row.hora_check_in),
    hora_check_out: asNullableString(row.hora_check_out),
    check_in_lat: checkIn.lat,
    check_in_lng: checkIn.lng,
    check_out_lat: checkOut ? checkOut.lat : null,
    check_out_lng: checkOut ? checkOut.lng : null,
    distancia_cliente_metros: asNumber(row.distancia_cliente_metros, 0),
    estado,
    observaciones: asNullableString(row.observaciones),
    precios_pactados_compromisos: normalizeAgreementsPayload(row.precios_pactados_compromisos),
    hmac_hash: asString(row.hmac_hash),
    created_at: asString(row.created_at),
  };
}

/**
 * Skeleton Loader para el Estado Cargando (Criterio 1).
 * Replica con precisión la estructura visual de las tarjetas KPI y la tabla.
 */
function VisitsSkeletonLoader() {
  return (
    <div className="space-y-6 animate-pulse" aria-label="Cargando visitas comerciales">
      {/* Skeleton KPIs */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        {[...Array(4)].map((_, i) => (
          <div key={i} className="h-24 rounded-xl bg-slate-200/80 border border-slate-200" />
        ))}
      </div>

      {/* Skeleton Filtros */}
      <div className="h-14 rounded-xl bg-slate-200/60 border border-slate-200" />

      {/* Skeleton Tabla */}
      <div className="rounded-xl border border-slate-200 bg-white p-4 space-y-3">
        <div className="h-8 bg-slate-100 rounded-md w-full" />
        {[...Array(5)].map((_, i) => (
          <div key={i} className="h-12 bg-slate-100/70 rounded-md w-full" />
        ))}
      </div>
    </div>
  );
}

/**
 * Componente del Estado Error (Criterio 1).
 * Despliega mensaje accesible en español con botón explícito de reintento.
 */
function VisitsErrorState({
  errorMessage,
  onRetry,
}: {
  errorMessage: string;
  onRetry: () => void;
}) {
  return (
    <div className="rounded-xl border-l-4 border-red-500 bg-red-50 p-6 shadow-xs">
      <div className="flex items-start gap-3">
        <AlertCircle className="h-6 w-6 text-red-600 shrink-0 mt-0.5" />
        <div className="flex-1">
          <h3 className="text-sm font-bold text-red-900">
            No fue posible sincronizar las visitas comerciales del día
          </h3>
          <p className="text-xs text-red-700 mt-1 leading-relaxed">
            {errorMessage}
          </p>
          <div className="mt-4 flex flex-wrap items-center gap-3">
            <button
              type="button"
              onClick={onRetry}
              className="inline-flex items-center gap-2 rounded-lg bg-red-600 px-4 py-2 text-xs font-semibold text-white shadow-xs hover:bg-red-700 transition"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              <span>Reintentar Conexión</span>
            </button>
            <span className="text-[11px] text-red-600 font-mono">
              Código de error: ERR_SYNC_TIMEOUT
            </span>
          </div>
        </div>
      </div>
    </div>
  );
}

export default function VisitsPage() {
  const [visits, setVisits] = useState<VisitRecord[]>([]);
  const [activeSellers, setActiveSellers] = useState<SellerOption[]>([]);
  const [selectedVisit, setSelectedVisit] = useState<VisitRecord | null>(null);
  const [isModalOpen, setIsModalOpen] = useState(false);

  // Estados obligatorios de interfaz (Criterio 1 de TASK-020)
  const [isLoading, setIsLoading] = useState(true);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  // Filtros de navegación
  const [filters, setFilters] = useState<VisitFilters>({
    vendedor_id: "ALL",
    estado: "ALL",
    search_query: "",
    fecha: new Date().toISOString().slice(0, 10),
  });

  // Carga de visitas y perfiles activos reales desde Supabase
  const loadVisits = useCallback(async () => {
    setIsLoading(true);
    setErrorMessage(null);

    try {
      const supabase = createSupabaseClient();
      const [visitsRes, perfilesRes] = await Promise.all([
        supabase
          .from("actividades_comerciales")
          .select(`
            id,
            organizacion_id,
            jornada_id,
            cliente_id,
            vendedor_id,
            hora_check_in,
            hora_check_out,
            ubicacion_check_in,
            ubicacion_check_out,
            distancia_cliente_metros,
            estado,
            observaciones,
            precios_pactados_compromisos,
            hmac_hash,
            created_at,
            clientes (
              nombre,
              nombre_comercial,
              identificacion_fiscal,
              direccion,
              radio_tolerancia_metros,
              ubicacion
            ),
            perfiles (
              nombre_completo
            )
          `)
          .order("hora_check_in", { ascending: false }),
        supabase
          .from("perfiles")
          .select("id, nombre_completo")
          .eq("activo", true)
          .order("nombre_completo", { ascending: true }),
      ]);

      if (visitsRes.error) {
        throw new Error(visitsRes.error.message);
      }

      if (perfilesRes.data) {
        const realProfiles: SellerOption[] = perfilesRes.data
          .filter((p) => typeof p.id === "string" && typeof p.nombre_completo === "string")
          .map((p) => ({
            id: p.id,
            nombre: p.nombre_completo,
          }));
        setActiveSellers(realProfiles);
      } else {
        setActiveSellers([]);
      }

      if (visitsRes.data && visitsRes.data.length > 0) {
        const mapped: VisitRecord[] = [];
        for (const row of visitsRes.data) {
          const parsed = mapRawVisitRow(row);
          if (parsed) mapped.push(parsed);
        }
        setVisits(mapped);
      } else {
        setVisits([]);
      }
    } catch (err) {
      setVisits([]);
      setErrorMessage(
        err instanceof Error
          ? err.message
          : "Fallo de conexión de red con la base de datos."
      );
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    loadVisits();
  }, [loadVisits]);

  // Lista real de vendedores: perfiles activos combinados con quienes tengan visitas registradas
  const sellersList = useMemo<SellerOption[]>(() => {
    const map = new Map<string, string>();
    for (const s of activeSellers) {
      map.set(s.id, s.nombre);
    }
    for (const v of visits) {
      if (v.vendedor_id && v.vendedor_nombre && !map.has(v.vendedor_id)) {
        map.set(v.vendedor_id, v.vendedor_nombre);
      }
    }
    return Array.from(map.entries())
      .map(([id, nombre]) => ({ id, nombre }))
      .sort((a, b) => a.nombre.localeCompare(b.nombre, "es"));
  }, [activeSellers, visits]);

  // Selección de visita para inspección cartográfica (Criterio 2)
  const handleSelectVisit = (visit: VisitRecord) => {
    setSelectedVisit(visit);
    setIsModalOpen(true);
  };

  // Cálculo de Métricas KPI
  const kpis: VisitKpis = useMemo(() => {
    const total = visits.length;
    const verificadas = visits.filter((v) => v.estado === "VERIFIED").length;
    const fueraDeRango = visits.filter((v) => v.estado === "OUT_OF_RANGE").length;
    const tasaEfectividad = total > 0 ? Math.round((verificadas / total) * 100) : 0;
    const totalPactado = visits.reduce((acc, v) => {
      const amount = v.precios_pactados_compromisos?.total_amount || 0;
      return acc + amount;
    }, 0);

    return {
      total_visitas: total,
      verificadas,
      fuera_de_rango: fueraDeRango,
      tasa_efectividad_pct: tasaEfectividad,
      monto_total_pactado: totalPactado,
    };
  }, [visits]);

  return (
    <div className="space-y-6">
      {/* Cabecera Principal */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-emerald-600">
            <CheckCircle2 className="h-4 w-4" />
            <span>Auditoría de Fuerza Comercial</span>
          </div>
          <h1 className="text-xl sm:text-2xl font-bold tracking-tight text-slate-900 mt-1">
            Supervisión de Visitas y Acuerdos de Precios
          </h1>
          <p className="text-xs text-slate-500 mt-1">
            Audita en tiempo real las visitas en campo, verificación espacial de geocercas y acuerdos comerciales pactados.
          </p>
        </div>

        <div className="flex items-center gap-2 w-full sm:w-auto">
          <button
            type="button"
            onClick={loadVisits}
            disabled={isLoading}
            className="inline-flex w-full sm:w-auto items-center justify-center gap-2 rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 shadow-xs hover:bg-slate-50 transition disabled:opacity-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${isLoading ? "animate-spin text-blue-600" : ""}`} />
            <span>Refrescar</span>
          </button>
        </div>
      </div>

      {/* Manejo de Estados Obligatorios (Criterio 1 de TASK-020) */}
      {isLoading ? (
        <VisitsSkeletonLoader />
      ) : errorMessage ? (
        <VisitsErrorState errorMessage={errorMessage} onRetry={loadVisits} />
      ) : (
        <>
          {/* Tarjetas KPI de Resumen */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
            {/* Total Visitas */}
            <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-xs">
              <div className="flex items-center justify-between text-slate-500">
                <span className="text-xs font-medium">Total de Visitas</span>
                <Building2 className="h-4 w-4 text-blue-600" />
              </div>
              <div className="mt-2 flex items-baseline gap-2">
                <span className="text-2xl font-bold text-slate-900">{kpis.total_visitas}</span>
                <span className="text-[11px] text-slate-400 font-medium">gestiones</span>
              </div>
            </div>

            {/* Visitas Verificadas */}
            <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-xs">
              <div className="flex items-center justify-between text-slate-500">
                <span className="text-xs font-medium">Visitas en Geocerca</span>
                <ShieldCheck className="h-4 w-4 text-emerald-600" />
              </div>
              <div className="mt-2 flex items-baseline gap-2">
                <span className="text-2xl font-bold text-emerald-600">{kpis.verificadas}</span>
                <span className="text-[11px] text-emerald-700 font-semibold">
                  ({kpis.tasa_efectividad_pct}% efectividad)
                </span>
              </div>
            </div>

            {/* Fuera de Geocerca */}
            <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-xs">
              <div className="flex items-center justify-between text-slate-500">
                <span className="text-xs font-medium">Fuera de Rango</span>
                <AlertTriangle className="h-4 w-4 text-red-600" />
              </div>
              <div className="mt-2 flex items-baseline gap-2">
                <span className="text-2xl font-bold text-red-600">{kpis.fuera_de_rango}</span>
                <span className="text-[11px] text-red-700 font-medium">alertas de desvío</span>
              </div>
            </div>

            {/* Monto Total Pactado */}
            <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-xs">
              <div className="flex items-center justify-between text-slate-500">
                <span className="text-xs font-medium">Total Acuerdos Pactados</span>
                <DollarSign className="h-4 w-4 text-indigo-600" />
              </div>
              <div className="mt-2 flex items-baseline gap-2">
                <span className="text-2xl font-bold text-indigo-600 font-mono">
                  ${kpis.monto_total_pactado.toFixed(2)}
                </span>
                <span className="text-[11px] text-slate-400 font-medium">facturado</span>
              </div>
            </div>
          </div>

          {/* Tabla de Visitas y Filtros */}
          <VisitTable
            visits={visits}
            onSelectVisit={handleSelectVisit}
            filters={filters}
            onFilterChange={setFilters}
            sellers={sellersList}
          />
        </>
      )}

      {/* Modal de Detalle con Visor Cartográfico (Criterio 2) */}
      <VisitDetailModal
        visit={selectedVisit}
        isOpen={isModalOpen}
        onClose={() => {
          setIsModalOpen(false);
          setSelectedVisit(null);
        }}
      />
    </div>
  );
}
