from django.contrib.auth import get_user_model
from django.urls import reverse
from django.utils import timezone
from rest_framework import status
from rest_framework.test import APITestCase

from apps.profiles.models import ModelProfile
from .models import Review

User = get_user_model()


class ReviewTests(APITestCase):
    def setUp(self):
        model_user = User.objects.create_user(
            username="luna", email="luna@example.com", password="x", role="model"
        )
        self.profile = ModelProfile.objects.create(
            user=model_user,
            stage_name="Luna",
            age=25,
            verification_status=ModelProfile.VerificationStatus.VERIFIED,
            verified_at=timezone.now(),
        )
        self.client_user = User.objects.create_user(
            username="cliente1", email="c1@example.com", password="x",
            role="client", email_verified=True,
        )

    def _post_review(self, rating=5):
        self.client.force_authenticate(self.client_user)
        return self.client.post(
            reverse("api:reviews:create"),
            {"profile_slug": self.profile.slug, "rating": rating, "comment": "Buena"},
            format="json",
        )

    def test_review_starts_pending_and_is_hidden_until_approved(self):
        resp = self._post_review()
        self.assertEqual(resp.status_code, status.HTTP_201_CREATED)
        self.assertEqual(resp.data["status"], Review.Status.PENDING)

        # No aparece en el listado público mientras está pendiente.
        listing = self.client.get(
            reverse("api:reviews:list", args=[self.profile.slug])
        )
        self.assertEqual(len(listing.data), 0)

    def test_only_one_review_per_client(self):
        self.assertEqual(self._post_review().status_code, status.HTTP_201_CREATED)
        second = self._post_review(rating=1)
        self.assertEqual(second.status_code, status.HTTP_400_BAD_REQUEST)

    def test_unverified_email_can_review_pending(self):
        # Ya no exigimos email verificado (no hay flujo; la moderación protege).
        self.client_user.email_verified = False
        self.client_user.save()
        resp = self._post_review()
        self.assertEqual(resp.status_code, status.HTTP_201_CREATED)
        self.assertEqual(resp.data["status"], Review.Status.PENDING)

    def test_aggregate_rating_counts_only_approved(self):
        self._post_review(rating=4)
        review = Review.objects.get()
        review.status = Review.Status.APPROVED
        review.save()

        resp = self.client.get(reverse("api:reviews:rating", args=[self.profile.slug]))
        self.assertEqual(resp.data["count"], 1)
        self.assertEqual(resp.data["average"], 4.0)


from django.core import mail
from django.test import override_settings


@override_settings(
    EMAIL_BACKEND="django.core.mail.backends.locmem.EmailBackend",
    ADMINS=[("Admin", "admin@example.com")],
)
class ReviewNotificationTests(ReviewTests):
    def test_admin_receives_email_on_pending_review(self):
        mail.outbox.clear()
        self._post_review(rating=5)
        self.assertEqual(len(mail.outbox), 1)
        self.assertIn("Reseña pendiente", mail.outbox[0].subject)


class MyReviewsTests(ReviewTests):
    def test_my_reviews_lists_own_with_status(self):
        self._post_review()  # crea reseña pendiente (autentica al cliente)
        resp = self.client.get(reverse("api:reviews:my-reviews"))
        self.assertEqual(resp.status_code, status.HTTP_200_OK)
        self.assertEqual(len(resp.data), 1)
        self.assertEqual(resp.data[0]["status"], "pending")
        self.assertEqual(resp.data[0]["profile_slug"], self.profile.slug)


class ModelReviewReplyReportTests(APITestCase):
    def setUp(self):
        self.model_user = User.objects.create_user(
            username="luna", email="luna@example.com", password="x", role="model"
        )
        self.profile = ModelProfile.objects.create(
            user=self.model_user, stage_name="Luna", age=25,
            verification_status=ModelProfile.VerificationStatus.VERIFIED,
            verified_at=timezone.now(),
        )
        self.client_user = User.objects.create_user(
            username="cliente1", email="c1@example.com", password="x", role="client",
        )
        self.review = Review.objects.create(
            profile=self.profile, client=self.client_user, rating=4,
            comment="ok", status=Review.Status.APPROVED,
        )

    def test_model_can_reply_and_reply_is_public(self):
        self.client.force_authenticate(self.model_user)
        r = self.client.post(
            reverse("api:reviews:my-review-reply", args=[self.review.id]),
            {"reply": "Gracias!"}, format="json",
        )
        self.assertEqual(r.status_code, status.HTTP_200_OK)
        pub = self.client.get(reverse("api:reviews:list", args=[self.profile.slug]))
        self.assertEqual(pub.data[0]["reply"], "Gracias!")

    def test_model_can_report_review(self):
        self.client.force_authenticate(self.model_user)
        r = self.client.post(
            reverse("api:reviews:my-review-report", args=[self.review.id]),
            {"reason": "falsa"}, format="json",
        )
        self.assertEqual(r.status_code, status.HTTP_200_OK)
        self.review.refresh_from_db()
        self.assertTrue(self.review.is_flagged)

    def test_model_only_sees_own_approved_reviews(self):
        self.client.force_authenticate(self.model_user)
        r = self.client.get(reverse("api:reviews:my-profile-reviews"))
        self.assertEqual(len(r.data), 1)

    def test_client_cannot_reply(self):
        self.client.force_authenticate(self.client_user)
        r = self.client.post(
            reverse("api:reviews:my-review-reply", args=[self.review.id]),
            {"reply": "x"}, format="json",
        )
        self.assertEqual(r.status_code, status.HTTP_403_FORBIDDEN)


class PublicReviewMaskingTests(ModelReviewReplyReportTests):
    def test_public_listing_masks_client_username(self):
        pub = self.client.get(reverse("api:reviews:list", args=[self.profile.slug]))
        self.assertEqual(pub.data[0]["client_username"], "cl***1")
        self.assertNotIn("cliente1", str(pub.data))

    def test_mask_username_short_and_empty(self):
        from .serializers import mask_username

        self.assertEqual(mask_username("ana"), "a***")
        self.assertEqual(mask_username(""), "Cliente")
        self.assertEqual(mask_username("camilo"), "ca***o")
