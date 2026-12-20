from datetime import timedelta
from io import StringIO

from django.contrib.auth import get_user_model
from django.core.files.base import ContentFile
from django.core.management import call_command
from django.urls import reverse
from django.utils import timezone
from django.test import TestCase
from rest_framework import status
from rest_framework.test import APIClient

from apps.profiles.models import ModelProfile
from .models import PaymentReceipt, Publication, SubscriptionPlan

User = get_user_model()


class _Base(TestCase):
    def setUp(self):
        self.user = User.objects.create_user(
            username="m", email="m@example.com", password="x", role="model"
        )
        self.profile = ModelProfile.objects.create(
            user=self.user,
            stage_name="Luna",
            age=25,
            verification_status=ModelProfile.VerificationStatus.VERIFIED,
        )


class PaymentApprovalTests(_Base):
    def test_approve_activates_and_sets_30_day_expiry(self):
        pub = Publication.objects.create(
            profile=self.profile, title="Anuncio", status=Publication.Status.PENDING_PAYMENT
        )
        receipt = PaymentReceipt.objects.create(publication=pub)

        receipt.approve()

        pub.refresh_from_db()
        self.assertEqual(pub.status, Publication.Status.ACTIVE)
        self.assertIsNotNone(pub.expires_at)
        delta = pub.expires_at - timezone.now()
        # ~30 días (con holgura por el tiempo de ejecución).
        self.assertGreater(delta, timedelta(days=29, hours=23))
        self.assertLess(delta, timedelta(days=30, minutes=1))
        self.assertTrue(pub.is_live)


class PaymentTransitionTests(_Base):
    def setUp(self):
        super().setUp()
        self.admin = User.objects.create_user(
            username="payments-admin", email="payments-admin@example.com",
            password="x", role="admin", is_staff=True,
        )
        self.pub = Publication.objects.create(
            profile=self.profile, title="Anuncio", status=Publication.Status.PENDING_PAYMENT
        )
        self.receipt = PaymentReceipt.objects.create(publication=self.pub)
        self.api = APIClient()
        self.api.force_authenticate(self.admin)
        self.url = reverse(
            "api:publications:admin-payment-action", args=[self.receipt.id]
        )

    def test_repeated_approval_without_optional_plan_is_idempotent(self):
        # El plan es nullable: en PostgreSQL la consulta con select_related
        # debe bloquear solo el recibo, no la relación opcional.
        first = self.api.post(self.url, {"action": "approve"}, format="json")
        self.assertEqual(first.status_code, status.HTTP_200_OK)
        self.pub.refresh_from_db()
        first_expiry = self.pub.expires_at

        second = self.api.post(self.url, {"action": "approve"}, format="json")
        self.assertEqual(second.status_code, status.HTTP_200_OK)
        self.pub.refresh_from_db()
        self.assertEqual(self.pub.expires_at, first_expiry)

    def test_opposite_decision_after_approval_conflicts(self):
        self.api.post(self.url, {"action": "approve"}, format="json")
        response = self.api.post(
            self.url, {"action": "reject", "note": "duplicado"}, format="json"
        )
        self.assertEqual(response.status_code, status.HTTP_409_CONFLICT)
        self.receipt.refresh_from_db()
        self.assertEqual(self.receipt.status, PaymentReceipt.Status.APPROVED)


class PrivateReceiptTests(_Base):
    def test_payment_receipt_uses_private_storage(self):
        field = PaymentReceipt._meta.get_field("image")
        self.assertEqual(field.storage.__class__.__name__, "PrivateMediaStorage")

    def test_payment_receipt_image_endpoint_is_admin_only(self):
        pub = Publication.objects.create(
            profile=self.profile, title="Anuncio", status=Publication.Status.PENDING_PAYMENT
        )
        receipt = PaymentReceipt.objects.create(publication=pub)
        receipt.image.save("receipt.jpg", ContentFile(b"private receipt"), save=True)
        admin = User.objects.create_user(
            username="admin", email="admin@example.com", password="x",
            role="admin", is_staff=True,
        )
        url = reverse("api:publications:admin-payment-image", args=[receipt.id])
        client = APIClient()

        client.force_authenticate(self.user)
        self.assertEqual(client.get(url).status_code, status.HTTP_403_FORBIDDEN)

        client.force_authenticate(admin)
        response = client.get(url)
        self.assertEqual(response.status_code, status.HTTP_200_OK)
        self.assertEqual(response["Cache-Control"], "private, no-store, max-age=0")
        self.assertEqual(response["X-Content-Type-Options"], "nosniff")


