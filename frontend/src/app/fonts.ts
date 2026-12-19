import localFont from "next/font/local";

/*
 * Fuentes de marca servidas desde el propio sitio (woff2 versionados en
 * src/app/fonts, licencia OFL): el build no depende de descargar nada externo.
 * Subconjunto latin → incluye tildes, ñ, ¿ y ¡.
 */
export const fontSans = localFont({
  src: "./fonts/inter-latin-wght-normal.woff2",
  weight: "100 900",
  display: "swap",
  variable: "--font-inter",
});

export const fontDisplay = localFont({
  src: "./fonts/playfair-display-latin-wght-normal.woff2",
  weight: "400 900",
  display: "swap",
  variable: "--font-playfair",
  adjustFontFallback: "Times New Roman",
});
