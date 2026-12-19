/**
 * Cliente de la API para Server Components (lectura pública SSR).
 * Las escrituras autenticadas del dashboard usan `client-api.ts` (navegador).
 */
import type {
  City,
  Paginated,
  PublicProfile,
  PublicPublication,
  Plan,
  Rating,
  Region,
  Review,
  Service,
  Story,
} from "./types";
import { cache } from "react";
import { notFound } from "next/navigation";

const API_URL = process.env.API_URL ?? "http://localhost:8000/api/v1";
const SERVER_REQUEST_TIMEOUT_MS = 10_000;

/**
 * Cabecera con el secreto compartido SSR→backend. Este módulo solo corre en el
 * servidor (la variable no lleva NEXT_PUBLIC_, nunca llega al navegador). Con
 * ella el backend no cuenta estas peticiones en el cupo anónimo por IP: todo el
 * SSR sale desde pocas IPs de Vercel y, sin esto, se bloquearía con tráfico real.
 */
const INTERNAL_HEADERS: HeadersInit = process.env.INTERNAL_API_TOKEN
  ? { "X-Internal-Token": process.env.INTERNAL_API_TOKEN }
  : {};

async function getJSON<T>(path: string, revalidate = 60): Promise<T> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), SERVER_REQUEST_TIMEOUT_MS);
  try {
    const res = await fetch(`${API_URL}${path}`, {
      next: { revalidate },
      headers: INTERNAL_HEADERS,
      signal: controller.signal,
    });
    if (res.status === 404) notFound();
    if (!res.ok) {
      throw new Error(`API ${path} -> ${res.status}`);
    }
    return res.json() as Promise<T>;
  } finally {
    clearTimeout(timeout);
  }
}

export const getRegions = (opts?: { onlyPopulated?: boolean }) =>
  getJSON<Region[]>(
    opts?.onlyPopulated ? "/regions/?has_profiles=true" : "/regions/",
    opts?.onlyPopulated ? 300 : 3600,  // populadas cambian más seguido
  );

export const getCities = (
  regionSlug: string,
  opts?: { onlyPopulated?: boolean },
) =>
  getJSON<City[]>(
    `/cities/?region=${regionSlug}` + (opts?.onlyPopulated ? "&has_profiles=true" : ""),
    opts?.onlyPopulated ? 300 : 3600,
  );

/**
 * Todas las comunas del país que tienen al menos un perfil visible.
 * Pensado para el selector global de comuna (home + cambio rápido en city page).
 */
export const getAllPopulatedCities = () =>
  getJSON<City[]>("/cities/?has_profiles=true", 300);

export const getPlans = () => getJSON<Plan[]>("/plans/", 3600);

export const getPublications = (region: string, city: string) =>
  getJSON<PublicPublication[]>(`/publications/?region=${region}&city=${city}`, 60);

export const getServices = () => getJSON<Service[]>("/services/", 3600);

/** Slugs de perfiles visibles, para el sitemap. */
export const getProfileSlugs = () =>
  getJSON<{ slug: string; updated_at: string }[]>("/profiles/slugs/", 600);

export interface CityStoryGroup {
  slug: string;
  stage_name: string;
  cover_photo: string | null;
  stories: Story[];
}

/** Modelos con historias activas en una comuna (franja de la página de ciudad). */
export const getCityStories = (region: string, city: string) =>
  getJSON<CityStoryGroup[]>(
    `/stories/by-city/?region=${encodeURIComponent(region)}&city=${encodeURIComponent(city)}`,
    30,
  );

export interface ProfileQuery {
  region?: string;
  city?: string;
  gender?: string;
  q?: string;
  /** Slugs de etiquetas (servicios/extras/características). AND-mode en backend. */
  tag?: string[];
  min_age?: string;
  max_age?: string;
  min_rate?: string;
  max_rate?: string;
  page?: string;
  available_now?: string;
  /** recent | rate_asc | rate_desc (vacío = destacadas primero). */
  order?: string;
}

function buildQuery(q: ProfileQuery): string {
  const params = new URLSearchParams();
  q.tag?.forEach((s) => params.append("tag", s));
  for (const k of [
    "region", "city", "gender", "q", "min_age", "max_age",
    "min_rate", "max_rate", "page", "available_now", "order",
  ] as const) {
    if (q[k]) params.set(k, q[k] as string);
  }
  return params.toString();
}

export const getProfiles = (region: string, city: string, query: ProfileQuery = {}) =>
  getJSON<Paginated<PublicProfile>>(`/profiles/?${buildQuery({ ...query, region, city })}`, 60);

export const searchProfiles = (query: ProfileQuery) =>
  getJSON<Paginated<PublicProfile>>(`/profiles/?${buildQuery(query)}`, 60);

export const getProfile = cache(async (slug: string): Promise<PublicProfile | null> => {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), SERVER_REQUEST_TIMEOUT_MS);
  try {
    const res = await fetch(`${API_URL}/profiles/${encodeURIComponent(slug)}/`, {
      cache: "no-store",
      headers: INTERNAL_HEADERS,
      signal: controller.signal,
    });
    if (res.status === 404) return null;
    if (!res.ok) throw new Error(`API profile -> ${res.status}`);
    return res.json();
  } finally {
    clearTimeout(timeout);
  }
});

export const getProfileStories = (slug: string) =>
  getJSON<Story[]>(`/profiles/${encodeURIComponent(slug)}/stories/`, 60);

export const getProfileReviews = (slug: string) =>
  getJSON<Review[]>(`/profiles/${encodeURIComponent(slug)}/reviews/`, 60);

export const getProfileRating = (slug: string) =>
  getJSON<Rating>(`/profiles/${encodeURIComponent(slug)}/rating/`, 60);