class SubscriptionPlanTests(_Base):
    def test_activate_uses_plan_duration(self):
        plan = SubscriptionPlan.objects.create(
            name="Semanal", duration_days=7, price=12000
        )
        pub = Publication.objects.create(
            profile=self.profile, title="Anuncio", plan=plan,
            status=Publication.Status.PENDING_PAYMENT,
        )
        PaymentReceipt.objects.create(publication=pub).approve()

        pub.refresh_from_db()
        delta = pub.expires_at - timezone.now()
        self.assertGreater(delta, timedelta(days=6, hours=23))
        self.assertLess(delta, timedelta(days=7, minutes=1))

    def test_featured_plan_marks_publication_featured(self):
        plan = SubscriptionPlan.objects.create(
            name="Mensual Destacado", duration_days=30, price=55000, includes_featured=True
        )
        pub = Publication.objects.create(
            profile=self.profile, title="Top", plan=plan,
            status=Publication.Status.PENDING_PAYMENT,
        )
        self.assertFalse(pub.is_featured)
        PaymentReceipt.objects.create(publication=pub).approve()
        pub.refresh_from_db()
        self.assertTrue(pub.is_featured)

    def test_activate_without_plan_falls_back_to_default(self):
        pub = Publication.objects.create(
            profile=self.profile, title="Sin plan",
            status=Publication.Status.PENDING_PAYMENT,
        )
        PaymentReceipt.objects.create(publication=pub).approve()
        pub.refresh_from_db()
        delta = pub.expires_at - timezone.now()
        self.assertGreater(delta, timedelta(days=29, hours=23))


class RenewActionTests(_Base):
    def setUp(self):
        super().setUp()
        self.plan = SubscriptionPlan.objects.create(name="Semanal", duration_days=7, price=12000)
        self.expired = Publication.objects.create(
            profile=self.profile, title="Mi anuncio", plan=self.plan,
            status=Publication.Status.EXPIRED,
            expires_at=timezone.now() - timedelta(days=1),
        )

    def test_renew_creates_new_draft_with_same_plan_and_title(self):
        from rest_framework.test import APIClient
        client = APIClient()
        client.force_authenticate(self.user)
        resp = client.post(f"/api/v1/me/publications/{self.expired.id}/renew/", format="json")
        self.assertEqual(resp.status_code, 201)
        self.assertEqual(resp.data["title"], "Mi anuncio")
        self.assertEqual(resp.data["status"], Publication.Status.DRAFT)
        self.assertEqual(resp.data["plan"]["id"], self.plan.id)
        self.assertEqual(Publication.objects.filter(profile=self.profile).count(), 2)

    def test_cannot_renew_active_publication(self):
        from rest_framework.test import APIClient
        active = Publication.objects.create(
            profile=self.profile, title="Vigente", plan=self.plan,
            status=Publication.Status.ACTIVE, expires_at=timezone.now() + timedelta(days=5),
        )
        client = APIClient(); client.force_authenticate(self.user)
        resp = client.post(f"/api/v1/me/publications/{active.id}/renew/", format="json")
        self.assertEqual(resp.status_code, 400)


class ExpireCommandTests(_Base):
    def test_expire_command_marks_overdue_active_as_expired(self):
        overdue = Publication.objects.create(
            profile=self.profile,
            title="Vencida",
            status=Publication.Status.ACTIVE,
            expires_at=timezone.now() - timedelta(hours=1),
        )
        fresh = Publication.objects.create(
            profile=self.profile,
            title="Vigente",
            status=Publication.Status.ACTIVE,
            expires_at=timezone.now() + timedelta(days=10),
        )

        out = StringIO()
        call_command("expire_publications", stdout=out)

        overdue.refresh_from_db()
        fresh.refresh_from_db()
        self.assertEqual(overdue.status, Publication.Status.EXPIRED)
        self.assertEqual(fresh.status, Publication.Status.ACTIVE)
        self.assertIn("1 publicación", out.getvalue())

    def test_dry_run_does_not_modify(self):
        overdue = Publication.objects.create(
            profile=self.profile,
            title="Vencida",
            status=Publication.Status.ACTIVE,
            expires_at=timezone.now() - timedelta(hours=1),
        )
        call_command("expire_publications", "--dry-run", stdout=StringIO())
        overdue.refresh_from_db()
        self.assertEqual(overdue.status, Publication.Status.ACTIVE)


from django.core import mail
from django.test import override_settings


@override_settings(
    EMAIL_BACKEND="django.core.mail.backends.locmem.EmailBackend",
    ADMINS=[("Admin", "admin@example.com")],
)
class PaymentNotificationTests(_Base):
    def test_admin_receives_email_on_new_receipt(self):
        pub = Publication.objects.create(
            profile=self.profile, title="Anuncio",
            status=Publication.Status.PENDING_PAYMENT,
        )
        mail.outbox.clear()
        PaymentReceipt.objects.create(publication=pub, amount=12000)
        self.assertEqual(len(mail.outbox), 1)
        self.assertIn("comprobante pendiente", mail.outbox[0].subject.lower())


