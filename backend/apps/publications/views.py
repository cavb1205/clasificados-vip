import mimetypes

from django.http import FileResponse, Http404
from django.db import transaction
from django.urls import reverse
from django.shortcuts import get_object_or_404
from django.utils import timezone
from rest_framework import generics, permissions, status, viewsets
from rest_framework.decorators import action
from rest_framework.exceptions import PermissionDenied
from rest_framework.response import Response

from apps.profiles.models import ModelProfile
from core.permissions import IsModel, IsModerator
from core.request_validation import request_text
from .models import PaymentReceipt, Publication, SubscriptionPlan
from rest_framework import serializers as drf_serializers

from .serializers import (
    PaymentReceiptSerializer,
    PublicationSerializer,
    PublicPublicationSerializer,
    SubscriptionPlanSerializer,
)


class MyReceiptSerializer(drf_serializers.ModelSerializer):
    publication_title = drf_serializers.CharField(source="publication.title", read_only=True)
    plan_name = drf_serializers.SerializerMethodField()
    plan_price = drf_serializers.SerializerMethodField()

    class Meta:
        model = PaymentReceipt
        fields = ["id", "publication_title", "plan_name", "plan_price", "amount", "status",
                  "note", "created_at", "reviewed_at"]

    # El plan del momento del pago (snapshot) prima sobre el plan actual del anuncio.
    def get_plan_name(self, obj) -> str:
        if obj.plan_snapshot:
            return obj.plan_snapshot.get("name", "")
        return obj.publication.plan.name if obj.publication.plan else ""

    def get_plan_price(self, obj):
        if obj.plan_snapshot:
            return obj.plan_snapshot.get("price")
        return obj.publication.plan.price if obj.publication.plan else None


class MyReceiptsView(generics.ListAPIView):
    """Historial de comprobantes/pagos de la modelo logueada."""

    serializer_class = MyReceiptSerializer
    permission_classes = [permissions.IsAuthenticated, IsModel]
    pagination_class = None

    def get_queryset(self):
        return (
            PaymentReceipt.objects.filter(publication__profile__user=self.request.user)
            .select_related("publication", "publication__plan").order_by("-created_at")
        )


class PlanListView(generics.ListAPIView):
    """Planes de publicación disponibles (configurados por el admin)."""

    serializer_class = SubscriptionPlanSerializer
    permission_classes = [permissions.AllowAny]
    queryset = SubscriptionPlan.objects.filter(
        is_active=True, kind=SubscriptionPlan.Kind.MODEL_PUBLICATION
    )


class PaymentInfoView(generics.GenericAPIView):
    """Instrucciones de pago configuradas por el admin (las ve la modelo al pagar)."""

    permission_classes = [permissions.IsAuthenticated]

    def get(self, request):
        from apps.profiles.models import SiteConfig
        return Response({"payment_instructions": SiteConfig.get().payment_instructions})


class SupportInfoView(generics.GenericAPIView):
    """Canal de soporte (Telegram) configurado por el admin. Para el botón de
    soporte que ven modelos y anfitriones."""

    permission_classes = [permissions.IsAuthenticated]

    def get(self, request):
        from apps.profiles.models import SiteConfig
        return Response({"support_telegram": SiteConfig.get().support_telegram})


