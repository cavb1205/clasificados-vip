import Link from "next/link";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import {
  getAllPopulatedCities,
  getCityStories,
  getCities,
  getProfiles,
  getServices,
  searchProfiles,
  type ProfileQuery,
} from "@/lib/api";
import { MapPin, SearchX, Sparkles } from "lucide-react";
import { ProfileCard } from "@/components/ProfileCard";
import { CityStories } from "@/components/CityStories";
import { FiltersDrawer } from "@/components/FiltersDrawer";
import { GenderTabs } from "@/components/GenderTabs";
import { CityPicker } from "@/components/CityPicker";
import { JsonLd } from "@/components/JsonLd";
import { breadcrumbJsonLd } from "@/lib/seo";
import { positivePage } from "@/lib/navigation";
import {
  CATEGORY_LABEL,
  GENDER_BY_SLUG,
  GENDER_LABEL,
  type GenderSlug,
  type ServiceCategory,
} from "@/lib/types";

type Params = Promise<{ region: string; city: string; gender: string }>;
type Search = Promise<Record<string, string | string[] | undefined>>;

function isGenderSlug(s: string): s is GenderSlug {
  return s === "todos" || s === "mujeres" || s === "trans" || s === "hombres";
}

function titleize(slug: string) {
  return slug.replace(/-/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
}

function pickString(v: string | string[] | undefined): string | undefined {
  return Array.isArray(v) ? v[0] : v;
}
const ORDER_OPTIONS = [
  ["", "Destacadas"],
  ["recent", "Más recientes"],
  ["rate_asc", "Menor tarifa"],
  ["rate_desc", "Mayor tarifa"],
] as const;
const VALID_ORDERS = new Set<string>(ORDER_OPTIONS.map(([v]) => v).filter(Boolean));

function pickArray(v: string | string[] | undefined): string[] | undefined {
  if (!v) return undefined;
  return Array.isArray(v) ? v : [v];
}

export async function generateMetadata({
  params,
  searchParams,
}: {
  params: Params;
  searchParams: Search;
}): Promise<Metadata> {
  const { region, city, gender } = await params;
  if (!isGenderSlug(gender)) return {};
  const queryParams = await searchParams;
  const [regionCities, populated] = await Promise.all([
    getCities(region).catch(() => []),
    getAllPopulatedCities().catch(() => null),
  ]);
  const cityName = regionCities.find((item) => item.slug === city)?.name ?? titleize(city);
  // Comuna sin anuncios = página vacía: fuera del índice (si la consulta falla,
  // no decidimos nada y queda indexable).
  const isEmpty = populated !== null && !populated.some((c) => c.slug === city && c.region.slug === region);
  const title =
    gender === "todos"
      ? `Anuncios en ${cityName}`
      : `${GENDER_LABEL[gender]} en ${cityName}`;
  const description =
    gender === "todos"
      ? `Perfiles con identidad verificada en ${cityName}.`
      : `${GENDER_LABEL[gender]} con identidad verificada en ${cityName}.`;
  return {
    title,
    description,
    alternates: { canonical: `/chile/${region}/${city}/${gender}` },
    // Las variantes filtradas/paginadas no deben competir con la URL canónica,
    // y una comuna vacía no aporta contenido.
    robots:
      isEmpty || Object.keys(queryParams).length > 0 ? { index: false, follow: true } : undefined,
  };
}

export default async function CityPage({
  params,
  searchParams,
}: {
  params: Params;
  searchParams: Search;
}) {
  const { region, city, gender } = await params;
  if (!isGenderSlug(gender)) notFound();
  const sp = await searchParams;

  const query: ProfileQuery = {
    // `todos` no envía filtro → backend devuelve mujeres + trans + hombres.
    gender: GENDER_BY_SLUG[gender],
    tag: pickArray(sp.tag) ?? pickArray(sp.service),
    min_age: pickString(sp.min_age),
    max_age: pickString(sp.max_age),
    min_rate: pickString(sp.min_rate),
    max_rate: pickString(sp.max_rate),
    page: String(positivePage(pickString(sp.page))),
    available_now: pickString(sp.available_now),
    order: VALID_ORDERS.has(pickString(sp.order) ?? "") ? pickString(sp.order) : undefined,
  };
  const availableNow = query.available_now === "true";

  const [data, services, allCities, cityStories, regionCities] = await Promise.all([
    getProfiles(region, city, query),
    getServices(),
    getAllPopulatedCities(),
    getCityStories(region, city).catch(() => []),
    getCities(region),
  ]);

  const page = Number(query.page ?? "1");
  const pageSize = 12;
  const totalPages = Math.max(1, Math.ceil(data.count / pageSize));
  const currentCity = regionCities.find((item) => item.slug === city);
  if (!currentCity) notFound();
  const cityName = currentCity.name;
  const regionName = currentCity.region.name;
  const selectedTags = new Set(query.tag ?? []);

  const byCategory = services.reduce<Record<ServiceCategory, typeof services>>(
    (acc, s) => {
      (acc[s.category] ||= []).push(s);
      return acc;
    },
    { service: [], extra: [], feature: [] },
  );

  // Cuántos filtros activos hay → badge en el botón "Filtros" móvil.
  const activeCount =
    (query.tag?.length ?? 0) +
    (["min_age", "max_age", "min_rate", "max_rate"] as const).filter((k) => query[k]).length +
    (availableNow ? 1 : 0);

  const baseHref = `/chile/${region}/${city}/${gender}`;

  // Sin resultados: en vez de un callejón sin salida, ofrecer comunas de la
  // misma región con perfiles y la misma categoría en otras comunas.
  const isEmpty = data.results.length === 0;
  const nearbyCities = isEmpty
    ? allCities.filter((c) => c.region.slug === region && c.slug !== city).slice(0, 8)
    : [];
  const sameGenderElsewhere =
    isEmpty && query.gender
      ? (await searchProfiles({ gender: query.gender }).catch(() => null))?.results.slice(0, 4) ?? []
      : [];
  const withParams = (overrides: Record<string, string | undefined>) => {
    const p = new URLSearchParams();
    query.tag?.forEach((s) => p.append("tag", s));
    for (const k of ["min_age", "max_age", "min_rate", "max_rate", "page", "available_now", "order"] as const) {
      if (query[k]) p.set(k, query[k] as string);
    }
    for (const [k, v] of Object.entries(overrides)) {
      if (v === undefined) p.delete(k);
      else p.set(k, v);
    }
    const s = p.toString();
    return s ? `${baseHref}?${s}` : baseHref;
  };

  return (
    <>
      <JsonLd
        id="breadcrumb-jsonld"
        data={breadcrumbJsonLd([
          { name: "Chile", path: "/" },
          { name: regionName, path: `/chile/${region}` },
          { name: cityName, path: `/chile/${region}/${city}/todos` },
        ])}
      />
      {/* Header siempre primero (en mobile y desktop). */}
      <div className="mb-4">
        <p className="text-sm text-neutral-500">
          <Link href="/" className="hover:text-pink-400">
            Chile
          </Link>{" "}
          /{" "}
          <Link href={`/chile/${region}`} className="hover:text-pink-400">
            {regionName}
          </Link>{" "}
          / {cityName}
        </p>
        <div className="mt-1 flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
          <h1 className="flex items-center gap-2 font-display text-2xl font-semibold tracking-tight sm:text-3xl">
            <Sparkles size={22} aria-hidden className="shrink-0 text-[#e9c15c]" />
            {gender === "todos"
              ? `Anuncios en ${cityName}`
              : `${GENDER_LABEL[gender]} en ${cityName}`}
          </h1>
          <p className="text-xs tabular-nums text-neutral-500">
            {data.count} perfil{data.count === 1 ? "" : "es"}
          </p>
        </div>
        <div className="mt-3 max-w-xs">
          <CityPicker
            cities={allCities}
            label={`Cambiar comuna · ${cityName}`}
            currentCitySlug={city}
          />
        </div>
        <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
          <GenderTabs region={region} city={city} current={gender} />
          <Link
            href={withParams({
              available_now: availableNow ? undefined : "true",
              page: undefined,
            })}
            className={`inline-flex items-center gap-2 rounded-full border px-3 py-1.5 text-xs transition ${
              availableNow
                ? "border-emerald-500 bg-emerald-600/20 text-emerald-200"
                : "border-neutral-700 text-neutral-400 hover:border-emerald-500"
            }`}
          >
            <span className="relative flex h-2 w-2">
              {availableNow && (
                <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-400 opacity-75" />
              )}
              <span
                className={`relative inline-flex h-2 w-2 rounded-full ${
                  availableNow ? "bg-emerald-400" : "bg-neutral-500"
                }`}
              />
            </span>
            Disponibles ahora
          </Link>
        </div>
      </div>

      <CityStories models={cityStories} />

      <div className="md:grid md:grid-cols-[18rem_1fr] md:gap-8">
        <FiltersDrawer activeCount={activeCount}>
        <form method="get" className="space-y-5 text-sm">
          {availableNow && <input type="hidden" name="available_now" value="true" />}
          <fieldset className="space-y-2">
            <legend className="text-xs font-semibold uppercase tracking-wide text-neutral-500">
              Ordenar por
            </legend>
            <div className="flex flex-wrap gap-2">
              {ORDER_OPTIONS.map(([value, label]) => (
                <label
                  key={value || "default"}
                  className="cursor-pointer select-none rounded-full border border-neutral-700 px-3 py-1.5 text-sm text-neutral-300 transition hover:border-pink-500 has-[:checked]:border-pink-500 has-[:checked]:bg-pink-600/20 has-[:checked]:text-pink-200"
                >
                  <input
                    type="radio"
                    name="order"
                    value={value}
                    defaultChecked={(query.order ?? "") === value}
                    className="sr-only"
                  />
                  {label}
                </label>
              ))}
            </div>
          </fieldset>
          {(["service", "extra", "feature"] as const).map((cat) =>
            byCategory[cat].length === 0 ? null : (
              <fieldset key={cat} className="space-y-2">
                <legend className="text-xs font-semibold uppercase tracking-wide text-neutral-500">
                  {CATEGORY_LABEL[cat]}
                </legend>
                <div className="flex flex-wrap gap-2">
                  {byCategory[cat].map((s) => {
                    const checked = selectedTags.has(s.slug);
                    return (
                      <label
                        key={s.id}
                        className="cursor-pointer select-none rounded-full border border-neutral-700 px-3 py-1.5 text-sm text-neutral-300 transition active:scale-95 hover:border-pink-500 has-[:checked]:border-pink-500 has-[:checked]:bg-pink-600/20 has-[:checked]:text-pink-200"
                      >
                        <input
                          type="checkbox"
                          name="tag"
                          value={s.slug}
                          defaultChecked={checked}
                          className="sr-only"
                        />
                        {s.name}
                      </label>
                    );
                  })}
                </div>
              </fieldset>
            ),
          )}

          <fieldset>
            <legend className="text-xs font-semibold uppercase tracking-wide text-neutral-500">
              Edad
            </legend>
            <div className="mt-2 flex gap-2">
              <input
                name="min_age"
                aria-label="Edad mínima"
                type="number"
                inputMode="numeric"
                min={18}
                placeholder="Desde"
                defaultValue={query.min_age}
                className="w-full rounded-lg border border-neutral-700 bg-neutral-900 px-3 py-2 text-base"
              />
              <input
                name="max_age"
                aria-label="Edad máxima"
                type="number"
                inputMode="numeric"
                min={18}
                placeholder="Hasta"
                defaultValue={query.max_age}
                className="w-full rounded-lg border border-neutral-700 bg-neutral-900 px-3 py-2 text-base"
              />
            </div>
          </fieldset>

          <fieldset>
            <legend className="text-xs font-semibold uppercase tracking-wide text-neutral-500">
              Tarifa (CLP)
            </legend>
            <div className="mt-2 flex gap-2">
              <input
                name="min_rate"
                aria-label="Tarifa mínima en pesos chilenos"
                type="number"
                inputMode="numeric"
                min={0}
                step={1000}
                placeholder="Mínimo"
                defaultValue={query.min_rate}
                className="w-full rounded-lg border border-neutral-700 bg-neutral-900 px-3 py-2 text-base"
              />
              <input
                name="max_rate"
                aria-label="Tarifa máxima en pesos chilenos"
                type="number"
                inputMode="numeric"
                min={0}
                step={1000}
                placeholder="Máximo"
                defaultValue={query.max_rate}
                className="w-full rounded-lg border border-neutral-700 bg-neutral-900 px-3 py-2 text-base"
              />
            </div>
          </fieldset>

          <div className="flex gap-2 pt-2">
            <button className="btn-gold flex-1 rounded-full px-4 py-2.5 text-sm font-semibold">
              Aplicar
            </button>
            <Link
              href={baseHref}
              className="rounded-full border border-neutral-700 px-4 py-2.5 text-sm text-neutral-400 hover:text-neutral-100"
            >
              Limpiar
            </Link>
          </div>
        </form>
      </FiltersDrawer>

      <section className="mt-4 md:mt-0">
        {isEmpty ? (
          <div className="space-y-6">
            <div className="rounded-2xl border border-dashed border-neutral-800 px-6 py-10 text-center">
              <SearchX size={32} aria-hidden className="mx-auto text-neutral-600" />
              <p className="mt-3 font-medium text-neutral-200">
                {availableNow
                  ? `Nadie marcó "Disponible ahora" en ${cityName} en este momento`
                  : gender !== "todos" && activeCount === 0
                    ? `Aún no hay ${GENDER_LABEL[gender].toLowerCase()} en ${cityName}`
                    : "No hay perfiles que coincidan"}
              </p>
              <p className="mt-1 text-sm text-neutral-400">
                {availableNow
                  ? "Puedes ver todos los perfiles y escribirles igual."
                  : "Prueba con menos filtros o elige una comuna cercana."}
              </p>
              <div className="mt-5 flex flex-wrap justify-center gap-2">
                {activeCount > 0 && (
                  <Link
                    href={baseHref}
                    className="rounded-full border border-neutral-700 px-5 py-2 text-sm text-neutral-200 hover:border-pink-500"
                  >
                    {availableNow && activeCount === 1 ? `Ver todos en ${cityName}` : "Quitar filtros"}
                  </Link>
                )}
                {gender !== "todos" && (
                  <Link
                    href={`/chile/${region}/${city}/todos`}
                    className="rounded-full btn-gold px-5 py-2 text-sm font-medium"
                  >
                    Ver todas las categorías en {cityName}
                  </Link>
                )}
              </div>
            </div>
            {nearbyCities.length > 0 && (
              <div>
                <h2 className="mb-2 text-sm font-medium text-neutral-300">Comunas cercanas con perfiles</h2>
                <ul className="flex flex-wrap gap-2">
                  {nearbyCities.map((c) => (
                    <li key={c.slug}>
                      <Link
                        href={`/chile/${c.region.slug}/${c.slug}/${gender}`}
                        className="inline-flex items-center gap-1.5 rounded-full border border-neutral-700 px-3 py-1.5 text-sm hover:border-[#caa24a]"
                      >
                        <MapPin size={14} aria-hidden className="text-[#e9c15c]" />
                        {c.name}
                        {c.profile_count ? <span className="text-neutral-500">· {c.profile_count}</span> : null}
                      </Link>
                    </li>
                  ))}
                </ul>
              </div>
            )}
            {sameGenderElsewhere.length > 0 && (
              <div>
                <h2 className="mb-3 text-sm font-medium text-neutral-300">
                  {GENDER_LABEL[gender]} en otras comunas
                </h2>
                <ul className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-4">
                  {sameGenderElsewhere.map((p) => (
                    <li key={p.slug}>
                      <ProfileCard profile={p} />
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        ) : (
          <ul className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-3">
            {data.results.map((p, i) => (
              <li key={p.slug}>
                <ProfileCard profile={p} priority={i < 4} />
              </li>
            ))}
          </ul>
        )}

        {totalPages > 1 && (
          <nav className="mt-8 flex items-center justify-between text-sm">
            {data.previous ? (
              <Link
                href={withParams({ page: page > 2 ? String(page - 1) : undefined })}
                className="rounded-full border border-neutral-700 px-4 py-2 hover:border-pink-600"
              >
                ← Anterior
              </Link>
            ) : (
              <span />
            )}
            <span className="text-neutral-500">
              Página {page} de {totalPages}
            </span>
            {data.next ? (
              <Link
                href={withParams({ page: String(page + 1) })}
                className="rounded-full border border-neutral-700 px-4 py-2 hover:border-pink-600"
              >
                Siguiente →
              </Link>
            ) : (
              <span />
            )}
          </nav>
        )}
      </section>
      </div>
    </>
  );
}
