"use client";

import { useEffect, useState } from "react";
import { Trash2, X } from "lucide-react";

/**
 * Botón de borrar en dos toques: el primero lo convierte en "¿Borrar?" (rojo)
 * y el segundo borra. Se arrepiente sola a los 4 s. Evita borrar una foto por
 * un toque accidental en el celular, sin ventanas emergentes del navegador.
 */
export function ConfirmDeleteButton({
  onConfirm,
  label,
  disabled,
  className = "",
}: {
  onConfirm: () => void | Promise<unknown>;
  /** Qué se borra, para lectores de pantalla: "foto 2", "video", "historia". */
  label: string;
  disabled?: boolean;
  className?: string;
}) {
  const [armed, setArmed] = useState(false);

  useEffect(() => {
    if (!armed) return;
    const id = setTimeout(() => setArmed(false), 4000);
    return () => clearTimeout(id);
  }, [armed]);

  return (
    <button
      type="button"
      disabled={disabled}
      onClick={() => {
        if (armed) {
          setArmed(false);
          void onConfirm();
        } else {
          setArmed(true);
        }
      }}
      aria-label={armed ? `Confirmar: borrar ${label}` : `Borrar ${label}`}
      title={armed ? "Toca de nuevo para borrar" : "Borrar"}
      className={`absolute right-1 top-1 z-10 inline-flex items-center gap-1 rounded-full px-2 py-1 text-xs font-medium transition disabled:opacity-40 ${
        armed ? "bg-red-600 text-white" : "bg-black/70 text-red-300"
      } ${className}`}
    >
      {armed ? (
        <>
          <Trash2 size={13} aria-hidden /> ¿Borrar?
        </>
      ) : (
        <X size={14} aria-hidden />
      )}
    </button>
  );
}
