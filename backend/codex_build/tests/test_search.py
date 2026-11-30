"""
Happy-path tests for POST /search.

Each test seeds exactly the data it needs via the `seed` fixture (see
conftest.py) rather than relying on the demo language packs, so these
stay correct regardless of what's in demo_language_packs/.
"""


def test_search_by_exact_canonical_name_returns_drug(client, seed):
    seed(canonical="Ibuprofen", translation="ibuprofen", country="US",
         lang_code="en", lang_name="English", brand="Advil")

    response = client.post("/search", params={"term": "Ibuprofen"})

    assert response.status_code == 200
    results = response.json()
    assert len(results) == 1
    assert results[0]["name"] == "Ibuprofen"
    assert results[0]["type"] == "drug"
    assert results[0]["country"] == "US"
    assert results[0]["language"] == "EN"


def test_search_by_exact_brand_name_returns_brand_name_drug(client, seed):
    seed(canonical="Ibuprofen", translation="ibuprofen", country="US",
         lang_code="en", lang_name="English", brand="Advil")

    response = client.post("/search", params={"term": "Advil"})

    assert response.status_code == 200
    results = response.json()
    assert len(results) == 1
    assert results[0]["name"] == "Ibuprofen"
    assert results[0]["brand"] == "Advil"
    assert results[0]["type"] == "brand name drug"
    assert results[0]["country"] == "US"


def test_search_by_translated_term_resolves_to_canonical(client, seed):
    # English entry so the canonical-match branch has a country/language to
    # report; search_database's country/language lookup only counts
    # translations whose text equals the canonical name itself (the
    # English-equivalent entry), not whichever translation was searched for.
    seed(canonical="Ibuprofen", translation="ibuprofen", country="US",
         lang_code="en", lang_name="English", brand="Advil")
    seed(canonical="Ibuprofen", translation="ibuprofeno", country="MX",
         lang_code="es", lang_name="Spanish", brand="Advil")

    response = client.post("/search", params={"term": "ibuprofeno"})

    assert response.status_code == 200
    results = response.json()
    assert len(results) == 1
    assert results[0]["name"] == "Ibuprofen"
    assert results[0]["country"] == "US"
    assert results[0]["language"] == "EN"


def test_search_with_no_match_returns_empty_list(client, seed):
    seed(canonical="Ibuprofen", translation="ibuprofen", country="US",
         lang_code="en", lang_name="English")

    response = client.post("/search", params={"term": "Zzznonexistentdrug"})

    assert response.status_code == 200
    assert response.json() == []


def test_search_does_not_drop_other_matches_on_exact_canonical_hit(client, seed):
    # Naproxen's brand "Ibuprofin" is fuzzy-close to "Ibuprofen" (distance
    # 0.0444, well under the 0.20 threshold) -- a genuine second match the
    # UNION finds. search_database() used to early-return the instant it
    # hit the exact canonical row, discarding this one -- bug #2, fixed
    # 2026-11-30 by replacing that `return` with `continue` so the loop
    # finishes collecting every row instead of stopping at the first exact
    # hit. Moved here from test_known_bugs.py now that it's a genuine
    # passing case rather than an xfail.
    seed(canonical="Ibuprofen", translation="ibuprofen", country="US",
         lang_code="en", lang_name="English")
    seed(canonical="Naproxen", translation="naproxen", country="GB",
         lang_code="en", lang_name="English", brand="Ibuprofin")

    response = client.post("/search", params={"term": "Ibuprofen"})

    names = {r["name"] for r in response.json()}
    assert names == {"Ibuprofen", "Naproxen"}, (
        "expected both the exact canonical match and the fuzzy brand "
        "match on the unrelated drug"
    )


# ── Corner cases ─────────────────────────────────────────────────────────────

def test_search_is_case_insensitive(client, seed):
    seed(canonical="Ibuprofen", translation="ibuprofen", country="US",
         lang_code="en", lang_name="English", brand="Advil")

    upper = client.post("/search", params={"term": "IBUPROFEN"})
    lower = client.post("/search", params={"term": "ibuprofen"})
    mixed = client.post("/search", params={"term": "IbuProfen"})

    assert upper.status_code == lower.status_code == mixed.status_code == 200
    assert upper.json() == lower.json() == mixed.json()
    assert len(upper.json()) == 1
    assert upper.json()[0]["name"] == "Ibuprofen"


def test_search_with_empty_term_returns_empty_list(client, seed):
    seed(canonical="Ibuprofen", translation="ibuprofen", country="US",
         lang_code="en", lang_name="English")

    response = client.post("/search", params={"term": ""})

    assert response.status_code == 200
    assert response.json() == []


def test_search_with_whitespace_only_term_returns_empty_list(client, seed):
    seed(canonical="Ibuprofen", translation="ibuprofen", country="US",
         lang_code="en", lang_name="English")

    response = client.post("/search", params={"term": "   "})

    assert response.status_code == 200
    assert response.json() == []
