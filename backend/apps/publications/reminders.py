"""Avisos in-app antes de que la modelo deje de ser visible.

Los correos aún no funcionan, así que la campana del panel es el único canal:
sin estos avisos el anuncio (o el período gratis) vencía sin que ella lo notara.
Lo ejecuta el scheduler junto con `expire_publications` (cada 15 min). Cada
aviso se envía una sola vez por fecha de vencimiento.
"""

from datetime import timedelta

from django.db.models import Exists, OuterRef, Q
from django.utils import timezone

from apps.notifications.models import Notification, notify_user
from apps.profiles.models import ModelProfile, SiteConfig

from .models import Publication

PANEL_LINK = "/dashboard#panel-anuncios"


def _when(now, end) -> str:
    """'hoy a las 18:30', 'mañana a las 09:00' o 'el 24-12-2026' (hora de Chile)."""
    local_end = timezone.localtime(end)
    days = (local_end.date() - timezone.localtime(now).date()).days
    if days <= 0:
        return f"hoy a las {local_end:%H:%M}"
    if days == 1:
        return f"mañana a las {local_end:%H:%M}"
    return f"el {local_end:%d-%m-%Y}"


def _stage(left: timedelta) -> str | None:
    if left <= timedelta(days=1):
        return "1d"
    if left <= timedelta(days=3):
        return "3d"
    return None


def send_publication_reminders(now=None) -> int:
    now = now or timezone.now()
    # Si otra publicación viva de la misma modelo dura más, no deja de ser
    # visible (p. ej. mejoró a Destacado): no la alarmamos.
    longer = Publication.objects.filter(
        profile_id=OuterRef("profile_id"),
        status=Publication.Status.ACTIVE,
        expires_at__gt=OuterRef("expires_at"),
    )
    due = (
        Publication.objects.filter(
            status=Publication.Status.ACTIVE,
            expires_at__gt=now,
            expires_at__lte=now + timedelta(days=3),
        )
        .exclude(Exists(longer))
        .select_related("profile__user")
    )
    sent = 0
    for pub in due:
        left = pub.expires_at - now
        stage = _stage(left)
        field = f"expiry_reminder_{stage}_for"
        if getattr(pub, field) == pub.expires_at:
            continue
        notify_user(
            pub.profile.user,
            kind=Notification.Kind.PUBLICATION,
            title=f"Tu anuncio vence {_when(now, pub.expires_at)}",
            message=(
                "Para seguir visible, renueva desde tu panel: transfiere y sube el "
                "comprobante. Los días se suman a tu vencimiento, no pierdes nada."
            ),
            link=PANEL_LINK,
        )
        # El aviso de 1 día también cubre el de 3 (no mandar ambos tarde).
        pub.expiry_reminder_1d_for = pub.expires_at if stage == "1d" else pub.expiry_reminder_1d_for
        pub.expiry_reminder_3d_for = pub.expires_at
        pub.save(update_fields=["expiry_reminder_1d_for", "expiry_reminder_3d_for"])
        sent += 1
    return sent


def send_trial_reminders(now=None) -> int:
    now = now or timezone.now()
    trial = timedelta(days=SiteConfig.get().trial_days)
    # Período gratis que termina dentro de 3 días: verified_at + trial ∈ (now, now+3d].
    candidates = ModelProfile.objects.filter(
        verification_status=ModelProfile.VerificationStatus.VERIFIED,
        is_suspended=False,
        user__is_active=True,
        verified_at__gt=now - trial,
        verified_at__lte=now - trial + timedelta(days=3),
    ).select_related("user")
    sent = 0
    for profile in candidates:
        end = profile.verified_at + trial
        # Si un anuncio pagado o el bono de referidos la cubren después, no aplica.
        covered = profile.publications.filter(
            Q(status=Publication.Status.ACTIVE, expires_at__gt=end)
        ).exists() or (profile.referral_bonus_until and profile.referral_bonus_until > end)
        if covered:
            continue
        left = end - now
        stage = _stage(left)
        if getattr(profile, f"trial_reminder_{stage}_for") == end:
            continue
        notify_user(
            profile.user,
            kind=Notification.Kind.PUBLICATION,
            title=f"Tu período gratis termina {_when(now, end)}",
            message=(
                "Elige un plan en tu panel, transfiere y sube el comprobante para "
                "seguir apareciendo en el sitio sin interrupciones."
            ),
            link=PANEL_LINK,
        )
        if stage == "1d":
            profile.trial_reminder_1d_for = end
        profile.trial_reminder_3d_for = end
        profile.save(update_fields=["trial_reminder_1d_for", "trial_reminder_3d_for"])
        sent += 1
    return sent
