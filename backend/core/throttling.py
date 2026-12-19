"""Throttles globales con excepción para el frontend (SSR).

El renderizado del servidor de Next.js sale desde pocas IPs de Vercel: sin esta
excepción, todas las visitas compartirían el mismo cupo `anon` y el sitio
empezaría a responder 429 con tráfico real. El frontend envía la cabecera
`X-Internal-Token` (secreto compartido, nunca expuesto al navegador); si
coincide con `settings.INTERNAL_API_TOKEN`, los throttles globales no aplican.

Los throttles por scope (login, KYC, contacto, reportes…) NO usan esta
excepción: esos endpoints los llama siempre el navegador del usuario.
"""

import hmac

from django.conf import settings
from rest_framework.throttling import AnonRateThrottle, UserRateThrottle

INTERNAL_TOKEN_HEADER = "HTTP_X_INTERNAL_TOKEN"


def is_internal_request(request) -> bool:
    expected = getattr(settings, "INTERNAL_API_TOKEN", "")
    if not expected:
        return False
    provided = request.META.get(INTERNAL_TOKEN_HEADER, "")
    return bool(provided) and hmac.compare_digest(provided.encode(), expected.encode())


class InternalAwareAnonRateThrottle(AnonRateThrottle):
    def allow_request(self, request, view):
        if is_internal_request(request):
            return True
        return super().allow_request(request, view)


class InternalAwareUserRateThrottle(UserRateThrottle):
    def allow_request(self, request, view):
        if is_internal_request(request):
            return True
        return super().allow_request(request, view)
