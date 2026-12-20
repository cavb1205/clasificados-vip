import re
from datetime import timedelta

from django.conf import settings
from django.urls import reverse
from rest_framework import serializers

from .models import City, ModelProfile, Region, Service, SiteConfig


def _normalize_whatsapp(raw: str) -> str:
    """Limpia el WhatsApp dejando solo dígitos (formato wa.me)."""
    return re.sub(r"\D", "", raw or "")


def _normalize_telegram(raw: str) -> str:
    """Normaliza Telegram a 'usuario' (sin @ ni dominio)."""
    if not raw:
        return ""
    s = raw.strip()
    s = re.sub(r"^https?://(www\.)?t\.me/", "", s, flags=re.I)
    return s.lstrip("@")


class RegionSerializer(serializers.ModelSerializer):
    class Meta:
        model = Region
        fields = ["id", "name", "slug", "order"]


class CitySerializer(serializers.ModelSerializer):
    region = RegionSerializer(read_only=True)
    profile_count = serializers.SerializerMethodField()

    class Meta:
        model = City
        fields = ["id", "name", "slug", "region", "profile_count"]

    def get_profile_count(self, obj):
        counts = self.context.get("profile_counts")
        return counts.get(obj.id, 0) if counts is not None else None


class ServiceSerializer(serializers.ModelSerializer):
    class Meta:
        model = Service
        fields = ["id", "name", "slug", "category"]


