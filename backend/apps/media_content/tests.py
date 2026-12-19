from io import BytesIO
from unittest.mock import patch

from django.contrib.auth import get_user_model
from django.core.files.base import ContentFile
from django.core.files.uploadedfile import SimpleUploadedFile
from django.test import TestCase, override_settings
from django.urls import reverse
from django.utils import timezone
from PIL import Image
from rest_framework.test import APIClient

from apps.profiles.models import ModelProfile
from core.image_processing import has_gps_metadata, process_image
from .models import MediaContent

User = get_user_model()


def _image_with_exif_gps() -> bytes:
    """Genera un JPEG con tag EXIF 'Software' y coordenadas GPS."""
    img = Image.new("RGB", (2000, 1200), (10, 120, 200))
    exif = img.getexif()
    exif[0x0131] = "TestCamera 1.0"  # Software
    gps = exif.get_ifd(0x8825)
    gps[1] = "S"
    gps[2] = (33.0, 27.0, 0.0)  # Santiago aprox.
    buffer = BytesIO()
    img.save(buffer, format="JPEG", exif=exif)
    return buffer.getvalue()


class ImageProcessingTests(TestCase):
    def setUp(self):
        self.raw = _image_with_exif_gps()

    def test_input_actually_has_gps(self):
        self.assertTrue(has_gps_metadata(self.raw))

    def test_pipeline_strips_all_exif_and_gps(self):
        result = process_image(self.raw)
        processed = result.read()
        self.assertFalse(has_gps_metadata(processed))
        with Image.open(BytesIO(processed)) as img:
            self.assertEqual(img.format, "JPEG")
            self.assertEqual(len(img.getexif()), 0)  # sin metadatos

    def test_pipeline_resizes_and_compresses(self):
        result = process_image(self.raw)
        processed = result.read()
        with Image.open(BytesIO(processed)) as img:
            self.assertLessEqual(max(img.size), 1600)
        # La compresión debe reducir el tamaño respecto al original sin comprimir.
        self.assertLess(len(processed), len(self.raw))


@override_settings(MAX_PHOTOS_PER_PROFILE=2, MAX_VIDEOS_PER_PROFILE=1)
class MediaLimitTests(TestCase):
    def setUp(self):
        user = User.objects.create_user(
            username="m", email="m@example.com", password="x", role="model"
        )
        self.profile = ModelProfile.objects.create(user=user, stage_name="Luna", age=25)

    def _make_photo(self):
        from django.core.files.base import ContentFile

        media = MediaContent(profile=self.profile, media_type="photo")
        media.file.save("p.jpg", ContentFile(b"data"), save=False)
        media.full_clean()
        media.save()
        return media

    def test_reorder_via_patch_only_updates_order(self):
        from rest_framework.test import APIClient
        self._make_photo()
        self._make_photo()
        first = MediaContent.objects.first()
        client = APIClient()
        client.force_authenticate(self.profile.user)
        resp = client.patch(f"/api/v1/me/media/{first.id}/", {"order": 9}, format="json")
        self.assertEqual(resp.status_code, 200)
        first.refresh_from_db()
        self.assertEqual(first.order, 9)

    def test_bulk_reorder_updates_photo_positions_atomically(self):
        self._make_photo()
        self._make_photo()
        photos = list(
            MediaContent.objects.filter(
                profile=self.profile, media_type=MediaContent.MediaType.PHOTO
            ).order_by("order", "created_at", "pk")
        )
        client = APIClient()
        client.force_authenticate(self.profile.user)

        response = client.post(
            "/api/v1/me/media/reorder/",
            {"ids": [photos[1].pk, photos[0].pk]},
            format="json",
        )

        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.data["updated"], 2)
        reordered = list(
            MediaContent.objects.filter(profile=self.profile).order_by("order", "pk")
        )
        self.assertEqual([photo.pk for photo in reordered], [photos[1].pk, photos[0].pk])
        self.assertEqual([photo.order for photo in reordered], [0, 10])

    def test_bulk_reorder_rejects_stale_or_foreign_ids_without_changes(self):
        self._make_photo()
        self._make_photo()
        photos = list(MediaContent.objects.filter(profile=self.profile).order_by("pk"))
        previous_orders = {photo.pk: photo.order for photo in photos}
        client = APIClient()
        client.force_authenticate(self.profile.user)

        response = client.post(
            "/api/v1/me/media/reorder/",
            {"ids": [photos[0].pk, 999999]},
            format="json",
        )

        self.assertEqual(response.status_code, 409)
        for photo in photos:
            photo.refresh_from_db()
        self.assertEqual({photo.pk: photo.order for photo in photos}, previous_orders)

    def test_patch_cannot_change_type_outside_upload_pipeline(self):
        from rest_framework.test import APIClient
        self._make_photo()
        first = MediaContent.objects.first()
        client = APIClient()
        client.force_authenticate(self.profile.user)
        resp = client.patch(
            f"/api/v1/me/media/{first.id}/",
            {"media_type": "video"},
            format="json",
        )
        self.assertEqual(resp.status_code, 400)
        first.refresh_from_db()
        self.assertEqual(first.media_type, MediaContent.MediaType.PHOTO)

    def test_photo_limit_enforced(self):
        from django.core.exceptions import ValidationError

        self._make_photo()
        self._make_photo()
        with self.assertRaises(ValidationError):
            self._make_photo()  # tercera supera el límite de 2

    @patch(
        "apps.media_content.serializers.process_image",
        return_value=ContentFile(b"processed-photo", name="processed.jpg"),
    )
    def test_new_photo_is_appended_after_the_existing_order(self, _process_image):
        existing = self._make_photo()
        existing.order = 40
        existing.save(update_fields=["order"])
        client = APIClient()
        client.force_authenticate(self.profile.user)
        image = BytesIO()
        Image.new("RGB", (10, 10), (10, 20, 30)).save(image, "JPEG")
        upload = SimpleUploadedFile(
            "new.jpg", image.getvalue(), content_type="image/jpeg"
        )

        response = client.post(
            "/api/v1/me/media/",
            {"media_type": "photo", "upload": upload, "order": 0},
            format="multipart",
        )

        self.assertEqual(response.status_code, 201)
        created = MediaContent.objects.get(profile=self.profile, order=50)
        self.assertNotEqual(created.pk, existing.pk)


