from django.contrib.auth import get_user_model
from django.urls import reverse
from rest_framework import status
from rest_framework.test import APITestCase

from datetime import timedelta
from django.utils import timezone
from apps.publications.models import Publication, SubscriptionPlan
from apps.reviews.models import Review
from .models import ModelProfile, ProfileReport, Service

User = get_user_model()


def _make_user(email="m@example.com"):
    return User.objects.create_user(username=email.split("@")[0], email=email, password="x", role="model")


class PublicVisibilityTests(APITestCase):
    def setUp(self):
        self.user = User.objects.create_user(
            username="m", email="m@example.com", password="x", role="model"
        )

    def _make_profile(self, status_value):
        verified_at = (
            timezone.now() if status_value == ModelProfile.VerificationStatus.VERIFIED else None
        )
        return ModelProfile.objects.create(
            user=self.user, stage_name="Luna", age=25,
            verification_status=status_value, verified_at=verified_at,
        )

    def test_pending_profile_is_hidden(self):
        self._make_profile(ModelProfile.VerificationStatus.PENDING)
        resp = self.client.get(reverse("api:profiles:public-list"))
        self.assertEqual(resp.status_code, status.HTTP_200_OK)
        self.assertEqual(resp.data["count"], 0)
        self.assertEqual(resp.data["results"], [])

    def test_verified_profile_is_visible(self):
        self._make_profile(ModelProfile.VerificationStatus.VERIFIED)
        resp = self.client.get(reverse("api:profiles:public-list"))
        self.assertEqual(resp.data["count"], 1)
        self.assertEqual(resp.data["results"][0]["stage_name"], "Luna")

    def test_public_payload_only_exposes_contact_presence(self):
        profile = self._make_profile(ModelProfile.VerificationStatus.VERIFIED)
        profile.whatsapp = "56912345678"
        profile.telegram = "luna_chile"
        profile.save(update_fields=["whatsapp", "telegram"])

        response = self.client.get(
            reverse("api:profiles:public-detail", args=[profile.slug]),
        )

        self.assertEqual(response.status_code, status.HTTP_200_OK)
        self.assertTrue(response.data["has_contact"])
        self.assertNotIn("whatsapp", response.data)
        self.assertNotIn("telegram", response.data)

        reveal = self.client.post(
            reverse("api:profiles:public-contact", args=[profile.slug])
        )
        self.assertEqual(reveal.status_code, status.HTTP_200_OK)
        self.assertEqual(reveal.data, {"whatsapp": "56912345678", "telegram": "luna_chile"})
        self.assertEqual(reveal["Cache-Control"], "private, no-store, max-age=0")


class AdminProfileReportActionPermissionTests(APITestCase):
    def setUp(self):
        owner = _make_user("reported@example.com")
        self.profile = ModelProfile.objects.create(
            user=owner, stage_name="Reported", age=25,
        )
        self.report = ProfileReport.objects.create(profile=self.profile)
        self.url = reverse(
            "api:profiles:admin-profile-report-action", args=[self.report.pk]
        )
        moderator = User.objects.create_user(
            username="moderator", email="moderator@example.com", password="x",
            role="moderator",
        )
        self.client.force_authenticate(moderator)

    def test_moderator_can_dismiss_profile_report(self):
        response = self.client.post(self.url, {"action": "dismiss"}, format="json")

        self.assertEqual(response.status_code, status.HTTP_200_OK)
        self.assertFalse(ProfileReport.objects.filter(pk=self.report.pk).exists())

    def test_moderator_cannot_suspend_reported_profile(self):
        response = self.client.post(self.url, {"action": "suspend"}, format="json")

        self.assertEqual(response.status_code, status.HTTP_403_FORBIDDEN)
        self.profile.refresh_from_db()
        self.assertFalse(self.profile.is_suspended)


