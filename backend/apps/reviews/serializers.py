from rest_framework import serializers

from apps.profiles.models import ModelProfile
from .models import Review


class ReviewSerializer(serializers.ModelSerializer):
    """Creación de reseña por un cliente. Nace 'pending' hasta moderación."""

    profile_slug = serializers.SlugField(write_only=True)
    client_username = serializers.CharField(source="client.username", read_only=True)

    class Meta:
        model = Review
        fields = [
            "id", "profile_slug", "client_username", "rating", "comment",
            "status", "created_at",
        ]
        read_only_fields = ["status", "created_at"]

    def validate_profile_slug(self, value):
        profile = ModelProfile.objects.publicly_visible().filter(slug=value).first()
        if profile is None:
            raise serializers.ValidationError("Perfil no encontrado o no verificado.")
        self._profile = profile
        return value

    def validate(self, attrs):
        # No exigimos email verificado: no hay flujo de verificación (email
        # diferido) y la reseña pasa igual por moderación admin antes de
        # publicarse, que es la protección real contra abuso/spam.
        client = self.context["request"].user
        if Review.objects.filter(profile=self._profile, client=client).exists():
            raise serializers.ValidationError("Ya dejaste una reseña en este perfil.")
        return attrs

    def create(self, validated_data):
        validated_data.pop("profile_slug", None)
        return Review.objects.create(
            profile=self._profile, client=self.context["request"].user, **validated_data
        )


class MyReviewSerializer(serializers.ModelSerializer):
    """Reseñas que dejó el usuario, con su estado de moderación."""

    profile_slug = serializers.CharField(source="profile.slug", read_only=True)
    stage_name = serializers.CharField(source="profile.stage_name", read_only=True)

    class Meta:
        model = Review
        fields = ["id", "profile_slug", "stage_name", "rating", "comment", "status", "created_at"]


def mask_username(username: str) -> str:
    """Enmascara el usuario del cliente en reseñas públicas (discreción).

    "camilo" → "ca***o"; nombres cortos conservan solo la primera letra.
    """
    name = (username or "").strip()
    if not name:
        return "Cliente"
    if len(name) <= 3:
        return f"{name[0]}***"
    return f"{name[:2]}***{name[-1]}"


class PublicReviewSerializer(serializers.ModelSerializer):
    # El usuario real nunca sale en la API pública: solo una versión enmascarada.
    client_username = serializers.SerializerMethodField()

    def get_client_username(self, obj):
        return mask_username(obj.client.username)

    class Meta:
        model = Review
        fields = ["id", "client_username", "rating", "comment", "reply", "created_at"]


class MyProfileReviewSerializer(serializers.ModelSerializer):
    """Reseñas que RECIBIÓ la modelo (para responder/reportar desde su panel)."""

    client_username = serializers.CharField(source="client.username", read_only=True)

    class Meta:
        model = Review
        fields = ["id", "client_username", "rating", "comment", "reply",
                  "is_flagged", "flag_reason", "created_at"]
