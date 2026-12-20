"use client";

import { useEffect, useState, useCallback, useRef } from "react";
import Image from "next/image";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { auth, dashboard } from "@/lib/client-api";
import { toast } from "@/components/Toaster";
import { PlanPicker } from "@/components/PlanPicker";
import { SharePanel } from "@/components/SharePanel";
import { ReferralPanel } from "@/components/ReferralPanel";
import { MediaReorderGrid } from "@/components/MediaReorderGrid";
import type { Plan, Region, City, Service, ServiceCategory } from "@/lib/types";
import { CATEGORY_LABEL } from "@/lib/types";
import { Ban, Bell, CircleCheck, Clock, CreditCard, Eye, Gift, Hourglass, House, LogOut, Send, Sparkles, Upload } from "lucide-react";

interface LatestVerification {
  id: number;
  status: "pending" | "verified" | "rejected";
  has_id_document: boolean;
  has_selfie: boolean;
  has_consent_video: boolean;
  created_at: string;
  reviewed_at: string | null;
  rejection_reason: string;
}

interface Profile {
  id: number;
  slug: string;
  stage_name: string;
  gender: "female" | "trans" | "male";
  description: string;
  age: number;
  avatar: string | null;
  city: City | null;
  verification_status: string;
  verified_at: string | null;
  trial_ends_at: string | null;
  pending_verification: boolean;
  latest_verification: LatestVerification | null;
  available_until: string | null;
  whatsapp: string;
  telegram: string;
  base_rate: number | null;
  referral_code: string;
  referrals_count: number;
  referral_bonus_days: number;
  services: Service[];
}
interface Media {
  id: number;
  media_type: string;
  file_url: string;
  order: number;
}
interface Publication {
  id: number;
  title: string;
  status: string;
  is_featured?: boolean;
  expires_at: string | null;
  plan?: Plan | null;
  latest_receipt?: {
    status: "pending" | "approved" | "rejected";
    note: string;
    created_at: string;
    reviewed_at: string | null;
  } | null;
}