class FilterAndPaginationTests(APITestCase):
    def setUp(self):
        self.s_masaje = Service.objects.create(name="Masaje", slug="masaje")
        self.s_cena = Service.objects.create(name="Cena", slug="cena")
        for i in range(15):
            u = _make_user(f"m{i}@example.com")
            p = ModelProfile.objects.create(
                user=u, stage_name=f"M{i}", age=20 + i, base_rate=10000 + i * 1000,
                verification_status=ModelProfile.VerificationStatus.VERIFIED,
            verified_at=timezone.now(),
            )
            # Asignar masaje a los pares, cena a los impares.
            p.services.add(self.s_masaje if i % 2 == 0 else self.s_cena)

    def test_default_page_size_is_12_and_pages_paginate(self):
        page1 = self.client.get(reverse("api:profiles:public-list"))
        self.assertEqual(page1.data["count"], 15)
        self.assertEqual(len(page1.data["results"]), 12)
        self.assertIsNotNone(page1.data["next"])
        page2 = self.client.get(reverse("api:profiles:public-list") + "?page=2")
        self.assertEqual(len(page2.data["results"]), 3)
        self.assertIsNone(page2.data["next"])

    def test_filter_by_service(self):
        url = reverse("api:profiles:public-list") + "?service=masaje&page_size=48"
        resp = self.client.get(url)
        self.assertEqual(resp.data["count"], 8)  # pares: 0,2,4,6,8,10,12,14

    def test_filter_by_age_range(self):
        url = reverse("api:profiles:public-list") + "?min_age=25&max_age=27&page_size=48"
        resp = self.client.get(url)
        ages = sorted(r["age"] for r in resp.data["results"])
        self.assertEqual(ages, [25, 26, 27])

    def test_full_text_search_by_name(self):
        url = reverse("api:profiles:public-list") + "?q=M7"
        resp = self.client.get(url)
        names = [r["stage_name"] for r in resp.data["results"]]
        self.assertEqual(names, ["M7"])

    def test_filter_by_rate_range(self):
        url = reverse("api:profiles:public-list") + "?min_rate=12000&max_rate=14000&page_size=48"
        resp = self.client.get(url)
        self.assertEqual(resp.data["count"], 3)  # 12000, 13000, 14000

    def test_order_by_rate_and_recent(self):
        url = reverse("api:profiles:public-list")
        asc = self.client.get(url + "?order=rate_asc").data["results"]
        self.assertEqual(asc[0]["stage_name"], "M0")
        desc = self.client.get(url + "?order=rate_desc").data["results"]
        self.assertEqual(desc[0]["stage_name"], "M14")
        recent = self.client.get(url + "?order=recent").data["results"]
        self.assertEqual(recent[0]["stage_name"], "M14")
        # Un valor desconocido no rompe: cae al orden por defecto.
        self.assertEqual(self.client.get(url + "?order=hack").status_code, 200)

    def test_services_endpoint_exposes_catalog(self):
        resp = self.client.get(reverse("api:profiles:services"))
        self.assertEqual(resp.status_code, 200)
        slugs = sorted(s["slug"] for s in resp.data)
        self.assertEqual(slugs, ["cena", "masaje"])
        # Cada item ahora trae category (default 'service' al no haberlo seteado).
        self.assertIn("category", resp.data[0])

    def test_tag_filter_is_and_mode(self):
        # Crear 3 perfiles con combinaciones distintas para validar AND.
        rubia = Service.objects.create(name="Rubia", slug="rubia", category="feature")
        u1 = _make_user("a@e.com"); u2 = _make_user("b@e.com")
        p1 = ModelProfile.objects.create(
            user=u1, stage_name="A", age=25,
            verification_status=ModelProfile.VerificationStatus.VERIFIED,
            verified_at=timezone.now(),
        )
        p2 = ModelProfile.objects.create(
            user=u2, stage_name="B", age=25,
            verification_status=ModelProfile.VerificationStatus.VERIFIED,
            verified_at=timezone.now(),
        )
        p1.services.add(self.s_masaje, rubia)   # masaje + rubia
        p2.services.add(self.s_masaje)           # solo masaje

        # AND: pedir masaje Y rubia → solo p1.
        url = reverse("api:profiles:public-list") + "?tag=masaje&tag=rubia"
        resp = self.client.get(url)
        names = [r["stage_name"] for r in resp.data["results"]]
        self.assertEqual(names, ["A"])


class HasProfilesFilterTests(APITestCase):
    """?has_profiles=true filtra regiones/comunas vacías."""

    def setUp(self):
        # 16 regiones existen de antes (seed_chile) en TestCase no aplica;
        # creamos a mano dos para aislar.
        from apps.profiles.models import Region, City
        r1 = Region.objects.create(name="Reg A", slug="reg-a", order=1)
        r2 = Region.objects.create(name="Reg B (vacía)", slug="reg-b", order=2)
        self.c_pop = City.objects.create(name="Pop", slug="pop", region=r1)
        City.objects.create(name="Empty", slug="empty", region=r1)
        City.objects.create(name="Sin perfiles", slug="sin", region=r2)
        # Un perfil verificado y en trial en c_pop.
        user = _make_user("u@ex.com")
        ModelProfile.objects.create(
            user=user, stage_name="Ana", age=25, city=self.c_pop,
            verification_status=ModelProfile.VerificationStatus.VERIFIED,
            verified_at=timezone.now(),
        )

    def test_regions_with_has_profiles_only_returns_populated(self):
        url = reverse("api:profiles:regions") + "?has_profiles=true"
        resp = self.client.get(url)
        slugs = sorted(r["slug"] for r in resp.data)
        self.assertEqual(slugs, ["reg-a"])

    def test_cities_with_has_profiles_only_returns_populated(self):
        url = reverse("api:profiles:cities") + "?region=reg-a&has_profiles=true"
        resp = self.client.get(url)
        slugs = sorted(c["slug"] for c in resp.data)
        self.assertEqual(slugs, ["pop"])

    def test_without_flag_returns_all(self):
        resp = self.client.get(reverse("api:profiles:cities") + "?region=reg-a")
        self.assertEqual(len(resp.data), 2)  # Pop + Empty


