import { describe, expect, it } from "vitest";
import { thumbUrl } from "./media";

describe("thumbUrl", () => {
  it("agrega size=thumb a fotos y avatares públicos", () => {
    expect(thumbUrl("https://api.x/api/v1/profile-media/12/file/")).toBe(
      "https://api.x/api/v1/profile-media/12/file/?size=thumb",
    );
    expect(thumbUrl("https://api.x/api/v1/profiles/luna/avatar/file/")).toBe(
      "https://api.x/api/v1/profiles/luna/avatar/file/?size=thumb",
    );
  });

  it("no toca otras URLs ni valores vacíos", () => {
    expect(thumbUrl("https://api.x/api/v1/stories/3/file/")).toBe("https://api.x/api/v1/stories/3/file/");
    expect(thumbUrl("blob:abc")).toBe("blob:abc");
    expect(thumbUrl(null)).toBeNull();
  });
});