class AdminGrantAndDetailTests(_Base):
    def setUp(self):
        super().setUp()
        from rest_framework.test import APIClient
        self.admin = User.objects.create_user(
            username="ad", email="ad@example.com", password="x", role="admin", is_staff=True
        )
        self.api = APIClient()
        self.api.force_authenticate(self.admin)

    def test_grant_extends_and_activates_draft(self):
        from django.urls import reverse
        pub = Publication.objects.create(
            profile=self.profile, title="A", status=Publication.Status.DRAFT
        )
        r = self.api.post(
            reverse("api:publications:admin-publication-grant", args=[pub.id]),
            {"days": 10}, format="json",
        )
        self.assertEqual(r.status_code, 200)
        pub.refresh_from_db()
        self.assertEqual(pub.status, Publication.Status.ACTIVE)
        self.assertTrue(pub.is_live)

    def test_grant_rejects_out_of_range(self):
        from django.urls import reverse
        pub = Publication.objects.create(profile=self.profile, title="A")
        r = self.api.post(
            reverse("api:publications:admin-publication-grant", args=[pub.id]),
            {"days": 999}, format="json",
        )
        self.assertEqual(r.status_code, 400)

    def test_profile_detail_returns_sections(self):
        from django.urls import reverse
        pub = Publication.objects.create(profile=self.profile, title="A")
        PaymentReceipt.objects.create(publication=pub, amount=12000)
        r = self.api.get(
            reverse("api:profiles:admin-profile-detail", args=[self.profile.id])
        )
        self.assertEqual(r.status_code, 200)
        self.assertEqual(len(r.data["publications"]), 1)
        self.assertEqual(len(r.data["receipts"]), 1)


class PublicationTitleAndPaymentTests(_Base):
    def setUp(self):
        super().setUp()
        from rest_framework.test import APIClient
        self.api = APIClient()
        self.api.force_authenticate(self.user)

    def test_create_without_title_autogenerates(self):
        from django.urls import reverse
        r = self.api.post(reverse("api:publications:my-publications-list"), {}, format="json")
        self.assertEqual(r.status_code, 201)
        self.assertIn(self.profile.stage_name, r.data["title"])

    def test_payment_info_endpoint(self):
        from django.urls import reverse
        from apps.profiles.models import SiteConfig
        cfg = SiteConfig.get(); cfg.payment_instructions = "Banco X 123"; cfg.save()
        r = self.api.get(reverse("api:publications:payment-info"))
        self.assertEqual(r.status_code, 200)
        self.assertEqual(r.data["payment_instructions"], "Banco X 123")


class RenewAheadTests(_Base):
    def test_approving_receipt_on_live_pub_extends(self):
        from datetime import timedelta
        from django.utils import timezone
        plan = SubscriptionPlan.objects.create(name="M", price=15000, duration_days=30)
        pub = Publication.objects.create(
            profile=self.profile, plan=plan, title="A",
            status=Publication.Status.ACTIVE,
            expires_at=timezone.now() + timedelta(days=5),
        )
        old_exp = pub.expires_at
        PaymentReceipt.objects.create(publication=pub).approve()
        pub.refresh_from_db()
        self.assertEqual(pub.status, Publication.Status.ACTIVE)
        # Se sumaron ~30 días al vencimiento previo (no se reseteó a now+30).
        delta = pub.expires_at - old_exp
        self.assertGreater(delta, timedelta(days=29, hours=23))