export default function DashboardPage() {
  const router = useRouter();
  const [ready, setReady] = useState(false);
  const [profile, setProfile] = useState<Profile | null>(null);
  const [regions, setRegions] = useState<Region[]>([]);
  const [cities, setCities] = useState<City[]>([]);
  const [media, setMedia] = useState<Media[]>([]);
  const [services, setServices] = useState<Service[]>([]);
  const [selectedTags, setSelectedTags] = useState<Set<number>>(new Set());
  const [plans, setPlans] = useState<Plan[]>([]);
  const [publications, setPublications] = useState<Publication[]>([]);
  const [msg, setMsg] = useState("");

  const loadAll = useCallback(async () => {
    const [profs, regs, pls, meds, pubs, svcs] = await Promise.all([
      dashboard.getProfile() as Promise<Profile[]>,
      dashboard.regions() as Promise<Region[]>,
      dashboard.plans() as Promise<Plan[]>,
      dashboard.listMedia() as Promise<Media[]>,
      dashboard.listPublications() as Promise<Publication[]>,
      dashboard.services() as Promise<Service[]>,
    ]);
    const p = profs[0] ?? null;
    setProfile(p);
    setRegions(regs);
    setPlans(pls);
    setMedia(meds);
    setPublications(pubs);
    setServices(svcs);
    setSelectedTags(new Set(p?.services?.map((s) => s.id) ?? []));
    // Pre-cargar las comunas de la región actual del perfil para que el select
    // muestre la opción correcta seleccionada al entrar al dashboard.
    if (p?.city?.region?.slug) {
      setCities((await dashboard.cities(p.city.region.slug)) as City[]);
    }
  }, []);

  useEffect(() => {
    auth
      .me()
      .then(() => loadAll())
      .then(() => setReady(true))
      .catch(() => router.replace("/login"));
  }, [router, loadAll]);

  if (!ready) {
    return (
      <div className="space-y-4" role="status" aria-label="Cargando tu panel">
        <div className="h-8 w-40 animate-pulse rounded-lg bg-neutral-900" />
        <div className="h-10 animate-pulse rounded-full bg-neutral-900" />
        <div className="h-24 animate-pulse rounded-xl bg-neutral-900" />
        <div className="h-64 animate-pulse rounded-xl bg-neutral-900" />
      </div>
    );
  }

  async function onRegion(slug: string) {
    setCities(slug ? ((await dashboard.cities(slug)) as City[]) : []);
  }

  async function saveProfile(form: FormData) {
    const cityRaw = form.get("city_id");
    const data: Record<string, unknown> = {
      stage_name: form.get("stage_name"),
      gender: form.get("gender") ?? "female",
      age: Number(form.get("age")),
      description: form.get("description"),
      whatsapp: form.get("whatsapp") ?? "",
      telegram: form.get("telegram") ?? "",
      service_ids: Array.from(selectedTags),
    };
    const rateRaw = form.get("base_rate");
    data.base_rate = rateRaw ? Number(rateRaw) : null;
    // Solo enviamos city_id si el usuario eligió una comuna real. Si el select
    // está en el placeholder, dejamos el valor existente intacto (partial update).
    if (cityRaw) data.city_id = Number(cityRaw);
    try {
      if (profile) {
        await dashboard.updateProfile(profile.id, data);
      } else {
        const ref = localStorage.getItem("pv_ref");
        if (ref) data.referred_by_code = ref;
        await dashboard.createProfile(data);
        localStorage.removeItem("pv_ref");
      }
      toast("Perfil guardado");
      await loadAll();
    } catch (e) {
      toast(e instanceof Error ? e.message : "Error al guardar", "error");
    }
  }

  // Plan destacado activo → más cupos de fotos/videos.
  const isFeatured = publications.some((p) => p.status === "active" && p.is_featured);

  return (
    <div className="space-y-10">
      <div className="flex items-center justify-between">
        <h1 className="text-2xl font-bold">Mi panel</h1>
        <div className="flex items-center gap-3">
          <Link
            href="/dashboard/habitaciones"
            className="rounded-full border border-neutral-700 px-3 py-1.5 text-sm text-neutral-300 hover:border-pink-500 hover:text-pink-300"
            title="Habitaciones disponibles para modelos"
          >
            <House size={16} aria-hidden className="inline md:mr-1.5" />
            <span className="hidden md:inline">Habitaciones</span>
          </Link>
          {profile?.verification_status === "verified" && profile.slug && (
            <Link
              href={`/perfil/${profile.slug}`}
              target="_blank"
              className="rounded-full border border-neutral-700 px-3 py-1.5 text-sm text-neutral-300 hover:border-pink-500 hover:text-pink-300"
              title="Ver mi perfil como lo ven los clientes"
            >
              <Eye size={16} aria-hidden className="inline md:mr-1.5" />
              <span className="hidden md:inline">Ver mi perfil</span>
              <span className="sr-only md:hidden">Ver mi perfil público</span>
            </Link>
          )}
          <NotificationBell />
          <button
            onClick={() => auth.logout().then(() => router.push("/"))}
            className="rounded-full border border-neutral-700 px-3 py-1.5 text-sm text-neutral-400 hover:text-pink-400"
            aria-label="Cerrar sesión"
            title="Cerrar sesión"
          >
            <LogOut size={16} aria-hidden className="md:hidden" />
            <span className="hidden md:inline">Cerrar sesión</span>
          </button>
        </div>
      </div>
      <PanelNav
        items={[
          ...(profile?.verification_status === "verified" && profile.slug ? [["panel-compartir", "Compartir"] as const] : []),
          ["panel-estadisticas", "Estadísticas"],
          ["panel-perfil", "Perfil"],
          ["panel-verificacion", "Verificación"],
          ["panel-fotos", "Fotos"],
          ["panel-anuncios", "Anuncios"],
          ...(profile?.verification_status === "verified" ? [["panel-resenas", "Reseñas"] as const] : []),
          ...(profile ? [["panel-pagos", "Pagos"] as const] : []),
        ]}
      />
      {msg && <p className="rounded-lg bg-neutral-900 px-4 py-2 text-sm text-pink-400">{msg}</p>}
      {(!profile || profile.verification_status !== "verified" || publications.length === 0) && (
        <Link
          href="/dashboard/inicio"
          className="flex items-center justify-between gap-3 rounded-xl border border-pink-500/40 bg-pink-600/10 px-4 py-3 text-sm text-pink-200 hover:border-pink-500"
        >
          <span><Sparkles size={15} aria-hidden className="mr-1 inline align-[-2px]" /><strong>¿Recién empiezas?</strong> Te guiamos paso a paso para dejar tu perfil listo y visible.</span>
          <span className="shrink-0 font-medium">Abrir guía →</span>
        </Link>
      )}
      <VisibilityBanner profile={profile} publications={publications} />
      {profile && profile.verification_status === "verified" && (
        <AvailabilityPanel
          availableUntil={profile.available_until}
          onChange={loadAll}
        />
      )}
      {profile && profile.verification_status === "verified" && (
        <StoriesPanel publications={publications} />
      )}

      {/* Compartir perfil */}
      {profile && profile.verification_status === "verified" && profile.slug && (
        <section id="panel-compartir" className="scroll-mt-20">
          <h2 className="mb-3 text-lg font-semibold">Comparte tu perfil</h2>
          <SharePanel slug={profile.slug} stageName={profile.stage_name} />
        </section>
      )}

      {/* Referidos */}
      {profile?.referral_code && (
        <section>
          <h2 className="mb-3 text-lg font-semibold">Invita y gana</h2>
          <ReferralPanel code={profile.referral_code} count={profile.referrals_count ?? 0} days={profile.referral_bonus_days ?? 30} />
        </section>
      )}

      {/* Estadísticas */}
      <section id="panel-estadisticas" className="scroll-mt-20">
        <h2 className="mb-3 text-lg font-semibold">Estadísticas</h2>
        <StatsPanel hasProfile={!!profile} />
      </section>

      {/* Perfil */}
      <section id="panel-perfil" className="scroll-mt-20">
        <h2 className="mb-3 text-lg font-semibold">
          Perfil{" "}
          {profile && <VerificationBadge profile={profile} />}
        </h2>
        <form action={saveProfile} className="grid gap-3 sm:grid-cols-2">
          <Field id="profile-stage-name" label="Nombre artístico">
            <input
              id="profile-stage-name"
              name="stage_name"
              defaultValue={profile?.stage_name}
              required
              className="w-full rounded-lg border border-neutral-700 bg-neutral-900 px-3 py-2.5 text-base"
            />
          </Field>
          <Field id="profile-gender" label="Categoría">
            <select
              id="profile-gender"
              name="gender"
              defaultValue={profile?.gender ?? "female"}
              className="w-full rounded-lg border border-neutral-700 bg-neutral-900 px-3 py-2.5 text-base"
            >
              <option value="female">Mujer</option>
              <option value="trans">Trans</option>
              <option value="male">Hombre</option>
            </select>
          </Field>
          <Field id="profile-age" label="Edad">
            <input
              id="profile-age"
              name="age"
              type="number"
              min={18}
              defaultValue={profile?.age}
              required
              className="w-full rounded-lg border border-neutral-700 bg-neutral-900 px-3 py-2.5 text-base"
            />
          </Field>
          <Field id="profile-region" label="Región">
            <select
              id="profile-region"
              defaultValue={profile?.city?.region?.slug ?? ""}
              onChange={(e) => onRegion(e.target.value)}
              className="w-full rounded-lg border border-neutral-700 bg-neutral-900 px-3 py-2.5 text-base"
            >
              <option value="">Región…</option>
              {regions.map((r) => (
                <option key={r.id} value={r.slug}>
                  {r.name}
                </option>
              ))}
            </select>
          </Field>
          <Field id="profile-city" label="Comuna">
            <select
              id="profile-city"
              name="city_id"
              defaultValue={profile?.city?.id}
              className="w-full rounded-lg border border-neutral-700 bg-neutral-900 px-3 py-2.5 text-base"
            >
              <option value="">Comuna…</option>
              {cities.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </Field>
          <Field id="profile-whatsapp" label="WhatsApp" hint="Formato internacional sin + ni espacios: 569 y tu número.">
            <input
              id="profile-whatsapp"
              name="whatsapp"
              defaultValue={profile?.whatsapp}
              placeholder="56912345678"
              inputMode="tel"
              className="w-full rounded-lg border border-neutral-700 bg-neutral-900 px-3 py-2.5 text-base"
            />
          </Field>
          <Field id="profile-telegram" label="Telegram" hint="Tu usuario de Telegram, sin @.">
            <input
              id="profile-telegram"
              name="telegram"
              defaultValue={profile?.telegram}
              placeholder="tu_usuario"
              className="w-full rounded-lg border border-neutral-700 bg-neutral-900 px-3 py-2.5 text-base"
            />
          </Field>
          <Field id="profile-rate" label="Tarifa desde (CLP)" hint="Opcional. Se muestra como “desde $…” en tu perfil.">
            <input
              id="profile-rate"
              name="base_rate"
              type="number"
              min={0}
              step={1000}
              defaultValue={profile?.base_rate ?? ""}
              inputMode="numeric"
              className="w-full rounded-lg border border-neutral-700 bg-neutral-900 px-3 py-2.5 text-base"
            />
          </Field>
          <Field id="profile-description" label="Descripción" hint="Cuéntales a tus clientes cómo eres y cómo atiendes." className="sm:col-span-2">
            <textarea
              id="profile-description"
              name="description"
              defaultValue={profile?.description}
              rows={4}
              className="w-full rounded-lg border border-neutral-700 bg-neutral-900 px-3 py-2.5 text-base"
            />
          </Field>
          <TagSelector
            services={services}
            selected={selectedTags}
            onToggle={(id) => {
              const next = new Set(selectedTags);
              if (next.has(id)) next.delete(id);
              else next.add(id);
              setSelectedTags(next);
            }}
          />
          <button type="submit" className="btn-gold w-full rounded-full px-6 py-2.5 font-semibold sm:col-span-2 sm:w-fit">
            Guardar perfil
          </button>
        </form>
      </section>

      {/* Verificación KYC */}
      <section id="panel-verificacion" className="scroll-mt-20">
        <h2 className="mb-3 text-lg font-semibold">Verificación de identidad</h2>
        <KycForm
          latest={profile?.latest_verification ?? null}
          onDone={() => {
            setMsg("Documentos enviados a revisión.");
            loadAll();
          }}
        />
      </section>

      {/* Foto de perfil (avatar) */}
      <section id="panel-fotos" className="scroll-mt-20">
        <h2 className="mb-3 text-lg font-semibold">Foto de perfil</h2>
        <AvatarUploader avatar={profile?.avatar ?? null} onChange={loadAll} disabled={!profile} />
      </section>

      {/* Multimedia (muro de fotos) */}
      <section>
        <h2 className="mb-3 text-lg font-semibold">
          Muro de fotos (máx. {isFeatured ? 10 : 6} fotos, {isFeatured ? 2 : 1} video{isFeatured ? "s" : ""})
          {isFeatured && <span className="ml-2 inline-flex items-center gap-1 text-xs text-[#e9c15c]"><Sparkles size={12} aria-hidden /> plan destacado</span>}
        </h2>
        <MediaManager media={media} onChange={loadAll} disabled={!profile} featured={isFeatured} />
      </section>

      {/* Publicaciones */}
      <section id="panel-anuncios" className="scroll-mt-20">
        <h2 className="mb-3 text-lg font-semibold">Mis anuncios</h2>
        <PublicationManager
          plans={plans}
          publications={publications}
          onChange={loadAll}
          disabled={!profile}
        />
      </section>

      {/* Reseñas recibidas */}
      {profile && profile.verification_status === "verified" && (
        <section id="panel-resenas" className="scroll-mt-20">
          <h2 className="mb-3 text-lg font-semibold">Reseñas sobre mí</h2>
          <ReceivedReviewsPanel />
        </section>
      )}

      {/* Historial de pagos */}
      {profile && (
        <section id="panel-pagos" className="scroll-mt-20">
          <h2 className="mb-3 text-lg font-semibold">Historial de pagos</h2>
          <BillingPanel />
        </section>
      )}
    </div>
  );
}

/** Campo con etiqueta visible (y ayuda opcional): el dato no queda sin contexto al llenarlo. */
function Field({
  id,
  label,
  hint,
  className = "",
  children,
}: {
  id: string;
  label: string;
  hint?: string;
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <div className={`flex flex-col gap-1.5 ${className}`}>
      <label htmlFor={id} className="text-xs font-medium uppercase tracking-wide text-neutral-400">
        {label}
      </label>
      {children}
      {hint && <p className="text-xs text-neutral-500">{hint}</p>}
    </div>
  );
}

/** Estado de verificación en lenguaje claro (el backend usa códigos en inglés). */
function VerificationBadge({ profile }: { profile: Profile }) {
  const status = profile.verification_status;
  const [label, cls] =
    status === "verified"
      ? ["Verificada", "bg-emerald-500/15 text-emerald-300"]
      : status === "rejected"
        ? ["Rechazada", "bg-red-500/15 text-red-300"]
        : profile.pending_verification
          ? ["En revisión", "bg-sky-500/15 text-sky-300"]
          : ["Sin verificar", "bg-amber-500/15 text-amber-300"];
  return <span className={`ml-2 rounded-full px-2.5 py-0.5 text-xs font-medium ${cls}`}>{label}</span>;
}

/** Índice fijo de secciones: el panel es largo y en móvil se navega a saltos. */
function PanelNav({ items }: { items: ReadonlyArray<readonly [string, string]> }) {
  return (
    <nav
      aria-label="Secciones del panel"
      className="sticky top-0 z-20 -mx-4 border-b border-neutral-900 bg-neutral-950/95 px-4 py-2 backdrop-blur"
    >
      <ul className="flex gap-2 overflow-x-auto [scrollbar-width:none]">
        {items.map(([id, label]) => (
          <li key={id}>
            <a
              href={`#${id}`}
              className="block whitespace-nowrap rounded-full border border-neutral-800 px-3 py-1.5 text-sm text-neutral-300 hover:border-pink-500 hover:text-pink-200"
            >
              {label}
            </a>
          </li>
        ))}
      </ul>
    </nav>
  );
}

function BillingPanel() {
  const [items, setItems] = useState<Awaited<ReturnType<typeof dashboard.myReceipts>>>([]);
  const [open, setOpen] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [loading, setLoading] = useState(false);

  async function toggle() {
    if (!open && !loaded) {
      setLoading(true);
      try {
        setItems(await dashboard.myReceipts());
        setLoaded(true);
      } catch {
        // silencioso
      } finally {
        setLoading(false);
      }
    }
    setOpen((o) => !o);
  }

  const CLP = (n: number | null) =>
    n == null ? "—" : new Intl.NumberFormat("es-CL", { style: "currency", currency: "CLP", maximumFractionDigits: 0 }).format(n);
  const STATUS: Record<string, string> = { pending: "Pendiente", approved: "Aprobado", rejected: "Rechazado" };

  return (
    <div>
      <button
        onClick={toggle}
        className="rounded-full border border-neutral-700 px-4 py-1.5 text-sm text-neutral-300 hover:border-pink-500"
      >
        {loading ? "Cargando…" : open ? "Ocultar historial" : "Ver historial de pagos"}
      </button>

      {open && loaded && (
        items.length === 0 ? (
          <p className="mt-3 text-sm text-neutral-500">Aún no tienes pagos registrados.</p>
        ) : (
          <ul className="mt-3 space-y-2">
            {items.map((r) => (
        <li key={r.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-neutral-800 bg-neutral-900 px-3 py-2 text-sm">
          <div>
            <p className="font-medium">{r.plan_name || "Anuncio"} · {CLP(r.amount ?? r.plan_price)}</p>
            <p className="text-xs text-neutral-500">
              enviado {new Date(r.created_at).toLocaleDateString("es-CL")}
              {r.note && ` · ${r.note}`}
            </p>
          </div>
          <span className={`rounded-full px-2 py-0.5 text-xs ${
            r.status === "approved" ? "bg-emerald-600/20 text-emerald-200"
              : r.status === "rejected" ? "bg-red-600/20 text-red-200"
              : "bg-amber-600/20 text-amber-200"
          }`}>
            {STATUS[r.status] ?? r.status}
          </span>
              </li>
            ))}
          </ul>
        )
      )}
    </div>
  );
}

function ReceivedReviewsPanel() {
  const [items, setItems] = useState<Awaited<ReturnType<typeof dashboard.myProfileReviews>>>([]);
  const [loaded, setLoaded] = useState(false);
  const [busyId, setBusyId] = useState<number | null>(null);
  const [err, setErr] = useState("");

  const load = useCallback(() => {
    dashboard.myProfileReviews().then(setItems).catch(() => {}).finally(() => setLoaded(true));
  }, []);
  useEffect(load, [load]);

  async function reply(id: number, current: string) {
    const text = window.prompt("Tu respuesta pública a esta reseña:", current);
    if (text === null) return;
    setBusyId(id);
    try {
      await dashboard.replyReview(id, text.trim());
      load();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Error");
    } finally {
      setBusyId(null);
    }
  }
  async function report(id: number) {
    const reason = window.prompt("¿Por qué reportas esta reseña? (la revisa el equipo)");
    if (reason === null) return;
    setBusyId(id);
    try {
      await dashboard.reportReview(id, reason.trim());
      load();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Error");
    } finally {
      setBusyId(null);
    }
  }

  if (!loaded) return <p className="text-sm text-neutral-500">Cargando…</p>;
  if (items.length === 0) return <p className="text-sm text-neutral-500">Aún no tienes reseñas aprobadas.</p>;

  return (
    <>
      {err && <p className="mb-2 text-sm text-red-400">{err}</p>}
      <ul className="space-y-2">
        {items.map((r) => (
          <li key={r.id} className="rounded-xl border border-neutral-800 bg-neutral-900 p-3 text-sm">
            <div className="flex items-center justify-between gap-2">
              <p className="font-medium">{"★".repeat(r.rating)}<span className="text-neutral-600">{"★".repeat(5 - r.rating)}</span> <span className="text-xs text-neutral-500">· {r.client_username}</span></p>
              {r.is_flagged && <span className="rounded-full bg-amber-600/20 px-2 py-0.5 text-xs text-amber-200">reportada</span>}
            </div>
            {r.comment && <p className="mt-1 text-neutral-300">{r.comment}</p>}
            {r.reply && <p className="mt-2 rounded-lg bg-neutral-800/60 px-3 py-2 text-xs text-neutral-300"><strong>Tu respuesta:</strong> {r.reply}</p>}
            <div className="mt-2 flex gap-2">
              <button disabled={busyId === r.id} onClick={() => reply(r.id, r.reply)}
                className="rounded-full border border-neutral-700 px-3 py-1 text-xs hover:border-pink-500 disabled:opacity-50">
                {r.reply ? "Editar respuesta" : "Responder"}
              </button>
              {!r.is_flagged && (
                <button disabled={busyId === r.id} onClick={() => report(r.id)}
                  className="rounded-full border border-amber-700 px-3 py-1 text-xs text-amber-300 hover:bg-amber-950/30 disabled:opacity-50">
                  Reportar
                </button>
              )}
            </div>
          </li>
        ))}
      </ul>
    </>
  );
}

const MAX_IMG_MB = 10;
const MAX_VIDEO_MB = 50;

interface Challenge {
  code: string;
  statement: string;
  expires_at: string;
}

function KycForm({
  latest,
  onDone,
}: {
  latest: LatestVerification | null;
  onDone: () => void;
}) {
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const [challenge, setChallenge] = useState<Challenge | null>(null);
  const [loadingChallenge, setLoadingChallenge] = useState(false);
  const formRef = useRef<HTMLFormElement>(null);

  // Si hay una verificación pendiente, mostramos resumen y NO el form
  // automáticamente: el usuario decide si quiere reemplazarla.
  const showingSummary = latest?.status === "pending";
  const [resubmitting, setResubmitting] = useState(false);
  const formVisible = !showingSummary || resubmitting;

  // Pedir el challenge solo cuando el form va a verse (evita gastar códigos).
  const fetchChallenge = useCallback(async () => {
    setLoadingChallenge(true);
    setErr("");
    try {
      setChallenge(await dashboard.issueKycChallenge());
    } catch (e) {
      setErr(e instanceof Error ? e.message : "No se pudo obtener el código de validación");
    } finally {
      setLoadingChallenge(false);
    }
  }, []);

  useEffect(() => {
    if (formVisible) fetchChallenge();
  }, [formVisible, fetchChallenge]);

  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setErr("");
    if (!challenge) {
      setErr("Espera a que se genere el código de validación.");
      return;
    }
    const fd = new FormData(e.currentTarget);
    fd.append("challenge_code", challenge.code);

    const id = fd.get("id_document");
    const selfie = fd.get("selfie");
    const video = fd.get("consent_video");

    if (
      !(id instanceof File) || id.size === 0 ||
      !(selfie instanceof File) || selfie.size === 0 ||
      !(video instanceof File) || video.size === 0
    ) {
      setErr("Selecciona los tres archivos: cédula, selfie y video.");
      return;
    }
    for (const [label, file, kind, maxMB] of [
      ["Cédula", id, "image/", MAX_IMG_MB],
      ["Selfie", selfie, "image/", MAX_IMG_MB],
      ["Video", video, "video/", MAX_VIDEO_MB],
    ] as const) {
      if (!file.type.startsWith(kind)) {
        setErr(`${label} debe ser ${kind === "image/" ? "una imagen" : "un video"}.`);
        return;
      }
      if (file.size > maxMB * 1_048_576) {
        setErr(`${label} muy grande (máx ${maxMB} MB). Tiene ${(file.size / 1_048_576).toFixed(1)} MB.`);
        return;
      }
    }

    setBusy(true);
    try {
      await dashboard.submitVerification(fd);
      formRef.current?.reset();
      onDone();
    } catch (caught) {
      setErr(caught instanceof Error ? caught.message : "Error al enviar");
      // Si el código se invalida (ya usado, expirado), pide uno nuevo automáticamente.
      if (caught instanceof Error && /desaf[íi]o/i.test(caught.message)) {
        fetchChallenge();
      }
    } finally {
      setBusy(false);
    }
  }

  // Resumen de envío pendiente (sin previsualizar archivos sensibles).
  const summary = latest && (
    <div className="rounded-xl border border-sky-700/50 bg-sky-950/30 p-4 text-sm">
      <p className="font-semibold text-sky-200">
        {latest.status === "pending" && <><Send size={15} aria-hidden className="mr-1 inline align-[-3px]" />Documentos enviados · esperando revisión</>}
        {latest.status === "rejected" && <><Ban size={15} aria-hidden className="mr-1 inline align-[-3px]" />Verificación rechazada</>}
        {latest.status === "verified" && <><CircleCheck size={15} aria-hidden className="mr-1 inline align-[-3px]" />Identidad verificada</>}
      </p>
      <p className="mt-1 text-xs text-neutral-400">
        Enviado el {new Date(latest.created_at).toLocaleString("es-CL")}
        {latest.reviewed_at &&
          ` · revisado el ${new Date(latest.reviewed_at).toLocaleString("es-CL")}`}
      </p>
      <ul className="mt-3 space-y-1 text-xs">
        <li>{latest.has_id_document ? "✓" : "✗"} Cédula</li>
        <li>{latest.has_selfie ? "✓" : "✗"} Selfie</li>
        <li>{latest.has_consent_video ? "✓" : "✗"} Video de consentimiento</li>
      </ul>
      {latest.status === "rejected" && latest.rejection_reason && (
        <p className="mt-3 rounded-lg bg-red-950/40 px-3 py-2 text-xs text-red-300">
          Motivo: {latest.rejection_reason}
        </p>
      )}
    </div>
  );

  // Cuando hay una verificación pendiente, mostramos el resumen sin el form.
  if (showingSummary && !resubmitting) {
    return (
      <div className="space-y-3">
        {summary}
        <button
          type="button"
          onClick={() => setResubmitting(true)}
          className="text-sm text-neutral-400 underline hover:text-pink-400"
        >
          Enviar de nuevo (reemplaza el envío anterior)
        </button>
      </div>
    );
  }

  return (
    <form ref={formRef} onSubmit={onSubmit} className="space-y-4 text-sm">
      {/* Si estamos re-enviando, recordatorio arriba del form */}
      {resubmitting && summary}
      {/* Frase guionada con el código */}
      <div className="rounded-xl border border-sky-700/50 bg-sky-950/30 p-4">
        <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-sky-300">
          Texto a leer en el video
        </p>
        {loadingChallenge ? (
          <p className="text-neutral-400">Generando código…</p>
        ) : challenge ? (
          <>
            <p className="text-neutral-200">
              {challenge.statement.split(challenge.code).map((part, i, arr) => (
                <span key={i}>
                  {part}
                  {i < arr.length - 1 && (
                    <strong className="rounded bg-sky-900 px-1.5 py-0.5 font-mono text-sky-100">
                      {challenge.code}
                    </strong>
                  )}
                </span>
              ))}
            </p>
            <p className="mt-2 text-xs text-neutral-500">
              El código es válido por 1 hora.{" "}
              <button
                type="button"
                onClick={fetchChallenge}
                className="underline hover:text-pink-400"
              >
                Generar otro
              </button>
            </p>
          </>
        ) : (
          <p className="text-red-400">No se pudo obtener el código.</p>
        )}
      </div>

      <label className="block">
        <span className="mb-1 block text-neutral-400">1. Cédula (frente)</span>
        <input
          name="id_document"
          type="file"
          accept="image/*"
          required
          disabled={busy}
          className="block w-full text-base"
        />
      </label>

      <label className="block">
        <span className="mb-1 block text-neutral-400">2. Selfie sosteniendo la cédula</span>
        <input
          name="selfie"
          type="file"
          accept="image/*"
          required
          disabled={busy}
          className="block w-full text-base"
        />
      </label>

      <label className="block">
        <span className="mb-1 block text-neutral-400">
          3. Video corto (15-30 seg) leyendo el texto de arriba con tu cédula visible
        </span>
        <input
          name="consent_video"
          type="file"
          accept="video/*"
          capture="user"
          required
          disabled={busy}
          className="block w-full text-base"
        />
      </label>

      <p className="text-xs text-neutral-500">
        Cédula y selfie: JPG/PNG · máx {MAX_IMG_MB} MB. Video: MP4/MOV/WebM · máx {MAX_VIDEO_MB} MB.
      </p>

      {err && <p className="rounded-lg bg-red-950/40 px-3 py-2 text-sm text-red-300">{err}</p>}

      <button
        type="submit"
        disabled={busy || !challenge}
        className="w-full rounded-full bg-pink-600 px-5 py-2.5 font-medium hover:bg-pink-500 disabled:opacity-50 sm:w-fit"
      >
        {busy ? "Enviando…" : "Enviar verificación"}
      </button>
    </form>
  );
}

const PHOTO_LIMIT = 6;
const VIDEO_LIMIT = 1;

interface PendingFile {
  file: File;
  preview: string; // object URL
}

function AvatarUploader({
  avatar,
  onChange,
  disabled,
}: {
  avatar: string | null;
  onChange: () => void;
  disabled: boolean;
}) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);

  async function onSelect(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setBusy(true);
    setErr("");
    try {
      const fd = new FormData();
      fd.append("upload", file);
      await dashboard.uploadAvatar(fd);
      onChange();
    } catch (e2) {
      setErr(e2 instanceof Error ? e2.message : "Error al subir");
    } finally {
      setBusy(false);
      if (inputRef.current) inputRef.current.value = "";
    }
  }

  async function remove() {
    if (!confirm("¿Quitar tu foto de perfil?")) return;
    setBusy(true);
    try {
      await dashboard.deleteAvatar();
      onChange();
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex items-center gap-4">
      <div className="h-24 w-24 shrink-0 overflow-hidden rounded-full border border-neutral-700 bg-neutral-900">
        {avatar ? (
          <Image src={avatar} alt="Foto de perfil" width={96} height={96} unoptimized className="h-full w-full object-cover" />
        ) : (
          <div className="flex h-full w-full items-center justify-center text-center text-xs text-neutral-600">Sin foto</div>
        )}
      </div>
      <div>
        <input ref={inputRef} type="file" accept="image/*" onChange={onSelect} className="hidden" id="avatar-input" disabled={disabled} />
        <label
          htmlFor="avatar-input"
          className={`inline-block rounded-full px-4 py-2 text-sm font-medium ${
            disabled || busy ? "cursor-not-allowed bg-neutral-700 text-neutral-400" : "cursor-pointer bg-pink-600 hover:bg-pink-500"
          }`}
        >
          {busy ? "Subiendo…" : avatar ? "Cambiar foto" : "Subir foto"}
        </label>
        {avatar && (
          <button onClick={remove} disabled={busy} className="ml-2 text-xs text-neutral-400 hover:text-red-400 disabled:opacity-50">
            Quitar
          </button>
        )}
        <p className="mt-2 max-w-xs text-xs text-neutral-500">
          Es la foto que te representa: aparece en los <strong className="text-neutral-300">listados</strong> y como
          portada de tu perfil. Elige tu mejor foto. Separada del muro; se le quita la ubicación (EXIF) al subirla.
        </p>
        {err && <p className="mt-1 text-xs text-red-400">{err}</p>}
      </div>
    </div>
  );
}

