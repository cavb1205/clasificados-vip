"""Miniaturas WebP de las fotos públicas y su respuesta HTTP.

Las fotos se guardan procesadas a 1600 px (ver image_processing), pero las
tarjetas y la grilla del perfil las muestran a ~300 px. Con `?size=thumb` el
endpoint público entrega una versión WebP de THUMB_WIDTH px, generada la
primera vez que se pide y guardada junto al original (vale también para fotos
subidas antes de existir esta función). Se derivan del original ya procesado,
así que conservan la marca de agua y no llevan metadatos.

Solo los endpoints públicos usan `public_image_response`: KYC, comprobantes,
paneles y habitaciones siguen con `no-store`.
"""

from __future__ import annotations

import logging
import mimetypes
from io import BytesIO

from django.core.files.base import ContentFile
from django.http import FileResponse, Http404
from PIL import Image

logger = logging.getLogger(__name__)

THUMB_WIDTH = 640
THUMB_QUALITY = 78
IMAGE_EXTENSIONS = {"jpg", "jpeg", "png", "webp"}
# Caché corta en el navegador del visitante: acelera la navegación entre
# listado y perfil, y una foto retirada deja de verse en minutos.
PUBLIC_MEDIA_MAX_AGE = 300


def is_image_name(name: str) -> bool:
    return "." in name and name.rsplit(".", 1)[1].lower() in IMAGE_EXTENSIONS


def thumbnail_name(name: str) -> str:
    return f"thumbs/{THUMB_WIDTH}/{name.rsplit('.', 1)[0]}.webp"


def ensure_thumbnail(storage, name: str) -> str | None:
    """Devuelve el nombre de la miniatura (creándola si falta) o None si falla."""
    thumb = thumbnail_name(name)
    try:
        if storage.exists(thumb):
            return thumb
        with storage.open(name, "rb") as source:
            raw = source.read()
        with Image.open(BytesIO(raw)) as opened:
            opened.load()
            image = opened.convert("RGB")
        image.thumbnail((THUMB_WIDTH, THUMB_WIDTH * 2), Image.Resampling.LANCZOS)
        buffer = BytesIO()
        image.save(buffer, format="WEBP", quality=THUMB_QUALITY, method=4)
        # Si dos visitas la generan a la vez, la segunda queda con otro nombre:
        # se sirve igual y no rompe nada.
        return storage.save(thumb, ContentFile(buffer.getvalue()))
    except Exception:
        logger.exception("No se pudo generar la miniatura de %s", name)
        return None


def delete_thumbnail(storage, name: str) -> None:
    if name and is_image_name(name):
        try:
            storage.delete(thumbnail_name(name))
        except Exception:
            logger.exception("No se pudo eliminar la miniatura de %s", name)


def public_image_response(file_field, request):
    """Sirve una foto pública (o su miniatura con ?size=thumb) con caché corta."""
    if not file_field:
        raise Http404
    storage = file_field.storage
    name = file_field.name
    if request.GET.get("size") == "thumb" and is_image_name(name):
        name = ensure_thumbnail(storage, name) or name
    try:
        stream = storage.open(name, "rb")
    except (FileNotFoundError, OSError):
        raise Http404
    if name.endswith(".webp"):
        content_type = "image/webp"
    else:
        content_type = mimetypes.guess_type(name)[0] or "application/octet-stream"
    response = FileResponse(stream, content_type=content_type)
    response["Content-Disposition"] = "inline"
    response["Cache-Control"] = f"private, max-age={PUBLIC_MEDIA_MAX_AGE}"
    response["X-Content-Type-Options"] = "nosniff"
    response["X-Robots-Tag"] = "noindex, nofollow, noarchive"
    return response