class MyPublicationViewSet(viewsets.ModelViewSet):
    """La modelo gestiona sus anuncios y sube comprobantes de pago."""

    serializer_class = PublicationSerializer
    permission_classes = [permissions.IsAuthenticated, IsModel]

    def _get_profile(self):
        profile = ModelProfile.objects.filter(user=self.request.user).first()
        if profile is None:
            raise PermissionDenied("Primero debes crear tu perfil.")
        return profile

    def get_queryset(self):
        return (
            Publication.objects.filter(profile__user=self.request.user)
            .select_related("plan")
            .prefetch_related("receipts")
        )

    def perform_create(self, serializer):
        profile = self._get_profile()
        # El título es interno; si no viene, lo autogeneramos con el nombre.
        title = (serializer.validated_data.get("title") or "").strip()
        if not title:
            title = f"Anuncio de {profile.stage_name}"
        serializer.save(profile=profile, title=title)

    def perform_update(self, serializer):
        with transaction.atomic():
            publication = Publication.objects.select_for_update().get(pk=serializer.instance.pk)
            serializer.instance = publication
            # Revalidar bajo el mismo lock que la subida/aprobación del recibo.
            serializer.validate(serializer.validated_data)
            serializer.save()

    def destroy(self, request, *args, **kwargs):
        with transaction.atomic():
            publication = Publication.objects.select_for_update().get(pk=self.get_object().pk)
            if publication.is_live or publication.receipts.exists():
                return Response({"detail": "No puedes borrar un anuncio activo o con historial de pagos."}, status=409)
            publication.delete()
        return Response(status=status.HTTP_204_NO_CONTENT)

    @action(detail=True, methods=["post"], serializer_class=PaymentReceiptSerializer)
    def receipt(self, request, pk=None):
        """Sube el comprobante de transferencia.

        Si el anuncio está vivo (renovar por adelantado), NO cambia el estado:
        sigue visible y al aprobar el admin se EXTIENDE el vencimiento. Si está
        en borrador/expirado, pasa a pending_payment como siempre.
        """
        publication = self.get_object()
        serializer = self.get_serializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        with transaction.atomic():
            publication = Publication.objects.select_for_update().get(pk=publication.pk)
            if publication.receipts.filter(status=PaymentReceipt.Status.PENDING).exists():
                return Response({"detail": "Ya hay un comprobante pendiente para este anuncio."}, status=409)
            serializer.save(publication=publication)
            if not publication.is_live:
                publication.status = Publication.Status.PENDING_PAYMENT
                publication.save(update_fields=["status", "updated_at"])
        return Response(serializer.data, status=status.HTTP_201_CREATED)

    @action(detail=True, methods=["post"], serializer_class=PublicationSerializer)
    def renew(self, request, pk=None):
        """Clona una publicación expirada en una nueva en draft (mismo título y plan).

        Mantiene la publicación original para preservar historial (auditoría, futuras
        estadísticas) y deja la nueva lista para subir comprobante de pago.
        """
        source = self.get_object()
        if source.status != Publication.Status.EXPIRED:
            return Response(
                {"detail": "Solo se pueden renovar publicaciones expiradas."},
                status=status.HTTP_400_BAD_REQUEST,
            )
        renewed = Publication.objects.create(
            profile=source.profile,
            plan=source.plan,
            title=source.title,
            status=Publication.Status.DRAFT,
        )
        return Response(PublicationSerializer(renewed).data, status=status.HTTP_201_CREATED)


class PublicPublicationListView(generics.ListAPIView):
    """Anuncios vigentes (activos y no expirados), destacados primero."""

    serializer_class = PublicPublicationSerializer
    permission_classes = [permissions.AllowAny]

    def get_queryset(self):
        qs = (
            Publication.objects.filter(
                status=Publication.Status.ACTIVE,
                expires_at__gt=timezone.now(),
                profile__verification_status=ModelProfile.VerificationStatus.VERIFIED,
                profile__is_suspended=False,
                profile__user__is_active=True,
            )
            .select_related("profile", "profile__city", "profile__city__region")
        )
        region = self.kwargs.get("region") or self.request.query_params.get("region")
        city = self.kwargs.get("city") or self.request.query_params.get("city")
        if region:
            qs = qs.filter(profile__city__region__slug=region)
        if city:
            qs = qs.filter(profile__city__slug=city)
        return qs


# ─── Endpoints admin para el panel /admin del frontend ──────────────────────
from rest_framework import serializers as drf_serializers  # noqa: E402

from apps.profiles.models import ModelProfile  # ya importado arriba; redundante seguro
from apps.reviews.models import Review  # noqa: E402
from apps.stories.models import StoryReport  # noqa: E402
from apps.verification.models import VerificationRequest  # noqa: E402


