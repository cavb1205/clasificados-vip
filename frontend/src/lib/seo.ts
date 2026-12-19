import { absoluteUrl } from "./site";

/**
 * Serializa datos para un bloque JSON-LD inline sin permitir que valores
 * controlados por usuarios cierren el elemento <script>.
 */
export function serializeJsonLd(value: unknown): string {
  return JSON.stringify(value)
    .replace(/</g, "\\u003c")
    .replace(/>/g, "\\u003e")
    .replace(/&/g, "\\u0026");
}

export const SITE_NAME = "PortalVip Chile";
/** Imagen social por defecto (1200×630) para páginas sin foto propia. */
export const DEFAULT_OG_IMAGE = "/brand/og-symbol.png";

/** BreadcrumbList de schema.org a partir de pares nombre/ruta. */
export function breadcrumbJsonLd(items: { name: string; path: string }[]) {
  return {
    "@context": "https://schema.org",
    "@type": "BreadcrumbList",
    itemListElement: items.map((item, i) => ({
      "@type": "ListItem",
      position: i + 1,
      name: item.name,
      item: absoluteUrl(item.path),
    })),
  };
}

/** WebSite + buscador interno (sitelinks search box) para la portada. */
export function websiteJsonLd() {
  return {
    "@context": "https://schema.org",
    "@type": "WebSite",
    name: SITE_NAME,
    url: absoluteUrl("/"),
    inLanguage: "es-CL",
    potentialAction: {
      "@type": "SearchAction",
      target: { "@type": "EntryPoint", urlTemplate: `${absoluteUrl("/buscar")}?q={search_term_string}` },
      "query-input": "required name=search_term_string",
    },
  };
}
