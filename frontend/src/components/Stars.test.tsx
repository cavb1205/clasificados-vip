import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import { Stars } from "./Stars";

describe("Stars", () => {
  it("anuncia el valor y rellena en proporción (4.5 → 90%)", () => {
    const { container } = render(<Stars value={4.5} />);
    expect(screen.getByRole("img", { name: "4.5 de 5 estrellas" })).toBeInTheDocument();
    const fill = container.querySelector<HTMLElement>("span[style]");
    expect(fill?.style.width).toBe("90%");
  });

  it("acota valores fuera de rango", () => {
    render(<Stars value={7} />);
    expect(screen.getByRole("img", { name: "5.0 de 5 estrellas" })).toBeInTheDocument();
  });
});
