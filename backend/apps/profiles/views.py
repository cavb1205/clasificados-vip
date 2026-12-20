import logging
import mimetypes
from datetime import timedelta

from django.db import transaction
from django.http import FileResponse, Http404
from django.db.models import Avg, Count, Exists, F, OuterRef, Q
from django.shortcuts import get_object_or_404
from django.urls import reverse
from django.utils import timezone
from rest_framework import generics, permissions, status, viewsets
from rest_framework.decorators import action
from rest_framework.exceptions import PermissionDenied, ValidationError
from rest_framework.pagination import PageNumberPagination
from rest_framework.response import Response
from rest_framework.throttling import ScopedRateThrottle
from rest_framework.views import APIView

from apps.audit.models import log_action
from apps.publications.models import Publication
from apps.reviews.models import Review
from core.file_cleanup import delete_storage_file_after_commit
from core.thumbnails import public_image_response
from core.pagination import AdminPagination
from core.permissions import IsModel, IsModerator
from core.request_validation import request_text
from .models import City, Favorite, ModelProfile, ProfileEvent, ProfileReport, Region, Service
from .serializers import (
    CitySerializer,
    ModelProfileSerializer,
    PublicProfileSerializer,
    RegionSerializer,
    ServiceSerializer,
)

logger = logging.getLogger(__name__)


class PublicProfilePagination(PageNumberPagination):
    page_size = 12
    page_size_query_param = "page_size"
    max_page_size = 48


def annotate_public_profiles(qs):
    """Anota rating agregado y flag de destacada (publicación activa con is_featured).

    Reutilizado por el listado y el detalle público para que el cliente reciba
    los mismos campos sin repetir lógica.
    """
    featured_pub = Publication.objects.filter(
        profile=OuterRef("pk"),
        status=Publication.Status.ACTIVE,
        is_featured=True,
        expires_at__gt=timezone.now(),
    )
    return qs.annotate(
        is_featured=Exists(featured_pub),
        rating_average=Avg("reviews__rating", filter=Q(reviews__status=Review.Status.APPROVED)),
        rating_count=Count("reviews", filter=Q(reviews__status=Review.Status.APPROVED)),
    )


def _visible_profile_subquery(city_field_outer, gender=None):
    """Subquery Exists() de perfiles visibles para anclar a city/region.

    Usa la regla de visibilidad pública centralizada en
    `ModelProfile.objects.publicly_visible()`. Opcionalmente restringe por género.
    """
    profiles = ModelProfile.objects.filter(city_field_outer).publicly_visible()
    if gender:
        profiles = profiles.filter(gender=gender)
    return Exists(profiles)


class RegionListView(generics.ListAPIView):
    serializer_class = RegionSerializer
    permission_classes = [permissions.AllowAny]
    pagination_class = None

    def get_queryset(self):
        qs = Region.objects.all()
        # ?has_profiles=true → solo regiones que tienen al menos una comuna
        # con perfiles visibles. ?gender= restringe por categoría.
        if self.request.query_params.get("has_profiles") == "true":
            gender = self.request.query_params.get("gender")
            qs = qs.annotate(
                _has=_visible_profile_subquery(Q(city__region=OuterRef("pk")), gender=gender)
            ).filter(_has=True)
        return qs


class ServiceListView(generics.ListAPIView):
    queryset = Service.objects.all()
    serializer_class = ServiceSerializer
    permission_classes = [permissions.AllowAny]
    pagination_class = None


class CityListView(generics.ListAPIView):
    serializer_class = CitySerializer
    permission_classes = [permissions.AllowAny]

    def get_queryset(self):
        qs = City.objects.select_related("region")
        region_slug = self.request.query_params.get("region")
        if region_slug:
            qs = qs.filter(region__slug=region_slug)
        # ?has_profiles=true → solo comunas con al menos un perfil visible.
        # ?gender= restringe por categoría.
        if self.request.query_params.get("has_profiles") == "true":
            gender = self.request.query_params.get("gender")
            qs = qs.annotate(
                _has=_visible_profile_subquery(Q(city=OuterRef("pk")), gender=gender)
            ).filter(_has=True)
        return qs

    def get_serializer_context(self):
        ctx = super().get_serializer_context()
        if self.request.query_params.get("has_profiles") == "true":
            counts = {
                row["city"]: row["n"]
                for row in (
                    ModelProfile.objects.publicly_visible()
                    .values("city").annotate(n=Count("id", distinct=True))
                )
            }
            ctx["profile_counts"] = counts
        return ctx


