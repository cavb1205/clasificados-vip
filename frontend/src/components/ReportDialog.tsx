"use client";

import { useEffect, useRef, useState } from "react";
import { Flag, X } from "lucide-react";
import { dashboard } from "@/lib/client-api";

/** Motivos del reporte (mismos valores que ProfileReport.Category en el backend). */
export const REPORT_REASONS = [
  { value: "minor", label: "Podría ser menor de edad", urgent: true },
  { value: "coercion", label: "Parece que la obligan o no actúa por voluntad propia", urgent: true },
  { value: "fake_photos", label: "Fotos falsas o de otra persona" },
  { value: "scam", label: "Estafa o pide pago por adelantado" },
  { value: "wrong_contact", label: "El contacto no funciona o es de otra persona" },
  { value: "other", label: "Otro motivo" },
] as const;

/**
 * Reporte de un perfil con motivos para elegir. Reemplaza al window.prompt()
 * (tosco en el celular y sin categorías). Los motivos graves llegan marcados
 * como urgentes a la cola del admin.
 */
export function ReportDialog({
  slug,
  name,
  onClose,
  onSent,
}: {
  slug: string;
  name: string;
  onClose: () => void;
  onSent: () => void;
}) {
  const [category, setCategory] = useState("");
  const [detail, setDetail] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const panelRef = useRef<HTMLDivElement>(null);

  // Esc cierra; el foco entra al diálogo y el fondo no se desplaza.
  useEffect(() => {
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    panelRef.current?.focus();
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => {
      document.body.style.overflow = prev;
      window.removeEventListener("keydown", onKey);
    };
  }, [onClose]);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!category) {
      setErr("Elige un motivo.");
      return;
    }
    setBusy(true);
    setErr("");
    try {
      await dashboard.reportProfile(slug, detail.trim(), category);
      onSent();
    } catch {
      setErr("No se pudo enviar el reporte. Intenta de nuevo.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="fixed inset-0 z-[70] flex items-end justify-center bg-black/80 sm:items-center" onClick={onClose}>
      <div
        ref={panelRef}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-labelledby="report-title"
        onClick={(e) => e.stopPropagation()}
        className="max-h-[90vh] w-full overflow-y-auto rounded-t-2xl border border-neutral-800 bg-neutral-950 p-5 outline-none sm:max-w-md sm:rounded-2xl"
      >
        <div className="flex items-start justify-between gap-3">
          <h2 id="report-title" className="flex items-center gap-2 text-lg font-semibold">
            <Flag size={18} aria-hidden className="text-red-400" /> Reportar a {name}
          </h2>
          <button type="button" onClick={onClose} aria-label="Cerrar" className="rounded-full p-1 text-neutral-400 hover:text-white">
            <X size={20} aria-hidden />
          </button>
        </div>
        <p className="mt-1 text-sm text-neutral-400">El reporte es anónimo para la anunciante. El equipo lo revisa.</p>

        <form onSubmit={submit} className="mt-4 space-y-2">
          <fieldset className="space-y-2">
            <legend className="sr-only">Motivo</legend>
            {REPORT_REASONS.map((r) => (
              <label
                key={r.value}
                className={`flex cursor-pointer items-start gap-3 rounded-xl border px-3 py-2.5 text-sm transition ${
                  category === r.value ? "border-red-500/70 bg-red-950/30" : "border-neutral-800 hover:border-neutral-600"
                }`}
              >
                <input
                  type="radio"
                  name="category"
                  value={r.value}
                  checked={category === r.value}
                  onChange={() => setCategory(r.value)}
                  className="mt-0.5 accent-red-500"
                />
                <span>
                  {r.label}
                  {"urgent" in r && r.urgent && (
                    <span className="ml-2 rounded-full bg-red-600/20 px-2 py-0.5 text-[11px] font-semibold text-red-300">
                      Urgente
                    </span>
                  )}
                </span>
              </label>
            ))}
          </fieldset>
          <label htmlFor="report-detail" className="block pt-2 text-xs text-neutral-400">
            Detalle (opcional)
          </label>
          <textarea
            id="report-detail"
            value={detail}
            onChange={(e) => setDetail(e.target.value.slice(0, 200))}
            rows={3}
            placeholder="Cuéntanos qué viste"
            className="w-full rounded-lg border border-neutral-700 bg-neutral-900 px-3 py-2 text-base"
          />
          {err && <p role="alert" className="text-sm text-red-400">{err}</p>}
          <div className="flex gap-2 pt-2">
            <button
              type="submit"
              disabled={busy}
              className="flex-1 rounded-full bg-red-600 py-2.5 text-sm font-semibold text-white hover:bg-red-500 disabled:opacity-50"
            >
              {busy ? "Enviando…" : "Enviar reporte"}
            </button>
            <button type="button" onClick={onClose} className="rounded-full border border-neutral-700 px-4 py-2.5 text-sm text-neutral-300">
              Cancelar
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