class AdminPaymentReceiptSerializer(drf_serializers.ModelSerializer):
    """Detalle de pago para revisión en /admin/pagos/."""

    publication_title = drf_serializers.CharField(source="publication.title", read_only=True)
    publication_id = drf_serializers.IntegerField(source="publication.id", read_only=True)
    plan_name = drf_serializers.CharField(
        source="publication.plan.name", read_only=True, default=""
    )
    plan_price = drf_serializers.IntegerField(
        source="publication.plan.price", read_only=True, default=None
    )
    stage_name = drf_serializers.CharField(
        source="publication.profile.stage_name", read_only=True
    )
    profile_slug = drf_serializers.CharField(
        source="publication.profile.slug", read_only=True
    )
    image_url = drf_serializers.SerializerMethodField()

    class Meta:
        model = PaymentReceipt
        fields = [
            "id", "publication_id", "publication_title", "plan_name", "plan_price",
            "stage_name", "profile_slug", "amount", "status", "note",
            "image_url", "created_at", "reviewed_at",
        ]

    def get_image_url(self, obj):
        request = self.context.get("request")
        if not obj.image:
            return None
        path = reverse("api:publications:admin-payment-image", args=[obj.pk])
        return request.build_absolute_uri(path) if request else path

    def to_representation(self, instance):
        data = super().to_representation(instance)
        if instance.plan_snapshot:
            data["plan_name"] = instance.plan_snapshot.get("name", "")
            data["plan_price"] = instance.plan_snapshot.get("price")
        return data


class AdminPaymentReceiptImageView(generics.GenericAPIView):
    """Sirve un comprobante desde storage privado solo a administradores."""

    permission_classes = [permissions.IsAdminUser]
    queryset = PaymentReceipt.objects.all()

    def get(self, request, pk):
        receipt = self.get_object()
        if not receipt.image:
            raise Http404
        try:
            stream = receipt.image.open("rb")
        except (FileNotFoundError, OSError):
            raise Http404
        content_type = mimetypes.guess_type(receipt.image.name)[0] or "application/octet-stream"
        response = FileResponse(stream, content_type=content_type)
        response["Content-Disposition"] = "inline"
        response["Cache-Control"] = "private, no-store, max-age=0"
        response["X-Content-Type-Options"] = "nosniff"
        response["X-Robots-Tag"] = "noindex, nofollow, noarchive"
        return response


class AdminPaymentQueueView(generics.ListAPIView):
    """Cola de pagos pendientes (o filtrado por ?status=)."""

    serializer_class = AdminPaymentReceiptSerializer
    permission_classes = [permissions.IsAdminUser]

    def get_queryset(self):
        qs = PaymentReceipt.objects.select_related(
            "publication", "publication__plan", "publication__profile"
        )
        s = self.request.query_params.get("status", "pending")
        if s in {"pending", "approved", "rejected"}:
            qs = qs.filter(status=s)
        return qs


class AdminPaymentActionView(generics.GenericAPIView):
    """POST /admin/payments/<id>/action/ con {action: 'approve'|'reject', note?}."""

    permission_classes = [permissions.IsAdminUser]
    queryset = PaymentReceipt.objects.all()

    def post(self, request, pk):
        action_kind = request_text(request.data, "action", max_length=30).lower()
        note = request_text(request.data, "note")
        if action_kind not in {"approve", "reject"}:
            return Response({"detail": "action debe ser approve|reject"}, status=400)
        with transaction.atomic():
            receipt = get_object_or_404(
                # `publication.plan` es nullable y `select_related` lo resuelve
                # con LEFT OUTER JOIN. En PostgreSQL, el FOR UPDATE por defecto
                # intentaría bloquear también ese lado nullable y fallaría.
                # Solo necesitamos serializar decisiones sobre este comprobante.
                PaymentReceipt.objects.select_for_update(of=("self",)).select_related(
                    "publication", "publication__plan", "publication__profile"
                ),
                pk=pk,
            )
            expected_status = (
                PaymentReceipt.Status.APPROVED
                if action_kind == "approve"
                else PaymentReceipt.Status.REJECTED
            )
            if receipt.status == expected_status:
                changed = False
            elif receipt.status != PaymentReceipt.Status.PENDING:
                return Response(
                    {"detail": "El comprobante ya fue resuelto con otra decisión."},
                    status=status.HTTP_409_CONFLICT,
                )
            elif action_kind == "approve":
                receipt.approve(reviewer=request.user)
                changed = True
            else:
                receipt.reject(reviewer=request.user, note=note)
                changed = True
        from apps.audit.models import log_action
        if changed:
            log_action(
                request.user, f"payment.{action_kind}",
                target=f"{receipt.publication.profile.stage_name} · {receipt.publication.title}",
                note=note,
            )
        return Response(
            AdminPaymentReceiptSerializer(receipt, context={"request": request}).data
        )