class MyProfileViewSet(viewsets.ModelViewSet):
    """La modelo gestiona su único perfil (incl. actualizar ciudad en tiempo real)."""

    serializer_class = ModelProfileSerializer
    permission_classes = [permissions.IsAuthenticated, IsModel]

    def get_queryset(self):
        return ModelProfile.objects.filter(user=self.request.user)

    def perform_create(self, serializer):
        if ModelProfile.objects.filter(user=self.request.user).exists():
            raise ValidationError("Ya tienes un perfil. Edítalo en lugar de crear otro.")
        serializer.save(user=self.request.user)

    def perform_update(self, serializer):
        if serializer.instance.user != self.request.user:
            raise PermissionDenied()
        serializer.save()

    @action(detail=False, methods=["post"], url_path="availability")
    def availability(self, request):
        """Activa o cancela 'Disponible ahora' para el perfil propio.

        Body: {"minutes": 60} o {"cancel": true}
        """
        profile = ModelProfile.objects.filter(user=request.user).first()
        if not profile:
            return Response(
                {"detail": "Primero crea tu perfil."},
                status=status.HTTP_400_BAD_REQUEST,
            )
        if request.data.get("cancel"):
            profile.available_until = None
        elif profile.is_paused:
            return Response(
                {"detail": "Tu perfil está en pausa. Reactívalo para marcarte disponible."},
                status=status.HTTP_409_CONFLICT,
            )
        else:
            try:
                minutes = int(request.data.get("minutes", 0))
            except (TypeError, ValueError):
                minutes = 0
            if not (15 <= minutes <= 24 * 60):
                return Response(
                    {"detail": "Duración inválida (15 min – 24 h)."},
                    status=status.HTTP_400_BAD_REQUEST,
                )
            from datetime import timedelta
            profile.available_until = timezone.now() + timedelta(minutes=minutes)
        profile.save(update_fields=["available_until"])
        return Response({
            "available_until": profile.available_until,
            "is_available_now": profile.is_available_now,
        })

    @action(detail=False, methods=["post"], url_path="pause")
    def pause(self, request):
        """Pausa o reactiva el perfil propio. Body: {"paused": true|false}

        Solo oculta el perfil del público. Los días del plan y del período
        gratis siguen corriendo (ver ModelProfile.is_paused). No afecta una
        suspensión del admin: reactivar no la levanta.
        """
        profile = ModelProfile.objects.filter(user=request.user).first()
        if not profile:
            return Response({"detail": "Primero crea tu perfil."}, status=status.HTTP_400_BAD_REQUEST)
        paused = request.data.get("paused")
        if not isinstance(paused, bool):
            return Response({"detail": "Indica paused: true o false."}, status=status.HTTP_400_BAD_REQUEST)
        if paused != profile.is_paused:
            profile.is_paused = paused
            profile.paused_at = timezone.now() if paused else None
            fields = ["is_paused", "paused_at"]
            if paused:
                # Sin "Disponible ahora" mientras está oculta.
                profile.available_until = None
                fields.append("available_until")
            profile.save(update_fields=fields)
        return Response({"is_paused": profile.is_paused, "paused_at": profile.paused_at})

    @action(detail=False, methods=["post", "delete"], url_path="avatar")
    def avatar(self, request):
        """Sube (POST, multipart 'upload') o quita (DELETE) la foto de perfil.

        La imagen pasa por el pipeline de privacidad (EXIF/GPS + marca + JPEG).
        """
        from core.image_processing import process_image
        from core.upload_validation import UploadValidationError, validate_image_upload

        profile = ModelProfile.objects.filter(user=request.user).first()
        if not profile:
            return Response({"detail": "Primero crea tu perfil."}, status=400)

        if request.method == "DELETE":
            with transaction.atomic():
                profile = ModelProfile.objects.select_for_update().filter(
                    user=request.user
                ).first()
                if profile is None:
                    return Response({"detail": "Primero crea tu perfil."}, status=400)
                old_name = profile.avatar.name if profile.avatar else ""
                old_storage = profile.avatar.storage if profile.avatar else None
                profile.avatar = None
                profile.save(update_fields=["avatar"])
                if old_name:
                    delete_storage_file_after_commit(
                        old_storage, old_name, "avatar", logger
                    )
            return Response({"avatar": None})

        upload = request.FILES.get("upload") or request.FILES.get("avatar")
        if not upload:
            return Response({"detail": "Falta el archivo."}, status=400)
        try:
            validate_image_upload(upload)
            processed = process_image(upload.read(), filename_stem="avatar")
        except UploadValidationError as exc:
            return Response({"upload": str(exc)}, status=status.HTTP_400_BAD_REQUEST)
        new_name = ""
        storage = profile.avatar.storage
        try:
            with transaction.atomic():
                profile = ModelProfile.objects.select_for_update().filter(
                    user=request.user
                ).first()
                if profile is None:
                    return Response({"detail": "Primero crea tu perfil."}, status=400)
                old_name = profile.avatar.name if profile.avatar else ""
                old_storage = profile.avatar.storage if profile.avatar else None
                profile.avatar.save(processed.name, processed, save=False)
                new_name = profile.avatar.name
                profile.save(update_fields=["avatar"])
                if old_name and old_name != new_name:
                    delete_storage_file_after_commit(
                        old_storage, old_name, "avatar", logger
                    )
        except Exception:
            if new_name:
                try:
                    storage.delete(new_name)
                except Exception:
                    logger.exception("No se pudo limpiar un avatar parcial")
            raise
        url = reverse("api:profiles:my-profile-avatar-file")
        return Response({"avatar": request.build_absolute_uri(url)})