function MediaManager({
  media,
  onChange,
  disabled,
  featured,
}: {
  media: Media[];
  onChange: () => void;
  disabled: boolean;
  featured?: boolean;
}) {
  const [pending, setPending] = useState<PendingFile[]>([]);
  const [type, setType] = useState<"photo" | "video">("photo");
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const [err, setErr] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);

  const photos = media.filter((m) => m.media_type === "photo");
  const videos = media.filter((m) => m.media_type === "video");
  const photoLimit = featured ? 10 : PHOTO_LIMIT;
  const videoLimit = featured ? 2 : VIDEO_LIMIT;
  const limit = type === "photo" ? photoLimit : videoLimit;
  const usedNow = type === "photo" ? photos.length : videos.length;
  const remaining = Math.max(0, limit - usedNow);

  // Liberar URLs de los previews al desmontar o reemplazar selección.
  useEffect(() => {
    return () => pending.forEach((p) => URL.revokeObjectURL(p.preview));
  }, [pending]);

  function onSelect(e: React.ChangeEvent<HTMLInputElement>) {
    const files = Array.from(e.target.files ?? []);
    if (files.length === 0) return;

    if (files.length > remaining) {
      setErr(`Solo puedes subir ${remaining} más (límite ${limit}).`);
    } else {
      setErr("");
    }
    const accepted = files.slice(0, remaining);
    // Revoca previews anteriores antes de reemplazar.
    pending.forEach((p) => URL.revokeObjectURL(p.preview));
    setPending(accepted.map((file) => ({ file, preview: URL.createObjectURL(file) })));
  }

  function removePending(idx: number) {
    setPending((curr) => {
      URL.revokeObjectURL(curr[idx].preview);
      return curr.filter((_, i) => i !== idx);
    });
  }

  async function upload() {
    setErr("");
    setProgress({ done: 0, total: pending.length });
    try {
      // Secuencial: cada subida ejecuta el pipeline del backend y valida el límite.
      for (let i = 0; i < pending.length; i++) {
        const fd = new FormData();
        fd.append("media_type", type);
        fd.append("upload", pending[i].file);
        await dashboard.uploadMedia(fd);
        setProgress({ done: i + 1, total: pending.length });
      }
      pending.forEach((p) => URL.revokeObjectURL(p.preview));
      setPending([]);
      if (inputRef.current) inputRef.current.value = "";
      onChange();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Error al subir");
    } finally {
      setProgress(null);
    }
  }

  return (
    <div className="space-y-4">
      {(photos.length > photoLimit || videos.length > videoLimit) && (
        <div className="rounded-lg border border-amber-700/40 bg-amber-950/20 px-3 py-2 text-xs text-amber-200">
          En tu plan solo se muestran las primeras <strong>{photoLimit} fotos</strong> y{" "}
          <strong>{videoLimit} video</strong> en tu perfil público. Las demás quedan
          guardadas y reaparecen si vuelves al plan <strong>Destacado</strong>.
        </div>
      )}
      {/* Existentes */}
      {photos.length > 0 && (
        <MediaReorderGrid photos={photos} onChange={onChange} />
      )}
      {videos.length > 0 && (
        <div className="grid grid-cols-3 gap-3 sm:grid-cols-4">
          {videos.map((m) => (
            <div
              key={m.id}
              className="group relative overflow-hidden rounded-lg border border-neutral-800"
            >
              <div className="flex aspect-square items-center justify-center bg-neutral-800 text-xs text-neutral-400">
                Video
              </div>
              <button
                onClick={() => dashboard.deleteMedia(m.id).then(onChange)}
                className="absolute right-1 top-1 rounded-full bg-black/70 px-2 py-0.5 text-xs text-red-300"
                title="Eliminar"
                aria-label="Eliminar video"
              >
                ✕
              </button>
            </div>
          ))}
        </div>
      )}

      {/* Selector */}
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <select
          value={type}
          onChange={(e) => {
            setType(e.target.value as "photo" | "video");
            pending.forEach((p) => URL.revokeObjectURL(p.preview));
            setPending([]);
            if (inputRef.current) inputRef.current.value = "";
          }}
          className="rounded-lg border border-neutral-700 bg-neutral-900 px-2 py-1"
        >
          <option value="photo">Fotos</option>
          <option value="video">Video</option>
        </select>
        <input
          ref={inputRef}
          type="file"
          accept={type === "photo" ? "image/*" : "video/*"}
          multiple={type === "photo"}
          disabled={disabled || remaining === 0 || !!progress}
          onChange={onSelect}
        />
        <span className="text-xs text-neutral-500">
          {usedNow}/{limit} usadas
        </span>
      </div>

      {/* Previews */}
      {pending.length > 0 && (
        <div>
          <div className="grid grid-cols-3 gap-3 sm:grid-cols-4">
            {pending.map((p, i) => (
              <div
                key={p.preview}
                className="group relative overflow-hidden rounded-lg border border-pink-700/60"
              >
                {/* preview local: <img> está bien aquí (no remoto) */}
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={p.preview}
                  alt={p.file.name}
                  className="aspect-square w-full object-cover"
                />
                <button
                  onClick={() => removePending(i)}
                  className="absolute right-1 top-1 rounded-full bg-black/70 px-2 py-0.5 text-xs text-red-300"
                  title="Quitar"
                >
                  ✕
                </button>
              </div>
            ))}
          </div>
          <div className="mt-3 flex items-center gap-3">
            <button
              onClick={upload}
              disabled={!!progress}
              className="rounded-full bg-pink-600 px-4 py-1.5 font-medium hover:bg-pink-500 disabled:opacity-50"
            >
              Subir {pending.length} {pending.length === 1 ? "archivo" : "archivos"}
            </button>
            {progress && (
              <span className="text-xs text-neutral-400">
                Subiendo {progress.done}/{progress.total}…
              </span>
            )}
          </div>
        </div>
      )}

      {err && <p className="text-sm text-red-400">{err}</p>}
      {disabled && <p className="text-xs text-neutral-500">Crea tu perfil primero.</p>}
    </div>
  );
}

