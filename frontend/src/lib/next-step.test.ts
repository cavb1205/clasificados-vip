import { describe, expect, it } from "vitest";
import { nextStep, relativeDay, type NextStepProfile } from "./next-step";

const NOW = new Date("2026-12-20T12:00:00");
const inDays = (d: number) => new Date(NOW.getTime() + d * 86_400_000).toISOString();

const verified = (extra: Partial<NextStepProfile> = {}): NextStepProfile => ({
  verification_status: "verified",
  pending_verification: false,
  latest_verification: null,
  avatar: "/a.jpg",
  visibility: { visible: true, reason: "trial", until: inDays(20) },
  ...extra,
});

describe("nextStep", () => {
  it("sin perfil pide completarlo", () => {
    expect(nextStep(null, [], 0, NOW).title).toMatch(/Completa tu perfil/);
  });

  it("sin documentos pide verificarse", () => {
    const s = nextStep({ ...verified(), verification_status: "pending", visibility: undefined }, [], 0, NOW);
    expect(s.cta?.href).toBe("#panel-verificacion");
  });

  it("documentos en revisión sugiere subir fotos si no hay", () => {
    const s = nextStep(
      { ...verified(), verification_status: "pending", pending_verification: true, avatar: null },
      [], 0, NOW,
    );
    expect(s.tone).toBe("info");
    expect(s.cta?.href).toBe("#panel-fotos");
  });

  it("suspensión prima sobre todo y muestra el motivo", () => {
    const s = nextStep(
      verified({ visibility: { visible: false, reason: "suspended", until: null, suspension_reason: "Fotos" } }),
      [{ status: "draft" }], 3, NOW,
    );
    expect(s.tone).toBe("danger");
    expect(s.body).toContain("Fotos");
  });

  it("borrador muestra el monto a transferir", () => {
    const s = nextStep(verified(), [{ status: "draft", plan: { name: "Básico", price: 15000 } }], 2, NOW);
    expect(s.title).toContain("15.000");
  });

  it("comprobante rechazado muestra el motivo", () => {
    const s = nextStep(
      verified(),
      [{ status: "draft", latest_receipt: { status: "rejected", note: "monto distinto" } }],
      2, NOW,
    );
    expect(s.tone).toBe("danger");
    expect(s.body).toContain("monto distinto");
  });

  it("anuncio por vencer pide renovar", () => {
    const s = nextStep(
      verified({ visibility: { visible: true, reason: "publication", until: inDays(1) } }),
      [{ status: "active" }], 2, NOW,
    );
    expect(s.title).toBe("Tu anuncio vence mañana");
    expect(s.cta?.label).toBe("Renovar ahora");
  });

  it("período gratis vigente invita a ver planes", () => {
    const s = nextStep(verified(), [], 2, NOW);
    expect(s.tone).toBe("ok");
    expect(s.title).toMatch(/visible gratis/);
  });

  it("visible sin fotos pide subirlas", () => {
    expect(nextStep(verified({ avatar: null }), [], 0, NOW).cta?.href).toBe("#panel-fotos");
  });

  it("no visible pide elegir plan", () => {
    const s = nextStep(verified({ visibility: { visible: false, reason: "none", until: null } }), [], 2, NOW);
    expect(s.title).toMatch(/No estás apareciendo/);
  });
});

describe("relativeDay", () => {
  it("hoy, mañana y en N días", () => {
    expect(relativeDay(inDays(0.1), NOW)).toBe("hoy");
    expect(relativeDay(inDays(1), NOW)).toBe("mañana");
    expect(relativeDay(inDays(3), NOW)).toBe("en 3 días");
  });
});

describe("nextStep · pausa", () => {
  it("perfil en pausa ofrece reactivar y avisa si el plan terminó", () => {
    const activo = nextStep(
      verified({ visibility: { visible: false, reason: "paused", until: null, active: true } }),
      [], 2, NOW,
    );
    expect(activo.cta?.href).toBe("#panel-pausa");
    expect(activo.body).toMatch(/siguen corriendo/);
    const vencido = nextStep(
      verified({ visibility: { visible: false, reason: "paused", until: null, active: false } }),
      [], 2, NOW,
    );
    expect(vencido.body).toMatch(/elige un plan/);
  });
});
