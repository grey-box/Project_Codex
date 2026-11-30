"""
Tests for GET /audit/{term}.

The "known term -> correct breakdown" happy path used to be impossible
here: audit_term() did `canonical = resolve_to_base_term(session, term) or
term`, and resolve_to_base_term() returns a 2-tuple (base, brand) on a
match, never a bare string -- so `canonical` ended up holding that tuple
directly (never unpacked) whenever the term actually matched something,
causing a Neo4j type-mismatch 500. Fixed by unpacking the tuple properly
(see the regression test in test_known_bugs.py, which used to be
xfail(strict=True) and is now a plain passing test).
"""


def test_audit_known_term_returns_correct_breakdown(client, seed):
    seed(canonical="Ibuprofen", translation="ibuprofen", country="US",
         lang_code="en", lang_name="English", brand="Advil")

    response = client.get("/audit/Ibuprofen")

    assert response.status_code == 200
    body = response.json()
    assert body["term"] == "Ibuprofen"
    assert body["canonical"] == "Ibuprofen"
    assert body["missing_translations"] == []
    assert body["missing_brands"] == []
    assert body["equivalent_brands"] == [
        {"brand": "Advil", "country": "US", "country_name": "US"}
    ]


def test_audit_zero_match_term_returns_clean_breakdown(client, seed):
    seed(canonical="Ibuprofen", translation="ibuprofen", country="US",
         lang_code="en", lang_name="English", brand="Advil")

    response = client.get("/audit/Zzznonexistentdrug")

    assert response.status_code == 200
    body = response.json()
    assert body["term"] == "Zzznonexistentdrug"
    assert body["canonical"] == "Zzznonexistentdrug"
    # Only the one Country node that exists (from the seed above) shows up
    # as "missing" for this term -- find_missing_translations()/
    # find_missing_brands() iterate over every Country node in the graph,
    # not just ones related to the searched term.
    assert len(body["missing_translations"]) == 1
    assert body["missing_translations"][0]["country"] == "US"
    assert len(body["missing_brands"]) == 1
    assert body["missing_brands"][0]["country"] == "US"
    assert body["equivalent_brands"] == []
