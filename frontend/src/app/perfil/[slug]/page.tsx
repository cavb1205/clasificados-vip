import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft, ArrowRight, BadgeCheck } from "lucide-react";
import { getProfile, getProfileRating, getProfileReviews, getProfileStories, getProfiles } from "@/lib/api";
import { ProfileCard } from "@/components/ProfileCard";
import { Stars } from "@/components/Stars";
import { StoriesStrip } from "@/components/StoriesStrip";
import { PhotoGallery } from "@/components/PhotoGallery";
import { ContactPanel } from "@/components/ContactPanel";
import { ProfileActions } from "@/components/ProfileActions";
import { ProfileTracker } from "@/components/ProfileTracker";
import { AvatarView } from "@/components/AvatarView";
import { ReviewForm } from "@/components/ReviewForm";
import { DEFAULT_GENDER_SLUG } from "@/lib/types";
import { breadcrumbJsonLd, DEFAULT_OG_IMAGE, serializeJsonLd } from "@/lib/seo";
import { JsonLd } from "@/components/JsonLd";

const GENDER_LABEL: Record<string, string> = { female: "Mujer", trans: "Trans", male: "Hombre" };

// Insignia de autenticidad de fotos (la asigna el admin). "pending" no muestra badge.
const PHOTO_AUTH: Record<string, { dot: string; label: string; cls: string } | undefined> = {
  none: { dot: "bg-emerald-400", label: "Sin retoque", cls: "border-emerald-500/50 text-emerald-300" },
  light: { dot: "bg-amber-400", label: "Retoque leve", cls: "border-amber-500/50 text-amber-300" },
  heavy: { dot: "bg-orange-400", label: "Con retoque", cls: "border-orange-500/50 text-orange-300" },
};

function Dato({ label, value, highlight }: { label: string; value: string; highlight?: boolean }) {
  return (
    <div>
      <dt className="text-xs uppercase tracking-wide text-neutral-500">{label}</dt>
      <dd className={`text-sm ${highlight ? "font-semibold text-pink-300" : "text-neutral-200"}`}>{value}</dd>
    </div>
  );
}

type Params = Promise<{ slug: string }>;

export async function generateMetadata({ params }: { params: Params }): Promise<Metadata> {
  const { slug } = await params;
  const profile = await getProfile(slug);
  if (!profile) return { title: "Perfil no encontrado" };
  const place = profile.city ? `${profile.city.name}, ${profile.city.region.name}` : "Chile";
  const image = profile.cover_photo ?? DEFAULT_OG_IMAGE;
  return {
    title: `${profile.stage_name} — ${place}`,
    description: profile.description?.slice(0, 155) || `Perfil publicado en ${place}; identidad de la anunciante revisada.`,
    alternates: { canonical: `/perfil/${slug}` },
    openGraph: {
      title: profile.stage_name,
      description: profile.description,
      images: [image],
    },
    twitter: { card: "summary_large_image", images: [image] },
  };
}