class ModelProfileSerializer(serializers.ModelSerializer):
    """Serializer de escritura/lectura para la dueña del perfil."""

    city = CitySerializer(read_only=True)
    city_id = serializers.PrimaryKeyRelatedField(
        queryset=City.objects.all(), source="city", write_only=True, required=False
    )
    services = ServiceSerializer(many=True, read_only=True)
    service_ids = serializers.PrimaryKeyRelatedField(
        queryset=Service.objects.all(),
        source="services",
        many=True,
        write_only=True,
        required=False,
    )

    trial_ends_at = serializers.SerializerMethodField()
    visibility = serializers.SerializerMethodField()
    pending_verification = serializers.SerializerMethodField()
    latest_verification = serializers.SerializerMethodField()
    avatar = serializers.SerializerMethodField()
    referrals_count = serializers.SerializerMethodField()
    referral_bonus_days = serializers.SerializerMethodField()
    # Código de quien la invitó (solo se aplica al crear el perfil).
    referred_by_code = serializers.CharField(write_only=True, required=False, allow_blank=True)

    class Meta:
        model = ModelProfile
        fields = [
            "id", "stage_name", "slug", "gender", "description", "age",
            "services", "service_ids", "base_rate", "avatar",
            "city", "city_id",
            "whatsapp", "telegram",
            "verification_status", "verified_at", "trial_ends_at", "visibility",
            "pending_verification", "latest_verification",
            "available_until", "is_paused", "paused_at",
            "referral_code", "referrals_count", "referral_bonus_days", "referred_by_code",
            "created_at", "updated_at",
        ]
        read_only_fields = [
            "is_paused", "paused_at",
            "slug", "verification_status", "verified_at", "trial_ends_at",
            "pending_verification", "latest_verification",
            "available_until", "referral_code",
            "created_at", "updated_at",
        ]

    def get_referrals_count(self, obj) -> int:
        return obj.referrals.filter(referral_rewarded=True).count()

    def get_referral_bonus_days(self, obj) -> int:
        return SiteConfig.get().referral_bonus_days

    def create(self, validated_data):
        code = (validated_data.pop("referred_by_code", "") or "").strip()
        profile = super().create(validated_data)
        if code:
            ref = ModelProfile.objects.filter(referral_code=code).first()
            if ref and ref.pk != profile.pk:
                profile.referred_by = ref
                profile.save(update_fields=["referred_by"])
        return profile

    def update(self, instance, validated_data):
        # El referido solo se fija al crear; en update se ignora.
        validated_data.pop("referred_by_code", None)
        return super().update(instance, validated_data)

    def get_pending_verification(self, obj) -> bool:
        """True si el usuario subió KYC y está esperando revisión del admin."""
        from apps.verification.models import VerificationRequest
        return VerificationRequest.objects.filter(
            user=obj.user, status=VerificationRequest.Status.PENDING
        ).exists()

    def get_latest_verification(self, obj):
        """Resumen de la última verificación enviada (no expone los archivos)."""
        from apps.verification.models import VerificationRequest
        vr = (
            VerificationRequest.objects.filter(user=obj.user)
            .order_by("-created_at")
            .first()
        )
        if vr is None:
            return None
        return {
            "id": vr.id,
            "status": vr.status,
            "has_id_document": bool(vr.id_document),
            "has_selfie": bool(vr.selfie),
            "has_consent_video": bool(vr.consent_video),
            "created_at": vr.created_at,
            "reviewed_at": vr.reviewed_at,
            "rejection_reason": vr.rejection_reason,
        }

    def get_avatar(self, obj):
        if not obj.avatar:
            return None
        request = self.context.get("request")
        url = reverse("api:profiles:my-profile-avatar-file")
        return request.build_absolute_uri(url) if request else url

    def get_visibility(self, obj) -> dict:
        """¿Aparece hoy en el sitio, hasta cuándo y por qué?

        `visible` sale de la MISMA consulta que usa el portal público
        (`publicly_visible`), para que el panel nunca contradiga al sitio.
        `until` es la fecha más lejana entre período gratis, bono de referidos
        y anuncios activos; `reason` dice cuál de ellas la sostiene.
        """
        from django.utils import timezone

        from apps.publications.models import Publication

        if obj.is_suspended:
            return {"visible": False, "reason": "suspended", "until": None,
                    "suspension_reason": obj.suspension_reason}
        if obj.verification_status != ModelProfile.VerificationStatus.VERIFIED:
            return {"visible": False, "reason": "unverified", "until": None}
        if obj.is_paused:
            # Hasta cuándo seguiría visible si reactiva (los días corren igual).
            active = ModelProfile.objects.active_on_platform().filter(pk=obj.pk).exists()
            return {"visible": False, "reason": "paused", "until": None, "active": active}
        visible = ModelProfile.objects.publicly_visible().filter(pk=obj.pk).exists()
        now = timezone.now()
        candidates = []
        trial_end = self.get_trial_ends_at(obj)
        if trial_end and trial_end > now:
            candidates.append((trial_end, "trial"))
        if obj.referral_bonus_until and obj.referral_bonus_until > now:
            candidates.append((obj.referral_bonus_until, "referral"))
        last_pub = (
            Publication.objects.filter(
                profile=obj, status=Publication.Status.ACTIVE, expires_at__gt=now
            )
            .order_by("-expires_at")
            .values_list("expires_at", flat=True)
            .first()
        )
        if last_pub:
            candidates.append((last_pub, "publication"))
        if not visible or not candidates:
            return {"visible": False, "reason": "none", "until": None}
        until, reason = max(candidates, key=lambda c: c[0])
        return {"visible": True, "reason": reason, "until": until}

    def get_trial_ends_at(self, obj):
        if not obj.verified_at:
            return None
        return obj.verified_at + timedelta(days=SiteConfig.get().trial_days)

    def validate_age(self, value):
        if value < 18:
            raise serializers.ValidationError("La edad debe ser 18 o más.")
        return value

    def validate_whatsapp(self, value):
        digits = _normalize_whatsapp(value)
        if digits and not (8 <= len(digits) <= 15):
            raise serializers.ValidationError(
                "WhatsApp inválido: deben ser entre 8 y 15 dígitos."
            )
        return digits

    def validate_telegram(self, value):
        normalized = _normalize_telegram(value)
        if normalized and not re.match(r"^[A-Za-z0-9_]{3,40}$", normalized):
            raise serializers.ValidationError(
                "Telegram inválido: solo letras, números o guión bajo (3-40)."
            )
        return normalized


