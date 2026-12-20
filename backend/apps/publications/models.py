from datetime import timedelta

from django.conf import settings
from django.core.files.storage import storages
from django.db import models, transaction
from django.utils import timezone

from django.utils.text import slugify

from apps.profiles.models import ModelProfile
from core.payment_receipts import snapshot_plan

# Duración por defecto si una publicación no tiene plan asignado (compatibilidad).
PUBLICATION_DAYS = 30


def _private_storage():
    """Resuelve el storage privado al runtime, igual que KYC y habitaciones."""
    return storages["private"]


class SubscriptionPlan(models.Model):
    """Plan de publicación configurable por el admin (diario, semanal, mensual, etc.).

    La duración es libre (en días), así el admin puede crear cualquier periodicidad
    sin tocar código: 1 día, 7 días, 30 días, 90 días...
    """

    class Kind(models.TextChoices):
        MODEL_PUBLICATION = "model_publication", "Publicación de modelo"
        ROOM_LISTING = "room_listing", "Anuncio de habitación"

    name = models.CharField("nombre", max_length=80, unique=True)
    slug = models.SlugField(max_length=100, unique=True, blank=True)
    kind = models.CharField(
        "tipo de plan",
        max_length=20,
        choices=Kind.choices,
        default=Kind.MODEL_PUBLICATION,
        help_text="Para qué clasificado aplica el plan (publicación de modelo o habitación).",
    )
    duration_days = models.PositiveIntegerField(
        "duración (días)", help_text="Días que dura la publicación activa con este plan."
    )
    max_listings = models.PositiveIntegerField(
        "habitaciones incluidas",
        default=1,
        help_text=(
            "Solo planes de habitación: cuántos anuncios activos cubre el plan. "
            "1 = un anuncio; >1 = bundle (varias piezas con un solo pago)."
        ),
    )
    price = models.PositiveIntegerField("precio (CLP)")
    includes_featured = models.BooleanField(
        "incluye destacado", default=False, help_text="Si el plan publica el anuncio como destacado."
    )
    is_active = models.BooleanField("disponible", default=True)
    order = models.PositiveSmallIntegerField(default=0)

    class Meta:
        ordering = ["order", "duration_days"]

    def __str__(self) -> str:
        return f"{self.name} ({self.duration_days}d · ${self.price})"

    def save(self, *args, **kwargs):
        if not self.slug:
            self.slug = slugify(self.name)
        super().save(*args, **kwargs)


class Publication(models.Model):
    """Anuncio de un perfil. Controla su visibilidad y vigencia."""

    class Status(models.TextChoices):
        DRAFT = "draft", "Borrador"
        PENDING_PAYMENT = "pending_payment", "Pendiente de pago"
        ACTIVE = "active", "Activa"
        EXPIRED = "expired", "Expirada"

    profile = models.ForeignKey(
        ModelProfile, on_delete=models.CASCADE, related_name="publications"
    )
    plan = models.ForeignKey(
        SubscriptionPlan,
        on_delete=models.PROTECT,
        null=True,
        blank=True,
        related_name="publications",
        help_text="Plan elegido; define la duración al activarse.",
    )
    title = models.CharField(max_length=160)
    status = models.CharField(
        max_length=16, choices=Status.choices, default=Status.DRAFT
    )
    is_featured = models.BooleanField("destacada", default=False)
    expires_at = models.DateTimeField(null=True, blank=True)
    # Avisos de vencimiento ya enviados: guardan el `expires_at` al que
    # correspondían. Si el anuncio se renueva (cambia expires_at), vuelven a
    # dispararse solos sin tener que resetearlos.
    expiry_reminder_3d_for = models.DateTimeField(null=True, blank=True, editable=False)
    expiry_reminder_1d_for = models.DateTimeField(null=True, blank=True, editable=False)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ["-is_featured", "-created_at"]

    def __str__(self) -> str:
        return f"{self.title} ({self.status})"

    @property
    def is_live(self) -> bool:
        return (
            self.status == self.Status.ACTIVE
            and self.expires_at is not None
            and self.expires_at > timezone.now()
        )

    def activate(self, *, days: int | None = None):
        """Activa la publicación y fija la expiración según el plan elegido.

        Si se pasa `days` explícito, prima. Si no, usa la duración del plan; y si
        no hay plan, cae al valor por defecto `PUBLICATION_DAYS`.
        """
        if days is None:
            days = self.plan.duration_days if self.plan else PUBLICATION_DAYS
        self.status = self.Status.ACTIVE
        self.expires_at = timezone.now() + timedelta(days=days)
        self.is_featured = bool(self.plan and self.plan.includes_featured)
        self.save(update_fields=["status", "expires_at", "is_featured", "updated_at"])

    def extend(self, *, days: int):
        """Suma días de cortesía/extensión (admin).

        Si la publicación sigue viva, parte de su expiración actual; si está
        vencida o nunca activada, parte de ahora. Deja el anuncio activo.
        """
        base = self.expires_at if (self.is_live and self.expires_at) else timezone.now()
        self.status = self.Status.ACTIVE
        self.expires_at = base + timedelta(days=days)
        self.save(update_fields=["status", "expires_at", "updated_at"])


