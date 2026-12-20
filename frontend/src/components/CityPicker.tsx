"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { ChevronDown, MapPin } from "lucide-react";
import type { City } from "@/lib/types";
import { DEFAULT_GENDER_SLUG } from "@/lib/types";

/**
 * Selector global de comuna: dropdown con búsqueda en cliente.
 * Lo usamos tanto en la home como en la cabecera de la página de comuna
 * ("Cambiar comuna") para que el usuario salte directo a otra ciudad sin
 * tener que pasar por la jerarquía región → ciudad.
 */
export function CityPicker({
  cities,
  label = "Elige una comuna",
  currentCitySlug,
}: {
  cities: City[];
  label?: string;
  currentCitySlug?: string;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const triggerRef = useRef<HTMLButtonElement>(null);
  const wasOpen = useRef(false);
  const pickerId = `city-picker-${currentCitySlug ?? "global"}`;

  useEffect(() => {
    if (open) {
      wasOpen.current = true;
    } else if (wasOpen.current) {
      wasOpen.current = false;
      triggerRef.current?.focus();
    }
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        setOpen(false);
        setQ("");
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);

  const filtered = useMemo(() => {
    const needle = q.trim().toLowerCase();
    if (!needle) return cities;
    return cities.filter(
      (c) =>
        c.name.toLowerCase().includes(needle) ||
        c.region.name.toLowerCase().includes(needle),
    );
  }, [cities, q]);

  function go(c: City) {
    setOpen(false);
    setQ("");
    router.push(`/chile/${c.region.slug}/${c.slug}/${DEFAULT_GENDER_SLUG}`);
  }

  return (
    <div className="relative">
      <button
        type="button"
        ref={triggerRef}
        onClick={() => setOpen((v) => !v)}
        className="flex w-full items-center justify-between gap-3 rounded-full border border-neutral-700 bg-neutral-900 px-4 py-2.5 text-sm hover:border-pink-500"
        aria-expanded={open}
        aria-controls={pickerId}
        aria-haspopup="listbox"
      >
        <span className="flex min-w-0 items-center gap-2">
          <MapPin size={16} aria-hidden className="shrink-0 text-[#e9c15c]" />
          <span className="truncate">{label}</span>
        </span>
        <ChevronDown size={16} aria-hidden className={`shrink-0 text-neutral-500 transition ${open ? "rotate-180" : ""}`} />
      </button>

      {open && (
        <div id={pickerId} className="absolute left-0 right-0 z-30 mt-2 max-h-80 overflow-hidden rounded-xl border border-neutral-800 bg-neutral-950 shadow-xl">
          <div className="border-b border-neutral-800 p-2">
            <label htmlFor={`${pickerId}-search`} className="sr-only">Buscar comuna o región</label>
            <input
              id={`${pickerId}-search`}
              autoFocus
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="Buscar comuna o región…"
              className="w-full rounded-lg bg-neutral-900 px-3 py-2 text-sm outline-none placeholder:text-neutral-500"
            />
          </div>
          <ul className="max-h-64 overflow-y-auto py-1" role="listbox" aria-label="Comunas y regiones">
            {filtered.length === 0 ? (
              // La lista solo trae comunas con perfiles: si escribe una sin
              // perfiles (p. ej. Providencia), la búsqueda sugiere las cercanas.
              <li className="space-y-2 px-4 py-3 text-sm text-neutral-400">
                <p>Aún no hay perfiles en «{q.trim()}».</p>
                <button
                  type="button"
                  onClick={() => {
                    setOpen(false);
                    router.push(`/buscar?q=${encodeURIComponent(q.trim())}`);
                  }}
                  className="font-medium text-[#e9c15c] underline underline-offset-2"
                >
                  Ver comunas cercanas
                </button>
              </li>
            ) : (
              filtered.map((c) => {
                const active = c.slug === currentCitySlug;
                return (
                  <li key={c.id}>
                    <button
                      type="button"
                      role="option"
                      aria-selected={active}
                      onClick={() => go(c)}
                      className={`flex w-full items-center justify-between gap-3 px-4 py-2 text-left text-sm hover:bg-neutral-900 ${
                        active ? "bg-neutral-900 text-pink-300" : ""
                      }`}
                    >
                      <span>{c.name}</span>
                      <span className="text-xs text-neutral-500">
                        {c.region.name}
                      </span>
                    </button>
                  </li>
                );
              })
            )}
          </ul>
        </div>
      )}
    </div>
  );
}
