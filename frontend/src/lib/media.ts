/**
 * URL de la miniatura (WebP ~640 px) de una foto pública del backend.
 * Solo aplica a los endpoints públicos que la soportan (`?size=thumb`); otras
 * URLs (blob:, historias, paneles) se devuelven tal cual.
 */
export function thumbUrl(url: string | null | undefined): string | null {
  if (!url) return null;
  if (!/\/api\/v1\/(profile-media\/\d+|profiles\/[^/]+\/avatar)\/file\/?(\?|$)/.test(url)) return url;
  return `${url}${url.includes("?") ? "&" : "?"}size=thumb`;
}