class PaymentReceipt(models.Model):
    """Comprobante de transferencia que la modelo sube para una publicación."""

    class Status(models.TextChoices):
        PENDING = "pending", "Pendiente de revisión"
        APPROVED = "approved", "Aprobado"
        REJECTED = "rejected", "Rechazado"

    publication = models.ForeignKey(
        Publication, on_delete=models.CASCADE, related_name="receipts"
    )
    image = models.ImageField(upload_to="receipts/", storage=_private_storage)
    plan_snapshot = models.JSONField(default=dict, blank=True, editable=False)
    amount = models.PositiveIntegerField("monto declarado (CLP)", null=True, blank=True)
    status = models.CharField(max_length=10, choices=Status.choices, default=Status.PENDING)
    reviewed_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="reviewed_receipts",
    )
    note = models.TextField(blank=True)
    created_at = models.DateTimeField(auto_now_add=True)
    reviewed_at = models.DateTimeField(null=True, blank=True)

    class Meta:
        ordering = ["-created_at"]

    def __str__(self) -> str:
        return f"Comprobante #{self.pk} ({self.status})"

    def save(self, *args, **kwargs):
        if self._state.adding and not self.plan_snapshot:
            self.plan_snapshot = snapshot_plan(self.publication.plan)
        super().save(*args, **kwargs)

    @transaction.atomic
    def approve(self, *, reviewer=None):
        """Aprueba el pago y activa la publicación asociada."""
        locked = type(self).objects.select_for_update().get(pk=self.pk)
        self.status = locked.status
        if self.status != self.Status.PENDING:
            return self.status == self.Status.APPROVED
        # Dos recibos distintos del mismo anuncio también deben serializarse.
        pub = Publication.objects.select_for_update(of=("self",)).select_related(
            "plan", "profile__user"
        ).get(pk=locked.publication_id)
        self.publication = pub
        self.plan_snapshot = locked.plan_snapshot or snapshot_plan(pub.plan)
        self.status = self.Status.APPROVED
        self.reviewed_by = reviewer
        self.reviewed_at = timezone.now()
        self.save(update_fields=["status", "reviewed_by", "reviewed_at"])
        days = self.plan_snapshot["duration_days"]
        pub.is_featured = self.plan_snapshot["includes_featured"]
        if pub.is_live:
            # Renovación por adelantado: suma días al vencimiento actual.
            pub.extend(days=days)
        else:
            pub.status = Publication.Status.ACTIVE
            pub.expires_at = timezone.now() + timedelta(days=days)
        pub.save(update_fields=["status", "expires_at", "is_featured", "updated_at"])
        self._notify_owner(
            title="✅ Pago aprobado",
            message=f"Tu anuncio '{pub.title}' está activo "
                    f"hasta el {pub.expires_at:%d-%m-%Y}.",
        )
        return True

    @transaction.atomic
    def reject(self, *, reviewer=None, note=""):
        self.status = type(self).objects.select_for_update().get(pk=self.pk).status
        if self.status != self.Status.PENDING:
            return self.status == self.Status.REJECTED
        self.status = self.Status.REJECTED
        self.reviewed_by = reviewer
        self.reviewed_at = timezone.now()
        if note:
            self.note = note
        self.save(update_fields=["status", "reviewed_by", "reviewed_at", "note"])
        # Sin otro comprobante en revisión, el anuncio vuelve a "falta el pago":
        # si quedara en pending_payment, el panel seguiría diciendo "en revisión".
        pub = Publication.objects.select_for_update().get(pk=self.publication_id)
        if (
            pub.status == Publication.Status.PENDING_PAYMENT
            and not pub.receipts.filter(status=self.Status.PENDING).exists()
        ):
            pub.status = Publication.Status.DRAFT
            pub.save(update_fields=["status", "updated_at"])
        self._notify_owner(
            title="Comprobante rechazado",
            message=note or f"Revisa el comprobante de '{self.publication.title}' y vuelve a subirlo.",
        )
        return True

    def _notify_owner(self, *, title: str, message: str):
        # Import perezoso para evitar ciclos a nivel de módulo.
        from apps.notifications.models import Notification, notify_user
        notify_user(
            self.publication.profile.user, kind=Notification.Kind.PAYMENT,
            title=title, message=message, link="/dashboard",
        )