def _private_file_response(file_field):
    if not file_field:
        raise Http404
    try:
        stream = file_field.open("rb")
    except (FileNotFoundError, OSError):
        raise Http404
    content_type = mimetypes.guess_type(file_field.name)[0] or "application/octet-stream"
    response = FileResponse(stream, content_type=content_type)
    response["Content-Disposition"] = "inline"
    response["Cache-Control"] = "private, no-store, max-age=0"
    response["X-Content-Type-Options"] = "nosniff"
    response["X-Robots-Tag"] = "noindex, nofollow, noarchive"
    return response


class MyProfileAvatarFileView(APIView):
    """Sirve el avatar propio aunque el perfil todavía no sea público."""

    permission_classes = [permissions.IsAuthenticated, IsModel]

    def get(self, request):
        profile = get_object_or_404(ModelProfile, user=request.user)
        return _private_file_response(profile.avatar)


class PublicProfileAvatarFileView(APIView):
    """Sirve el avatar solo mientras el perfil sea públicamente visible."""

    permission_classes = [permissions.AllowAny]
    authentication_classes = []

    def get(self, request, slug):
        profile = get_object_or_404(
            ModelProfile.objects.publicly_visible().distinct(), slug=slug
        )
        return public_image_response(profile.avatar, request)


class AdminProfileAvatarFileView(generics.GenericAPIView):
    permission_classes = [IsModerator]
    queryset = ModelProfile.objects.all()

    def get(self, request, pk):
        profile = self.get_object()
        return _private_file_response(profile.avatar)


