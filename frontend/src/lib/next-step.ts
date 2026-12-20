/**
 * "Tu próximo paso" del panel de la modelo: a partir de su estado decide UNA
 * acción principal (lo más urgente), para que nunca tenga que adivinar qué
 * falta para aparecer en el sitio o cómo pagar.
 *
 * Función pura (sin React) para poder probar cada estado por separado.
 */

export type Tone = "ok" | "info" | "warn" | "danger";

export interface Visibility {
  visible: boolean;
  reason: "trial" | "referral" | "publication" | "suspended" | "paused" | "unverified" | "none";
  until: string | null;
  suspension_reason?: string;
  /** Solo con reason "paused": ¿su plan o período gratis sigue vigente? */
  active?: boolean;
}

export interface NextStepProfile {
  verification_status: string;
  pending_verification: boolean;
  latest_verification: { status: string; rejection_reason: string } | null;
  avatar: string | null;
  visibility?: Visibility;
}

export interface NextStepPublication {
  status: string;
  plan?: { name: string; price: number } | null;
  latest_receipt?: { status: string; note: string } | null;
}

export interface NextStep {
  tone: Tone;
  title: string;
  body: string;
  cta?: { label: string; href: string };
  /** Mostrar el acceso a la guía paso a paso (etapas iniciales). */
  guide?: boolean;
}

const CLP = new Intl.NumberFormat("es-CL", { style: "currency", currency: "CLP", maximumFractionDigits: 0 });
const DAY = 86_400_000;

function startOfDay(d: Date) {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
}

/** "hoy", "mañana", "en 3 días" (por día calendario local). */
export function relativeDay(iso: string, now: Date): string {
  const days = Math.round((startOfDay(new Date(iso)) - startOfDay(now)) / DAY);
  if (days <= 0) return "hoy";
  if (days === 1) return "mañana";
  return `en ${days} días`;
}

export function fmtDay(iso: string): string {
  return new Date(iso).toLocaleDateString("es-CL");
}