class ContactFieldsTests(APITestCase):
    """WhatsApp/Telegram se normalizan y validan al guardarse."""

    def setUp(self):
        self.user = User.objects.create_user(
            username="m", email="m@example.com", password="x", role="model"
        )
        self.client.force_authenticate(self.user)

    def _post(self, **extra):
        return self.client.post(
            "/api/v1/me/profile/",
            {"stage_name": "Luna", "age": 25, **extra},
            format="json",
        )

    def test_whatsapp_keeps_only_digits(self):
        resp = self._post(whatsapp="+56 9 1234 5678")
        self.assertEqual(resp.status_code, 201)
        self.assertEqual(resp.data["whatsapp"], "56912345678")

    def test_telegram_strips_prefix_and_arroba(self):
        resp = self._post(telegram="https://t.me/luna_chile")
        self.assertEqual(resp.data["telegram"], "luna_chile")

    def test_whatsapp_too_short_is_rejected(self):
        resp = self._post(whatsapp="123")
        self.assertEqual(resp.status_code, 400)
        self.assertIn("whatsapp", resp.data)

    def test_telegram_invalid_chars_are_rejected(self):
        resp = self._post(telegram="luna chile!")
        self.assertEqual(resp.status_code, 400)
        self.assertIn("telegram", resp.data)


class TrialVisibilityTests(APITestCase):
    """Reglas de visibilidad: verificado + (trial activo o publicación activa)."""

    def setUp(self):
        self.plan = SubscriptionPlan.objects.create(name="Mensual", duration_days=30, price=35000)

    def _make_verified_profile(self, name, verified_minutes_ago):
        u = _make_user(f"{name}@example.com")
        return ModelProfile.objects.create(
            user=u, stage_name=name, age=25,
            verification_status=ModelProfile.VerificationStatus.VERIFIED,
            verified_at=timezone.now() - timedelta(minutes=verified_minutes_ago),
        )

    def test_profile_visible_during_trial(self):
        from apps.profiles.models import SiteConfig
        SiteConfig.objects.update_or_create(pk=1, defaults={"trial_days": 1})
        self._make_verified_profile("Trial", verified_minutes_ago=10)
        resp = self.client.get(reverse("api:profiles:public-list"))
        names = [r["stage_name"] for r in resp.data["results"]]
        self.assertIn("Trial", names)

    def test_profile_hidden_after_trial_without_publication(self):
        from apps.profiles.models import SiteConfig
        SiteConfig.objects.update_or_create(pk=1, defaults={"trial_days": 1})
        # Verificado hace 2 días → trial vencido, sin publicación.
        self._make_verified_profile("Old", verified_minutes_ago=60 * 24 * 2)
        resp = self.client.get(reverse("api:profiles:public-list"))
        names = [r["stage_name"] for r in resp.data["results"]]
        self.assertNotIn("Old", names)

    def test_profile_visible_with_active_publication_even_after_trial(self):
        p = self._make_verified_profile("Paid", verified_minutes_ago=60 * 24 * 2)
        Publication.objects.create(
            profile=p, title="Anuncio", plan=self.plan,
            status=Publication.Status.ACTIVE,
            expires_at=timezone.now() + timedelta(days=10),
        )
        resp = self.client.get(reverse("api:profiles:public-list"))
        names = [r["stage_name"] for r in resp.data["results"]]
        self.assertIn("Paid", names)

    def test_detail_404_when_not_visible(self):
        p = self._make_verified_profile("Hidden", verified_minutes_ago=60 * 24 * 30)
        resp = self.client.get(reverse("api:profiles:public-detail", args=[p.slug]))
        self.assertEqual(resp.status_code, 404)