const PUB_STATUS: Record<string, { label: string; cls: string }> = {
  draft: { label: "Falta el pago", cls: "bg-amber-600/20 text-amber-200" },
  pending_payment: { label: "Pago en revisión", cls: "bg-sky-600/20 text-sky-200" },
  active: { label: "Activo", cls: "bg-emerald-600/20 text-emerald-200" },
  expired: { label: "Vencido", cls: "bg-red-600/20 text-red-200" },
};

const CLP_FMT = new Intl.NumberFormat("es-CL", { style: "currency", currency: "CLP", maximumFractionDigits: 0 });
const fmtDate = (iso: string) => new Date(iso).toLocaleDateString("es-CL");

/** Días enteros que faltan hasta `expires` (negativo si ya pasó). */
function daysLeft(expires: string | null): number | null {
  if (!expires) return null;
  return Math.ceil((new Date(expires).getTime() - Date.now()) / 86_400_000);
}

/** Línea "Quedan N días · vence el DD-MM-YYYY" con color según urgencia. */
function ExpiryLine({ expires }: { expires: string | null }) {
  const d = daysLeft(expires);
  if (d === null || !expires) return null;
  const date = new Date(expires).toLocaleDateString("es-CL");
  if (d < 0) return <p className="mt-1 text-xs text-red-300">Venció el {date}</p>;
  const tone = d <= 3 ? "text-red-300" : d <= 7 ? "text-amber-300" : "text-emerald-300";
  const txt = d === 0 ? `Vence hoy (${date})` : `Quedan ${d} día${d === 1 ? "" : "s"} · vence el ${date}`;
  return <p className={`mt-1 text-xs font-medium ${tone}`}>{txt}</p>;
}

