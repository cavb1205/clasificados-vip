import Link from "next/link";
import type { Metadata } from "next";
import { MapPin, SearchX } from "lucide-react";
import { getAllPopulatedCities, searchProfiles } from "@/lib/api";
import type { City, Paginated, PublicProfile } from "@/lib/types";
import { ProfileCard } from "@/components/ProfileCard";
import { positivePage } from "@/lib/navigation";

type Search = Promise<Record<string, string | string[] | undefined>>;

/** Cómo entendió el backend la frase (apps/profiles/search.py). */
interface SearchPlan {
  cities: { name: string; slug: string; region_slug: string }[];
  regions: { name: string; slug: string }[];
  genders: string[];
  tags: string[];
  words: string[];
  ignored: string[];
}
type SearchResult = Paginated<PublicProfile> & { search?: SearchPlan };

const GENDER_LABEL: Record<string, string> = { female: "Mujeres", trans: "Trans", male: "Hombres" };
const GENDER_SLUG: Record<string, string> = { female: "mujeres", trans: "trans", male: "hombres" };
const EXAMPLES = ["Santiago", "trans", "masajes", "rubias en Viña", "hombres"];

export const metadata: Metadata = {
  title: "Buscar",
  description: "Busca perfiles por comuna, nombre, categoría o servicio.",
  robots: { index: false },
};

function pick(v: string | string[] | undefined): string | undefined {
  return Array.isArray(v) ? v[0] : v;
}