export function nextStep(
  profile: NextStepProfile | null,
  publications: NextStepPublication[],
  mediaCount: number,
  now: Date = new Date(),
): NextStep {
  if (!profile) {
    return {
      tone: "warn",
      title: "Completa tu perfil para empezar",
      body: "Tu nombre, comuna y cómo te contactan. Toma un par de minutos.",
      cta: { label: "Completar perfil", href: "#panel-perfil" },
      guide: true,
    };
  }

  const vis = profile.visibility;
  if (vis?.reason === "suspended") {
    return {
      tone: "danger",
      title: "Tu perfil está suspendido",
      body:
        (vis.suspension_reason ? `Motivo: ${vis.suspension_reason}. ` : "") +
        "No apareces en el sitio mientras dure la suspensión. Si crees que es un error, escríbenos a soporte.",
    };
  }

  if (vis?.reason === "paused") {
    return {
      tone: "info",
      title: "Tu perfil está en pausa",
      body: vis.active
        ? "Nadie te ve en el sitio. Tus días de plan o período gratis siguen corriendo: reactívalo cuando vuelvas."
        : "Nadie te ve en el sitio. Además tu plan o período gratis terminó: al reactivar, elige un plan para volver a aparecer.",
      cta: { label: "Reactivar perfil", href: "#panel-pausa" },
    };
  }

  if (profile.verification_status === "rejected") {
    const reason = profile.latest_verification?.rejection_reason?.trim();
    return {
      tone: "danger",
      title: "Tu verificación fue rechazada",
      body: (reason ? `Motivo: ${reason}. ` : "") + "Corrige lo indicado y vuelve a enviar tus documentos.",
      cta: { label: "Volver a enviar documentos", href: "#panel-verificacion" },
    };
  }

  if (profile.verification_status !== "verified") {
    const hasPhotos = !!profile.avatar || mediaCount > 0;
    if (profile.pending_verification) {
      return {
        tone: "info",
        title: "Estamos revisando tus documentos",
        body: hasPhotos
          ? "Suele tardar unas horas. Te avisaremos en la campana apenas quedes verificada."
          : "Suele tardar unas horas. Mientras tanto, sube tus fotos para quedar lista apenas te aprobemos.",
        cta: hasPhotos ? undefined : { label: "Subir fotos", href: "#panel-fotos" },
      };
    }
    return {
      tone: "warn",
      title: "Verifica tu identidad para aparecer",
      body: "Sube tu cédula, una selfie y un video corto. Es privado: solo lo ve el equipo para confirmar que eres mayor de edad y que eres tú.",
      cta: { label: "Verificarme", href: "#panel-verificacion" },
      guide: true,
    };
  }

  // Verificada: primero lo que tiene que ver con pagos en curso.
  const draft = publications.find((p) => p.status === "draft");
  if (draft?.latest_receipt?.status === "rejected") {
    return {
      tone: "danger",
      title: "Tu comprobante fue rechazado",
      body: (draft.latest_receipt.note ? `Motivo: ${draft.latest_receipt.note}. ` : "") + "Revisa el monto y vuelve a subirlo.",
      cta: { label: "Subir otro comprobante", href: "#panel-anuncios" },
    };
  }
  if (draft) {
    return {
      tone: "warn",
      title: draft.plan ? `Transfiere ${CLP.format(draft.plan.price)} y sube el comprobante` : "Sube tu comprobante de pago",
      body: `${draft.plan ? `Plan ${draft.plan.name}. ` : ""}Apenas lo aprobemos, tu anuncio queda activo.`,
      cta: { label: "Ver datos de pago", href: "#panel-anuncios" },
    };
  }
  if (publications.some((p) => p.status === "pending_payment")) {
    return {
      tone: "info",
      title: "Tu pago está en revisión",
      body: "Te avisaremos en la campana apenas lo aprobemos y tu anuncio quede activo.",
    };
  }

  if (vis?.visible && vis.until) {
    const left = new Date(vis.until).getTime() - now.getTime();
    const when = relativeDay(vis.until, now);
    if (left <= 3 * DAY) {
      return vis.reason === "publication"
        ? {
            tone: "warn",
            title: `Tu anuncio vence ${when}`,
            body: `Vence el ${fmtDay(vis.until)}. Renueva ahora: los días se suman a tu vencimiento, no pierdes nada.`,
            cta: { label: "Renovar ahora", href: "#panel-anuncios" },
          }
        : {
            tone: "warn",
            title: `Tu período gratis termina ${when}`,
            body: `Termina el ${fmtDay(vis.until)}. Elige un plan y sube tu comprobante para seguir apareciendo.`,
            cta: { label: "Elegir un plan", href: "#panel-anuncios" },
          };
    }
    if (!profile.avatar && mediaCount === 0) {
      return {
        tone: "warn",
        title: "Sube tu foto de perfil",
        body: "Ya apareces en el sitio, pero sin foto casi nadie entra a tu perfil.",
        cta: { label: "Subir fotos", href: "#panel-fotos" },
      };
    }
    if (vis.reason === "publication") {
      return {
        tone: "ok",
        title: `Estás visible hasta el ${fmtDay(vis.until)}`,
        body: "Tu anuncio está activo. Activa “Disponible ahora” cuando estés atendiendo para aparecer primero.",
      };
    }
    return {
      tone: "ok",
      title: `Estás visible gratis hasta el ${fmtDay(vis.until)}`,
      body:
        vis.reason === "referral"
          ? "Gracias a tu bono por referidos. Antes de esa fecha elige un plan para no desaparecer."
          : "Es tu período gratis. Antes de esa fecha elige un plan para no desaparecer.",
      cta: { label: "Ver planes", href: "#panel-anuncios" },
    };
  }

  return {
    tone: "warn",
    title: "No estás apareciendo en el sitio",
    body: "Tu período gratis o tu anuncio terminó. Elige un plan y sube tu comprobante para volver.",
    cta: { label: "Elegir un plan", href: "#panel-anuncios" },
  };
}