class PublicProfileListView(generics.ListAPIView):
    """Listado público por región/comuna, con filtros y paginación.

    Filtros (query params, todos opcionales):
      service=<slug>          servicio M2M (puede repetirse)
      min_age, max_age        rango de edad
      min_rate, max_rate      rango de tarifa base (CLP)
      order                   recent | rate_asc | rate_desc (default: destacadas)
    """

    serializer_class = PublicProfileSerializer
    permission_classes = [permissions.AllowAny]
    pagination_class = PublicProfilePagination

    def get_queryset(self):
        params = self.request.query_params
        # Visibilidad: verificada Y (en trial gratuito O con publicación activa).
        qs = annotate_public_profiles(
            ModelProfile.objects.publicly_visible()
            .distinct()
            .select_related("city", "city__region")
            .prefetch_related("services", "media")
        )

        region = self.kwargs.get("region") or params.get("region")
        city = self.kwargs.get("city") or params.get("city")
        gender = params.get("gender")
        if region:
            qs = qs.filter(city__region__slug=region)
        if city:
            qs = qs.filter(city__slug=city)
        if gender in (
            ModelProfile.Gender.FEMALE,
            ModelProfile.Gender.TRANS,
            ModelProfile.Gender.MALE,
        ):
            qs = qs.filter(gender=gender)

        # Solo perfiles "Disponibles ahora" (available_until en el futuro).
        if params.get("available_now") == "true":
            qs = qs.filter(available_until__gt=timezone.now())

        # Búsqueda libre: entiende comunas, categoría, servicios y nombre
        # (ver apps/profiles/search.py). El plan se devuelve en la respuesta.
        q = (params.get("q") or "").strip()[:120]
        self.search_plan = None
        if q:
            from .search import apply_search

            qs, self.search_plan = apply_search(qs, q)

        # Filtros adicionales por etiquetas (servicios, extras, características).
        # Acepta tanto el alias histórico `service=` como el nuevo `tag=`.
        tags = params.getlist("tag") + params.getlist("service")
        if tags:
            # Si llegan varias etiquetas, requerir TODAS (AND).
            for slug in set(tags):
                qs = qs.filter(services__slug=slug)
            qs = qs.distinct()

        for key, lookup in (("min_age", "age__gte"), ("max_age", "age__lte"),
                            ("min_rate", "base_rate__gte"), ("max_rate", "base_rate__lte")):
            value = params.get(key)
            if value and value.isascii() and value.isdigit() and len(value) <= 10 and int(value) <= 2_147_483_647:
                qs = qs.filter(**{lookup: int(value)})

        # Orden elegido por el usuario. Por defecto: destacadas primero (mejor
        # rating dentro de cada grupo, luego más reciente). Valores
        # desconocidos caen al orden por defecto.
        order = params.get("order")
        if order == "recent":
            return qs.order_by("-created_at")
        if order == "rate_asc":
            return qs.order_by(F("base_rate").asc(nulls_last=True), "-is_featured", "-created_at")
        if order == "rate_desc":
            return qs.order_by(F("base_rate").desc(nulls_last=True), "-is_featured", "-created_at")
        # nulls_last: en Postgres, DESC pone primero los NULL (perfiles sin
        # reseñas antes que los mejor valorados).
        return qs.order_by("-is_featured", F("rating_average").desc(nulls_last=True), "-created_at")


    def list(self, request, *args, **kwargs):
        response = super().list(request, *args, **kwargs)
        plan = getattr(self, "search_plan", None)
        if plan is not None and isinstance(response.data, dict):
            response.data["search"] = plan.describe()
        return response


class ProfileSlugsView(APIView):
    """Slugs de los perfiles públicamente visibles, para el sitemap (liviano)."""

    permission_classes = [permissions.AllowAny]

    def get(self, request):
        rows = (
            ModelProfile.objects.publicly_visible()
            .distinct()
            .values("slug", "updated_at")
        )
        return Response([
            {"slug": r["slug"], "updated_at": r["updated_at"].isoformat()}
            for r in rows
        ])