class ProfileStatsTests(APITestCase):
    """Eventos públicos + endpoint de stats para la dueña del perfil."""

    def setUp(self):
        self.user = _make_user("st@example.com")
        self.profile = ModelProfile.objects.create(
            user=self.user, stage_name="Luna", age=25,
            verification_status=ModelProfile.VerificationStatus.VERIFIED,
            verified_at=timezone.now(),
        )

    def test_log_event_view(self):
        url = reverse("api:profiles:log-event", args=[self.profile.slug])
        self.assertEqual(self.client.post(url, {"kind": "view"}, format="json").status_code, 201)
        self.assertEqual(self.client.post(url, {"kind": "contact"}, format="json").status_code, 201)
        self.assertEqual(self.client.post(url, {"kind": "x"}, format="json").status_code, 400)

    def test_log_event_only_visible_profiles(self):
        url = reverse("api:profiles:log-event", args=["fantasma"])
        self.assertEqual(self.client.post(url, {"kind": "view"}, format="json").status_code, 404)

    def test_stats_endpoint_returns_counters(self):
        url = reverse("api:profiles:log-event", args=[self.profile.slug])
        for _ in range(3):
            self.client.post(url, {"kind": "view"}, format="json")
        self.client.post(url, {"kind": "contact"}, format="json")

        self.client.force_authenticate(self.user)
        resp = self.client.get(reverse("api:profiles:my-profile-stats"))
        self.assertEqual(resp.data["views_total"], 3)
        self.assertEqual(resp.data["views_7d"], 3)
        self.assertEqual(resp.data["contacts_total"], 1)


class CardEnrichmentTests(APITestCase):
    """Verifica que el listado expone rating, is_featured y los ordena correctamente."""

    def setUp(self):
        self.plan = SubscriptionPlan.objects.create(
            name="Mensual", duration_days=30, price=35000
        )
        # 3 perfiles verificados.
        for i, name in enumerate(["Ana", "Bea", "Cami"]):
            u = _make_user(f"{name.lower()}@example.com")
            ModelProfile.objects.create(
                user=u, stage_name=name, age=25,
                verification_status=ModelProfile.VerificationStatus.VERIFIED,
            verified_at=timezone.now(),
            )

    def _make_featured_publication(self, profile):
        return Publication.objects.create(
            profile=profile, title="Top", plan=self.plan, is_featured=True,
            status=Publication.Status.ACTIVE,
            expires_at=timezone.now() + timedelta(days=7),
        )

    def test_response_includes_rating_and_featured_fields(self):
        resp = self.client.get(reverse("api:profiles:public-list"))
        first = resp.data["results"][0]
        for field in ("rating_average", "rating_count", "is_featured"):
            self.assertIn(field, first)
        # Sin reseñas todavía → 0 reseñas, average None.
        self.assertEqual(first["rating_count"], 0)
        self.assertIsNone(first["rating_average"])
        self.assertFalse(first["is_featured"])

    def test_featured_profile_ranks_first(self):
        bea = ModelProfile.objects.get(stage_name="Bea")
        self._make_featured_publication(bea)
        resp = self.client.get(reverse("api:profiles:public-list"))
        names = [r["stage_name"] for r in resp.data["results"]]
        self.assertEqual(names[0], "Bea")
        self.assertTrue(resp.data["results"][0]["is_featured"])

    def test_rating_aggregates_only_approved_reviews(self):
        ana = ModelProfile.objects.get(stage_name="Ana")
        client_a = User.objects.create_user(
            username="ca", email="ca@example.com", password="x",
            role="client", email_verified=True,
        )
        client_b = User.objects.create_user(
            username="cb", email="cb@example.com", password="x",
            role="client", email_verified=True,
        )
        Review.objects.create(profile=ana, client=client_a, rating=4, status=Review.Status.APPROVED)
        Review.objects.create(profile=ana, client=client_b, rating=2, status=Review.Status.PENDING)  # se ignora

        resp = self.client.get(reverse("api:profiles:public-list"))
        ana_row = next(r for r in resp.data["results"] if r["stage_name"] == "Ana")
        self.assertEqual(ana_row["rating_count"], 1)
        self.assertEqual(ana_row["rating_average"], 4.0)