/** "Transfiere $15.000" bien visible: lo primero que necesita saber para pagar. */
function AmountToPay({ plan }: { plan: Plan | null | undefined }) {
  if (!plan) return null;
  return (
    <p className="mt-3 text-sm text-neutral-300">
      Monto a transferir:{" "}
      <strong className="text-lg text-[#e9c15c]">{CLP_FMT.format(plan.price)}</strong>
      <span className="text-neutral-500"> · {plan.name}, {plan.duration_days} días</span>
    </p>
  );
}

/** Aviso de comprobante rechazado con el motivo que dejó el equipo. */
function RejectedNotice({ receipt }: { receipt: Publication["latest_receipt"] }) {
  if (receipt?.status !== "rejected") return null;
  return (
    <div className="mt-3 rounded-lg border border-red-700/50 bg-red-950/30 px-3 py-2 text-xs text-red-200">
      <p className="font-semibold">
        <Ban size={14} aria-hidden className="mr-1 inline align-[-2px]" />
        Tu último comprobante fue rechazado
      </p>
      <p className="mt-1">{receipt.note || "Revisa que el monto y los datos coincidan."}</p>
      <p className="mt-1 text-red-300/80">Corrige y vuelve a subirlo aquí abajo.</p>
    </div>
  );
}

function PublicationManager({
  plans,
  publications,
  onChange,
  disabled,
}: {
  plans: Plan[];
  publications: Publication[];
  onChange: () => void;
  disabled: boolean;
}) {
  const [payInfo, setPayInfo] = useState("");
  const [renewId, setRenewId] = useState<number | null>(null);
  const [changingId, setChangingId] = useState<number | null>(null);
  const [upgrading, setUpgrading] = useState(false);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    dashboard.paymentInfo().then((d) => setPayInfo(d.payment_instructions)).catch(() => {});
  }, []);

  async function run(fn: () => Promise<unknown>, ok: string) {
    setBusy(true);
    try {
      await fn();
      toast(ok);
      setChangingId(null);
      setUpgrading(false);
      onChange();
    } catch (e) {
      toast(e instanceof Error ? e.message : "No se pudo guardar", "error");
    } finally {
      setBusy(false);
    }
  }
  const create = (planId: number) =>
    run(() => dashboard.createPublication({ plan_id: planId }), "Plan elegido · ahora transfiere y sube tu comprobante");
  const changePlan = (pubId: number, planId: number) =>
    run(() => dashboard.updatePublication(pubId, { plan_id: planId }), "Plan cambiado");

  // Los vencidos solo se muestran si no hay otro anuncio (evita historial ruidoso).
  const current = publications.filter((p) => p.status !== "expired");
  const visible = current.length > 0 ? current : publications.slice(0, 1);
  const hasOpenPayment = publications.some((p) => p.status === "draft" || p.status === "pending_payment");
  const featuredPlans = plans.filter((p) => p.includes_featured);
  const canUpgrade =
    !hasOpenPayment &&
    featuredPlans.length > 0 &&
    publications.some((p) => p.status === "active") &&
    !publications.some((p) => p.status === "active" && p.is_featured);

  return (
    <div className="space-y-4">
      <ul className="space-y-3">
        {visible.map((p) => {
          const receipt = p.latest_receipt;
          const renewalInReview = p.status === "active" && receipt?.status === "pending";
          return (
            <li key={p.id} className="rounded-xl border border-neutral-800 bg-neutral-900/40 p-4">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <p className={`font-display text-lg font-semibold ${p.plan?.includes_featured ? "text-gold" : ""}`}>
                    {p.plan?.name ?? "Tu anuncio"}
                  </p>
                  {p.plan && (
                    <p className="text-xs text-neutral-500">
                      {CLP_FMT.format(p.plan.price)} / {p.plan.duration_days} días
                    </p>
                  )}
                </div>
                <span className={`shrink-0 rounded-full px-2.5 py-0.5 text-xs font-medium ${PUB_STATUS[p.status]?.cls ?? "bg-neutral-800"}`}>
                  {PUB_STATUS[p.status]?.label ?? p.status}
                </span>
              </div>

              {/* Activo: vencimiento + renovar por adelantado */}
              {p.status === "active" && (
                <>
                  <ExpiryLine expires={p.expires_at} />
                  {renewalInReview ? (
                    <p className="mt-2 text-xs text-sky-300">
                      Renovación en revisión · enviaste tu comprobante el {fmtDate(receipt!.created_at)}.
                      Al aprobarla, los días se suman a tu vencimiento.
                    </p>
                  ) : renewId === p.id ? (
                    <div className="mt-2">
                      <p className="text-xs text-emerald-300">
                        Renueva por adelantado: al aprobar tu comprobante, los días se{" "}
                        <strong>suman</strong> a tu vencimiento (no pierdes nada).
                      </p>
                      <AmountToPay plan={p.plan} />
                      <PaymentBox info={payInfo} />
                      <ReceiptForm pubId={p.id} onUploaded={() => { setRenewId(null); onChange(); }} />
                    </div>
                  ) : (
                    <>
                      <RejectedNotice receipt={receipt} />
                      <button
                        onClick={() => setRenewId(p.id)}
                        className="mt-3 rounded-full border border-pink-500 px-4 py-1.5 text-sm text-pink-200 hover:bg-pink-600/20"
                      >
                        Renovar ahora
                      </button>
                    </>
                  )}
                </>
              )}

              {/* Falta el pago: monto, datos, comprobante y opción de cambiar plan */}
              {p.status === "draft" && (
                <>
                  <RejectedNotice receipt={receipt} />
                  {receipt?.status !== "rejected" && (
                    <p className="mt-3 text-xs text-amber-200">
                      <strong>Paso final:</strong> transfiere el monto a los datos de abajo y
                      sube la foto o captura del comprobante. Te avisamos apenas lo aprobemos.
                    </p>
                  )}
                  <AmountToPay plan={p.plan} />
                  <PaymentBox info={payInfo} />
                  <ReceiptForm pubId={p.id} onUploaded={onChange} />
                  {changingId === p.id ? (
                    <div className="mt-4 space-y-3 border-t border-neutral-800 pt-4">
                      <div className="flex items-center justify-between">
                        <p className="text-sm font-medium">Elige otro plan</p>
                        <button onClick={() => setChangingId(null)} className="text-xs text-neutral-400 hover:text-neutral-100">
                          Cancelar
                        </button>
                      </div>
                      <PlanPicker plans={plans} onChoose={(id) => changePlan(p.id, id)} busy={busy} currentPlanId={p.plan?.id} />
                    </div>
                  ) : (
                    <button
                      onClick={() => setChangingId(p.id)}
                      className="mt-3 text-xs text-neutral-400 underline underline-offset-2 hover:text-neutral-100"
                    >
                      Cambiar de plan
                    </button>
                  )}
                </>
              )}

              {/* Comprobante enviado */}
              {p.status === "pending_payment" && (
                <p className="mt-3 text-xs text-sky-300">
                  <CircleCheck size={14} aria-hidden className="mr-1 inline align-[-2px]" />
                  Recibimos tu comprobante
                  {receipt ? ` el ${fmtDate(receipt.created_at)}` : ""}. El equipo lo está revisando;
                  te avisaremos en la campana apenas tu anuncio quede activo.
                </p>
              )}

              {/* Vencido: volver a elegir plan */}
              {p.status === "expired" && (
                <div className="mt-2 space-y-3">
                  <p className="text-xs text-red-300">
                    Tu anuncio venció{p.expires_at ? ` el ${fmtDate(p.expires_at)}` : ""} y ya no se muestra.
                    Elige un plan para volver a aparecer.
                  </p>
                  <PlanPicker plans={plans} onChoose={create} busy={busy || disabled} currentPlanId={null} />
                </div>
              )}
            </li>
          );
        })}
      </ul>

      {/* Mejorar a Destacado estando activa con un plan básico */}
      {canUpgrade && (
        upgrading ? (
          <div className="space-y-3 rounded-xl border border-[#caa24a]/40 p-4">
            <div className="flex items-center justify-between">
              <p className="text-sm font-medium text-[#e9c15c]">Mejorar a Destacado</p>
              <button onClick={() => setUpgrading(false)} className="text-xs text-neutral-400 hover:text-neutral-100">
                Cancelar
              </button>
            </div>
            <p className="text-xs text-neutral-400">
              Se crea un anuncio Destacado aparte. Cuando aprobemos su pago quedas destacada por
              toda su duración; tu plan actual sigue corriendo igual.
            </p>
            <PlanPicker plans={featuredPlans} onChoose={create} busy={busy} />
          </div>
        ) : (
          <button
            onClick={() => setUpgrading(true)}
            className="flex w-full items-center justify-center gap-2 rounded-xl border border-[#caa24a]/50 bg-[#e9c15c]/[0.05] px-4 py-3 text-sm font-medium text-[#e9c15c] hover:border-[#e9c15c]"
          >
            <Sparkles size={16} aria-hidden /> Mejorar a Destacado: aparece primero, sello VIP e historias
          </button>
        )
      )}

      {publications.length === 0 && (
        <div className="space-y-3">
          <p className="text-sm text-neutral-400">
            <strong className="text-neutral-200">Cómo funciona:</strong> 1) eliges tu plan · 2) transfieres
            el monto · 3) subes la foto del comprobante · 4) el equipo lo aprueba y quedas visible.
          </p>
          <PlanPicker plans={plans} onChoose={create} busy={busy || disabled} />
        </div>
      )}
    </div>
  );
}