class AdminPublicationGrantView(generics.GenericAPIView):
    """POST /admin/publications/<id>/grant/ con {days, note?}.

    Cortesía/extensión: suma días al anuncio (activándolo si hace falta). Solo
    admin (decisión de negocio). Avisa a la modelo y queda en la bitácora.
    """

    permission_classes = [permissions.IsAdminUser]
    queryset = Publication.objects.all()

    @transaction.atomic
    def post(self, request, pk):
        pub = get_object_or_404(Publication.objects.select_for_update(), pk=pk)
        note = request_text(request.data, "note", max_length=2000)
        raw_days = request.data.get("days")
        if isinstance(raw_days, bool) or not isinstance(raw_days, (int, str)):
            return Response({"detail": "days debe ser un entero."}, status=400)
        try:
            days = int(raw_days)
        except (TypeError, ValueError):
            return Response({"detail": "days debe ser un entero."}, status=400)
        if not (1 <= days <= 365):
            return Response({"detail": "days fuera de rango (1-365)."}, status=400)
        pub.extend(days=days)
        from apps.audit.models import log_action
        from apps.notifications.models import notify_user
        log_action(
            request.user, "publication.grant_days",
            target=f"{pub.profile.stage_name} · {pub.title}",
            note=f"+{days}d {note}".strip(),
        )
        notify_user(
            pub.profile.user, kind="publication",
            title="Días de cortesía aplicados",
            message=(
                f"Tu anuncio «{pub.title}» fue extendido {days} día(s); "
                f"vence el {pub.expires_at:%d-%m-%Y}."
                + (f" Nota: {note}" if note else "")
            ),
        )
        return Response({"id": pub.id, "status": pub.status, "expires_at": pub.expires_at})


class AdminStatsView(generics.GenericAPIView):
    """KPIs agregados (admin y moderador)."""

    permission_classes = [IsModerator]

    def get(self, request):
        now = timezone.now()
        soon = now + timezone.timedelta(days=3)
        active_pubs = Publication.objects.filter(
            status=Publication.Status.ACTIVE, expires_at__gt=now
        )
        first_of_month = timezone.localtime(now).replace(day=1, hour=0, minute=0, second=0, microsecond=0)
        revenue_qs = PaymentReceipt.objects.filter(
            status=PaymentReceipt.Status.APPROVED,
            reviewed_at__gte=first_of_month,
        )
        from apps.rooms.models import RoomReceipt, RoomReport  # import perezoso: evita ciclo
        from apps.profiles.models import ProfileReport
        room_revenue_qs = RoomReceipt.objects.filter(
            status=RoomReceipt.Status.APPROVED, reviewed_at__gte=first_of_month,
        )
        # Los importes declarados (incluido cero) priman. Para recibos antiguos
        # sin snapshot solo podemos usar el precio disponible actualmente.
        def paid_amount(receipt, plan):
            if receipt.amount is not None:
                return receipt.amount
            price = receipt.plan_snapshot.get("price")
            return price if price is not None else (plan.price if plan else 0)

        revenue_month = sum(
            paid_amount(r, r.publication.plan)
            for r in revenue_qs.select_related("publication__plan")
        ) + sum(
            paid_amount(r, r.plan) for r in room_revenue_qs.select_related("plan")
        )

        return Response({
            "pending_kyc": VerificationRequest.objects.filter(
                status=VerificationRequest.Status.PENDING
            ).count(),
            "pending_payments": PaymentReceipt.objects.filter(
                status=PaymentReceipt.Status.PENDING
            ).count(),
            "pending_room_payments": RoomReceipt.objects.filter(
                status=RoomReceipt.Status.PENDING
            ).count(),
            "pending_reviews": Review.objects.filter(status="pending").count(),
            "open_reports": (
                StoryReport.objects.count()
                + ProfileReport.objects.count()
                + RoomReport.objects.count()
            ),
            "pending_photo_review": ModelProfile.objects.filter(
                verification_status=ModelProfile.VerificationStatus.VERIFIED,
                photo_authenticity=ModelProfile.PhotoAuthenticity.PENDING,
                media__media_type="photo",
            ).distinct().count(),
            "verified_models": ModelProfile.objects.filter(
                verification_status=ModelProfile.VerificationStatus.VERIFIED
            ).count(),
            "active_publications": active_pubs.count(),
            "expiring_soon": active_pubs.filter(expires_at__lte=soon).count(),
            "revenue_month_clp": revenue_month,
        })