class PrivateMediaFileTests(TestCase):
    def setUp(self):
        self.model_user = User.objects.create_user(
            username="media-model", email="media-model@example.com", password="x", role="model"
        )
        self.profile = ModelProfile.objects.create(
            user=self.model_user,
            stage_name="Media",
            age=25,
            verification_status=ModelProfile.VerificationStatus.VERIFIED,
            verified_at=timezone.now(),
        )
        self.media = MediaContent(profile=self.profile, media_type="photo")
        self.media.file.save("photo.jpg", ContentFile(b"private photo"), save=True)
        self.admin = User.objects.create_user(
            username="media-admin", email="media-admin@example.com", password="x",
            role="admin", is_staff=True,
        )
        self.api = APIClient()

    def test_media_uses_private_storage_and_gated_urls(self):
        field = MediaContent._meta.get_field("file")
        self.assertEqual(field.storage.__class__.__name__, "PrivateMediaStorage")

        public_url = reverse("api:media_content:public-file", args=[self.media.pk])
        response = self.api.get(public_url)
        self.assertEqual(response.status_code, 200)
        # Público: caché corta en el navegador (ver core/thumbnails.py).
        self.assertEqual(response["Cache-Control"], "private, max-age=300")
        self.assertEqual(response["X-Content-Type-Options"], "nosniff")

        detail = self.api.get(
            reverse("api:profiles:public-detail", args=[self.profile.slug])
        )
        self.assertIn(public_url, detail.data["photos"][0])

        self.api.force_authenticate(self.model_user)
        own = self.api.get(reverse("api:media_content:my-file", args=[self.media.pk]))
        self.assertEqual(own.status_code, 200)
        # Los endpoints del panel siguen sin caché.
        self.assertEqual(own["Cache-Control"], "private, no-store, max-age=0")

        self.api.force_authenticate(self.admin)
        self.assertEqual(
            self.api.get(reverse("api:media_content:admin-file", args=[self.media.pk])).status_code,
            200,
        )

    def test_hidden_media_is_not_public_but_remains_available_to_owner(self):
        self.media.is_hidden = True
        self.media.save(update_fields=["is_hidden"])
        public_url = reverse("api:media_content:public-file", args=[self.media.pk])
        self.assertEqual(self.api.get(public_url).status_code, 404)

        self.api.force_authenticate(self.model_user)
        self.assertEqual(
            self.api.get(reverse("api:media_content:my-file", args=[self.media.pk])).status_code,
            200,
        )