class FavoriteAndReportTests(APITestCase):
    def setUp(self):
        model_user = User.objects.create_user(
            username="luna", email="luna@example.com", password="x", role="model"
        )
        self.profile = ModelProfile.objects.create(
            user=model_user, stage_name="Luna", age=25,
            verification_status=ModelProfile.VerificationStatus.VERIFIED,
            verified_at=timezone.now(),
        )
        self.client_user = User.objects.create_user(
            username="cli", email="cli@example.com", password="x", role="client",
        )

    def test_favorite_toggle_and_list(self):
        self.client.force_authenticate(self.client_user)
        url = reverse("api:profiles:favorite-toggle", args=[self.profile.slug])
        r1 = self.client.post(url)
        self.assertEqual(r1.status_code, status.HTTP_201_CREATED)
        self.assertTrue(r1.data["favorited"])
        # aparece en mis favoritos
        lst = self.client.get(reverse("api:profiles:my-favorites"))
        self.assertEqual(len(lst.data), 1)
        # toggle de nuevo lo quita
        r2 = self.client.post(url)
        self.assertFalse(r2.data["favorited"])
        self.assertEqual(len(self.client.get(reverse("api:profiles:my-favorites")).data), 0)

    def test_favorite_requires_auth(self):
        r = self.client.post(reverse("api:profiles:favorite-toggle", args=[self.profile.slug]))
        self.assertIn(r.status_code, (status.HTTP_401_UNAUTHORIZED, status.HTTP_403_FORBIDDEN))

    def test_report_profile_creates_report(self):
        from .models import ProfileReport
        r = self.client.post(
            reverse("api:profiles:report", args=[self.profile.slug]),
            {"reason": "contenido falso"}, format="json",
        )
        self.assertEqual(r.status_code, status.HTTP_201_CREATED)
        self.assertEqual(ProfileReport.objects.filter(profile=self.profile).count(), 1)


import tempfile
from io import BytesIO
from django.core.files.uploadedfile import SimpleUploadedFile
from django.test import override_settings
from PIL import Image as PILImage


def _jpeg_bytes():
    buf = BytesIO()
    PILImage.new("RGB", (120, 120), (200, 100, 150)).save(buf, "JPEG")
    return buf.getvalue()


@override_settings(MEDIA_ROOT=tempfile.mkdtemp())
class AvatarTests(APITestCase):
    def setUp(self):
        self.user = User.objects.create_user(
            username="ava", email="ava@example.com", password="x", role="model"
        )
        self.profile = ModelProfile.objects.create(
            user=self.user, stage_name="Ava", age=25,
            verification_status=ModelProfile.VerificationStatus.VERIFIED,
            verified_at=timezone.now(),
        )

    def test_upload_avatar_sets_field_and_cover_prefers_it(self):
        self.client.force_authenticate(self.user)
        up = SimpleUploadedFile("a.jpg", _jpeg_bytes(), content_type="image/jpeg")
        r = self.client.post(
            reverse("api:profiles:my-profile-avatar"), {"upload": up}, format="multipart"
        )
        self.assertEqual(r.status_code, status.HTTP_200_OK)
        self.assertTrue(r.data["avatar"])
        self.profile.refresh_from_db()
        self.assertTrue(self.profile.avatar)
        # La portada pública prioriza el avatar.
        pub = self.client.get(reverse("api:profiles:public-detail", args=[self.profile.slug]))
        self.assertEqual(pub.data["cover_photo"], pub.data["avatar"])

    def test_avatar_uses_private_storage_and_visibility_gate(self):
        from apps.profiles.models import ModelProfile

        self.client.force_authenticate(self.user)
        up = SimpleUploadedFile("a.jpg", _jpeg_bytes(), content_type="image/jpeg")
        self.client.post(
            reverse("api:profiles:my-profile-avatar"), {"upload": up}, format="multipart"
        )

        field = ModelProfile._meta.get_field("avatar")
        self.assertEqual(field.storage.__class__.__name__, "PrivateMediaStorage")
        own_url = reverse("api:profiles:my-profile-avatar-file")
        self.assertEqual(self.client.get(own_url).status_code, 200)

        public_url = reverse(
            "api:profiles:public-avatar-file", args=[self.profile.slug]
        )
        response = self.client.get(public_url)
        self.assertEqual(response.status_code, 200)
        # Avatar público: caché corta en el navegador (core/thumbnails.py).
        self.assertEqual(response["Cache-Control"], "private, max-age=300")

        self.profile.is_suspended = True
        self.profile.save(update_fields=["is_suspended"])
        self.assertEqual(self.client.get(public_url).status_code, 404)

    def test_delete_avatar_clears_it(self):
        self.profile.avatar.save("x.jpg", SimpleUploadedFile("x.jpg", _jpeg_bytes()), save=True)
        storage = self.profile.avatar.storage
        old_name = self.profile.avatar.name
        self.client.force_authenticate(self.user)
        with self.captureOnCommitCallbacks(execute=True):
            r = self.client.delete(reverse("api:profiles:my-profile-avatar"))
        self.assertEqual(r.status_code, status.HTTP_200_OK)
        self.profile.refresh_from_db()
        self.assertFalse(self.profile.avatar)
        self.assertFalse(storage.exists(old_name))

    def test_replacing_avatar_removes_previous_private_file(self):
        self.profile.avatar.save(
            "old.jpg", SimpleUploadedFile("old.jpg", _jpeg_bytes()), save=True
        )
        storage = self.profile.avatar.storage
        old_name = self.profile.avatar.name
        self.client.force_authenticate(self.user)
        upload = SimpleUploadedFile(
            "new.jpg", _jpeg_bytes(), content_type="image/jpeg"
        )

        with self.captureOnCommitCallbacks(execute=True):
            response = self.client.post(
                reverse("api:profiles:my-profile-avatar"),
                {"upload": upload},
                format="multipart",
            )

        self.assertEqual(response.status_code, status.HTTP_200_OK)
        self.assertFalse(storage.exists(old_name))
        self.profile.refresh_from_db()
        self.assertTrue(storage.exists(self.profile.avatar.name))


