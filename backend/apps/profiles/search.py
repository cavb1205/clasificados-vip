"""Búsqueda libre de perfiles, pensada para cómo escribe un cliente.

Antes `q` solo buscaba en nombre y descripción: "santiago", "viña", "trans" o
"masajes" daban 0 resultados aunque hubiera perfiles. Ahora la frase se
interpreta por partes:

  "chicas rubias en viña"  →  comuna Viña del Mar + categoría mujer + "Rubia"

- comunas y regiones (con apodos comunes: stgo, viña, conce…),
- categoría (mujer/chica, trans, hombre/chico),
- servicios, extras y características (por nombre, con plural y sin acentos),
- lo que sobra se busca en nombre y descripción, sin distinguir acentos.

Funciona igual en Postgres y en SQLite (tests): se usa `__iregex` con clases
de caracteres en vez de la extensión `unaccent`.
"""

from __future__ import annotations

import re
import unicodedata
from dataclasses import dataclass, field

from django.db.models import Q

from .models import City, ModelProfile, Region, Service

STOPWORDS = {
    "a", "al", "busco", "buscar", "con", "de", "del", "el", "en", "la", "las", "lo",
    "los", "o", "para", "por", "que", "se", "un", "una", "y", "cerca", "zona", "region",
    # Genéricas del rubro: no aportan al filtro.
    "acompanante", "acompanantes", "anuncio", "anuncios", "escort", "escorts",
    "perfil", "perfiles", "servicio", "servicios",
    # Verbos de relleno: "que atienda a domicilio", "que acepte parejas".
    "atiende", "atienda", "atienden", "atiendo", "acepta", "acepte", "aceptan",
    "hace", "haga", "hacen", "ofrece", "ofrezca", "quiero", "necesito",
}

GENDER_WORDS = {
    ModelProfile.Gender.FEMALE: {"mujer", "mujeres", "chica", "chicas", "dama", "damas", "femenina", "femeninas"},
    ModelProfile.Gender.TRANS: {"trans", "transexual", "transexuales", "travesti", "travestis"},
    ModelProfile.Gender.MALE: {"hombre", "hombres", "chico", "chicos", "masculino", "masculinos"},
}

# Apodos frecuentes → slug de comuna.
CITY_ALIASES = {
    "stgo": "santiago",
    "scl": "santiago",
    "vina": "vina-del-mar",
    "conce": "concepcion",
    "valpo": "valparaiso",
    "antofa": "antofagasta",
}

REGION_ALIASES = {"rm": "region-metropolitana", "metropolitana": "region-metropolitana"}

_ACCENTS = {
    "a": "[aáàä]", "e": "[eéèë]", "i": "[iíìï]", "o": "[oóòö]", "u": "[uúùü]", "n": "[nñ]",
}


def normalize(text: str) -> str:
    """minúsculas, sin tildes ni signos: 'Viña del Mar!' → 'vina del mar'."""
    text = unicodedata.normalize("NFKD", text or "")
    text = "".join(c for c in text if not unicodedata.combining(c)).lower()
    return re.sub(r"[^a-z0-9]+", " ", text).strip()


def accent_regex(word: str) -> str:
    """'vina' → 'v[iíìï][nñ][aáàä]' para buscar sin distinguir acentos."""
    return "".join(_ACCENTS.get(c, re.escape(c)) for c in word)


def _stems(word: str) -> set[str]:
    """Variantes singulares simples: 'rubias' → {'rubias', 'rubia'}; 'trios' → {'trios', 'trio'}."""
    out = {word}
    if len(word) > 4 and word.endswith("es"):
        out.add(word[:-2])
    if len(word) > 3 and word.endswith("s"):
        out.add(word[:-1])
    return out


@dataclass
class SearchPlan:
    cities: list[City] = field(default_factory=list)
    regions: list[Region] = field(default_factory=list)
    genders: list[str] = field(default_factory=list)
    tag_groups: list[list[Service]] = field(default_factory=list)
    words: list[str] = field(default_factory=list)
    # Palabras que se descartaron porque, con ellas, no había ningún resultado.
    ignored: list[str] = field(default_factory=list)

    def describe(self) -> dict:
        """Cómo se entendió la búsqueda (el front lo muestra como etiquetas)."""
        return {
            "cities": [{"name": c.name, "slug": c.slug, "region_slug": c.region.slug} for c in self.cities],
            "regions": [{"name": r.name, "slug": r.slug} for r in self.regions],
            "genders": self.genders,
            "tags": [" o ".join(s.name for s in group) for group in self.tag_groups],
            "words": self.words,
            "ignored": self.ignored,
        }