class PublicProfileDetailView(generics.RetrieveAPIView):
    serializer_class = PublicProfileSerializer
    permission_classes = [permissions.AllowAny]
    lookup_field = "slug"

    def get_queryset(self):
        return annotate_public_profiles(
            ModelProfile.objects.publicly_visible()
            .distinct()
            .select_related("city", "city__region")
            .prefetch_related("services", "media")
        )


class PublicProfileContactView(APIView):
    """Revela canales de contacto solo después de una acción explícita."""

    permission_classes = [permissions.AllowAny]
    throttle_classes = [ScopedRateThrottle]
    throttle_scope = "contact_reveal"

    def post(self, request, slug):
        profile = get_object_or_404(ModelProfile.objects.publicly_visible(), slug=slug)
        response = Response({"whatsapp": profile.whatsapp, "telegram": profile.telegram})
        response["Cache-Control"] = "private, no-store, max-age=0"
        response["X-Robots-Tag"] = "noindex, nofollow, noarchive"
        return response


class LogProfileEventView(APIView):
    """POST público anónimo: registra una visita o click de contacto.

    Un throttle específico por IP limita el spam. Para protección más fuerte,
    en producción habría que sumar BotID/captcha + dedup por sesión
    desde el lado servidor; por ahora la dedup se hace en el cliente vía
    sessionStorage (`viewed_<slug>`).
    """

    permission_classes = [permissions.AllowAny]
    throttle_classes = [ScopedRateThrottle]
    throttle_scope = "profile_event"

    def post(self, request, slug):
        kind = request.data.get("kind")
        if kind not in (ProfileEvent.Kind.VIEW, ProfileEvent.Kind.CONTACT):
            return Response({"detail": "kind inválido."}, status=status.HTTP_400_BAD_REQUEST)
        profile = ModelProfile.objects.publicly_visible().filter(slug=slug).first()
        if not profile:
            return Response(status=status.HTTP_404_NOT_FOUND)
        ProfileEvent.objects.create(profile=profile, kind=kind)
        return Response(status=status.HTTP_201_CREATED)


def _count_since(qs, since):
    return qs.filter(created_at__gte=since).count()


class MyProfileStatsView(APIView):
    """Métricas del perfil propio: contadores 7d/30d para visitas y contactos."""

    permission_classes = [permissions.IsAuthenticated, IsModel]

    def get(self, request):
        profile = ModelProfile.objects.filter(user=request.user).first()
        if not profile:
            return Response({"detail": "Primero crea tu perfil."}, status=400)
        now = timezone.now()
        last7, last30 = now - timedelta(days=7), now - timedelta(days=30)
        events = profile.events.all()
        views = events.filter(kind=ProfileEvent.Kind.VIEW)
        contacts = events.filter(kind=ProfileEvent.Kind.CONTACT)
        return Response({
            "views_total": views.count(),
            "views_30d": _count_since(views, last30),
            "views_7d": _count_since(views, last7),
            "contacts_total": contacts.count(),
            "contacts_30d": _count_since(contacts, last30),
            "contacts_7d": _count_since(contacts, last7),
        })


# ─── Admin: gestión de modelos y publicaciones ──────────────────────────────
from rest_framework import serializers as drf_serializers  # noqa: E402


class AdminModelProfileSerializer(drf_serializers.ModelSerializer):
    user_id = drf_serializers.IntegerField(source="user.id", read_only=True)
    email = drf_serializers.CharField(source="user.email", read_only=True)
    username = drf_serializers.CharField(source="user.username", read_only=True)
    city_name = drf_serializers.CharField(source="city.name", read_only=True, default=None)
    active_publication_count = drf_serializers.SerializerMethodField()
    photos = drf_serializers.SerializerMethodField()

    class Meta:
        model = ModelProfile
        fields = [
            "id", "user_id", "stage_name", "slug", "gender", "age", "email", "username",
            "city_name", "verification_status", "is_suspended",
            "suspension_reason", "is_paused", "photo_authenticity", "photos", "created_at",
            "active_publication_count",
        ]

    def get_photos(self, obj):
        request = self.context.get("request")
        urls = []
        for m in obj.media.all():
            if m.media_type == "photo" and not m.is_hidden:
                u = reverse("api:media_content:admin-file", args=[m.pk])
                urls.append(request.build_absolute_uri(u) if request else u)
                if len(urls) >= 6:
                    break
        return urls

    def get_active_publication_count(self, obj):
        from apps.publications.models import Publication
        return Publication.objects.filter(
            profile=obj,
            status=Publication.Status.ACTIVE,
            expires_at__gt=timezone.now(),
        ).count()


