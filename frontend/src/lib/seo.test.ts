import { describe, expect, it } from "vitest";
import { breadcrumbJsonLd, serializeJsonLd, websiteJsonLd } from "./seo";

describe("serializeJsonLd", () => {
  it("escapa caracteres que podrían cerrar el script inline", () => {
    const result = serializeJsonLd({ name: "</script><script>alert(1)</script> &" });

    expect(result).not.toContain("</script>");
    expect(result).toContain("\\u003c/script\\u003e");
    expect(result).toContain("\\u0026");
  });
});

describe("breadcrumbJsonLd", () => {
  it("numera las migas y usa URLs absolutas", () => {
    const data = breadcrumbJsonLd([
      { name: "Chile", path: "/" },
      { name: "Santiago", path: "/chile/region-metropolitana/santiago/todos" },
    ]);
    expect(data.itemListElement).toHaveLength(2);
    expect(data.itemListElement[1].position).toBe(2);
    expect(data.itemListElement[1].item).toMatch(/^https?:\/\/.+\/chile\/region-metropolitana\/santiago\/todos$/);
  });
});

describe("websiteJsonLd", () => {
  it("declara el buscador interno con el placeholder de schema.org", () => {
    const data = websiteJsonLd();
    expect(data.potentialAction.target.urlTemplate).toContain("/buscar?q={search_term_string}");
  });
});