export default async function ProfilePage({ params }: { params: Params }) {
  const { slug } = await params;
  const profile = await getProfile(slug);
  if (!profile) notFound();

  const [reviews, rating, stories, nearby] = await Promise.all([
    getProfileReviews(slug),
    getProfileRating(slug),
    getProfileStories(slug).catch(() => []),
    profile.city
      ? getProfiles(profile.city.region.slug, profile.city.slug).catch(() => null)
      : Promise.resolve(null),
  ]);
  // "Más perfiles en la comuna": mismo orden del listado, sin el perfil actual.
  const similar = (nearby?.results ?? []).filter((p) => p.slug !== slug).slice(0, 4);

  const jsonLd = {
    "@context": "https://schema.org",
    "@type": "Person",
    name: profile.stage_name,
    address: profile.city
      ? { "@type": "PostalAddress", addressLocality: profile.city.name, addressRegion: profile.city.region.name }
      : undefined,
    ...(rating.count > 0 && rating.average
      ? {
          aggregateRating: {
            "@type": "AggregateRating",
            ratingValue: rating.average,
            reviewCount: rating.count,
          },
        }
      : {}),
  };

  // Back / breadcrumb: si la modelo tiene comuna, ofrecemos volver al listado
  // de esa comuna (tab Todos) para que el usuario siga explorando ahí mismo.
  const cityHref = profile.city
    ? `/chile/${profile.city.region.slug}/${profile.city.slug}/${DEFAULT_GENDER_SLUG}`
    : null;

  return (
    <article className="pb-28 lg:pb-0">
      <script
        id="profile-jsonld"
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: serializeJsonLd(jsonLd) }}
      />

      {cityHref && (
        <JsonLd
          id="breadcrumb-jsonld"
          data={breadcrumbJsonLd([
            { name: "Chile", path: "/" },
            { name: profile.city!.region.name, path: `/chile/${profile.city!.region.slug}` },
            { name: profile.city!.name, path: cityHref },
            { name: profile.stage_name, path: `/perfil/${slug}` },
          ])}
        />
      )}

      {/* Back + breadcrumb. En móvil predomina el "Volver", en desktop el rastro. */}
      <nav className="mb-4 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
        {cityHref ? (
          <Link
            href={cityHref}
            className="inline-flex items-center gap-1 rounded-full border border-neutral-800 px-3 py-1 text-neutral-300 hover:border-pink-500 hover:text-pink-300"
          >
            <ArrowLeft size={14} aria-hidden />
            Volver a {profile.city!.name}
          </Link>
        ) : (
          <Link
            href="/"
            className="inline-flex items-center gap-1 rounded-full border border-neutral-800 px-3 py-1 text-neutral-300 hover:border-pink-500 hover:text-pink-300"
          >
            <ArrowLeft size={14} aria-hidden />
            Volver al inicio
          </Link>
        )}
        {profile.city && (
          <p className="text-neutral-500">
            <Link href="/" className="hover:text-pink-400">
              Chile
            </Link>{" "}
            /{" "}
            <Link
              href={`/chile/${profile.city.region.slug}`}
              className="hover:text-pink-400"
            >
              {profile.city.region.name}
            </Link>{" "}
            /{" "}
            <Link href={cityHref!} className="hover:text-pink-400">
              {profile.city.name}
            </Link>{" "}
            / <span className="text-neutral-300">{profile.stage_name}</span>
          </p>
        )}
      </nav>

      {stories.length > 0 && (
        <div className="mb-4">
          <StoriesStrip
            stories={stories}
            stageName={profile.stage_name}
            coverPhoto={profile.cover_photo}
          />
        </div>
      )}

      {/* Móvil: galería primero (lo que más importa al visitante); desktop: dos columnas. */}
      <div className="flex flex-col gap-6 lg:grid lg:grid-cols-5 lg:gap-8">
        {/* Columna de info + contacto (sticky en desktop) */}
        <div className="lg:col-span-2 lg:sticky lg:top-6 lg:self-start">
          <header className="flex items-center gap-4">
            {profile.avatar && <AvatarView src={profile.avatar} alt={profile.stage_name} />}
            <div className="min-w-0">
              <h1 className="font-display text-3xl font-semibold tracking-tight">
                {profile.stage_name}
              </h1>
              {rating.count > 0 && rating.average !== null ? (
                <p className="mt-1 text-sm">
                  <Stars value={rating.average} size={16} />{" "}
                  <span className="text-neutral-400">{rating.average}</span>{" "}
                  <span className="text-neutral-600">({rating.count})</span>
                </p>
              ) : (
                <p className="mt-1 text-xs text-neutral-500">Sin reseñas aún</p>
              )}
            </div>
          </header>

          {/* Señales de confianza / disponibilidad */}
          <div className="mt-3 flex flex-wrap gap-2 text-xs">
            <span className="flex items-center gap-1 rounded-full bg-sky-600/20 px-2.5 py-1 font-medium text-sky-200">
              <BadgeCheck size={14} aria-hidden /> Identidad verificada
            </span>
            {PHOTO_AUTH[profile.photo_authenticity] && (
              <span
                title="Nivel de retoque de las fotos, evaluado por el equipo"
                className={`flex items-center gap-1 rounded-full border px-2.5 py-1 font-medium ${PHOTO_AUTH[profile.photo_authenticity]!.cls}`}
              >
                <span aria-hidden className={`h-2 w-2 rounded-full ${PHOTO_AUTH[profile.photo_authenticity]!.dot}`} />
                {PHOTO_AUTH[profile.photo_authenticity]!.label}
              </span>
            )}
            {profile.is_available_now && (
              <span className="flex items-center gap-1.5 rounded-full bg-emerald-500/20 px-2.5 py-1 font-medium text-emerald-200">
                <span className="relative flex h-2 w-2">
                  <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-400 opacity-75" />
                  <span className="relative inline-flex h-2 w-2 rounded-full bg-emerald-400" />
                </span>
                Disponible ahora
              </span>
            )}
          </div>

          {/* Ficha de datos clave */}
          <dl className="mt-4 grid grid-cols-2 gap-x-4 gap-y-3">
            <Dato label="Categoría" value={GENDER_LABEL[profile.gender] ?? profile.gender} />
            <Dato label="Edad" value={`${profile.age} años`} />
            {profile.city && (
              <Dato label="Ciudad" value={`${profile.city.name}, ${profile.city.region.name}`} />
            )}
            {profile.base_rate && (
              <Dato label="Tarifa desde" value={`$${profile.base_rate.toLocaleString("es-CL")}`} highlight />
            )}
          </dl>

          <div className="mt-4">
            <ProfileActions slug={slug} name={profile.stage_name} />
          </div>

          {profile.description && (
            <p className="mt-4 whitespace-pre-line text-sm text-neutral-300">{profile.description}</p>
          )}

          {/* Servicios / extras / características, etiquetados */}
          {profile.services.length > 0 && (
            <div className="mt-5 space-y-3">
              {(
                [
                  ["service", "Servicios", "bg-pink-600/20 text-pink-200"],
                  ["extra", "Extras", "bg-amber-600/20 text-amber-200"],
                  ["feature", "Características", "bg-sky-600/20 text-sky-200"],
                ] as const
              ).map(([cat, label, tone]) => {
                const tags = profile.services.filter((s) => s.category === cat);
                if (tags.length === 0) return null;
                return (
                  <div key={cat}>
                    <p className="mb-1.5 text-xs uppercase tracking-wide text-neutral-500">{label}</p>
                    <div className="flex flex-wrap gap-1.5">
                      {tags.map((s) => (
                        <span key={s.id} className={`rounded-full px-2.5 py-0.5 text-xs ${tone}`}>
                          {s.name}
                        </span>
                      ))}
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          {/*
            Contacto: sticky al fondo en móvil/tablet (zona del pulgar, safe-area
            para el notch); inline dentro de esta columna en desktop (lg+).
          */}
          <div
            className="
              fixed inset-x-0 bottom-0 z-30 border-t border-neutral-800 bg-neutral-950/95
              px-4 pb-[max(env(safe-area-inset-bottom),0.75rem)] pt-3 backdrop-blur
              lg:static lg:mt-5 lg:border-0 lg:bg-transparent lg:p-0 lg:backdrop-blur-none
            "
          >
            <div className="mx-auto max-w-5xl lg:max-w-none">
              <ContactPanel
                slug={slug}
                stageName={profile.stage_name}
                hasContact={profile.has_contact}
              />
            </div>
          </div>
        </div>

        {/* Columna de galería (muro de fotos + videos) */}
        <div className="order-first lg:order-none lg:col-span-3">
          {(profile.photos?.length ?? 0) > 0 || (profile.videos?.length ?? 0) > 0 ? (
            <PhotoGallery
              photos={profile.photos ?? []}
              videos={profile.videos ?? []}
              alt={profile.stage_name}
            />
          ) : (
            <p className="mt-6 text-sm text-neutral-500">Esta modelo aún no subió fotos a su muro.</p>
          )}
        </div>
      </div>
      <ProfileTracker slug={slug} />

      <section className="mt-10">
        <h2 className="font-display text-xl font-semibold">Reseñas</h2>
        {reviews.length === 0 ? (
          <p className="mt-3 text-sm text-neutral-500">Aún no hay reseñas aprobadas.</p>
        ) : (
          <ul className="mt-4 space-y-4">
            {reviews.map((r) => (
              <li key={r.id} className="rounded-xl border border-neutral-800 p-4">
                <p className="flex items-center gap-2 text-sm font-medium">
                  {r.client_username} <Stars value={r.rating} size={13} />
                </p>
                {r.comment && <p className="mt-1 text-sm text-neutral-400">{r.comment}</p>}
                {r.reply && (
                  <div className="mt-3 border-l-2 border-pink-700 pl-3">
                    <p className="text-xs font-medium text-pink-300">Respuesta de {profile.stage_name}</p>
                    <p className="mt-1 whitespace-pre-line text-sm text-neutral-300">{r.reply}</p>
                  </div>
                )}
              </li>
            ))}
          </ul>
        )}
        <ReviewForm slug={slug} />
      </section>

      {similar.length > 0 && (
        <section className="mt-12">
          <h2 className="font-display text-xl font-semibold sm:text-2xl">
            Más perfiles en {profile.city!.name}
          </h2>
          <ul className="mt-4 grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-4">
            {similar.map((p) => (
              <li key={p.slug}>
                <ProfileCard profile={p} headingLevel="h3" />
              </li>
            ))}
          </ul>
        </section>
      )}

      {cityHref && (
        <div className="mt-8 flex justify-center">
          <Link
            href={cityHref}
            className="rounded-full border border-neutral-700 px-5 py-2.5 text-sm text-neutral-300 hover:border-pink-500 hover:text-pink-300"
          >
            <span className="inline-flex items-center gap-1.5">
              Ver todos los perfiles en {profile.city!.name} <ArrowRight size={14} aria-hidden />
            </span>
          </Link>
        </div>
      )}
    </article>
  );
}