class WallVideoPublicTests(APITestCase):
    """El video del muro se expone en el perfil público y respeta is_hidden."""

    def setUp(self):
        from apps.media_content.models import MediaContent
        self.MediaContent = MediaContent
        u = _make_user("vid@example.com")
        self.profile = ModelProfile.objects.create(
            user=u, stage_name="Vid", age=25,
            verification_status=ModelProfile.VerificationStatus.VERIFIED,
            verified_at=timezone.now(),
        )

    def test_video_appears_in_public_detail(self):
        self.MediaContent.objects.create(
            profile=self.profile, media_type="video", file="profiles/media/v.mp4"
        )
        resp = self.client.get(reverse("api:profiles:public-detail", args=[self.profile.slug]))
        self.assertEqual(resp.status_code, 200)
        self.assertEqual(len(resp.data["videos"]), 1)

    def test_hidden_video_excluded(self):
        self.MediaContent.objects.create(
            profile=self.profile, media_type="video", file="profiles/media/v.mp4",
            is_hidden=True,
        )
        resp = self.client.get(reverse("api:profiles:public-detail", args=[self.profile.slug]))
        self.assertEqual(len(resp.data["videos"]), 0)


class PublicPhotoCapTests(APITestCase):
    """El perfil público muestra fotos solo hasta el cupo del plan (no borra)."""

    def setUp(self):
        from apps.media_content.models import MediaContent
        self.MediaContent = MediaContent
        u = _make_user("cap@example.com")
        self.profile = ModelProfile.objects.create(
            user=u, stage_name="Cap", age=25,
            verification_status=ModelProfile.VerificationStatus.VERIFIED,
            verified_at=timezone.now(),
        )

    def test_basic_shows_only_six_photos(self):
        for i in range(8):
            self.MediaContent.objects.create(
                profile=self.profile, media_type="photo",
                file=f"profiles/media/p{i}.jpg", order=i,
            )
        resp = self.client.get(reverse("api:profiles:public-detail", args=[self.profile.slug]))
        self.assertEqual(resp.status_code, 200)
        self.assertEqual(len(resp.data["photos"]), 6)


class PhotoAuthenticityTests(APITestCase):
    def setUp(self):
        self.admin = User.objects.create_user(
            username="ad2", email="ad2@example.com", password="x", role="admin", is_staff=True
        )
        u = _make_user("auth@example.com")
        self.profile = ModelProfile.objects.create(
            user=u, stage_name="Au", age=25,
            verification_status=ModelProfile.VerificationStatus.VERIFIED,
            photo_authenticity=ModelProfile.PhotoAuthenticity.NONE,
        )

    def test_admin_sets_level_and_logs(self):
        from apps.audit.models import AdminActionLog
        self.client.force_authenticate(self.admin)
        r = self.client.post(
            reverse("api:profiles:admin-profile-action", args=[self.profile.id]),
            {"action": "set_authenticity", "value": "light"}, format="json",
        )
        self.assertEqual(r.status_code, 200)
        self.profile.refresh_from_db()
        self.assertEqual(self.profile.photo_authenticity, "light")
        self.assertEqual(AdminActionLog.objects.filter(action="model.set_authenticity").count(), 1)

    def test_invalid_level_rejected(self):
        self.client.force_authenticate(self.admin)
        r = self.client.post(
            reverse("api:profiles:admin-profile-action", args=[self.profile.id]),
            {"action": "set_authenticity", "value": "perfecta"}, format="json",
        )
        self.assertEqual(r.status_code, 400)

    def test_adding_photo_resets_to_pending(self):
        from apps.media_content.models import MediaContent
        MediaContent.objects.create(
            profile=self.profile, media_type="photo", file="profiles/media/x.jpg"
        )
        self.profile.refresh_from_db()
        self.assertEqual(self.profile.photo_authenticity, "pending")


