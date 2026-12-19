from django.core.cache import cache
from django.test import SimpleTestCase, override_settings
from rest_framework.request import Request
from rest_framework.test import APIRequestFactory

from core.throttling import InternalAwareAnonRateThrottle


class _TwoPerMinute(InternalAwareAnonRateThrottle):
    rate = "2/min"


class InternalThrottleBypassTests(SimpleTestCase):
    """El SSR del frontend (token interno) no consume el cupo anónimo global."""

    def setUp(self):
        cache.clear()
        self.factory = APIRequestFactory()

    def _allowed(self, n, **headers):
        results = []
        for _ in range(n):
            request = Request(self.factory.get("/api/v1/regions/", REMOTE_ADDR="1.2.3.4", **headers))
            results.append(_TwoPerMinute().allow_request(request, view=None))
        return results

    @override_settings(INTERNAL_API_TOKEN="s3cret")
    def test_valid_token_skips_anon_throttle(self):
        self.assertEqual(self._allowed(5, HTTP_X_INTERNAL_TOKEN="s3cret"), [True] * 5)

    @override_settings(INTERNAL_API_TOKEN="s3cret")
    def test_wrong_or_missing_token_is_throttled(self):
        self.assertEqual(self._allowed(3, HTTP_X_INTERNAL_TOKEN="nope"), [True, True, False])
        self.assertFalse(self._allowed(1)[0])

    @override_settings(INTERNAL_API_TOKEN="")
    def test_empty_setting_never_bypasses(self):
        self.assertEqual(self._allowed(3, HTTP_X_INTERNAL_TOKEN=""), [True, True, False])
