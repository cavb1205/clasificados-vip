"use client";

/**
 * Piezas del pago de un anuncio (monto, datos de transferencia y subida del
 * comprobante). Las usan el panel y la guía paso a paso, para que pagar se vea
 * y funcione igual en los dos lugares.
 */
import { useEffect, useRef, useState } from "react";
import { CreditCard, Upload } from "lucide-react";
import { dashboard } from "@/lib/client-api";
import { toast } from "@/components/Toaster";
import type { Plan } from "@/lib/types";

const CLP = new Intl.NumberFormat("es-CL", { style: "currency", currency: "CLP", maximumFractionDigits: 0 });

/** "Transfiere $15.000" bien visible: lo primero que necesita saber para pagar. */
export function AmountToPay({ plan }: { plan: Plan | null | undefined }) {
  if (!plan) return null;
  return (
    <p className="mt-3 text-sm text-neutral-300">
      Monto a transferir:{" "}
      <strong className="text-lg text-[#e9c15c]">{CLP.format(plan.price)}</strong>
      <span className="text-neutral-500"> · {plan.name}, {plan.duration_days} días</span>
    </p>
  );
}

/** Caja con los datos de pago configurados por el admin. */
export function PaymentBox({ info }: { info: string }) {
  if (!info.trim()) return null;
  return (
    <div className="mt-3 rounded-lg border border-neutral-700 bg-neutral-950 p-3 text-xs">
      <p className="mb-1 font-semibold text-neutral-300"><CreditCard size={15} aria-hidden className="mr-1 inline align-[-3px]" />Datos para tu transferencia</p>
      <p className="whitespace-pre-line text-neutral-400">{info}</p>
    </div>
  );
}

const MAX_RECEIPT_MB = 5;

export function ReceiptForm({ pubId, onUploaded }: { pubId: number; onUploaded: () => void }) {
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    return () => {
      if (preview) URL.revokeObjectURL(preview);
    };
  }, [preview]);

  function onSelect(e: React.ChangeEvent<HTMLInputElement>) {
    const f = e.target.files?.[0] ?? null;
    setErr("");
    if (preview) URL.revokeObjectURL(preview);

    if (!f) {
      setFile(null);
      setPreview(null);
      return;
    }
    if (!f.type.startsWith("image/")) {
      setErr("El comprobante debe ser una imagen (JPG/PNG).");
      setFile(null);
      setPreview(null);
      if (inputRef.current) inputRef.current.value = "";
      return;
    }
    if (f.size > MAX_RECEIPT_MB * 1024 * 1024) {
      setErr(`Imagen muy grande (máx ${MAX_RECEIPT_MB} MB).`);
      setFile(null);
      setPreview(null);
      if (inputRef.current) inputRef.current.value = "";
      return;
    }
    setFile(f);
    setPreview(URL.createObjectURL(f));
  }

  function clearSelection() {
    if (preview) URL.revokeObjectURL(preview);
    setFile(null);
    setPreview(null);
    setErr("");
    if (inputRef.current) inputRef.current.value = "";
  }

  async function submit() {
    if (!file) return;
    setBusy(true);
    setErr("");
    try {
      const fd = new FormData();
      fd.append("image", file);
      await dashboard.uploadReceipt(pubId, fd);
      clearSelection();
      toast("Comprobante enviado · el equipo lo revisará");
      onUploaded();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Error al subir");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="mt-3 space-y-2 text-sm">
      {!file && (
        <div className="flex flex-wrap items-center gap-3">
          <label className="btn-gold inline-flex cursor-pointer items-center gap-2 rounded-full px-5 py-2.5 font-semibold">
            <Upload size={16} aria-hidden />
            Subir foto del comprobante
            <input
              ref={inputRef}
              type="file"
              accept="image/*"
              onChange={onSelect}
              disabled={busy}
              className="sr-only"
            />
          </label>
          <span className="text-xs text-neutral-500">Captura o foto · JPG/PNG · máx {MAX_RECEIPT_MB} MB</span>
        </div>
      )}

      {preview && file && (
        <div className="flex items-start gap-3 rounded-lg border border-neutral-800 bg-neutral-950 p-2">
          {/* preview local */}
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={preview} alt="comprobante" className="h-24 w-24 rounded object-cover" />
          <div className="flex-1 text-xs">
            <p className="font-medium text-neutral-200">{file.name}</p>
            <p className="text-neutral-500">{(file.size / 1024).toFixed(0)} KB</p>
            <div className="mt-2 flex gap-2">
              <button
                onClick={submit}
                disabled={busy}
                className="btn-gold rounded-full px-4 py-1.5 font-semibold disabled:opacity-50"
              >
                {busy ? "Enviando…" : "Enviar comprobante"}
              </button>
              <button
                onClick={clearSelection}
                disabled={busy}
                className="rounded-full border border-neutral-700 px-3 py-1 text-neutral-400 hover:text-neutral-100"
              >
                Quitar
              </button>
            </div>
          </div>
        </div>
      )}

      {err && <p className="text-red-400">{err}</p>}
    </div>
  );
}