/** Caja con los datos de pago configurados por el admin. */
function PaymentBox({ info }: { info: string }) {
  if (!info.trim()) return null;
  return (
    <div className="mt-3 rounded-lg border border-neutral-700 bg-neutral-950 p-3 text-xs">
      <p className="mb-1 font-semibold text-neutral-300"><CreditCard size={15} aria-hidden className="mr-1 inline align-[-3px]" />Datos para tu transferencia</p>
      <p className="whitespace-pre-line text-neutral-400">{info}</p>
    </div>
  );
}

const MAX_RECEIPT_MB = 5;

function ReceiptForm({ pubId, onUploaded }: { pubId: number; onUploaded: () => void }) {
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    return () => {
      if (preview) URL.revokeObjectURL(preview);
    };
  }, [preview]);

  function onSelect(e: React.ChangeEvent<HTMLInputElement>) {
    const f = e.target.files?.[0] ?? null;
    setErr("");
    if (preview) URL.revokeObjectURL(preview);

    if (!f) {
      setFile(null);
      setPreview(null);
      return;
    }
    if (!f.type.startsWith("image/")) {
      setErr("El comprobante debe ser una imagen (JPG/PNG).");
      setFile(null);
      setPreview(null);
      if (inputRef.current) inputRef.current.value = "";
      return;
    }
    if (f.size > MAX_RECEIPT_MB * 1024 * 1024) {
      setErr(`Imagen muy grande (máx ${MAX_RECEIPT_MB} MB).`);
      setFile(null);
      setPreview(null);
      if (inputRef.current) inputRef.current.value = "";
      return;
    }
    setFile(f);
    setPreview(URL.createObjectURL(f));
  }

  function clearSelection() {
    if (preview) URL.revokeObjectURL(preview);
    setFile(null);
    setPreview(null);
    setErr("");
    if (inputRef.current) inputRef.current.value = "";
  }

  async function submit() {
    if (!file) return;
    setBusy(true);
    setErr("");
    try {
      const fd = new FormData();
      fd.append("image", file);
      await dashboard.uploadReceipt(pubId, fd);
      clearSelection();
      toast("Comprobante enviado · el equipo lo revisará");
      onUploaded();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Error al subir");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="mt-3 space-y-2 text-sm">
      {!file && (
        <div className="flex flex-wrap items-center gap-3">
          <label className="btn-gold inline-flex cursor-pointer items-center gap-2 rounded-full px-5 py-2.5 font-semibold">
            <Upload size={16} aria-hidden />
            Subir foto del comprobante
            <input
              ref={inputRef}
              type="file"
              accept="image/*"
              onChange={onSelect}
              disabled={busy}
              className="sr-only"
            />
          </label>
          <span className="text-xs text-neutral-500">Captura o foto · JPG/PNG · máx {MAX_RECEIPT_MB} MB</span>
        </div>
      )}

      {preview && file && (
        <div className="flex items-start gap-3 rounded-lg border border-neutral-800 bg-neutral-950 p-2">
          {/* preview local */}
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={preview} alt="comprobante" className="h-24 w-24 rounded object-cover" />
          <div className="flex-1 text-xs">
            <p className="font-medium text-neutral-200">{file.name}</p>
            <p className="text-neutral-500">{(file.size / 1024).toFixed(0)} KB</p>
            <div className="mt-2 flex gap-2">
              <button
                onClick={submit}
                disabled={busy}
                className="btn-gold rounded-full px-4 py-1.5 font-semibold disabled:opacity-50"
              >
                {busy ? "Enviando…" : "Enviar comprobante"}
              </button>
              <button
                onClick={clearSelection}
                disabled={busy}
                className="rounded-full border border-neutral-700 px-3 py-1 text-neutral-400 hover:text-neutral-100"
              >
                Quitar
              </button>
            </div>
          </div>
        </div>
      )}

      {err && <p className="text-red-400">{err}</p>}
    </div>
  );
}

