import Link from "next/link";
import Image from "next/image";
import { BadgeCheck, MapPin, Sparkles } from "lucide-react";
import type { PublicProfile } from "@/lib/types";
import { FavoriteHeart } from "@/components/FavoriteHeart";
import { Stars } from "@/components/Stars";
import { thumbUrl } from "@/lib/media";

/**
 * Tarjeta de perfil: la foto es la protagonista y los datos clave (nombre,
 * edad, comuna, tarifa) van sobre un degradado en la parte inferior.
 */
export function ProfileCard({
  profile,
  headingLevel = "h2",
  priority = false,
}: {
  profile: PublicProfile;
  /** h3 cuando la tarjeta vive dentro de una sección con su propio h2. */
  headingLevel?: "h2" | "h3";
  /** Precargar la foto (solo las primeras tarjetas visibles al cargar). */
  priority?: boolean;
}) {
  const Heading = headingLevel;
  const ring = profile.is_featured
    ? "border-amber-400/60 shadow-[0_0_0_1px_rgba(251,191,36,0.35)]"
    : "border-neutral-800 hover:border-pink-600";

  return (
    <div className="relative h-full">
      <FavoriteHeart slug={profile.slug} className="absolute right-2 top-2 z-10" />
      <Link
        href={`/perfil/${profile.slug}`}
        className={`card-gold group relative block h-full overflow-hidden rounded-2xl border bg-neutral-900 transition ${ring}`}
      >
        <div className="relative aspect-[3/4] overflow-hidden">
          {profile.cover_photo ? (
            <Image
              src={thumbUrl(profile.cover_photo)!}
              alt={profile.stage_name}
              fill
              unoptimized
              priority={priority}
              sizes="(max-width: 640px) 50vw, (max-width: 1024px) 33vw, 25vw"
              className="object-cover object-top transition duration-500 group-hover:scale-[1.03]"
            />
          ) : (
            <div className="flex h-full items-center justify-center bg-neutral-800 text-sm text-neutral-500">
              Sin foto
            </div>
          )}

          {/* Badges flotantes sobre la foto */}
          <div className="absolute left-2 top-2 flex max-w-[calc(100%-3.5rem)] flex-wrap gap-1.5">
            <span
              title="Identidad verificada"
              className="flex items-center gap-1 rounded-full bg-sky-600/95 px-2 py-0.5 text-[11px] font-medium text-white"
            >
              <BadgeCheck size={12} aria-hidden /> Verificada
            </span>
            {profile.is_featured && (
              <span className="badge-vip flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-bold">
                <Sparkles size={11} aria-hidden /> VIP
              </span>
            )}
            {profile.is_available_now && (
              <span
                title="Disponible para contactar ahora"
                className="flex items-center gap-1 rounded-full bg-emerald-500/95 px-2 py-0.5 text-[11px] font-semibold text-white"
              >
                <span className="relative flex h-2 w-2">
                  <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-white opacity-75" />
                  <span className="relative inline-flex h-2 w-2 rounded-full bg-white" />
                </span>
                Disponible ahora
              </span>
            )}
          </div>

          {/* Datos sobre degradado */}
          <div className="absolute inset-x-0 bottom-0 bg-linear-to-t from-black/90 via-black/55 to-transparent px-3 pb-3 pt-12 sm:px-4">
            <Heading className="font-display text-lg font-semibold leading-tight tracking-tight text-white sm:text-xl">
              <span>{profile.stage_name}</span>
              <span className="ml-1.5 font-sans text-sm font-normal text-neutral-300">{profile.age} años</span>
            </Heading>
            {profile.city && (
              <p className="mt-0.5 flex items-center gap-1 text-xs text-neutral-300">
                <MapPin size={12} aria-hidden className="shrink-0 text-[#e9c15c]" />
                <span className="truncate">{profile.city.name}</span>
              </p>
            )}
            <div className="mt-1.5 flex flex-wrap items-center justify-between gap-x-2 gap-y-1">
              {profile.base_rate ? (
                <span className="text-sm font-semibold tabular-nums text-[#f0cfa0]">
                  desde ${profile.base_rate.toLocaleString("es-CL")}
                </span>
              ) : (
                <span />
              )}
              {profile.rating_count > 0 && profile.rating_average !== null && (
                <span className="flex items-center gap-1 text-[11px] text-neutral-300">
                  <Stars value={profile.rating_average} size={11} />({profile.rating_count})
                </span>
              )}
            </div>
          </div>
        </div>
      </Link>
    </div>
  );
}
