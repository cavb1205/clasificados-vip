from unittest import mock

from django.test import SimpleTestCase
from PIL import Image, ImageFont

from core import image_processing


class WatermarkTests(SimpleTestCase):
    def _marked_rows(self, image):
        """Filas (de abajo) que la marca de agua aclaró sobre un fondo negro."""
        out = image_processing._apply_watermark(image)
        px = out.load()
        w, h = out.size
        return sum(1 for y in range(h) if any(px[x, y][0] > 60 for x in range(w)))

    def test_font_is_scaled_even_without_system_fonts(self):
        """Sin Arial ni DejaVu (como en el servidor), la marca sigue siendo legible."""
        real = ImageFont.truetype

        def no_system_fonts(name, *a, **k):
            if isinstance(name, str):
                raise OSError("sin fuente")
            return real(name, *a, **k)

        with mock.patch.object(image_processing.ImageFont, "truetype", side_effect=no_system_fonts):
            font = image_processing._watermark_font(60)
        self.assertGreaterEqual(font.size, 60)

    def test_watermark_height_scales_with_photo(self):
        # Foto de 1320 px de ancho → letra de ~60 px: la marca ocupa decenas de filas,
        # no las ~10 de la fuente bitmap por defecto.
        rows = self._marked_rows(Image.new("RGB", (1320, 1760), "black"))
        self.assertGreater(rows, 30)
