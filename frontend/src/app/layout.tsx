import type { Metadata } from "next";
import Link from "next/link";
import Image from "next/image";
import "./globals.css";
import { AgeGate } from "@/components/AgeGate";
import { AuthNav } from "@/components/AuthNav";
import { Toaster } from "@/components/Toaster";
import { SupportButton } from "@/components/SupportButton";
import { LegalAcceptanceRedirect } from "@/components/LegalAcceptanceRedirect";
import { Analytics } from "@vercel/analytics/next";
import { SITE_URL } from "@/lib/site";
import { AGE_GATE_BOOTSTRAP } from "@/lib/age-gate";
import { DEFAULT_OG_IMAGE } from "@/lib/seo";
import { fontDisplay, fontSans } from "./fonts";

export const metadata: Metadata = {
  metadataBase: new URL(SITE_URL),
  title: {
    default: "PortalVip Chile — Directorio de anuncios",
    template: "%s · PortalVip Chile",
  },
  description:
    "Directorio de anuncios para adultos y habitaciones en Chile. Contacto directo entre usuarios.",
  alternates: { canonical: "/" },
  openGraph: {
    siteName: "PortalVip Chile",
    locale: "es_CL",
    type: "website",
    images: [{ url: DEFAULT_OG_IMAGE, width: 1200, height: 630, alt: "PortalVip Chile" }],
  },
  twitter: { card: "summary_large_image", images: [DEFAULT_OG_IMAGE] },
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html
      lang="es-CL"
      className={`${fontSans.variable} ${fontDisplay.variable} h-full antialiased`}
      style={{ colorScheme: "dark" }}
      // El script de abajo agrega data-age-ok antes de hidratar.
      suppressHydrationWarning
    >
      <head>
        <script dangerouslySetInnerHTML={{ __html: AGE_GATE_BOOTSTRAP }} />
      </head>
      <body className="min-h-full flex flex-col bg-neutral-950 text-neutral-100">
        <AgeGate />
        <LegalAcceptanceRedirect />
        <Toaster />
        <SupportButton />
        <a href="#main-content" className="skip-link">
          Saltar al contenido principal
        </a>
        <header className="gold-rule border-b border-neutral-900">
          <nav aria-label="Navegación principal" className="mx-auto flex max-w-6xl flex-wrap items-center gap-x-3 gap-y-2.5 px-4 py-3 sm:py-4">
            <Link href="/" className="flex items-center gap-2">
              <Image
                src="/brand/symbol.png"
                alt="PortalVip Chile"
                width={40}
                height={32}
                priority
                className="h-8 w-auto"
              />
              <span className="flex flex-col leading-none">
                <span className="text-gold font-display text-xl font-bold tracking-wide [text-shadow:0_1px_8px_rgba(233,193,92,0.25)]">
                  PortalVip
                </span>
                <span className="mt-0.5 text-[10px] uppercase tracking-[0.3em] text-neutral-400">
                  Chile
                </span>
              </span>
            </Link>
            <form
              action="/buscar"
              method="get"
              className="order-3 w-full sm:order-2 sm:flex-1 sm:max-w-md"
            >
              <label htmlFor="global-search" className="sr-only">Buscar perfiles</label>
              <input
                id="global-search"
                name="q"
                placeholder="Busca comuna, nombre o servicio…"
                type="search"
                className="w-full rounded-full border border-neutral-800 bg-neutral-900 px-4 py-2.5 text-base focus:border-pink-600"
              />
            </form>
            {/* En móvil, la sesión va en la misma fila que el logo (header más bajo). */}
            <div className="order-2 ml-auto min-w-0 sm:order-3">
              <AuthNav />
            </div>
          </nav>
        </header>
        <main id="main-content" tabIndex={-1} className="mx-auto w-full min-w-0 max-w-6xl flex-1 px-4 py-6 sm:py-8 [overflow-wrap:anywhere]">{children}</main>
        <footer className="mt-8 border-t border-neutral-900 bg-neutral-950">
          <div className="mx-auto grid max-w-6xl gap-8 px-4 py-10 text-sm sm:grid-cols-[1.4fr_1fr_1fr]">
            <div>
              <p className="font-display text-lg font-semibold">
                <span className="text-gold">PortalVip</span> Chile
              </p>
              <p className="mt-2 max-w-sm text-neutral-400">
                Directorio de anuncios con identidad revisada. El contacto es directo entre
                las partes: no intermediamos pagos ni reservas.
              </p>
              <p className="mt-4 inline-flex items-center gap-2 rounded-full border border-neutral-800 px-3 py-1 text-xs text-neutral-400">
                <span className="font-bold text-[#e9c15c]">18+</span> Solo para mayores de edad
              </p>
            </div>
            <nav aria-label="Anunciantes">
              <p className="text-xs font-semibold uppercase tracking-wider text-neutral-500">Anunciantes</p>
              <ul className="mt-3 space-y-2">
                <li><Link href="/publica" className="text-[#e9c15c] hover:text-[#f5d98a]">Publica con nosotras</Link></li>
                <li><Link href="/registro" className="text-neutral-300 hover:text-pink-300">Crear cuenta</Link></li>
                <li><Link href="/login" className="text-neutral-300 hover:text-pink-300">Ingresar</Link></li>
              </ul>
            </nav>
            <nav aria-label="Legal">
              <p className="text-xs font-semibold uppercase tracking-wider text-neutral-500">Legal</p>
              <ul className="mt-3 space-y-2">
                <li><Link href="/terminos" className="text-neutral-300 hover:text-pink-300">Términos de uso</Link></li>
                <li><Link href="/privacidad" className="text-neutral-300 hover:text-pink-300">Privacidad</Link></li>
              </ul>
            </nav>
          </div>
          <p className="border-t border-neutral-900 px-4 py-4 text-center text-xs text-neutral-500">
            © {new Date().getFullYear()} PortalVip Chile
          </p>
        </footer>
        <Analytics />
      </body>
    </html>
  );
}