class ReferralTests(APITestCase):
    def setUp(self):
        self.referrer = ModelProfile.objects.create(
            user=_make_user("ref@example.com"), stage_name="Ref", age=25,
        )

    def test_create_with_code_sets_referred_by(self):
        u = _make_user("new@example.com")
        self.client.force_authenticate(u)
        r = self.client.post(
            "/api/v1/me/profile/",
            {"stage_name": "Nueva", "age": 24, "referred_by_code": self.referrer.referral_code},
            format="json",
        )
        self.assertEqual(r.status_code, 201)
        p = ModelProfile.objects.get(user=u)
        self.assertEqual(p.referred_by_id, self.referrer.id)

    def test_verification_rewards_both(self):
        from apps.verification.views import _sync_profile_on_decision
        referred = ModelProfile.objects.create(
            user=_make_user("rd@example.com"), stage_name="Rd", age=24,
            referred_by=self.referrer,
        )
        _sync_profile_on_decision(referred.user, ModelProfile.VerificationStatus.VERIFIED)
        referred.refresh_from_db(); self.referrer.refresh_from_db()
        self.assertTrue(referred.referral_rewarded)
        self.assertIsNotNone(referred.referral_bonus_until)
        self.assertIsNotNone(self.referrer.referral_bonus_until)

    def test_bonus_makes_profile_visible(self):
        from django.utils import timezone
        from datetime import timedelta
        p = ModelProfile.objects.create(
            user=_make_user("bonus@example.com"), stage_name="Bonus", age=25,
            verification_status=ModelProfile.VerificationStatus.VERIFIED,
            verified_at=timezone.now() - timedelta(days=999),  # trial vencido
            referral_bonus_until=timezone.now() + timedelta(days=10),
        )
        self.assertIn(p, ModelProfile.objects.publicly_visible())


class MyVisibilityTests(APITestCase):
    """El panel recibe la visibilidad calculada con la misma regla que el sitio."""

    def setUp(self):
        from .models import SiteConfig

        cfg = SiteConfig.get()
        cfg.trial_days = 30
        cfg.save()
        self.user = User.objects.create_user(
            username="v", email="v@example.com", password="x", role="model"
        )
        self.profile = ModelProfile.objects.create(
            user=self.user, stage_name="Vera", age=25,
            verification_status=ModelProfile.VerificationStatus.VERIFIED,
            verified_at=timezone.now() - timedelta(days=40),
        )
        self.client.force_authenticate(self.user)

    def _vis(self):
        resp = self.client.get("/api/v1/me/profile/")
        data = resp.data["results"] if isinstance(resp.data, dict) and "results" in resp.data else resp.data
        return data[0]["visibility"]

    def test_trial_over_and_no_ad_is_not_visible(self):
        self.assertEqual(self._vis(), {"visible": False, "reason": "none", "until": None})

    def test_referral_bonus_counts(self):
        self.profile.referral_bonus_until = timezone.now() + timedelta(days=10)
        self.profile.save()
        vis = self._vis()
        self.assertTrue(vis["visible"])
        self.assertEqual(vis["reason"], "referral")

    def test_longest_active_publication_wins(self):
        now = timezone.now()
        for days in (3, 20):
            Publication.objects.create(
                profile=self.profile, title="A", status=Publication.Status.ACTIVE,
                expires_at=now + timedelta(days=days),
            )
        vis = self._vis()
        self.assertTrue(vis["visible"])
        self.assertEqual(vis["reason"], "publication")
        self.assertGreater(vis["until"], now + timedelta(days=19))

    def test_suspended_overrides_everything(self):
        Publication.objects.create(
            profile=self.profile, title="A", status=Publication.Status.ACTIVE,
            expires_at=timezone.now() + timedelta(days=5),
        )
        self.profile.is_suspended = True
        self.profile.suspension_reason = "Fotos no corresponden"
        self.profile.save()
        vis = self._vis()
        self.assertFalse(vis["visible"])
        self.assertEqual(vis["reason"], "suspended")
        self.assertEqual(vis["suspension_reason"], "Fotos no corresponden")

    def test_trial_reason(self):
        self.profile.verified_at = timezone.now() - timedelta(days=2)
        self.profile.save()
        vis = self._vis()
        self.assertTrue(vis["visible"])
        self.assertEqual(vis["reason"], "trial")


