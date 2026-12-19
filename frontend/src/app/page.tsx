import Link from "next/link";
import { ArrowRight, BadgeCheck, MapPin, MessageCircle, ScanEye, Sparkles } from "lucide-react";
import { getAllPopulatedCities, searchProfiles } from "@/lib/api";
import { CityPicker } from "@/components/CityPicker";
import { ProfileCard } from "@/components/ProfileCard";
import { DEFAULT_GENDER_SLUG, type PublicProfile } from "@/lib/types";
import { JsonLd } from "@/components/JsonLd";
import { websiteJsonLd } from "@/lib/seo";

// La portada se regenera periódicamente; si el backend no está disponible
// durante el build o una regeneración, cada sección se oculta sola y se
// reintenta en la siguiente ventana de ISR.
export const revalidate = 300;

const TRUST = [
  { Icon: BadgeCheck, title: "Identidad revisada", text: "Cada anunciante pasa por verificación antes de publicar." },
  { Icon: MessageCircle, title: "Contacto directo", text: "Hablas con la anunciante, sin intermediarios ni comisiones." },
  { Icon: ScanEye, title: "Fotos evaluadas", text: "Te indicamos el nivel de retoque de las fotos." },
] as const;

function SectionHeader({ title, subtitle, icon }: { title: string; subtitle?: string; icon?: React.ReactNode }) {
  return (
    <div className="mb-4 flex items-end justify-between gap-3">
      <div>
        <h2 className="flex items-center gap-2 font-display text-2xl font-semibold tracking-tight sm:text-3xl">
          {icon}
          {title}
        </h2>
        {subtitle && <p className="mt-1 text-sm text-neutral-400">{subtitle}</p>}
      </div>
    </div>
  );
}

function ProfileGrid({ profiles, priorityCount = 0 }: { profiles: PublicProfile[]; priorityCount?: number }) {
  return (
    <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3 sm:gap-4 lg:grid-cols-4">
      {profiles.map((p, i) => (
        <li key={p.slug}>
          <ProfileCard profile={p} headingLevel="h3" priority={i < priorityCount} />
        </li>
      ))}
    </ul>
  );
}

