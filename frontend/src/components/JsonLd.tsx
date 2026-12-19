import { serializeJsonLd } from "@/lib/seo";

/** Bloque JSON-LD inline (escapado para que datos de usuario no cierren el <script>). */
export function JsonLd({ id, data }: { id: string; data: unknown }) {
  return (
    <script
      id={id}
      type="application/ld+json"
      dangerouslySetInnerHTML={{ __html: serializeJsonLd(data) }}
    />
  );
}
