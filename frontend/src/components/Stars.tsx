import { Star } from "lucide-react";

/**
 * Calificación 0-5 con estrellas SVG y relleno proporcional (4.5 → cuatro y
 * media). Reemplaza a los caracteres ★/⯨, que algunas fuentes no tienen.
 */
export function Stars({ value, size = 14, className = "" }: { value: number; size?: number; className?: string }) {
  const clamped = Math.max(0, Math.min(5, value));
  const row = (fillClass: string) =>
    Array.from({ length: 5 }, (_, i) => (
      <Star key={i} size={size} className={`shrink-0 ${fillClass}`} fill="currentColor" strokeWidth={0} aria-hidden />
    ));
  return (
    <span
      role="img"
      aria-label={`${clamped.toFixed(1)} de 5 estrellas`}
      className={`relative inline-flex align-[-2px] ${className}`}
    >
      <span className="flex text-neutral-700">{row("")}</span>
      <span className="absolute inset-y-0 left-0 flex overflow-hidden text-amber-400" style={{ width: `${(clamped / 5) * 100}%` }}>
        {row("")}
      </span>
    </span>
  );
}
