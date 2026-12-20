"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { BedDouble, Search, Sparkles } from "lucide-react";
import { auth } from "@/lib/client-api";
import { RefCapture } from "@/components/RefCapture";
import { safeReturnPath } from "@/lib/navigation";

type Role = "client" | "model" | "host";

// Sin opción marcada por defecto: antes venía "Soy modelo" y clientes que solo
// querían guardar favoritas quedaban registrados como anunciantes.
const ROLES: { value: Role; title: string; desc: string; Icon: typeof Search }[] = [
  { value: "client", title: "Busco perfiles", desc: "Guarda favoritas y deja reseñas. Gratis.", Icon: Search },
  { value: "model", title: "Quiero publicar mi perfil", desc: "Para modelos que quieren anunciarse.", Icon: Sparkles },
  { value: "host", title: "Arriendo habitaciones", desc: "Para anfitriones con espacios para modelos.", Icon: BedDouble },
];
const ROLE_PARAM: Record<string, Role> = { cliente: "client", modelo: "model", anfitrion: "host" };

export default function RegisterPage() {
  const router = useRouter();
  const [form, setForm] = useState<{ email: string; username: string; password: string; role: Role | "" }>({
    email: "", username: "", password: "", role: "",
  });
  const [next, setNext] = useState<string | null>(null);

  // ?rol=cliente|modelo|anfitrion preselecciona; ?next= vuelve al perfil de origen.
  useEffect(() => {
    const sp = new URLSearchParams(window.location.search);
    // Un link de invitación (?ref=) siempre es para modelos.
    const preset = ROLE_PARAM[sp.get("rol") ?? ""] ?? (sp.get("ref") ? "model" : undefined);
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (preset) setForm((f) => ({ ...f, role: preset }));
    setNext(safeReturnPath(sp.get("next")));
  }, []);
  const [termsAccepted, setTermsAccepted] = useState(false);
  const [privacyAccepted, setPrivacyAccepted] = useState(false);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);

  function update(key: string, value: string) {
    setForm((f) => ({ ...f, [key]: value }));
  }

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!form.role) {
      setError("Elige qué tipo de cuenta quieres crear.");
      return;
    }
    setLoading(true);
    setError("");
    try {
      await auth.register({
        ...form,
        terms_accepted: termsAccepted,
        privacy_accepted: privacyAccepted,
      });
      await auth.login(form.email, form.password);
      // Las modelos nuevas entran al asistente guiado paso a paso.
      router.push(
        form.role === "host" ? "/anfitrion" : form.role === "client" ? (next ?? "/") : "/dashboard/inicio",
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : "Error al registrarse");
    } finally {
      setLoading(false);
    }
  }

  return (
    <form onSubmit={onSubmit} className="mx-auto max-w-sm space-y-4">
      <RefCapture />
      <h1 className="text-2xl font-bold">Crear cuenta</h1>
      <fieldset className="space-y-2">
        <legend className="mb-2 text-sm text-neutral-400">¿Qué quieres hacer?</legend>
        {ROLES.map(({ value, title, desc, Icon }) => {
          const active = form.role === value;
          return (
            <label
              key={value}
              className={`flex cursor-pointer items-start gap-3 rounded-xl border p-3 transition ${
                active ? "border-[#caa24a] bg-[#e9c15c]/[0.07]" : "border-neutral-800 hover:border-neutral-600"
              }`}
            >
              <input
                type="radio"
                name="role"
                value={value}
                checked={active}
                onChange={() => update("role", value)}
                className="sr-only"
              />
              <Icon size={20} aria-hidden className={`mt-0.5 shrink-0 ${active ? "text-[#e9c15c]" : "text-neutral-500"}`} />
              <span>
                <span className="block font-medium">{title}</span>
                <span className="block text-xs text-neutral-400">{desc}</span>
              </span>
            </label>
          );
        })}
      </fieldset>
      <label htmlFor="register-username" className="sr-only">Nombre de usuario</label>
      <input
        id="register-username"
        name="username"
        required
        placeholder="Nombre de usuario"
        autoComplete="username"
        value={form.username}
        onChange={(e) => update("username", e.target.value)}
        className="w-full rounded-lg border border-neutral-700 bg-neutral-900 px-3 py-2"
      />
      <label htmlFor="register-email" className="sr-only">Correo electrónico</label>
      <input
        id="register-email"
        name="email"
        type="email"
        required
        placeholder="Correo"
        autoComplete="email"
        value={form.email}
        onChange={(e) => update("email", e.target.value)}
        className="w-full rounded-lg border border-neutral-700 bg-neutral-900 px-3 py-2"
      />
      <label htmlFor="register-password" className="sr-only">Contraseña</label>
      <input
        id="register-password"
        name="password"
        type="password"
        required
        placeholder="Contraseña"
        autoComplete="new-password"
        value={form.password}
        onChange={(e) => update("password", e.target.value)}
        className="w-full rounded-lg border border-neutral-700 bg-neutral-900 px-3 py-2"
      />
      <label htmlFor="accept-terms" className="flex items-start gap-2 text-sm text-neutral-300">
        <input
          id="accept-terms"
          name="terms_accepted"
          type="checkbox"
          required
          checked={termsAccepted}
          onChange={(e) => setTermsAccepted(e.target.checked)}
          className="mt-1 accent-pink-500"
        />
        <span>
          He leído y acepto los <a href="/terminos" target="_blank" rel="noreferrer" className="text-pink-300 underline">Términos y condiciones</a>.
        </span>
      </label>
      <label htmlFor="accept-privacy" className="flex items-start gap-2 text-sm text-neutral-300">
        <input
          id="accept-privacy"
          name="privacy_accepted"
          type="checkbox"
          required
          checked={privacyAccepted}
          onChange={(e) => setPrivacyAccepted(e.target.checked)}
          className="mt-1 accent-pink-500"
        />
        <span>
          Confirmo que leí la <a href="/privacidad" target="_blank" rel="noreferrer" className="text-pink-300 underline">Política de privacidad</a>. Las autorizaciones específicas, como la verificación de identidad, se solicitan por separado.
        </span>
      </label>
      {error && <p className="text-sm text-red-400" role="alert">{error}</p>}
      <button
        type="submit"
        disabled={loading}
        className="w-full rounded-full btn-gold py-2 font-medium disabled:opacity-50"
      >
        {loading ? "Creando…" : "Crear cuenta"}
      </button>
      <p className="text-center text-sm text-neutral-400">
        ¿Ya tienes cuenta?{" "}
        <Link
          href={next ? `/login?next=${encodeURIComponent(next)}` : "/login"}
          className="text-pink-300 underline underline-offset-2"
        >
          Ingresa
        </Link>
      </p>
    </form>
  );
}
