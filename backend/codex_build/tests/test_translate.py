"""
Happy-path tests for POST /translate.

Like test_search.py, each test seeds exactly the data it needs via the
`seed` fixture rather than relying on demo language packs.
"""


def test_translate_direct_language_match(client, seed):
    seed(canonical="Ibuprofen", translation="ibuprofeno", country="MX",
         lang_code="es", lang_name="Spanish", brand="Advil")

    response = client.post("/translate", json={
        "term": "Ibuprofen", "lang": "es", "country": "MX",
    })

    assert response.status_code == 200
    body = response.json()
    # canonical is translate()'s own lowercased working variable, not the
    # Term node's stored casing ("Ibuprofen") — verified directly, not assumed.
    assert body["canonical"] == "ibuprofen"
    assert len(body["results"]) == 1
    result = body["results"][0]
    assert result["translation"] == "ibuprofeno"
    assert result["language"] == "Spanish"
    assert result["brand"] == "Advil"
    assert result["country"] == "MX"


def test_translate_resolves_brand_name_input_to_canonical_first(client, seed):
    # Same data as above, but the request searches by brand name ("Advil")
    # instead of the canonical name — exercising the resolve-to-canonical
    # step the docstring promises happens before translation.
    seed(canonical="Ibuprofen", translation="ibuprofeno", country="MX",
         lang_code="es", lang_name="Spanish", brand="Advil")

    response = client.post("/translate", json={
        "term": "Advil", "lang": "es", "country": "MX",
    })

    assert response.status_code == 200
    body = response.json()
    assert body["canonical"] == "ibuprofen"
    assert len(body["results"]) == 1
    assert body["results"][0]["translation"] == "ibuprofeno"


def test_translate_fallback_to_universal_english_returns_results(client, seed):
    # Only English seeded; "de" has no direct match and no configured
    # regional fallback chain, so translate() should fall through to the
    # universal-English fallback and find this entry. Used to silently
    # return nothing (bug #1, api.py's broken language re-filter) and
    # then, once that was fixed, still passed for the wrong reason until
    # bug #5 (get_translation_data()'s broken language/country filter)
    # was also fixed -- see test_known_bugs.py's note where this test
    # used to live. Fixed 2026-11-30.
    seed(canonical="Ibuprofen", translation="ibuprofen", country="US",
         lang_code="en", lang_name="English", brand="Advil")

    response = client.post("/translate", json={
        "term": "Ibuprofen", "lang": "de", "country": "US",
    })

    results = response.json()["results"]
    assert len(results) > 0 and results[0]["brand"] == "Advil"


def test_translate_language_not_loaded_at_all_returns_empty_results(client, seed):
    # Only French seeded -- "es" has no direct match, no configured
    # regional fallback (not in codex/config/fallbacks.json), and the
    # universal-English fallback also finds nothing since no English was
    # seeded either, so results should genuinely be empty.
    #
    # This case used to be seeded with English data instead and asserted
    # the same empty-results expectation. That was never actually a
    # correct expectation once bug #1 (the /translate fallback bug) and
    # bug #5 (get_translation_data()'s broken language/country filter)
    # were both fixed -- with English seeded, "es" correctly falls back
    # to that English data by design (see
    # test_translate_fallback_to_universal_english_returns_results
    # above), so asserting empty there would mean asserting the fallback
    # chain as broken. Before both bugs were fixed, two separate bugs
    # happened to cancel out and produce empty results for the wrong
    # reason instead -- this test lived as an xfail for bug #5 in
    # test_known_bugs.py in the meantime. Corrected 2026-11-30 to use
    # data where empty really is the right answer.
    seed(canonical="Ibuprofen", translation="ibuprofène", country="FR",
         lang_code="fr", lang_name="French")

    response = client.post("/translate", json={
        "term": "Ibuprofen", "lang": "es", "country": "US",
    })

    assert response.json()["results"] == []


def test_get_translation_data_excludes_non_matching_language(driver, seed):
    # Direct test of the root cause behind bug #5: get_translation_data()'s
    # WHERE clause used to sit directly after an OPTIONAL MATCH for brand,
    # so in Cypher it attached to that optional match instead of filtering
    # the whole row -- a non-matching language or country didn't exclude
    # the row, it just nulled `brand`. Fixed 2026-11-30 by inserting a
    # `WITH tr, l, c, b` checkpoint before the WHERE, turning it into a
    # normal post-projection row filter.
    seed(canonical="Ibuprofen", translation="ibuprofen", country="US",
         lang_code="en", lang_name="English", brand="Advil")

    from codex.neo4j_driver import get_translation_data
    with driver.session() as session:
        rows = get_translation_data(session, "ibuprofen", "de", "US")

    assert rows == [], (
        "expected no rows for a language ('de') that was never seeded, "
        f"got {rows!r}"
    )


# ── Corner cases ─────────────────────────────────────────────────────────────

def test_translate_zero_match_term_returns_empty_results(client, seed):
    # A term that matches nothing at all, exactly or fuzzily. Used to
    # crash with a 500 (resolve_to_base_term() returns None on no match,
    # and translate() unpacked it without a None-check) -- fixed
    # 2026-11-30. See test_known_bugs.py's note where its xfail test used
    # to be.
    seed(canonical="Ibuprofen", translation="ibuprofen", country="US",
         lang_code="en", lang_name="English")

    response = client.post("/translate", json={
        "term": "Zzznonexistentdrug", "lang": "en", "country": "US",
    })

    assert response.status_code == 200
    assert response.json()["results"] == []


def test_translate_country_not_seeded_for_term_returns_empty_results(client, seed):
    # The API doesn't validate that the requested country actually has data
    # for this term/language — it just filters, finds nothing, and returns
    # an empty list rather than a 400. Documenting that as current behavior,
    # not asserting it's correct.
    seed(canonical="Ibuprofen", translation="ibuprofeno", country="MX",
         lang_code="es", lang_name="Spanish", brand="Advil")

    response = client.post("/translate", json={
        "term": "Ibuprofen", "lang": "es", "country": "FR",
    })

    assert response.status_code == 200
    assert response.json()["results"] == []
