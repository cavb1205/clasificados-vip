import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { ConfirmDeleteButton } from "./ConfirmDeleteButton";

describe("ConfirmDeleteButton", () => {
  it("el primer toque solo pide confirmación; el segundo borra", () => {
    const onConfirm = vi.fn();
    render(<ConfirmDeleteButton onConfirm={onConfirm} label="foto 1" />);
    fireEvent.click(screen.getByRole("button", { name: "Borrar foto 1" }));
    expect(onConfirm).not.toHaveBeenCalled();
    expect(screen.getByText("¿Borrar?")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Confirmar: borrar foto 1" }));
    expect(onConfirm).toHaveBeenCalledTimes(1);
  });
});
