"use client";

import { useEffect, useState } from "react";
import { usePathname } from "next/navigation";
import { auth, dashboard } from "@/lib/client-api";
import { telegramSupportLink } from "@/lib/contact-links";
import { Send } from "lucide-react";

/**
 * Botón flotante de soporte por Telegram. Solo se muestra a modelos y
 * anfitriones (no a clientes ni anónimos) y solo si el admin configuró el canal.
 */
const ROLE_LABEL: Record<string, string> = { model: "modelo", host: "anfitrión" };

export function SupportButton() {
  const pathname = usePathname();
  const [href, setHref] = useState<string | null>(null);
  const isPrivateArea =
    pathname === "/dashboard" ||
    pathname.startsWith("/dashboard/") ||
    pathname === "/anfitrion" ||
    pathname.startsWith("/anfitrion/");

  useEffect(() => {
    if (!isPrivateArea) return;

    let alive = true;
    auth
      .me()
      .then((me) => {
        const u = me as { role?: string; username?: string; email?: string } | null;
        const role = u?.role;
        if (role !== "model" && role !== "host") return;
        return dashboard.supportInfo().then((d) => {
          const link = telegramSupportLink(d.support_telegram);
          if (!alive || !link) return;
          // No incluir automáticamente el correo privado en una URL externa.
          const text =
            `Hola soporte 👋 Soy ${u?.username ?? ""}` +
            ` — ${ROLE_LABEL[role] ?? role} en PortalVip.\nMi consulta: `;
          const sep = link.includes("?") ? "&" : "?";
          setHref(`${link}${sep}text=${encodeURIComponent(text)}`);
        });
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [isPrivateArea, pathname]);

  if (!isPrivateArea || !href) return null;

  return (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      title="Soporte por Telegram"
      aria-label="Abrir soporte por Telegram en una nueva pestaña"
      className="fixed bottom-5 right-5 z-50 flex items-center gap-2 rounded-full border border-sky-500/50 bg-sky-600/90 px-4 py-3 text-sm font-medium text-white shadow-lg backdrop-blur transition hover:-translate-y-0.5 hover:bg-sky-500"
    >
      <Send size={18} aria-hidden />
      <span className="hidden sm:inline">Soporte</span>
    </a>
  );
}