class AdminModelProfileListView(generics.ListAPIView):
    """Lectura del listado de modelos (admin y moderador)."""

    from core.permissions import IsModerator as _IsModerator  # noqa: N806
    serializer_class = AdminModelProfileSerializer
    permission_classes = [_IsModerator]
    pagination_class = AdminPagination

    def get_queryset(self):
        qs = ModelProfile.objects.select_related("user", "city").prefetch_related("media")
        q = (self.request.query_params.get("q") or "").strip()
        status_filter = self.request.query_params.get("status")
        if q:
            qs = qs.filter(
                Q(stage_name__icontains=q)
                | Q(slug__icontains=q)
                | Q(user__email__icontains=q)
                | Q(user__username__icontains=q)
                | Q(city__name__icontains=q)
            )
        if status_filter == "pending":
            qs = qs.filter(verification_status=ModelProfile.VerificationStatus.PENDING)
        elif status_filter == "verified":
            qs = qs.filter(verification_status=ModelProfile.VerificationStatus.VERIFIED)
        elif status_filter == "rejected":
            qs = qs.filter(verification_status=ModelProfile.VerificationStatus.REJECTED)
        elif status_filter == "suspended":
            qs = qs.filter(is_suspended=True)
        elif status_filter == "photo_pending":
            qs = qs.filter(
                verification_status=ModelProfile.VerificationStatus.VERIFIED,
                photo_authenticity=ModelProfile.PhotoAuthenticity.PENDING,
                media__media_type="photo",
            ).distinct()
        return qs


class AdminModelProfileActionView(generics.GenericAPIView):
    # Suspender/reactivar lo puede hacer admin o moderador.
    permission_classes = [IsModerator]
    queryset = ModelProfile.objects.all()

    def post(self, request, pk):
        profile = self.get_object()
        action = request_text(request.data, "action", max_length=30).lower()
        if action == "suspend":
            profile.is_suspended = True
            profile.suspension_reason = request_text(request.data, "reason", max_length=200)
            profile.save(update_fields=["is_suspended", "suspension_reason"])
        elif action == "unsuspend":
            profile.is_suspended = False
            profile.suspension_reason = ""
            profile.save(update_fields=["is_suspended", "suspension_reason"])
        elif action == "set_authenticity":
            value = request_text(request.data, "value", max_length=30).lower()
            if value not in dict(ModelProfile.PhotoAuthenticity.choices):
                return Response({"detail": "Nivel inválido."}, status=400)
            profile.photo_authenticity = value
            profile.save(update_fields=["photo_authenticity"])
            log_action(request.user, "model.set_authenticity",
                       target=f"{profile.stage_name} (#{profile.id})", note=value)
            return Response(AdminModelProfileSerializer(profile).data)
        else:
            return Response({"detail": "action debe ser suspend|unsuspend|set_authenticity"}, status=400)
        log_action(request.user, f"model.{action}",
                   target=f"{profile.stage_name} (#{profile.id})", note=request.data.get("reason") or "")
        return Response(AdminModelProfileSerializer(profile).data)