export default async function HomePage() {
  const [cities, ranked, available, recent] = await Promise.all([
    getAllPopulatedCities().catch(() => []),
    searchProfiles({}).catch(() => null),
    searchProfiles({ available_now: "true" }).catch(() => null),
    searchProfiles({ order: "recent" }).catch(() => null),
  ]);

  // Orden por región y luego nombre: las comunas de una misma región quedan
  // juntas en la nube de pastillas, sin necesidad de encabezados.
  const sorted = [...cities].sort(
    (a, b) =>
      a.region.name.localeCompare(b.region.name) || a.name.localeCompare(b.name),
  );

  // El listado por defecto ya viene con las destacadas primero y luego por
  // valoración: si no hay destacadas, la sección muestra las mejor valoradas.
  const featuredOnly = (ranked?.results ?? []).filter((p) => p.is_featured);
  const rated = (ranked?.results ?? []).filter((p) => p.rating_count > 0);
  const highlight = (featuredOnly.length > 0 ? featuredOnly : rated).slice(0, 8);
  const highlightTitle = featuredOnly.length > 0 ? "Destacadas VIP" : "Mejor valoradas";
  const shown = new Set(highlight.map((p) => p.slug));
  const newest = (recent?.results ?? []).filter((p) => !shown.has(p.slug)).slice(0, 8);
  const availableNow = available?.results ?? [];

  return (
    <div className="space-y-12 sm:space-y-14">
      <JsonLd id="website-jsonld" data={websiteJsonLd()} />

      {/* Hero */}
      <section className="relative rounded-3xl border border-neutral-900 bg-neutral-950 px-5 py-8 text-center sm:px-10 sm:py-10">
        <div
          aria-hidden
          className="pointer-events-none absolute inset-0 rounded-3xl bg-[radial-gradient(ellipse_at_top,rgba(233,193,92,0.14),transparent_60%)]"
        />
        <div className="relative">
          <p className="inline-flex items-center gap-1.5 rounded-full border border-[#caa24a]/40 px-3 py-1 text-xs font-medium text-[#e9c15c]">
            <Sparkles size={13} aria-hidden /> Anuncios verificados en todo Chile
          </p>
          <h1 className="mx-auto mt-4 max-w-3xl text-balance font-display text-4xl font-semibold leading-[1.1] tracking-tight sm:text-5xl lg:text-6xl">
            Directorio de anuncios <span className="text-gold">en Chile</span>
          </h1>
          <p className="mx-auto mt-4 max-w-xl text-base text-neutral-400 sm:text-lg">
            Perfiles con identidad revisada y contacto directo. Elige tu comuna y descubre
            quién está disponible hoy.
          </p>
          {cities.length > 0 && (
            <div className="mx-auto mt-7 w-full max-w-md text-left">
              <CityPicker cities={cities} label="¿En qué comuna buscas?" />
            </div>
          )}
          {/* Móvil: tres íconos compactos en fila; desde sm, tarjetas con descripción. */}
          <ul className="mx-auto mt-8 grid max-w-3xl grid-cols-3 gap-2 sm:gap-3 sm:text-left">
            {TRUST.map(({ Icon, title, text }) => (
              <li
                key={title}
                className="flex flex-col items-center gap-1.5 rounded-2xl border border-neutral-900 bg-neutral-900/50 p-3 sm:flex-row sm:items-start sm:gap-3 sm:p-3.5"
              >
                <Icon size={20} aria-hidden className="shrink-0 text-[#e9c15c] sm:mt-0.5" />
                <span>
                  <span className="block text-xs font-semibold text-neutral-100 sm:text-sm">{title}</span>
                  <span className="hidden text-xs text-neutral-400 sm:block">{text}</span>
                </span>
              </li>
            ))}
          </ul>
        </div>
      </section>

      {cities.length === 0 && !ranked?.results.length ? (
        <p className="text-center text-sm text-neutral-400">
          Aún no hay anuncios activos. Vuelve pronto.
        </p>
      ) : null}

      {/* Disponibles ahora: carrusel horizontal (en móvil se desliza con el dedo). */}
      {availableNow.length > 0 && (
        <section aria-labelledby="disponibles-title">
          <div className="mb-4">
            <h2 id="disponibles-title" className="flex items-center gap-2.5 font-display text-2xl font-semibold tracking-tight sm:text-3xl">
              <span className="relative flex h-2.5 w-2.5">
                <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-400 opacity-75" />
                <span className="relative inline-flex h-2.5 w-2.5 rounded-full bg-emerald-400" />
              </span>
              Disponibles ahora
            </h2>
            <p className="mt-1 text-sm text-neutral-400">Anunciantes que marcaron disponibilidad en las próximas horas.</p>
          </div>
          <ul className="-mx-4 flex snap-x snap-mandatory gap-3 overflow-x-auto px-4 pb-2 sm:gap-4 [scrollbar-width:none]">
            {availableNow.map((p, i) => (
              <li key={p.slug} className="w-40 shrink-0 snap-start sm:w-52">
                <ProfileCard profile={p} headingLevel="h3" priority={i < 2} />
              </li>
            ))}
          </ul>
        </section>
      )}

      {highlight.length > 0 && (
        <section>
          <SectionHeader
            title={highlightTitle}
            subtitle={
              featuredOnly.length > 0
                ? "Perfiles con plan Destacado: aparecen primero en su comuna."
                : "Las anunciantes con mejores reseñas de clientes."
            }
            icon={<Sparkles size={22} aria-hidden className="text-[#e9c15c]" />}
          />
          <ProfileGrid profiles={highlight} priorityCount={availableNow.length > 0 ? 0 : 4} />
        </section>
      )}

      {sorted.length > 0 && (
        <section>
          <SectionHeader
            title="Explora por comuna"
            subtitle="El número indica cuántos perfiles activos hay en cada una."
            icon={<MapPin size={22} aria-hidden className="text-[#e9c15c]" />}
          />
          <ul className="flex flex-wrap gap-2.5 sm:gap-3">
            {sorted.map((city) => (
              <li key={city.id}>
                <Link
                  href={`/chile/${city.region.slug}/${city.slug}/${DEFAULT_GENDER_SLUG}`}
                  className="pill-gold flex items-center gap-1.5 rounded-full bg-neutral-900 px-5 py-2.5 text-sm font-semibold"
                >
                  {city.name}
                  {city.profile_count ? (
                    <span className="rounded-full bg-[#e9c15c]/15 px-1.5 text-xs font-bold tabular-nums text-[#e9c15c]">
                      {city.profile_count}
                    </span>
                  ) : null}
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}

      {newest.length > 0 && (
        <section>
          <SectionHeader title="Recién llegadas" subtitle="Los perfiles publicados más recientemente." />
          <ProfileGrid profiles={newest} />
        </section>
      )}

      {/* Llamado para anunciantes (lado de la oferta del marketplace). */}
      <section className="relative overflow-hidden rounded-3xl border border-[#caa24a]/30 bg-linear-to-br from-[#2e1b13] via-neutral-950 to-neutral-950 p-6 sm:p-10">
        <div className="relative flex flex-col items-start gap-5 sm:flex-row sm:items-center sm:justify-between">
          <div className="max-w-xl">
            <h2 className="font-display text-2xl font-semibold tracking-tight sm:text-3xl">
              ¿Eres anunciante? <span className="text-gold">Publica con nosotras</span>
            </h2>
            <p className="mt-2 text-sm text-neutral-300 sm:text-base">
              Perfil verificado, fotos con marca de agua y precios muy por debajo de otros
              portales. El primer mes es gratis.
            </p>
          </div>
          <Link
            href="/publica"
            className="btn-gold inline-flex shrink-0 items-center gap-2 rounded-full px-6 py-3 font-semibold"
          >
            Quiero publicar <ArrowRight size={18} aria-hidden />
          </Link>
        </div>
      </section>
    </div>
  );
}