class PublicProfileSerializer(serializers.ModelSerializer):
    """Vista pública (solo perfiles verificados). No expone datos del usuario."""

    city = CitySerializer(read_only=True)
    services = ServiceSerializer(many=True, read_only=True)
    avatar = serializers.SerializerMethodField()
    photos = serializers.SerializerMethodField()
    videos = serializers.SerializerMethodField()
    cover_photo = serializers.SerializerMethodField()
    # Anotados por la vista (annotate_public_profiles); ausentes en otros contextos.
    is_featured = serializers.BooleanField(read_only=True, default=False)
    rating_average = serializers.FloatField(read_only=True, allow_null=True)
    rating_count = serializers.IntegerField(read_only=True, default=0)

    is_available_now = serializers.BooleanField(read_only=True)
    available_until = serializers.DateTimeField(read_only=True)
    has_contact = serializers.SerializerMethodField()

    class Meta:
        model = ModelProfile
        fields = [
            "stage_name", "slug", "gender", "description", "age", "services",
            "base_rate", "city", "avatar", "photos", "videos", "cover_photo",
            "is_featured", "rating_average", "rating_count", "photo_authenticity",
            "has_contact",
            "is_available_now", "available_until",
        ]

    def _abs(self, url: str) -> str:
        request = self.context.get("request")
        return request.build_absolute_uri(url) if request else url

    def get_has_contact(self, obj):
        return bool(obj.whatsapp or obj.telegram)

    def _visible_media(self, obj):
        # Las vistas públicas hacen prefetch_related("media"); filtrar el
        # RelatedManager con .filter() ignoraba esa caché y disparaba queries
        # adicionales por perfil. Filtramos la lista ya prefetched en memoria.
        cached = getattr(obj, "_public_visible_media", None)
        if cached is None:
            cached = [media for media in obj.media.all() if not media.is_hidden]
            obj._public_visible_media = cached
        return cached

    def _photo_media(self, obj):
        return [media for media in self._visible_media(obj) if media.media_type == "photo"]

    def _video_media(self, obj):
        return [media for media in self._visible_media(obj) if media.media_type == "video"]

    def get_avatar(self, obj):
        if not obj.avatar:
            return None
        return self._abs(reverse("api:profiles:public-avatar-file", args=[obj.slug]))

    def get_photos(self, obj):
        # Se muestran solo hasta el cupo del plan (las primeras según su orden).
        # Las extra no se borran: reaparecen si vuelve a un plan con más cupo.
        max_photos, _ = self._media_limits(obj)
        return [
            self._abs(reverse("api:media_content:public-file", args=[m.pk]))
            for m in self._photo_media(obj)[:max_photos]
        ]

    def get_videos(self, obj):
        # Videos del muro no ocultos por moderación, hasta el cupo del plan.
        _, max_videos = self._media_limits(obj)
        return [
            self._abs(reverse("api:media_content:public-file", args=[m.pk]))
            for m in self._video_media(obj)[:max_videos]
        ]

    @staticmethod
    def _media_limits(obj):
        # La consulta pública ya aporta is_featured vía annotate_public_profiles.
        # Reutilizarlo evita un EXISTS adicional por cada perfil serializado.
        if "is_featured" in obj.__dict__:
            if obj.is_featured:
                return settings.MAX_PHOTOS_FEATURED, settings.MAX_VIDEOS_FEATURED
            return settings.MAX_PHOTOS_PER_PROFILE, settings.MAX_VIDEOS_PER_PROFILE
        from apps.media_content.models import profile_media_limits
        return profile_media_limits(obj)

    def get_cover_photo(self, obj):
        # La portada (tarjetas, og:image) prioriza el avatar; si no hay, la 1ª del muro.
        if obj.avatar:
            return self._abs(reverse("api:profiles:public-avatar-file", args=[obj.slug]))
        photos = self._photo_media(obj)
        first = photos[0] if photos else None
        return (
            self._abs(reverse("api:media_content:public-file", args=[first.pk]))
            if first else None
        )