class AdminProfileDetailView(APIView):
    """Ficha unificada de una modelo para moderación (admin y moderador):
    publicaciones, pagos, reportes y acciones recientes en un solo lugar."""

    permission_classes = [IsModerator]

    def get(self, request, pk):
        profile = ModelProfile.objects.select_related("user", "city").filter(pk=pk).first()
        if not profile:
            return Response({"detail": "No encontrado."}, status=404)
        from apps.audit.models import AdminActionLog
        from apps.publications.models import PaymentReceipt

        def _abs(url):
            return request.build_absolute_uri(url) if request else url

        media = [
            {
                "id": m.id, "media_type": m.media_type,
                "url": _abs(reverse("api:media_content:admin-file", args=[m.pk]))
                if m.file else None,
                "is_hidden": m.is_hidden,
            }
            for m in profile.media.all()
        ]
        publications = [
            {
                "id": p.id, "title": p.title, "status": p.status,
                "is_featured": p.is_featured, "is_live": p.is_live,
                "expires_at": p.expires_at,
                "plan_name": p.plan.name if p.plan else None,
            }
            for p in profile.publications.select_related("plan").all()
        ]
        receipts = [
            {
                "id": r.id, "amount": r.amount, "status": r.status,
                "publication_title": r.publication.title,
                "plan_name": r.publication.plan.name if r.publication.plan_id else None,
                "plan_price": r.publication.plan.price if r.publication.plan_id else None,
                "created_at": r.created_at, "reviewed_at": r.reviewed_at,
                "note": r.note,
                "image_url": _abs(reverse(
                    "api:publications:admin-payment-image", args=[r.pk]
                )) if request.user.is_staff and r.image else None,
            }
            for r in (
                PaymentReceipt.objects.filter(publication__profile=profile)
                .select_related("publication", "publication__plan")
                .order_by("-created_at")[:15]
            )
        ]
        reports = [
            {
                "id": rp.id, "reason": rp.reason,
                "reporter_email": getattr(rp.reporter, "email", None),
                "created_at": rp.created_at,
            }
            for rp in profile.reports.select_related("reporter").order_by("-created_at")[:15]
        ]
        actions = [
            {
                "action": a.action, "actor_email": getattr(a.actor, "email", None),
                "note": a.note, "created_at": a.created_at,
            }
            for a in (
                AdminActionLog.objects.filter(
                    Q(target__icontains=profile.user.email)
                    | Q(target__icontains=profile.stage_name)
                ).select_related("actor").order_by("-created_at")[:15]
            )
        ]
        return Response({
            "profile": AdminModelProfileSerializer(profile).data,
            "media": media,
            "publications": publications,
            "receipts": receipts,
            "reports": reports,
            "recent_actions": actions,
        })


# ─── Favoritos (clientes) ────────────────────────────────────────────────────

def _get_profile_or_404(slug):
    profile = ModelProfile.objects.filter(slug=slug).first()
    if not profile:
        from django.http import Http404
        raise Http404
    return profile


class FavoriteToggleView(APIView):
    """POST: agrega/quita el perfil de favoritos del usuario. Devuelve {favorited}."""

    permission_classes = [permissions.IsAuthenticated]

    @transaction.atomic
    def post(self, request, slug):
        # Serializa dobles toques y pestañas del mismo usuario.
        type(request.user).objects.select_for_update().get(pk=request.user.pk)
        profile = _get_profile_or_404(slug)
        fav = Favorite.objects.filter(user=request.user, profile=profile).first()
        if fav:
            fav.delete()
            return Response({"favorited": False})
        if not ModelProfile.objects.publicly_visible().filter(pk=profile.pk).exists():
            raise Http404
        Favorite.objects.create(user=request.user, profile=profile)
        return Response({"favorited": True}, status=status.HTTP_201_CREATED)


class MyFavoritesListView(generics.ListAPIView):
    """Perfiles que el usuario guardó como favoritos."""

    serializer_class = PublicProfileSerializer
    permission_classes = [permissions.IsAuthenticated]
    pagination_class = None

    def get_queryset(self):
        return annotate_public_profiles(
            ModelProfile.objects.filter(favorited_by__user=self.request.user)
            .publicly_visible()
            .select_related("city", "city__region")
            .prefetch_related("services", "media")
            .order_by("-favorited_by__created_at")
        )