interface UINotification {
  id: number;
  kind: string;
  title: string;
  message: string;
  link: string;
  created_at: string;
  read_at: string | null;
}

function NotificationBell() {
  const [open, setOpen] = useState(false);
  const [items, setItems] = useState<UINotification[]>([]);
  const [unread, setUnread] = useState(0);
  const wrapperRef = useRef<HTMLDivElement>(null);

  // Cerrar al hacer click/tap fuera del dropdown.
  useEffect(() => {
    if (!open) return;
    function onPointerDown(e: PointerEvent) {
      if (wrapperRef.current && !wrapperRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    }
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") setOpen(false);
    }
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  const reload = useCallback(async () => {
    const [list, count] = await Promise.all([
      dashboard.notifications() as Promise<UINotification[]>,
      dashboard.unreadNotifications(),
    ]);
    setItems(list);
    setUnread(count.unread);
  }, []);

  useEffect(() => {
    reload();
    // Sondeo ligero cada 30s para captar aprobaciones del admin.
    const id = setInterval(reload, 30000);
    return () => clearInterval(id);
  }, [reload]);

  async function toggle() {
    const next = !open;
    setOpen(next);
    if (next && unread > 0) {
      await dashboard.markAllRead();
      reload();
    }
  }

  return (
    <div ref={wrapperRef} className="relative">
      <button
        onClick={toggle}
        className="relative rounded-full border border-neutral-700 px-3 py-1.5 text-sm hover:border-pink-600"
        aria-label="Notificaciones"
      >
        <Bell size={16} aria-hidden />
        {unread > 0 && (
          <span className="absolute -right-1 -top-1 rounded-full bg-pink-600 px-1.5 text-[10px] font-semibold text-white">
            {unread}
          </span>
        )}
      </button>
      {open && (
        <div className="fixed inset-x-4 top-16 z-20 max-w-sm rounded-xl border border-neutral-800 bg-neutral-950 p-3 shadow-xl sm:absolute sm:inset-x-auto sm:right-0 sm:top-auto sm:mt-2 sm:w-80">
          <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-neutral-500">
            Notificaciones
          </p>
          {items.length === 0 ? (
            <p className="text-sm text-neutral-500">Sin avisos por ahora.</p>
          ) : (
            <ul className="max-h-80 space-y-2 overflow-y-auto">
              {items.map((n) => (
                <li
                  key={n.id}
                  className={`rounded-lg border p-2 text-sm ${
                    n.read_at ? "border-neutral-800" : "border-pink-700/60 bg-pink-950/20"
                  }`}
                >
                  <p className="font-medium">{n.title}</p>
                  {n.message && <p className="mt-0.5 text-xs text-neutral-400">{n.message}</p>}
                  <p className="mt-1 text-[10px] uppercase tracking-wide text-neutral-600">
                    {new Date(n.created_at).toLocaleString("es-CL")}
                  </p>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}

interface Stats {
  views_total: number; views_30d: number; views_7d: number;
  contacts_total: number; contacts_30d: number; contacts_7d: number;
}

function StatsCard({ label, value }: { label: string; value: number }) {
  return (
    <div className="rounded-xl border border-neutral-800 bg-neutral-900 p-4">
      <p className="text-2xl font-bold">{value.toLocaleString("es-CL")}</p>
      <p className="text-xs uppercase tracking-wide text-neutral-500">{label}</p>
    </div>
  );
}

function StatsPanel({ hasProfile }: { hasProfile: boolean }) {
  const [stats, setStats] = useState<Stats | null>(null);
  const [err, setErr] = useState("");

  useEffect(() => {
    if (!hasProfile) return;
    dashboard.stats().then(setStats).catch((e) =>
      setErr(e instanceof Error ? e.message : "Error")
    );
  }, [hasProfile]);

  if (!hasProfile) {
    return <p className="text-xs text-neutral-500">Crea tu perfil para ver estadísticas.</p>;
  }
  if (err) return <p className="text-sm text-red-400">{err}</p>;
  if (!stats) return <p className="text-sm text-neutral-500">Cargando…</p>;

  return (
    <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
      <StatsCard label="Visitas (7 días)" value={stats.views_7d} />
      <StatsCard label="Visitas (30 días)" value={stats.views_30d} />
      <StatsCard label="Visitas totales" value={stats.views_total} />
      <StatsCard label="Contactos (7 días)" value={stats.contacts_7d} />
      <StatsCard label="Contactos (30 días)" value={stats.contacts_30d} />
      <StatsCard label="Contactos totales" value={stats.contacts_total} />
    </div>
  );
}

function TagSelector({
  services,
  selected,
  onToggle,
}: {
  services: Service[];
  selected: Set<number>;
  onToggle: (id: number) => void;
}) {
  if (services.length === 0) return null;
  const byCat = services.reduce<Record<ServiceCategory, Service[]>>(
    (acc, s) => {
      (acc[s.category] ||= []).push(s);
      return acc;
    },
    { service: [], extra: [], feature: [] },
  );
  return (
    <div className="sm:col-span-2 space-y-3">
      {(["service", "extra", "feature"] as const).map((cat) =>
        byCat[cat].length === 0 ? null : (
          <div key={cat}>
            <p className="mb-1.5 text-xs font-semibold uppercase tracking-wide text-neutral-500">
              {CATEGORY_LABEL[cat]}
            </p>
            <div className="flex flex-wrap gap-1.5">
              {byCat[cat].map((s) => {
                const checked = selected.has(s.id);
                return (
                  <button
                    type="button"
                    key={s.id}
                    onClick={() => onToggle(s.id)}
              className={`rounded-full border px-3 py-1 text-xs transition ${
                      checked
                        ? "border-pink-500 bg-pink-600/20 text-pink-200"
                        : "border-neutral-700 text-neutral-300 hover:border-pink-500"
                    }`}
                  >
                    {s.name}
                  </button>
                );
              })}
            </div>
          </div>
        ),
      )}
    </div>
  );
}

function VisibilityBanner({
  profile,
  publications,
}: {
  profile: Profile | null;
  publications: Publication[];
}) {
  if (!profile) {
    return (
      <div className="rounded-xl border border-amber-700/50 bg-amber-950/30 px-4 py-3 text-sm text-amber-200">
        Crea tu perfil para empezar. Tras llenarlo, sube tus documentos KYC y
        publica tu primer anuncio.
      </div>
    );
  }

  if (profile.verification_status === "pending") {
    if (profile.pending_verification) {
      return (
        <div className="rounded-xl border border-sky-700/50 bg-sky-950/30 px-4 py-3 text-sm text-sky-200">
          <Send size={15} aria-hidden className="mr-1 inline align-[-3px]" /><strong>Documentos en revisión.</strong> El admin los está validando;
          te avisaremos por notificación cuando se apruebe. Esto puede tardar
          unas horas.
        </div>
      );
    }
    return (
      <div className="rounded-xl border border-amber-700/50 bg-amber-950/30 px-4 py-3 text-sm text-amber-200">
        <Hourglass size={15} aria-hidden className="mr-1 inline align-[-3px]" />Tu perfil aún no es público. Sube tus documentos en{" "}
        <strong>Verificación de identidad</strong> para que el admin los apruebe.
      </div>
    );
  }

  if (profile.verification_status === "rejected") {
    const reason = profile.latest_verification?.rejection_reason?.trim();
    return (
      <div className="rounded-xl border border-red-700/50 bg-red-950/30 px-4 py-3 text-sm text-red-200">
        <p className="font-semibold"><Ban size={15} aria-hidden className="mr-1 inline align-[-3px]" />Tu verificación fue rechazada</p>
        {reason ? (
          <p className="mt-1">
            <span className="text-red-300/80">Motivo del admin: </span>
            {reason}
          </p>
        ) : (
          <p className="mt-1 text-red-300/80">
            El admin no dejó un motivo específico.
          </p>
        )}
        <p className="mt-2">
          Corrige lo indicado y vuelve a enviar tus documentos desde{" "}
          <strong>Verificación de identidad</strong>.
        </p>
      </div>
    );
  }

  // Verificado: revisar trial y publicación activa.
  const now = new Date().getTime();
  const trialEnds = profile.trial_ends_at ? new Date(profile.trial_ends_at).getTime() : 0;
  const inTrial = trialEnds > now;
  const activePubs = publications.filter(
    (p) => p.status === "active" && p.expires_at && new Date(p.expires_at).getTime() > now,
  );

  if (activePubs.length > 0) {
    // Sigue visible hasta el anuncio que vence ÚLTIMO (p. ej. si mejoró a Destacado).
    const soonest = activePubs.reduce((a, b) =>
      new Date(a.expires_at!).getTime() > new Date(b.expires_at!).getTime() ? a : b,
    );
    const d = daysLeft(soonest.expires_at)!;
    const date = new Date(soonest.expires_at!).toLocaleDateString("es-CL");
    if (d <= 3) {
      return (
        <div className="rounded-xl border border-amber-600/60 bg-amber-950/30 px-4 py-3 text-sm text-amber-200">
          <Clock size={15} aria-hidden className="mr-1 inline align-[-3px]" /><strong>Tu anuncio vence {d === 0 ? "hoy" : `en ${d} día${d === 1 ? "" : "s"}`}</strong> ({date}).
          Renueva en <a href="#panel-anuncios" className="font-semibold underline">Mis anuncios</a> para no perder visibilidad.
        </div>
      );
    }
    return (
      <div className="rounded-xl border border-emerald-700/50 bg-emerald-950/30 px-4 py-3 text-sm text-emerald-200">
        <CircleCheck size={15} aria-hidden className="mr-1 inline align-[-3px]" /><strong>Tu anuncio está activo y visible.</strong> Quedan{" "}
        <strong>{d} días</strong> · vence el {date}.
      </div>
    );
  }

  if (inTrial) {
    const hoursLeft = Math.ceil((trialEnds - now) / 3_600_000);
    const left = hoursLeft > 48 ? `${Math.ceil(hoursLeft / 24)} días` : `${hoursLeft} h`;
    return (
      <div className="rounded-xl border border-[#caa24a]/40 bg-[#e9c15c]/[0.06] px-4 py-3 text-sm text-[#e9c15c]">
        <Gift size={15} aria-hidden className="mr-1 inline align-[-3px]" /><strong>Tu período gratis está activo</strong> · tu perfil es visible{" "}
        <strong>{left}</strong> más, sin pagar. Antes de que termine,{" "}
        <a href="#panel-anuncios" className="font-semibold underline">elige un plan</a> y sube tu
        comprobante para seguir visible.
      </div>
    );
  }

  return (
    <div className="rounded-xl border border-neutral-700 bg-neutral-900 px-4 py-3 text-sm text-neutral-300">
      Tu perfil ya no aparece en el listado público.{" "}
      <a href="#panel-anuncios" className="font-semibold underline">Elige un plan</a> para volver a ser visible.
    </div>
  );
}

function AvailabilityPanel({
  availableUntil,
  onChange,
}: {
  availableUntil: string | null;
  onChange: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [now, setNow] = useState(new Date().getTime());

  // Tick cada 30s para refrescar el countdown.
  useEffect(() => {
    const id = setInterval(() => setNow(new Date().getTime()), 30_000);
    return () => clearInterval(id);
  }, []);

  const endsAt = availableUntil ? new Date(availableUntil).getTime() : 0;
  const active = endsAt > now;
  const minutesLeft = active ? Math.max(1, Math.round((endsAt - now) / 60000)) : 0;

  async function activate(minutes: number) {
    setBusy(true);
    try {
      await dashboard.setAvailability(minutes);
      onChange();
    } finally {
      setBusy(false);
    }
  }

  async function cancel() {
    setBusy(true);
    try {
      await dashboard.cancelAvailability();
      onChange();
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="rounded-xl border border-neutral-800 bg-neutral-900 p-4">
      <div className="flex items-start justify-between gap-3">
        <div>
          <p className="text-sm font-semibold">Disponibilidad ahora</p>
          {active ? (
            <p className="mt-1 flex items-center gap-2 text-xs text-emerald-300">
              <span className="relative flex h-2 w-2">
                <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-400 opacity-75" />
                <span className="relative inline-flex h-2 w-2 rounded-full bg-emerald-400" />
              </span>
              Tu disponibilidad vence en{" "}
              <strong>
                ~{minutesLeft >= 90 ? `${Math.round(minutesLeft / 60)} h` : `${minutesLeft} min`}
              </strong>
            </p>
          ) : (
            <p className="mt-1 text-xs text-neutral-500">
              Activa para que aparezcas en la pestaña &quot;Disponibles ahora&quot;
              y con badge verde en tu tarjeta.
            </p>
          )}
        </div>
        {active && (
          <button
            disabled={busy}
            onClick={cancel}
            className="rounded-full border border-neutral-700 px-3 py-1.5 text-xs text-neutral-300 hover:text-red-300"
          >
            Detener
          </button>
        )}
      </div>
      <div className="mt-3 flex flex-wrap gap-2">
        {[60, 120, 240, 360, 720, 1440].map((m) => (
          <button
            key={m}
            disabled={busy}
            onClick={() => activate(m)}
            className={`rounded-full px-3 py-1.5 text-sm font-medium transition ${
              active
                ? "border border-neutral-700 text-neutral-300 hover:border-emerald-500"
                : "bg-emerald-600 text-white hover:bg-emerald-500 disabled:opacity-50"
            }`}
          >
            {m < 60 ? `${m}m` : `${m / 60}h`}
          </button>
        ))}
      </div>
    </section>
  );
}

interface DashboardStory {
  id: number;
  kind: "photo" | "video";
  file_url: string;
  created_at: string;
  expires_at: string;
}

function StoriesPanel({ publications }: { publications: Publication[] }) {
  const [stories, setStories] = useState<DashboardStory[]>([]);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);

  // Solo perfiles con anuncio destacado activo pueden publicar historias.
  const eligible = publications.some(
    (p) =>
      p.status === "active" && p.is_featured && p.expires_at &&
      new Date(p.expires_at).getTime() > new Date().getTime(),
  );

  const reload = useCallback(async () => {
    try {
      setStories((await dashboard.myStories()) as DashboardStory[]);
    } catch {
      // sin permiso (no destacada) → vacío
    }
  }, []);
  useEffect(() => { reload(); }, [reload]);

  async function onUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const f = e.target.files?.[0];
    if (!f) return;
    setErr("");
    setBusy(true);
    try {
      const fd = new FormData();
      fd.append("upload", f);
      await dashboard.uploadStory(fd);
      if (inputRef.current) inputRef.current.value = "";
      await reload();
    } catch (caught) {
      setErr(caught instanceof Error ? caught.message : "Error");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="rounded-xl border border-neutral-800 bg-neutral-900 p-4">
      <div className="flex items-start justify-between gap-3">
        <div>
          <p className="text-sm font-semibold">Historias 24h</p>
          <p className="mt-1 text-xs text-neutral-500">
            Solo para perfiles con anuncio <strong>destacado</strong> activo.
            Se borran automáticamente a las 24h.
          </p>
        </div>
        {eligible && (
          <label className="btn-gold cursor-pointer rounded-full px-4 py-2 text-sm font-medium">
            {busy ? "Subiendo…" : "+ Subir"}
            <input
              ref={inputRef}
              type="file"
              accept="image/*,video/*"
              disabled={busy}
              onChange={onUpload}
              className="hidden"
            />
          </label>
        )}
      </div>

      {!eligible && (
        <div className="mt-3 rounded-lg border border-[#caa24a]/40 bg-[#e9c15c]/[0.06] px-3 py-2.5 text-xs text-[#e9c15c]">
          <Sparkles size={14} aria-hidden className="mr-1 inline align-[-2px] text-[#e9c15c]" /><strong>Las historias son del plan Destacado.</strong>{" "}
          <a href="#panel-anuncios" className="underline">Mejora tu plan</a> para publicar historias de
          24h y aparecer de primera.
        </div>
      )}

      {err && <p className="mt-2 text-xs text-red-400">{err}</p>}

      {eligible && stories.length === 0 ? (
        <p className="mt-3 text-xs text-neutral-500">
          Aún no subiste historias. Toca + Subir para empezar.
        </p>
      ) : stories.length > 0 ? (
        <div className="mt-3 flex flex-wrap gap-3">
          {stories.map((s) => (
            <div key={s.id} className="group relative">
              <div className="overflow-hidden rounded-lg border border-neutral-800 bg-black">
                {s.kind === "photo" ? (
                  <Image src={s.file_url} alt="" width={96} height={96} unoptimized className="h-24 w-24 object-cover" />
                ) : (
                  <video src={s.file_url} className="h-24 w-24 object-cover" muted />
                )}
              </div>
              <button
                onClick={async () => {
                  await dashboard.deleteStory(s.id);
                  reload();
                }}
                className="absolute -right-1 -top-1 rounded-full bg-black/80 px-1.5 py-0.5 text-xs text-red-300"
              >
                ✕
              </button>
              <p className="mt-1 text-center text-[10px] text-neutral-500">
                {Math.round(
                  (new Date(s.expires_at).getTime() - new Date().getTime()) / 3_600_000,
                )}{" "}
                h
              </p>
            </div>
          ))}
        </div>
      ) : null}
    </section>
  );
}
