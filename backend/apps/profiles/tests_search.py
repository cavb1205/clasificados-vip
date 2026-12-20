from datetime import timedelta

from django.contrib.auth import get_user_model
from django.core.cache import cache
from django.utils import timezone
from rest_framework.test import APITestCase

from .models import City, ModelProfile, Region, Service, SiteConfig
from .search import accent_regex, build_plan, normalize

User = get_user_model()


class SearchTests(APITestCase):
    """Frases típicas de clientes deben encontrar perfiles."""

    @classmethod
    def setUpTestData(cls):
        cfg = SiteConfig.get()
        cfg.trial_days = 30
        cfg.save()
        rm = Region.objects.create(name="Región Metropolitana", slug="region-metropolitana")
        valpo = Region.objects.create(name="Valparaíso", slug="valparaiso")
        cls.stgo = City.objects.create(region=rm, name="Santiago", slug="santiago")
        cls.provi = City.objects.create(region=rm, name="Providencia", slug="providencia")
        cls.vina = City.objects.create(region=valpo, name="Viña del Mar", slug="vina-del-mar")
        City.objects.create(region=valpo, name="Valparaíso", slug="valparaiso")
        cat = Service._meta.get_field("category")
        default_cat = cat.default if cat.has_default() else cat.choices[0][0]
        cls.rubia = Service.objects.create(name="Rubia", slug="rubia", category=default_cat)
        cls.m1 = Service.objects.create(name="Masaje sensual", slug="masaje-sensual", category=default_cat)
        cls.m2 = Service.objects.create(name="Masaje erótico", slug="masaje-erotico", category=default_cat)
        cls.dom = Service.objects.create(name="Atiendo en domicilio", slug="atiendo-en-domicilio", category=default_cat)

        def mk(name, city, gender="female", tags=(), desc=""):
            u = User.objects.create_user(username=name.lower(), email=f"{name.lower()}@x.cl", password="x", role="model")
            p = ModelProfile.objects.create(
                user=u, stage_name=name, age=25, city=city, gender=gender, description=desc,
                verification_status=ModelProfile.VerificationStatus.VERIFIED,
                verified_at=timezone.now() - timedelta(days=1),
            )
            p.services.set(tags)
            return p

        mk("Sofía", cls.stgo, tags=[cls.rubia, cls.m1], desc="Atención exclusiva")
        mk("Luna", cls.vina, tags=[cls.rubia, cls.dom])
        mk("Kiara", cls.vina, gender="trans", tags=[cls.m2])
        mk("Mateo", cls.stgo, gender="male")

    # Muchas consultas anónimas: limpiar el contador de throttling para no
    # agotar el cupo de los tests que corren después (429).
    def setUp(self):
        cache.clear()

    def tearDown(self):
        cache.clear()

    def _names(self, q):
        r = self.client.get("/api/v1/profiles/", {"q": q})
        self.assertEqual(r.status_code, 200)
        return sorted(p["stage_name"] for p in r.data["results"]), r.data.get("search")

    def test_city_name_without_accents(self):
        self.assertEqual(self._names("santiago")[0], ["Mateo", "Sofía"])
        self.assertEqual(self._names("vina del mar")[0], ["Kiara", "Luna"])
        self.assertEqual(self._names("viña")[0], ["Kiara", "Luna"])  # apodo
        self.assertEqual(self._names("Stgo")[0], ["Mateo", "Sofía"])

    def test_gender_and_city_combined(self):
        names, search = self._names("chicas en viña")
        self.assertEqual(names, ["Luna"])
        self.assertEqual(search["genders"], ["female"])
        self.assertEqual(search["cities"][0]["name"], "Viña del Mar")
        self.assertEqual(self._names("trans")[0], ["Kiara"])

    def test_services_plural_and_partial(self):
        self.assertEqual(self._names("rubias")[0], ["Luna", "Sofía"])
        self.assertEqual(self._names("masajes")[0], ["Kiara", "Sofía"])
        self.assertEqual(self._names("domicilio")[0], ["Luna"])
        self.assertEqual(self._names("rubia santiago")[0], ["Sofía"])

    def test_name_and_description_accent_insensitive(self):
        self.assertEqual(self._names("sofia")[0], ["Sofía"])
        self.assertEqual(self._names("atencion")[0], ["Sofía"])

    def test_recognized_city_without_profiles(self):
        names, search = self._names("providencia")
        self.assertEqual(names, [])
        self.assertEqual(search["cities"][0]["slug"], "providencia")

    def test_region_and_city_homonym(self):
        plan = build_plan("valparaiso")
        self.assertEqual([c.slug for c in plan.cities], ["valparaiso"])
        self.assertEqual(self._names("region metropolitana")[0], ["Mateo", "Sofía"])

    def test_helpers(self):
        self.assertEqual(normalize("¡Viña del Mar!"), "vina del mar")
        self.assertEqual(accent_regex("na"), "[nñ][aáàä]")


class SearchFallbackTests(SearchTests):
    def test_unknown_word_is_ignored_when_rest_matches(self):
        names, search = self._names("chica linda en santiago")
        self.assertEqual(names, ["Sofía"])
        self.assertEqual(search["ignored"], ["linda"])

    def test_filler_verbs_and_exact_service(self):
        self.assertEqual(self._names("que atienda a domicilio")[0], ["Luna"])

    def test_only_unknown_word_returns_empty(self):
        names, search = self._names("xyzabc")
        self.assertEqual(names, [])
        self.assertEqual(search["words"], ["xyzabc"])