# ─── Reportes de perfiles ────────────────────────────────────────────────────
class ProfileReportView(APIView):
    """Cualquiera puede reportar un perfil por contenido inapropiado."""

    permission_classes = [permissions.AllowAny]
    throttle_classes = [ScopedRateThrottle]
    throttle_scope = "report"

    def post(self, request, slug):
        profile = _get_profile_or_404(slug)
        reason = request_text(request.data, "reason", max_length=200)
        category = request_text(request.data, "category", max_length=20) or ProfileReport.Category.OTHER
        if category not in ProfileReport.Category.values:
            return Response({"detail": "Motivo de reporte inválido."}, status=status.HTTP_400_BAD_REQUEST)
        reporter = request.user if request.user.is_authenticated else None
        report = ProfileReport.objects.create(
            profile=profile, reporter=reporter, reason=reason, category=category
        )
        if report.is_urgent:
            from core.notifications import notify_admins

            notify_admins(
                subject=f"URGENTE · Reporte: {report.get_category_display()} · {profile.stage_name}",
                message=(
                    f"Perfil: {profile.stage_name} (/perfil/{profile.slug})\n"
                    f"Motivo: {report.get_category_display()}\n"
                    f"Detalle: {reason or '(sin detalle)'}\n"
                    "Revísalo cuanto antes en /admin/reportes."
                ),
            )
        return Response({"detail": "Gracias por el reporte."}, status=status.HTTP_201_CREATED)


class AdminProfileReportSerializer(drf_serializers.ModelSerializer):
    profile_slug = drf_serializers.CharField(source="profile.slug", read_only=True)
    stage_name = drf_serializers.CharField(source="profile.stage_name", read_only=True)
    is_suspended = drf_serializers.BooleanField(source="profile.is_suspended", read_only=True)
    reporter_email = drf_serializers.CharField(source="reporter.email", read_only=True, default=None)
    category_label = drf_serializers.CharField(source="get_category_display", read_only=True)
    is_urgent = drf_serializers.BooleanField(read_only=True)

    class Meta:
        model = ProfileReport
        fields = ["id", "profile_slug", "stage_name", "is_suspended",
                  "reporter_email", "category", "category_label", "is_urgent",
                  "reason", "created_at"]


class AdminProfileReportQueueView(generics.ListAPIView):
    from core.permissions import IsModerator as _IsModerator  # noqa: N806
    serializer_class = AdminProfileReportSerializer
    permission_classes = [_IsModerator]

    def get_queryset(self):
        from django.db.models import Case, IntegerField, Value, When

        # Urgentes (posible menor, coacción) primero; luego los más nuevos.
        urgent_first = Case(
            When(category__in=list(ProfileReport.URGENT), then=Value(0)),
            default=Value(1),
            output_field=IntegerField(),
        )
        return (
            ProfileReport.objects.select_related("profile", "reporter")
            .order_by(urgent_first, "-created_at")
        )


class AdminProfileReportActionView(generics.GenericAPIView):
    """POST {action: 'suspend' | 'dismiss'}."""

    permission_classes = [IsModerator]
    queryset = ProfileReport.objects.all()

    def post(self, request, pk):
        report = self.get_object()
        action = request_text(request.data, "action", max_length=30).lower()
        if action == "suspend":
            if not request.user.is_staff:
                raise PermissionDenied("Solo administradores pueden suspender perfiles.")
            p = report.profile
            p.is_suspended = True
            p.suspension_reason = request_text(request.data, "reason", default="Reportada", max_length=200)
            p.save(update_fields=["is_suspended", "suspension_reason"])
            log_action(
                request.user, "profile_report.suspend",
                target=f"{p.stage_name} (reporte #{report.pk})",
                note=p.suspension_reason,
            )
            return Response({"detail": "Perfil suspendido."})
        if action == "dismiss":
            target = f"{report.profile.stage_name} (reporte #{report.pk})"
            report.delete()
            log_action(request.user, "profile_report.dismiss", target=target)
            return Response({"detail": "Reporte descartado."})
        return Response({"detail": "action debe ser suspend|dismiss"}, status=400)