class ReceiptStatusInPanelTests(_Base):
    """La modelo debe ver el plan, el monto y si su comprobante fue rechazado."""

    def setUp(self):
        super().setUp()
        self.plan = SubscriptionPlan.objects.create(name="Básico", price=15000, duration_days=30)
        self.pub = Publication.objects.create(
            profile=self.profile, plan=self.plan, title="A",
            status=Publication.Status.PENDING_PAYMENT,
        )
        self.client = APIClient()
        self.client.force_authenticate(self.user)

    def test_reject_returns_publication_to_draft_and_exposes_reason(self):
        receipt = PaymentReceipt.objects.create(publication=self.pub)
        receipt.reject(note="La transferencia no aparece")
        self.pub.refresh_from_db()
        self.assertEqual(self.pub.status, Publication.Status.DRAFT)

        data = self.client.get("/api/v1/me/publications/").json()
        item = (data["results"] if isinstance(data, dict) else data)[0]
        self.assertEqual(item["plan"]["price"], 15000)
        self.assertEqual(item["latest_receipt"]["status"], "rejected")
        self.assertEqual(item["latest_receipt"]["note"], "La transferencia no aparece")

    def test_reject_keeps_pending_if_another_receipt_waits(self):
        first = PaymentReceipt.objects.create(publication=self.pub)
        PaymentReceipt.objects.create(publication=self.pub)  # otro aún en revisión
        first.reject(note="x")
        self.pub.refresh_from_db()
        self.assertEqual(self.pub.status, Publication.Status.PENDING_PAYMENT)

    def test_reject_on_live_publication_keeps_it_active(self):
        self.pub.status = Publication.Status.ACTIVE
        self.pub.expires_at = timezone.now() + timedelta(days=5)
        self.pub.save()
        PaymentReceipt.objects.create(publication=self.pub).reject(note="no")
        self.pub.refresh_from_db()
        self.assertEqual(self.pub.status, Publication.Status.ACTIVE)

    def test_pending_receipt_has_no_note_and_history_shows_plan(self):
        PaymentReceipt.objects.create(publication=self.pub, note="interna")
        data = self.client.get("/api/v1/me/publications/").json()
        item = (data["results"] if isinstance(data, dict) else data)[0]
        self.assertEqual(item["latest_receipt"]["status"], "pending")
        self.assertEqual(item["latest_receipt"]["note"], "")
        history = self.client.get("/api/v1/me/receipts/").json()
        self.assertEqual(history[0]["plan_name"], "Básico")
        self.assertEqual(history[0]["plan_price"], 15000)

    def test_can_change_plan_of_draft(self):
        self.pub.status = Publication.Status.DRAFT
        self.pub.save()
        other = SubscriptionPlan.objects.create(
            name="Destacado", price=30000, duration_days=30, includes_featured=True
        )
        r = self.client.patch(
            f"/api/v1/me/publications/{self.pub.pk}/", {"plan_id": other.pk}, format="json"
        )
        self.assertEqual(r.status_code, 200, r.content)
        self.assertEqual(r.json()["plan"]["name"], "Destacado")


class ExpiryReminderTests(_Base):
    def setUp(self):
        super().setUp()
        from apps.notifications.models import Notification
        from apps.profiles.models import SiteConfig

        self.Notification = Notification
        cfg = SiteConfig.get()
        cfg.trial_days = 30
        cfg.save()

    def _notes(self):
        return self.Notification.objects.filter(recipient=self.user)

    def test_publication_reminders_3d_then_1d_once_each(self):
        from apps.publications.reminders import send_publication_reminders

        now = timezone.now()
        pub = Publication.objects.create(
            profile=self.profile, title="A", status=Publication.Status.ACTIVE,
            expires_at=now + timedelta(days=2, hours=12),
        )
        self.assertEqual(send_publication_reminders(now), 1)
        self.assertEqual(send_publication_reminders(now), 0)  # no repite
        self.assertIn("vence", self._notes().first().title)
        # A menos de 24 h llega el segundo aviso, una sola vez.
        later = now + timedelta(days=2)
        self.assertEqual(send_publication_reminders(later), 1)
        self.assertEqual(send_publication_reminders(later), 0)
        # Al renovar (cambia expires_at) los avisos vuelven a aplicar.
        pub.expires_at = now + timedelta(days=1, hours=1)
        pub.save()
        self.assertEqual(send_publication_reminders(now), 1)

    def test_no_reminder_if_far_or_covered_by_longer_publication(self):
        from apps.publications.reminders import send_publication_reminders

        now = timezone.now()
        Publication.objects.create(
            profile=self.profile, title="lejos", status=Publication.Status.ACTIVE,
            expires_at=now + timedelta(days=10),
        )
        Publication.objects.create(
            profile=self.profile, title="corta", status=Publication.Status.ACTIVE,
            expires_at=now + timedelta(days=1),
        )
        self.assertEqual(send_publication_reminders(now), 0)

    def test_trial_reminder_and_skip_when_paid(self):
        from apps.publications.reminders import send_trial_reminders

        now = timezone.now()
        self.profile.verified_at = now - timedelta(days=28)
        self.profile.save()
        self.assertEqual(send_trial_reminders(now), 1)
        self.assertEqual(send_trial_reminders(now), 0)
        self.assertIn("período gratis", self._notes().first().title)

        self._notes().delete()
        self.profile.trial_reminder_3d_for = None
        self.profile.save()
        Publication.objects.create(
            profile=self.profile, title="A", status=Publication.Status.ACTIVE,
            expires_at=now + timedelta(days=20),
        )
        self.assertEqual(send_trial_reminders(now), 0)

    def test_command_runs_reminders(self):
        now = timezone.now()
        Publication.objects.create(
            profile=self.profile, title="A", status=Publication.Status.ACTIVE,
            expires_at=now + timedelta(days=2),
        )
        out = StringIO()
        call_command("expire_publications", stdout=out)
        self.assertIn("1 anuncio(s)", out.getvalue())
        self.assertEqual(self._notes().count(), 1)