def build_plan(q: str) -> SearchPlan:
    tokens = [t for t in normalize(q).split() if t]
    plan = SearchPlan()
    if not tokens:
        return plan

    cities_by_name: dict[str, list[City]] = {}
    cities_by_slug: dict[str, City] = {}
    for city in City.objects.select_related("region"):
        cities_by_name.setdefault(normalize(city.name), []).append(city)
        cities_by_slug.setdefault(city.slug, city)
    regions_by_name: dict[str, Region] = {}
    regions_by_slug: dict[str, Region] = {}
    for region in Region.objects.all():
        n = normalize(region.name)
        base = n.removeprefix("region ").removeprefix("de ").removeprefix("del ")
        # "Valparaíso", "región de valparaíso", "region valparaiso"…
        for variant in (n, f"region {base}", f"region de {base}", f"region del {base}"):
            regions_by_name[variant] = region
        regions_by_name.setdefault(base, region)
        regions_by_slug[region.slug] = region
    services = list(Service.objects.all())
    services_by_name = {normalize(s.name): s for s in services}

    def add_unique(lst, items):
        for item in items:
            if item not in lst:
                lst.append(item)

    i = 0
    while i < len(tokens):
        matched = False
        # Frases de hasta 4 palabras primero ("viña del mar", "masaje sensual").
        for size in range(min(4, len(tokens) - i), 0, -1):
            phrase = " ".join(tokens[i : i + size])
            if phrase in cities_by_name:
                # Una comuna gana sobre una región homónima (p. ej. Valparaíso).
                add_unique(plan.cities, cities_by_name[phrase])
            elif phrase in CITY_ALIASES and CITY_ALIASES[phrase] in cities_by_slug:
                add_unique(plan.cities, [cities_by_slug[CITY_ALIASES[phrase]]])
            elif phrase in regions_by_name:
                add_unique(plan.regions, [regions_by_name[phrase]])
            elif phrase in REGION_ALIASES and REGION_ALIASES[phrase] in regions_by_slug:
                add_unique(plan.regions, [regions_by_slug[REGION_ALIASES[phrase]]])
            elif size > 1 and phrase in services_by_name:
                plan.tag_groups.append([services_by_name[phrase]])
            else:
                continue
            i += size
            matched = True
            break
        if matched:
            continue

        token = tokens[i]
        i += 1
        if token in STOPWORDS:
            continue
        gender = next((g for g, words in GENDER_WORDS.items() if token in words), None)
        if gender:
            add_unique(plan.genders, [gender])
            continue
        # Servicio por palabra: 'masajes' → Masaje sensual o Masaje erótico.
        stems = _stems(token)
        exact = [s for s in services if normalize(s.name) in stems]
        group = exact or [
            s for s in services
            if any(stem in normalize(s.name).split() for stem in stems)
        ]
        if group and len(token) >= 3:
            plan.tag_groups.append(group)
            continue
        plan.words.append(token)
    return plan


def apply_search(qs, q: str):
    """Filtra `qs` según la frase. Devuelve (queryset, plan)."""
    plan = build_plan(q)
    if plan.cities:
        qs = qs.filter(city__in=plan.cities)
    if plan.regions:
        qs = qs.filter(city__region__in=plan.regions)
    if plan.genders:
        qs = qs.filter(gender__in=plan.genders)
    for group in plan.tag_groups:
        qs = qs.filter(services__in=group)
    if plan.tag_groups:
        qs = qs.distinct()
    if plan.words:
        with_words = qs
        for word in plan.words:
            pattern = accent_regex(word)
            with_words = with_words.filter(Q(stage_name__iregex=pattern) | Q(description__iregex=pattern))
        structured = plan.cities or plan.regions or plan.genders or plan.tag_groups
        # "chica linda en santiago": si "linda" deja 0 pero lo demás se entendió,
        # mostramos lo de Santiago y avisamos qué palabra se ignoró.
        if structured and not with_words.exists():
            plan.ignored, plan.words = plan.words, []
        else:
            qs = with_words
    return qs, plan