function CityChips({ cities, title }: { cities: City[]; title: string }) {
  if (cities.length === 0) return null;
  return (
    <section>
      <h2 className="mb-2 text-sm font-medium text-neutral-300">{title}</h2>
      <ul className="flex flex-wrap gap-2">
        {cities.map((c) => (
          <li key={`${c.region.slug}/${c.slug}`}>
            <Link
              href={`/chile/${c.region.slug}/${c.slug}`}
              className="inline-flex items-center gap-1.5 rounded-full border border-neutral-700 px-3 py-1.5 text-sm hover:border-[#caa24a]"
            >
              <MapPin size={14} aria-hidden className="text-[#e9c15c]" />
              {c.name}
              {c.profile_count ? <span className="text-neutral-500">· {c.profile_count}</span> : null}
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}

export default async function SearchPage({ searchParams }: { searchParams: Search }) {
  const sp = await searchParams;
  const q = (pick(sp.q) ?? "").trim();
  const pageNum = positivePage(pick(sp.page));
  const page = String(pageNum);

  const data = q ? ((await searchProfiles({ q, page })) as SearchResult) : null;
  const plan = data?.search;
  const totalPages = data ? Math.max(1, Math.ceil(data.count / 12)) : 0;
  const empty = !q || data?.count === 0;

  // Para los callejones sin salida: comunas con perfiles y, si se pidió una
  // categoría concreta, perfiles de esa categoría en todo el país.
  const populated = empty ? await getAllPopulatedCities().catch(() => [] as City[]) : [];
  const askedRegions = new Set([
    ...(plan?.cities.map((c) => c.region_slug) ?? []),
    ...(plan?.regions.map((r) => r.slug) ?? []),
  ]);
  const nearby = populated.filter((c) => askedRegions.has(c.region.slug));
  const others = populated.filter((c) => !askedRegions.has(c.region.slug));
  const onlyGender = plan?.genders.length === 1 ? plan.genders[0] : undefined;
  const fallback =
    data?.count === 0
      ? await searchProfiles({ gender: onlyGender }).catch(() => null)
      : null;

  const city = plan?.cities.length === 1 ? plan.cities[0] : undefined;
  const understood = plan
    ? [
        ...plan.cities.map((c) => c.name),
        ...plan.regions.map((r) => r.name),
        ...plan.genders.map((g) => GENDER_LABEL[g] ?? g),
        ...plan.tags,
        ...plan.words.map((w) => `“${w}”`),
      ]
    : [];

  const withPage = (n: number) => {
    const p = new URLSearchParams({ q });
    if (n > 1) p.set("page", String(n));
    return `/buscar?${p.toString()}`;
  };

  return (
    <div className="space-y-6">
      <form method="get" className="flex gap-2">
        <input
          id="search-query"
          name="q"
          defaultValue={q}
          type="search"
          aria-label="Término de búsqueda"
          placeholder="Comuna, nombre o servicio…"
          className="min-w-0 flex-1 rounded-full border border-neutral-700 bg-neutral-900 px-4 py-2 text-base"
        />
        <button type="submit" className="shrink-0 whitespace-nowrap rounded-full btn-gold px-5 py-2 font-medium">
          Buscar
        </button>
      </form>

      {!q && (
        <div className="space-y-5">
          <p className="text-neutral-400">
            Escribe una comuna, un nombre, una categoría o un servicio. Por ejemplo:
          </p>
          <ul className="flex flex-wrap gap-2">
            {EXAMPLES.map((e) => (
              <li key={e}>
                <Link href={`/buscar?q=${encodeURIComponent(e)}`} className="rounded-full border border-neutral-700 px-3 py-1.5 text-sm hover:border-[#caa24a]">
                  {e}
                </Link>
              </li>
            ))}
          </ul>
          <CityChips cities={populated} title="Comunas con perfiles" />
        </div>
      )}

      {data && (
        <>
          <div className="space-y-1 text-sm text-neutral-400">
            <p>
              {data.count} resultado{data.count === 1 ? "" : "s"}
              {understood.length > 0 && <> · <span className="text-neutral-300">{understood.join(" · ")}</span></>}
            </p>
            {plan && plan.ignored.length > 0 && (
              <p className="text-xs text-neutral-500">
                No encontramos “{plan.ignored.join(" ")}”; te mostramos el resto de la búsqueda.
              </p>
            )}
            {city && data.count > 0 && (
              <Link
                href={`/chile/${city.region_slug}/${city.slug}${onlyGender ? `/${GENDER_SLUG[onlyGender]}` : ""}`}
                className="inline-block text-[#e9c15c] underline underline-offset-2"
              >
                Ver todo {city.name} con filtros
              </Link>
            )}
          </div>

          {data.results.length === 0 ? (
            <div className="space-y-6">
              <div className="flex items-start gap-3 rounded-2xl border border-neutral-800 p-4">
                <SearchX size={22} aria-hidden className="mt-0.5 shrink-0 text-neutral-500" />
                <div>
                  <p className="font-medium">
                    {city
                      ? `Por ahora no hay perfiles${onlyGender ? ` de ${GENDER_LABEL[onlyGender].toLowerCase()}` : ""} en ${city.name} que coincidan.`
                      : "Ningún perfil coincide con esa búsqueda."}
                  </p>
                  <p className="mt-1 text-sm text-neutral-400">
                    Prueba con una comuna cercana o con menos palabras.
                  </p>
                </div>
              </div>
              <CityChips cities={nearby} title="Comunas cercanas con perfiles" />
              <CityChips cities={others} title={nearby.length ? "Otras comunas" : "Comunas con perfiles"} />
              {fallback && fallback.results.length > 0 && (
                <section>
                  <h2 className="mb-3 text-sm font-medium text-neutral-300">
                    {onlyGender ? `${GENDER_LABEL[onlyGender]} en otras comunas` : "Perfiles destacados"}
                  </h2>
                  <ul className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-3">
                    {fallback.results.slice(0, 6).map((p) => (
                      <li key={p.slug}>
                        <ProfileCard profile={p} />
                      </li>
                    ))}
                  </ul>
                </section>
              )}
            </div>
          ) : (
            <ul className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-3">
              {data.results.map((p) => (
                <li key={p.slug}>
                  <ProfileCard profile={p} />
                </li>
              ))}
            </ul>
          )}
          {totalPages > 1 && (
            <nav className="flex items-center justify-between text-sm">
              {data.previous ? (
                <Link
                  href={withPage(pageNum - 1)}
                  className="rounded-full border border-neutral-700 px-4 py-1.5 hover:border-pink-600"
                >
                  ← Anterior
                </Link>
              ) : (
                <span />
              )}
              <span className="text-neutral-500">
                Página {pageNum} de {totalPages}
              </span>
              {data.next ? (
                <Link
                  href={withPage(pageNum + 1)}
                  className="rounded-full border border-neutral-700 px-4 py-1.5 hover:border-pink-600"
                >
                  Siguiente →
                </Link>
              ) : (
                <span />
              )}
            </nav>
          )}
        </>
      )}
    </div>
  );
}