class AdminExpirePublicationView(generics.GenericAPIView):
    """POST /admin/publications/<id>/expire/ → marca como EXPIRED y la oculta."""

    permission_classes = [permissions.IsAdminUser]
    queryset = Publication.objects.all()

    @transaction.atomic
    def post(self, request, pk):
        pub = get_object_or_404(Publication.objects.select_for_update(), pk=pk)
        pub.status = Publication.Status.EXPIRED
        pub.expires_at = timezone.now()
        pub.save(update_fields=["status", "expires_at"])
        from apps.audit.models import log_action
        log_action(
            request.user, "publication.expire",
            target=f"{pub.profile.stage_name} · {pub.title}",
        )
        return Response({"detail": "Publicación expirada."})


# ─── Admin: planes y configuración del sitio ────────────────────────────────
class AdminPlanSerializer(drf_serializers.ModelSerializer):
    duration_days = drf_serializers.IntegerField(min_value=1, max_value=3650)
    max_listings = drf_serializers.IntegerField(min_value=1, max_value=100, required=False)
    class Meta:
        model = SubscriptionPlan
        fields = [
            "id", "name", "slug", "kind", "duration_days", "max_listings", "price",
            "includes_featured", "is_active", "order",
        ]
        read_only_fields = ["slug"]


class AdminPlanListCreateView(generics.ListCreateAPIView):
    """GET lista todos los planes (incl. inactivos); POST crea uno nuevo."""

    serializer_class = AdminPlanSerializer
    permission_classes = [permissions.IsAdminUser]
    queryset = SubscriptionPlan.objects.all()


class AdminPlanDetailView(generics.RetrieveUpdateDestroyAPIView):
    """PATCH para editar precio/duración/etc., DELETE para borrarlo.

    El delete está protegido por la FK PROTECT desde Publication: si algún
    anuncio usa el plan, Django levantará ProtectedError → DRF responde 409.
    """

    serializer_class = AdminPlanSerializer
    permission_classes = [permissions.IsAdminUser]
    queryset = SubscriptionPlan.objects.all()

    def destroy(self, request, *args, **kwargs):
        from django.db.models import ProtectedError
        try:
            return super().destroy(request, *args, **kwargs)
        except ProtectedError:
            return Response(
                {"detail": "El plan tiene publicaciones asociadas. Desactívalo en su lugar."},
                status=status.HTTP_409_CONFLICT,
            )


class AdminSiteConfigSerializer(drf_serializers.ModelSerializer):
    trial_days = drf_serializers.IntegerField(min_value=0, max_value=365)
    max_active_rooms_per_host = drf_serializers.IntegerField(min_value=1, max_value=100)
    referral_bonus_days = drf_serializers.IntegerField(min_value=0, max_value=365)

    def validate_support_telegram(self, value):
        from apps.profiles.serializers import ModelProfileSerializer
        # El panel acepta también t.me/usuario sin protocolo.
        if value.lower().startswith("t.me/"):
            value = "https://" + value
        return ModelProfileSerializer().validate_telegram(value)

    class Meta:
        from apps.profiles.models import SiteConfig
        model = SiteConfig
        fields = ["trial_days", "max_active_rooms_per_host",
                  "payment_instructions", "support_telegram", "referral_bonus_days"]


class AdminSiteConfigView(generics.GenericAPIView):
    """GET / PUT singleton SiteConfig."""

    permission_classes = [permissions.IsAdminUser]
    serializer_class = AdminSiteConfigSerializer

    def get_object(self):
        from apps.profiles.models import SiteConfig
        return SiteConfig.get()

    def get(self, request):
        return Response(self.get_serializer(self.get_object()).data)

    def put(self, request):
        s = self.get_serializer(self.get_object(), data=request.data, partial=True)
        s.is_valid(raise_exception=True)
        s.save()
        return Response(s.data)