class PauseProfileTests(APITestCase):
    """Pausar oculta el perfil sin congelar días ni quitar el acceso a habitaciones."""

    def setUp(self):
        from .models import SiteConfig

        cfg = SiteConfig.get()
        cfg.trial_days = 30
        cfg.save()
        self.user = User.objects.create_user(
            username="p", email="p@example.com", password="x", role="model"
        )
        self.profile = ModelProfile.objects.create(
            user=self.user, stage_name="Paz", age=25,
            verification_status=ModelProfile.VerificationStatus.VERIFIED,
            verified_at=timezone.now() - timedelta(days=40),
            available_until=timezone.now() + timedelta(hours=2),
        )
        self.pub = Publication.objects.create(
            profile=self.profile, title="A", status=Publication.Status.ACTIVE,
            expires_at=timezone.now() + timedelta(days=5),
        )
        self.client.force_authenticate(self.user)

    def _pause(self, value):
        return self.client.post("/api/v1/me/profile/pause/", {"paused": value}, format="json")

    def test_pause_hides_profile_but_keeps_days_running(self):
        expires = self.pub.expires_at
        self.assertEqual(self._pause(True).status_code, 200)
        self.profile.refresh_from_db()
        self.assertTrue(self.profile.is_paused)
        self.assertIsNone(self.profile.available_until)  # sale de "Disponible ahora"
        self.assertFalse(ModelProfile.objects.publicly_visible().filter(pk=self.profile.pk).exists())
        self.assertEqual(self.client.get(f"/api/v1/profiles/{self.profile.slug}/").status_code, 404)
        # La vigencia del anuncio NO se toca: pausar no estira lo pagado.
        self.pub.refresh_from_db()
        self.assertEqual(self.pub.expires_at, expires)

        self.assertEqual(self._pause(False).status_code, 200)
        self.assertTrue(ModelProfile.objects.publicly_visible().filter(pk=self.profile.pk).exists())

    def test_paused_keeps_rooms_access(self):
        from django.test import override_settings

        from apps.rooms.permissions import is_active_model

        self._pause(True)
        with override_settings(LEGAL_ACCEPTANCE_ENFORCEMENT=False):
            self.assertTrue(is_active_model(self.user))

    def test_cannot_mark_available_while_paused(self):
        self._pause(True)
        r = self.client.post("/api/v1/me/profile/availability/", {"minutes": 60}, format="json")
        self.assertEqual(r.status_code, 409)

    def test_unpause_does_not_lift_suspension(self):
        self.profile.is_suspended = True
        self.profile.save()
        self._pause(True)
        self._pause(False)
        self.assertFalse(ModelProfile.objects.publicly_visible().filter(pk=self.profile.pk).exists())

    def test_visibility_reports_paused(self):
        self._pause(True)
        resp = self.client.get("/api/v1/me/profile/")
        data = resp.data["results"] if isinstance(resp.data, dict) and "results" in resp.data else resp.data
        self.assertEqual(data[0]["visibility"]["reason"], "paused")
        self.assertTrue(data[0]["visibility"]["active"])

    def test_requires_boolean(self):
        self.assertEqual(self._pause("si").status_code, 400)


class ReportCategoryTests(APITestCase):
    def setUp(self):
        from .models import SiteConfig

        cfg = SiteConfig.get()
        cfg.trial_days = 30
        cfg.save()
        u = User.objects.create_user(username="r", email="r@example.com", password="x", role="model")
        self.profile = ModelProfile.objects.create(
            user=u, stage_name="Rita", age=25,
            verification_status=ModelProfile.VerificationStatus.VERIFIED,
            verified_at=timezone.now(),
        )
        self.url = f"/api/v1/profiles/{self.profile.slug}/report/"

    def test_category_saved_and_urgent_notifies_admins(self):
        from django.core import mail

        r = self.client.post(self.url, {"category": "minor", "reason": "parece de 16"}, format="json")
        self.assertEqual(r.status_code, 201)
        report = ProfileReport.objects.get()
        self.assertTrue(report.is_urgent)
        self.assertTrue(any("URGENTE" in m.subject for m in mail.outbox))

    def test_invalid_category_rejected_and_default_other(self):
        self.assertEqual(self.client.post(self.url, {"category": "xx"}, format="json").status_code, 400)
        self.client.post(self.url, {"reason": "spam"}, format="json")
        self.assertEqual(ProfileReport.objects.get().category, "other")

    def test_admin_queue_lists_urgent_first(self):
        self.client.post(self.url, {"category": "scam"}, format="json")
        self.client.post(self.url, {"category": "minor"}, format="json")
        self.client.post(self.url, {"category": "other"}, format="json")
        staff = User.objects.create_user(
            username="adm", email="adm@example.com", password="x", is_staff=True, role="admin"
        )
        self.client.force_authenticate(staff)
        data = self.client.get("/api/v1/admin/profile-reports/").json()
        rows = data["results"] if isinstance(data, dict) else data
        self.assertEqual(rows[0]["category"], "minor")
        self.assertTrue(rows[0]["is_urgent"])
        self.assertEqual(rows[0]["category_label"], "Podría ser menor de edad")
