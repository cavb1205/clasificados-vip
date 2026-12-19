import type { MetadataRoute } from "next";
import { getAllPopulatedCities, getProfileSlugs, getRegions } from "@/lib/api";
import { SITE_URL } from "@/lib/site";
import { DEFAULT_GENDER_SLUG } from "@/lib/types";

const BASE = SITE_URL;

// sitemap.ts se genera UNA vez en el build salvo que declare revalidate: sin
// esto, un fallo puntual del backend durante el build dejaba el sitemap sin
// perfiles hasta el siguiente deploy. Ahora se regenera periódicamente (Next
// usa el menor revalidate de sus consultas: hoy 5 min por las comunas).
export const revalidate = 3600;

// Si el backend está abajo, devolvemos lo que se pudo en vez de romper; el
// sitemap se vuelve a intentar en la siguiente ventana de revalidación.
export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const entries: MetadataRoute.Sitemap = [
    { url: BASE, priority: 1 },
    { url: `${BASE}/publica`, priority: 0.7 },
  ];

  // Solo regiones y comunas CON perfiles visibles: las vacías son páginas sin
  // contenido ("thin content") que restan calidad al sitio ante Google.
  try {
    const regions = await getRegions({ onlyPopulated: true });
    entries.push(...regions.map((region) => ({ url: `${BASE}/chile/${region.slug}`, priority: 0.8 })));
  } catch (err) {
    console.error("sitemap: no se pudieron obtener las regiones", err);
  }

  try {
    const cities = await getAllPopulatedCities();
    entries.push(
      ...cities.map((city) => ({
        // La ruta sin género redirige; el sitemap debe apuntar al canonical.
        url: `${BASE}/chile/${city.region.slug}/${city.slug}/${DEFAULT_GENDER_SLUG}`,
        priority: 0.6,
      })),
    );
  } catch (err) {
    console.error("sitemap: no se pudieron obtener las comunas", err);
  }

  // Perfiles públicos (las páginas que más buscan en Google).
  try {
    const slugs = await getProfileSlugs();
    for (const p of slugs) {
      entries.push({
        url: `${BASE}/perfil/${p.slug}`,
        lastModified: p.updated_at,
        priority: 0.7,
      });
    }
  } catch (err) {
    console.error("sitemap: no se pudieron obtener los perfiles", err);
  }

  return entries;
}
