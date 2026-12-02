"use client";

import React, { useEffect } from "react";
import {
  X,
  ShieldCheck,
  ShieldAlert,
  Calendar,
  User,
  MapPin,
  FileText,
} from "lucide-react";
import {
  AuditLogRecord,
  formatSeverityBadge,
  formatEventTypeLabel,
  formatAuditTimestamp,
  formatMetadataForHuman,
} from "@/types/audit";

interface AuditDetailModalProps {
  event: AuditLogRecord | null;
  onClose: () => void;
  expectedPreviousHash?: string;
}

export function AuditDetailModal({
  event,
  onClose,
}: AuditDetailModalProps) {
  useEffect(() => {
    function handleKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") onClose();
    }
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [onClose]);

  if (!event) return null;

  const severityConfig = formatSeverityBadge(event.severidad);
  const typeConfig = formatEventTypeLabel(event.tipo_evento);
  const humanDetails = formatMetadataForHuman(event.metadatos, false);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="audit-modal-title"
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-xs transition-opacity"
      onClick={onClose}
    >
      <div
        className="relative w-full max-w-2xl max-h-[90vh] overflow-y-auto rounded-2xl bg-white shadow-2xl border border-slate-200"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Encabezado del Modal con Severidad */}
        <div
          className={`flex items-start justify-between p-6 border-b border-slate-100 ${
            event.severidad === "CRITICAL"
              ? "bg-red-50/50"
              : event.severidad === "WARNING"
              ? "bg-amber-50/40"
              : "bg-blue-50/30"
          }`}
        >
          <div className="flex items-start gap-3">
            <div
              className={`p-2.5 rounded-xl border ${
                event.severidad === "CRITICAL"
                  ? "bg-red-100 text-red-700 border-red-200"
                  : event.severidad === "WARNING"
                  ? "bg-amber-100 text-amber-800 border-amber-200"
                  : "bg-blue-100 text-blue-700 border-blue-200"
              }`}
            >
              {event.severidad === "CRITICAL" ? (
                <ShieldAlert className="h-6 w-6" />
              ) : (
                <ShieldCheck className="h-6 w-6" />
              )}
            </div>
            <div>
              <div className="flex items-center gap-2">
                <span
                  className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-xs font-semibold border ${severityConfig.badgeClass}`}
                >
                  <span
                    className={`h-1.5 w-1.5 rounded-full ${severityConfig.dotClass}`}
                  />
                  {severityConfig.label}
                </span>
              </div>
              <h2
                id="audit-modal-title"
                className="text-lg font-bold text-slate-900 mt-1"
              >
                {typeConfig.label}
              </h2>
              <p className="text-xs text-slate-600 mt-0.5">
                {typeConfig.description}
              </p>
            </div>
          </div>

          <button
            onClick={onClose}
            className="p-1.5 text-slate-400 hover:text-slate-600 rounded-lg hover:bg-slate-100 transition-colors"
            title="Cerrar ventana (Escape)"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Contenido del Evento */}
        <div className="p-6 space-y-6">
          {/* Bloque de Información Principal */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="flex items-center gap-3 p-3 rounded-xl bg-slate-50 border border-slate-100">
              <Calendar className="h-4 w-4 text-slate-500 shrink-0" />
              <div className="min-w-0">
                <p className="text-[11px] font-medium text-slate-500 uppercase">
                  Fecha y Hora
                </p>
                <p className="text-xs font-semibold text-slate-800 truncate">
                  {formatAuditTimestamp(event.created_at)}
                </p>
              </div>
            </div>

            <div className="flex items-center gap-3 p-3 rounded-xl bg-slate-50 border border-slate-100">
              <User className="h-4 w-4 text-slate-500 shrink-0" />
              <div className="min-w-0">
                <p className="text-[11px] font-medium text-slate-500 uppercase">
                  Asesor Comercial
                </p>
                <p className="text-xs font-semibold text-slate-800 truncate">
                  {event.vendedor_nombre || "Sistema"}
                </p>
              </div>
            </div>
          </div>

          {/* Ubicación Geográfica si existe */}
          {event.ubicacion && (
            <div className="flex items-center justify-between p-3.5 rounded-xl bg-slate-50 border border-slate-100 text-xs">
              <div className="flex items-center gap-2.5">
                <MapPin className="h-4 w-4 text-blue-600 shrink-0" />
                <div>
                  <p className="text-[11px] font-medium text-slate-500 uppercase">
                    Ubicación Registrada
                  </p>
                  <p className="font-semibold text-slate-800">
                    {event.ubicacion.lat.toFixed(6)}, {event.ubicacion.lng.toFixed(6)}
                  </p>
                </div>
              </div>
              <span className="text-[11px] text-slate-500">Coordenadas del dispositivo</span>
            </div>
          )}

          {/* Resumen de Detalles en Lenguaje Natural */}
          <div className="space-y-2.5">
            <div className="flex items-center gap-2">
              <FileText className="h-4 w-4 text-slate-500" />
              <h4 className="text-xs font-semibold text-slate-700 uppercase tracking-wider">
                Resumen de Detalles Registrados
              </h4>
            </div>

            {humanDetails.length === 0 ? (
              <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-4 text-xs text-slate-500">
                Sin detalles adicionales para este evento.
              </div>
            ) : (
              <div className="rounded-xl border border-slate-200 bg-slate-50/50 divide-y divide-slate-100">
                {humanDetails.map((item) => (
                  <div
                    key={item.key}
                    className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-1 px-4 py-3 text-xs"
                  >
                    <span className="font-medium text-slate-600">
                      {item.label}
                    </span>
                    <span className="font-semibold text-slate-900 sm:text-right break-words">
                      {item.value}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>

        {/* Pie del Modal */}
        <div className="flex items-center justify-end gap-3 p-4 bg-slate-50 border-t border-slate-100 rounded-b-2xl">
          <button
            onClick={onClose}
            className="px-4 py-2 text-xs font-semibold text-slate-700 bg-white border border-slate-200 rounded-lg hover:bg-slate-100 transition-colors"
          >
            Cerrar
          </button>
        </div>
      </div>
    </div>
  );
}

