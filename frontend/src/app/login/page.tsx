"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { auth, panelHrefFor } from "@/lib/client-api";
import { safeReturnPath } from "@/lib/navigation";

export default function LoginPage() {
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  // Por qué llegó aquí (p. ej. tocó "Guardar" sin sesión) y a dónde vuelve.
  const [motivo, setMotivo] = useState("");
  const [next, setNext] = useState<string | null>(null);

  useEffect(() => {
    const sp = new URLSearchParams(window.location.search);
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setMotivo(sp.get("motivo") ?? "");
    setNext(safeReturnPath(sp.get("next")));
  }, []);

  const MOTIVOS: Record<string, string> = {
    favoritos: "Para guardar favoritas necesitas una cuenta. Es gratis y nadie ve tu correo.",
    resena: "Para dejar una reseña necesitas una cuenta. Es gratis y tu nombre se muestra abreviado.",
  };
  const registerHref = `/registro?rol=cliente${next ? `&next=${encodeURIComponent(next)}` : ""}`;

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setLoading(true);
    setError("");
    try {
      // LoginView devuelve UserSerializer.data (role + is_staff).
      const me = (await auth.login(email, password)) as { role?: string; is_staff?: boolean };
      const returnTo = safeReturnPath(new URLSearchParams(window.location.search).get("next"));
      router.push(returnTo ?? panelHrefFor(me));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Error al ingresar");
    } finally {
      setLoading(false);
    }
  }

  return (
    <form onSubmit={onSubmit} className="mx-auto max-w-sm space-y-4">
      <h1 className="text-2xl font-bold">Ingresar</h1>
      {MOTIVOS[motivo] && (
        <div className="rounded-xl border border-[#caa24a]/40 bg-[#e9c15c]/[0.06] p-3 text-sm text-[#f3e3b5]">
          <p>{MOTIVOS[motivo]}</p>
          <Link href={registerHref} className="btn-gold mt-3 inline-block rounded-full px-4 py-1.5 text-sm font-semibold">
            Crear cuenta gratis
          </Link>
          <p className="mt-2 text-xs opacity-80">¿Ya tienes cuenta? Ingresa abajo.</p>
        </div>
      )}
      <label htmlFor="login-email" className="sr-only">Correo electrónico</label>
      <input
        id="login-email"
        name="email"
        type="email"
        required
        placeholder="Correo"
        autoComplete="email"
        value={email}
        onChange={(e) => setEmail(e.target.value)}
        className="w-full rounded-lg border border-neutral-700 bg-neutral-900 px-3 py-2"
      />
      <label htmlFor="login-password" className="sr-only">Contraseña</label>
      <input
        id="login-password"
        name="password"
        type="password"
        required
        placeholder="Contraseña"
        autoComplete="current-password"
        value={password}
        onChange={(e) => setPassword(e.target.value)}
        className="w-full rounded-lg border border-neutral-700 bg-neutral-900 px-3 py-2"
      />
      {error && <p className="text-sm text-red-400" role="alert">{error}</p>}
      <button
        type="submit"
        disabled={loading}
        className="w-full rounded-full btn-gold py-2 font-medium disabled:opacity-50"
      >
        {loading ? "Ingresando…" : "Ingresar"}
      </button>
      <Link
        href="/recuperar"
        className="block text-center text-sm text-neutral-400 hover:text-pink-400"
      >
        ¿Olvidaste tu contraseña?
      </Link>
      <p className="border-t border-neutral-800 pt-4 text-center text-sm text-neutral-400">
        ¿No tienes cuenta?{" "}
        <Link href={motivo ? registerHref : "/registro"} className="text-pink-300 underline underline-offset-2">
          Créala gratis
        </Link>
      </p>
    </form>
  );
}