class AdminMediaHideTests(TestCase):
    def setUp(self):
        from rest_framework.test import APIClient
        from apps.profiles.models import ModelProfile
        self.model_user = User.objects.create_user(
            username="m", email="m@example.com", password="x", role="model"
        )
        self.profile = ModelProfile.objects.create(
            user=self.model_user, stage_name="Luna", age=25,
            verification_status=ModelProfile.VerificationStatus.VERIFIED,
        )
        self.photo = MediaContent.objects.create(
            profile=self.profile, media_type="photo", file="profiles/media/a.jpg"
        )
        self.admin = User.objects.create_user(
            username="ad", email="ad@example.com", password="x", role="admin", is_staff=True
        )
        self.api = APIClient()

    def test_hide_excludes_from_public_photos(self):
        from django.urls import reverse
        self.api.force_authenticate(self.admin)
        r = self.api.post(
            reverse("api:media_content:admin-media-hide", args=[self.photo.id]),
            {"action": "hide"}, format="json",
        )
        self.assertEqual(r.status_code, 200)
        self.photo.refresh_from_db()
        self.assertTrue(self.photo.is_hidden)
        # Excluida del queryset público de fotos
        self.assertEqual(
            self.profile.media.filter(media_type="photo", is_hidden=False).count(), 0
        )

    def test_hide_requires_moderator(self):
        from django.urls import reverse
        self.api.force_authenticate(self.model_user)
        r = self.api.post(
            reverse("api:media_content:admin-media-hide", args=[self.photo.id]),
            {"action": "hide"}, format="json",
        )
        self.assertEqual(r.status_code, 403)


class FeaturedMediaLimitTests(TestCase):
    def setUp(self):
        from apps.profiles.models import ModelProfile
        from apps.publications.models import Publication, SubscriptionPlan
        from django.utils import timezone
        from datetime import timedelta
        self.u = User.objects.create_user(username="f", email="f@e.com", password="x", role="model")
        self.profile = ModelProfile.objects.create(
            user=self.u, stage_name="Fea", age=25,
            verification_status=ModelProfile.VerificationStatus.VERIFIED,
        )
        plan = SubscriptionPlan.objects.create(name="Dest", price=30000, duration_days=30, includes_featured=True)
        Publication.objects.create(
            profile=self.profile, plan=plan, title="A",
            status=Publication.Status.ACTIVE, is_featured=True,
            expires_at=timezone.now() + timedelta(days=10),
        )

    def test_featured_allows_more_photos(self):
        from apps.media_content.models import profile_media_limits
        max_photos, max_videos = profile_media_limits(self.profile)
        self.assertEqual(max_photos, 10)
        self.assertEqual(max_videos, 2)


class PublicThumbnailTests(TestCase):
    def setUp(self):
        user = User.objects.create_user(
            username="thumb-model", email="thumb@example.com", password="x", role="model"
        )
        self.profile = ModelProfile.objects.create(
            user=user, stage_name="Thumb", age=25,
            verification_status=ModelProfile.VerificationStatus.VERIFIED,
            verified_at=timezone.now(),
        )
        buffer = BytesIO()
        Image.new("RGB", (1200, 1600), (200, 120, 90)).save(buffer, format="JPEG")
        self.media = MediaContent(profile=self.profile, media_type="photo")
        self.media.file.save("thumb-src.jpg", ContentFile(buffer.getvalue()), save=True)
        self.url = reverse("api:media_content:public-file", args=[self.media.pk])
        self.api = APIClient()

    def tearDown(self):
        from core.thumbnails import thumbnail_name

        storage = self.media.file.storage
        for name in (self.media.file.name, thumbnail_name(self.media.file.name)):
            if storage.exists(name):
                storage.delete(name)

    def test_thumb_is_smaller_webp_and_cached(self):
        from core.thumbnails import THUMB_WIDTH, thumbnail_name

        response = self.api.get(self.url + "?size=thumb")
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response["Content-Type"], "image/webp")
        self.assertEqual(response["Cache-Control"], "private, max-age=300")
        thumb = Image.open(BytesIO(b"".join(response.streaming_content)))
        self.assertEqual(thumb.format, "WEBP")
        self.assertEqual(thumb.width, THUMB_WIDTH)
        self.assertTrue(self.media.file.storage.exists(thumbnail_name(self.media.file.name)))

        # Sin ?size se sigue sirviendo el original.
        original = self.api.get(self.url)
        self.assertEqual(original["Content-Type"], "image/jpeg")

    def test_hidden_photo_thumb_is_not_public(self):
        self.media.is_hidden = True
        self.media.save(update_fields=["is_hidden"])
        self.assertEqual(self.api.get(self.url + "?size=thumb").status_code, 404)

    def test_deleting_media_removes_thumbnail(self):
        from core.thumbnails import thumbnail_name

        self.api.get(self.url + "?size=thumb")
        storage = self.media.file.storage
        thumb = thumbnail_name(self.media.file.name)
        self.assertTrue(storage.exists(thumb))
        with self.captureOnCommitCallbacks(execute=True):
            MediaContent.objects.get(pk=self.media.pk).delete()
        self.assertFalse(storage.exists(thumb))
