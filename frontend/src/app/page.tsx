import Link from "next/link";
import { getAllPopulatedCities } from "@/lib/api";
import { CityPicker } from "@/components/CityPicker";
import { DEFAULT_GENDER_SLUG } from "@/lib/types";
import { JsonLd } from "@/components/JsonLd";
import { websiteJsonLd } from "@/lib/seo";

// La portada se regenera periódicamente; si el backend no está disponible
// durante el build o una regeneración, mostramos el estado vacío y reintentamos
// en la siguiente ventana de ISR.
export const revalidate = 300;

export default async function HomePage() {
  const cities = await getAllPopulatedCities().catch(() => []);

  // Orden por región y luego nombre: las comunas de una misma región quedan
  // juntas en la nube de pastillas, sin necesidad de encabezados.
  const sorted = [...cities].sort(
    (a, b) =>
      a.region.name.localeCompare(b.region.name) || a.name.localeCompare(b.name),
  );

  return (
    <div>
      <JsonLd id="website-jsonld" data={websiteJsonLd()} />
      <section className="mb-8 text-center sm:text-left">
        <h1 className="font-display text-4xl font-semibold tracking-tight sm:text-5xl">
          <span className="mr-2 align-middle text-vip" aria-hidden>✦</span>
          Directorio{" "}
          <span className="text-gold">de anuncios</span>{" "}
          en Chile
        </h1>
        <p className="mx-auto mt-3 max-w-2xl text-lg text-neutral-400 sm:mx-0">
          Elige tu comuna y explora perfiles de anunciantes cuya identidad fue revisada.
        </p>
      </section>

      {cities.length === 0 ? (
        <p className="text-center text-sm text-neutral-400">
          Aún no hay anuncios activos. Vuelve pronto.
        </p>
      ) : (
        <section>
          <div className="mb-6 text-center">
            <h2 className="font-display text-2xl font-semibold tracking-tight">
              <span className="text-vip" aria-hidden>📍</span> Elige tu comuna
            </h2>
            <div className="mx-auto mt-3 w-full max-w-xs">
              <CityPicker cities={cities} label="Buscar comuna…" />
            </div>
          </div>

          <ul className="flex flex-wrap justify-center gap-2.5 sm:gap-3">
            {sorted.map((city) => (
              <li key={city.id}>
                <Link
                  href={`/chile/${city.region.slug}/${city.slug}/${DEFAULT_GENDER_SLUG}`}
                  className="pill-gold flex items-center gap-1.5 rounded-full bg-neutral-900 px-5 py-2.5 text-sm font-semibold"
                >
                  {city.name}
                  {city.profile_count ? (
                    <span className="rounded-full bg-[#e9c15c]/15 px-1.5 text-xs font-bold text-[#e9c15c]">
                      {city.profile_count}
                    </span>
                  ) : null}
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
