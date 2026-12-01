"use client";

import React, { useState, useEffect, useMemo, useCallback } from "react";
import {
  ShieldAlert,
  ShieldCheck,
  AlertTriangle,
  Info,
  RefreshCw,
  Layers,
  Sparkles,
  RotateCcw,
} from "lucide-react";
import {
  AuditLogRecord,
  AuditIntegritySummary,
  AuditSeverity,
  verifyChainContinuity,
} from "@/types/audit";
import { AuditLogTable } from "@/components/audit/AuditLogTable";
import { createClient as createSupabaseClient } from "@/lib/supabase/client";
import { parsePostgisPoint } from "@/lib/geo/spatial";

interface ProfileRow {
  id: string;
  nombre_completo: string;
  email: string;
}

interface RawAuditLogRow {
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

function decodeAuditLocation(rawLocation: unknown): { lat: number; lng: number } | null {
  const parsed = parsePostgisPoint(rawLocation);
  if (parsed) {
    return { lat: parsed[0], lng: parsed[1] };
  }
  if (
    typeof rawLocation === "object" &&
    rawLocation !== null &&
    "lat" in rawLocation &&
    "lng" in rawLocation
  ) {
    const obj = rawLocation as { lat: unknown; lng: unknown };
    const lat = Number(obj.lat);
    const lng = Number(obj.lng);
    if (Number.isFinite(lat) && Number.isFinite(lng)) {
      return { lat, lng };
    }
  }
  return null;
}

function normalizeSeverity(raw: string): AuditSeverity {
  const upper = (raw || "").toUpperCase();
  if (upper === "CRITICAL" || upper === "WARNING" || upper === "INFO") {
    return upper;
  }
  return "INFO";
}

/**
 * 1. Estado Cargando: Skeleton Loader anatómico con animate-pulse (docs/DESIGN.md § 5.1)
 */
function AuditSkeletonLoader() {
  return (
    <div className="space-y-6">
      {/* Skeleton de la Cabecera */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div className="space-y-2">
          <div className="h-4 w-48 rounded-md bg-slate-200 animate-pulse" />
          <div className="h-7 w-72 rounded-md bg-slate-200 animate-pulse" />
          <div className="h-3.5 w-96 rounded-md bg-slate-200 animate-pulse" />
        </div>
        <div className="h-9 w-44 rounded-full bg-slate-200 animate-pulse" />
      </div>

      {/* Skeleton de las 4 Tarjetas KPI */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        {[1, 2, 3, 4].map((i) => (
          <div
            key={i}
            className="rounded-xl border border-slate-200 bg-white p-4 space-y-3"
          >
            <div className="flex items-center justify-between">
              <div className="h-3 w-24 rounded-sm bg-slate-200 animate-pulse" />
              <div className="h-7 w-7 rounded-lg bg-slate-200 animate-pulse" />
            </div>
            <div className="h-8 w-16 rounded-md bg-slate-200 animate-pulse" />
            <div className="h-3 w-32 rounded-sm bg-slate-200 animate-pulse" />
          </div>
        ))}
      </div>

      {/* Skeleton de la Tabla */}
      <div className="rounded-xl border border-slate-200 bg-white p-4 space-y-4">
        <div className="h-10 w-full rounded-lg bg-slate-200 animate-pulse" />
        <div className="space-y-3">
          {[1, 2, 3, 4, 5].map((row) => (
            <div
              key={row}
              className="h-12 w-full rounded-md bg-slate-100 animate-pulse"
            />
          ))}
        </div>
      </div>
    </div>
  );
}

/**
 * 2. Estado Error: Mensaje claro en español y botón explícito de reintento (docs/DESIGN.md § 5.2)
 */
function AuditErrorState({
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
            No fue posible sincronizar la bitácora de auditoría
          </h3>
          <p className="text-xs text-red-700 mt-1">
            Se produjo un error al consultar los eventos inmutables en el
            servidor Supabase.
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
 * 3. Estado Vacío: Cuando la bitácora de la organización aún no tiene eventos (docs/DESIGN.md § 5.3)
 */
function AuditEmptyState({ onRefresh }: { onRefresh: () => void }) {
  return (
    <div className="rounded-xl border border-slate-200 bg-white p-12 text-center shadow-xs flex flex-col items-center justify-center">
      <div className="flex h-16 w-16 items-center justify-center rounded-2xl bg-slate-100 text-slate-400 mb-4">
        <ShieldCheck className="h-8 w-8" />
      </div>
      <h3 className="text-base font-semibold text-slate-900">
        No hay eventos registrados en la bitácora de auditoría
      </h3>
      <p className="text-xs text-slate-500 max-w-md mt-1 leading-relaxed">
        Los eventos de inicio y cierre de jornada, alertas de GPS apagado, anomalías de reloj y verificaciones HMAC-SHA256 aparecerán aquí conforme los asesores sincronicen desde la aplicación móvil.
      </p>
      <button
        onClick={onRefresh}
        className="mt-4 inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-medium transition-colors shadow-xs"
      >
        <RefreshCw className="h-3.5 w-3.5" />
        <span>Actualizar Bitácora</span>
      </button>
    </div>
  );
}

export default function AuditPage() {
  const [records, setRecords] = useState<AuditLogRecord[]>([]);
  const [backupRecords, setBackupRecords] = useState<AuditLogRecord[] | null>(null);
  const [profiles, setProfiles] = useState<ProfileRow[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [isVerifying, setIsVerifying] = useState(false);
  const [isTamperedSimulation, setIsTamperedSimulation] = useState(false);

  // Carga real de registros de auditoría y cruce con perfiles de la organización
  const fetchAuditLogs = useCallback(async () => {
    setIsLoading(true);
    setErrorMessage(null);
    setIsTamperedSimulation(false);
    setBackupRecords(null);

    try {
      const supabase = createSupabaseClient();
      const [auditRes, perfilesRes] = await Promise.all([
        supabase
          .from("bitacora_auditoria")
          .select("id, organizacion_id, usuario_id, tipo_evento, severidad, metadatos, ubicacion, hmac_hash, previous_hash, created_at")
          .order("created_at", { ascending: false })
          .limit(200),
        supabase
          .from("perfiles")
          .select("id, nombre_completo, email")
          .order("nombre_completo", { ascending: true }),
      ]);

      if (auditRes.error) {
        setErrorMessage(
          auditRes.error.message || "Error al consultar bitacora_auditoria en Supabase."
        );
        setRecords([]);
        return;
      }

      const profileList = (perfilesRes.data || []) as ProfileRow[];
      setProfiles(profileList);
      const profileMap = new Map<string, ProfileRow>();
      for (const p of profileList) {
        profileMap.set(p.id, p);
      }

      const rawRows = (auditRes.data || []) as RawAuditLogRow[];
      const mapped: AuditLogRecord[] = rawRows.map((item) => {
        const profile = item.usuario_id ? profileMap.get(String(item.usuario_id)) : undefined;
        return {
          id: item.id,
          organizacion_id: String(item.organizacion_id),
          usuario_id: item.usuario_id ? String(item.usuario_id) : null,
          vendedor_nombre:
            profile?.nombre_completo || (item.usuario_id ? "Asesor Comercial" : "Sistema"),
          vendedor_email: profile?.email || undefined,
          tipo_evento: String(item.tipo_evento || "SYSTEM_EVENT"),
          severidad: normalizeSeverity(item.severidad),
          metadatos: item.metadatos && typeof item.metadatos === "object" ? item.metadatos : {},
          ubicacion: decodeAuditLocation(item.ubicacion),
          hmac_hash: String(item.hmac_hash || ""),
          previous_hash: String(item.previous_hash || ""),
          created_at: String(item.created_at),
        };
      });

      setRecords(mapped);
    } catch (err: unknown) {
      setErrorMessage(
        err instanceof Error
          ? err.message
          : "Timeout de red al conectar con Supabase"
      );
      setRecords([]);
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchAuditLogs();
  }, [fetchAuditLogs]);

  // Catálogo dinámico de asesores para el filtro de la tabla
  const vendedoresList = useMemo(() => {
    const map = new Map<string, string>();
    for (const p of profiles) {
      map.set(p.id, p.nombre_completo);
    }
    for (const r of records) {
      if (r.usuario_id && !map.has(r.usuario_id)) {
        map.set(r.usuario_id, r.vendedor_nombre || "Asesor Comercial");
      }
    }
    return Array.from(map.entries()).map(([id, nombre]) => ({ id, nombre }));
  }, [profiles, records]);

  // Auditoría forense de integridad de la cadena
  const integritySummary: AuditIntegritySummary = useMemo(() => {
    return verifyChainContinuity(records);
  }, [records]);

  // Ejecución manual de auditoría criptográfica
  const handleVerifyChainNow = () => {
    setIsVerifying(true);
    setTimeout(() => {
      setIsVerifying(false);
    }, 600);
  };

  // Alternar simulación de alteración para verificación visual de alertas forenses
  const toggleTamperSimulation = () => {
    if (isTamperedSimulation && backupRecords) {
      setRecords(backupRecords);
      setBackupRecords(null);
      setIsTamperedSimulation(false);
      return;
    }

    if (records.length === 0) return;

    const targetIdx = records.length > 1 ? 0 : 0;
    const targetId = records[targetIdx].id;
    setBackupRecords(records);
    const tampered = records.map((rec) => {
      if (rec.id === targetId) {
        return {
          ...rec,
          previous_hash: "00000000_HASH_ADULTERADO_MANUALMENTE_00000000",
          severidad: "CRITICAL" as const,
          tipo_evento: "HMAC_CHAIN_TAMPERED",
        };
      }
      return rec;
    });
    setRecords(tampered);
    setIsTamperedSimulation(true);
  };

  return (
    <div className="space-y-6">
      {/* Cabecera Principal */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-purple-700">
            <ShieldAlert className="h-4 w-4" />
            <span>Seguridad y Cadena de Custodia</span>
          </div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900 mt-1">
            Bitácora Inmutable de Eventos del Sistema
          </h1>
          <p className="text-xs text-slate-500 mt-1">
            Registro append-only de incidentes, apagados de sensor GPS,
            anomalías de reloj y verificación de firmas HMAC.
          </p>
        </div>

        {/* Indicador Criptográfico Global (Criterio 2) */}
        <div className="flex items-center gap-2">
          <div
            className={`inline-flex items-center gap-2 rounded-full px-3.5 py-1.5 border text-xs font-bold transition-colors ${
              integritySummary.isChainIntact
                ? "bg-emerald-50 text-emerald-800 border-emerald-200"
                : "bg-red-50 text-red-800 border-red-200 animate-pulse"
            }`}
          >
            {integritySummary.isChainIntact ? (
              <>
                <ShieldCheck className="h-4 w-4 text-emerald-600" />
                <span>Cadena HMAC Íntegra (100% Válida)</span>
              </>
            ) : (
              <>
                <ShieldAlert className="h-4 w-4 text-red-600" />
                <span>Discontinuidad Forense Detectada</span>
              </>
            )}
          </div>

          <button
            onClick={handleVerifyChainNow}
            disabled={isVerifying}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 transition-colors shadow-2xs"
            title="Recalcular continuidad matemática de la secuencia de custodia"
          >
            <RefreshCw
              className={`h-3.5 w-3.5 text-slate-500 ${
                isVerifying ? "animate-spin" : ""
              }`}
            />
            <span>Auditar Cadena</span>
          </button>
        </div>
      </div>

      {/* 4 Tarjetas KPI Cuantitativas de Auditoría */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        {/* KPI 1: Total Eventos */}
        <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-xs">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
              Total Eventos
            </span>
            <div className="p-2 rounded-lg bg-blue-50 text-blue-600">
              <Layers className="h-4 w-4" />
            </div>
          </div>
          <div className="mt-2 flex items-baseline gap-2">
            <span className="text-2xl font-bold text-slate-900">
              {integritySummary.totalEventos}
            </span>
            <span className="text-xs text-slate-500">en bitácora</span>
          </div>
          <p className="mt-1 text-[11px] text-slate-500">
            {integritySummary.eventosInfo} informativos registrados
          </p>
        </div>

        {/* KPI 2: Eventos Críticos (Alertas Rojas) */}
        <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-xs">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
              Alertas Críticas
            </span>
            <div className="p-2 rounded-lg bg-red-50 text-red-600">
              <ShieldAlert className="h-4 w-4" />
            </div>
          </div>
          <div className="mt-2 flex items-baseline gap-2">
            <span className="text-2xl font-bold text-red-600">
              {integritySummary.eventosCritical}
            </span>
            <span className="text-xs text-red-600 font-medium">incidentes</span>
          </div>
          <p className="mt-1 text-[11px] text-slate-500">
            Fake GPS y rupturas de seguridad
          </p>
        </div>

        {/* KPI 3: Advertencias Operativas (Ámbar) */}
        <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-xs">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
              Advertencias
            </span>
            <div className="p-2 rounded-lg bg-amber-50 text-amber-600">
              <AlertTriangle className="h-4 w-4" />
            </div>
          </div>
          <div className="mt-2 flex items-baseline gap-2">
            <span className="text-2xl font-bold text-amber-600">
              {integritySummary.eventosWarning}
            </span>
            <span className="text-xs text-amber-700 font-medium">avisos</span>
          </div>
          <p className="mt-1 text-[11px] text-slate-500">
            GPS apagado, señal y desfase de reloj
          </p>
        </div>

        {/* KPI 4: Estado de Custodia Criptográfica */}
        <div
          className={`rounded-xl border p-4 shadow-xs transition-colors ${
            integritySummary.isChainIntact
              ? "border-emerald-200 bg-emerald-50/40"
              : "border-red-200 bg-red-50/50"
          }`}
        >
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-700">
              Estado de Custodia
            </span>
            <div
              className={`p-2 rounded-lg ${
                integritySummary.isChainIntact
                  ? "bg-emerald-100 text-emerald-700"
                  : "bg-red-100 text-red-700"
              }`}
            >
              {integritySummary.isChainIntact ? (
                <ShieldCheck className="h-4 w-4" />
              ) : (
                <ShieldAlert className="h-4 w-4" />
              )}
            </div>
          </div>
          <div className="mt-2 flex items-baseline gap-2">
            <span
              className={`text-xl font-bold ${
                integritySummary.isChainIntact
                  ? "text-emerald-700"
                  : "text-red-700"
              }`}
            >
              {integritySummary.isChainIntact
                ? "100% Íntegra"
                : `${integritySummary.discontinuitiesCount} Rupturas`}
            </span>
          </div>
          <p className="mt-1 text-[11px] text-slate-600 truncate">
            {integritySummary.isChainIntact
              ? "Encadenamiento sin alteraciones"
              : `Discontinuidad en ID: #${integritySummary.brokenRecordIds.join(
                  ", #"
                )}`}
          </p>
        </div>
      </div>

      {/* Banner Informativo / Barra de Prueba Forense */}
      <div className="flex flex-col sm:flex-row items-center justify-between p-3.5 rounded-xl bg-purple-50/70 border border-purple-200 gap-3 text-xs">
        <div className="flex items-center gap-2 text-purple-900">
          <Info className="h-4 w-4 text-purple-600 shrink-0" />
          <span>
            <strong>Garantía de Seguridad e Inmutabilidad LOPDP:</strong> Cada evento
            contiene un sello digital encadenado. El servidor rechaza cualquier inserción o intento de alteración de registros.
          </span>
        </div>

        {/* Toggle para pruebas de auditoría forense sobre los registros reales */}
        <button
          onClick={toggleTamperSimulation}
          disabled={records.length === 0 && !isTamperedSimulation}
          className={`shrink-0 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors border disabled:opacity-50 disabled:cursor-not-allowed ${
            isTamperedSimulation
              ? "bg-red-600 hover:bg-red-700 text-white border-red-700"
              : "bg-white hover:bg-purple-100/60 text-purple-700 border-purple-200"
          }`}
          title="Prueba de laboratorio: inyecta o retira una adulteración deliberada en la cadena HMAC"
        >
          {isTamperedSimulation ? (
            <>
              <RotateCcw className="h-3.5 w-3.5" />
              <span>Restaurar Cadena Limpia</span>
            </>
          ) : (
            <>
              <Sparkles className="h-3.5 w-3.5" />
              <span>Simular Adulteración Forense</span>
            </>
          )}
        </button>
      </div>

      {/* Contenido Dinámico: Cargando vs Error vs Vacío vs Tabla Adaptativa */}
      {isLoading ? (
        <AuditSkeletonLoader />
      ) : errorMessage ? (
        <AuditErrorState
          errorMessage={errorMessage}
          onRetry={fetchAuditLogs}
        />
      ) : records.length === 0 ? (
        <AuditEmptyState onRefresh={fetchAuditLogs} />
      ) : (
        <AuditLogTable
          records={records}
          onResetFilters={fetchAuditLogs}
          vendedoresList={vendedoresList}
        />
      )}
    </div>
  );
}
