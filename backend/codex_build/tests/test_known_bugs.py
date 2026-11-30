"""
Regression tests for known, pre-existing bugs -- kept separate from the
other test files so they're easy to find.

These are tests, not fixes: each still-open bug uses
pytest.mark.xfail(strict=True) rather than being skipped or left out, so
the test suite itself flags the moment it gets fixed -- strict=True turns
an unexpected pass into a reported failure, so nobody has to remember to
come back and remove the marker by hand. Two of the original four (the
/audit/{term} tuple bug and the /translate zero-match crash) are already
fixed -- see the notes below where their xfail tests used to be; their
regression tests now live as plain passing tests in test_audit.py and
test_translate.py instead.

A fifth bug was found 2026-11-30 while fixing the /translate fallback
bug (bug #1): get_translation_data()'s own language/country filter
doesn't actually filter, which was quietly preventing bug #1's fallback
chain from ever running in the first place. Fixing bug #1 alone exposed
this one -- see the two tests for it below, and the bug #1 test's
updated `reason`, which no longer passes for the right reason until this
one is also fixed.

Full write-ups, repro steps, and root-cause analysis live in the
dedicated bug report docs:
  - https://claude.ai/artifact/Rx7rn91bXxwsTTGhGQ8j8u (/translate fallback)
  - https://claude.ai/artifact/Hn1jaar53qQ9c4PkxU6YvE (search, audit, and
    three further bugs)
See also TESTING_LOG.md, 2026-11-12, 2026-11-23, and 2026-11-30 entries.
"""
import pytest


@pytest.mark.xfail(
    reason="search_database() early-returns the instant it hits an exact "
           "canonical match, discarding any other valid UNION matches",
    strict=True,
)
def test_search_does_not_drop_other_matches_on_exact_canonical_hit(client, seed):
    # Naproxen's brand "Ibuprofin" is fuzzy-close to "Ibuprofen" (distance
    # 0.0444, well under the 0.20 threshold) -- a genuine second match the
    # UNION finds, that the early-return then throws away.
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


# The /audit/{term} tuple bug (audit_term() assigning
# resolve_to_base_term()'s raw 2-tuple straight to `canonical` without
# unpacking on a match) was found here on 2026-11-23 and fixed on
# 2026-11-30. Its regression test now lives as a plain passing test --
# test_audit_known_term_returns_correct_breakdown in test_audit.py --
# rather than here, since it's no longer an expected failure.

# The /translate zero-match crash (resolve_to_base_term() returns None on
# no match; translate() unpacked it without a None-check) was fixed on
# 2026-11-30, same day. Its regression test now lives as a plain passing
# test -- test_translate_zero_match_term_returns_empty_results in
# test_translate.py -- rather than here.


@pytest.mark.xfail(
    reason="api.py's language re-filter (the original cause) was fixed "
           "2026-11-30, but this still can't be trusted end-to-end: "
           "get_translation_data()'s own language/country filter doesn't "
           "actually filter (bug #5, below), so translate()'s 'direct "
           "match' check almost always succeeds using the wrong "
           "language's data before the fallback chain this test is "
           "actually about ever runs. This test currently passes for the "
           "wrong reason -- confirmed by direct reproduction, not by "
           "this test alone.",
    strict=True,
)
def test_translate_fallback_returns_results_not_empty(client, seed):
    # Only English seeded; "de" has no direct match and no configured
    # regional fallback chain, so translate() should fall through to the
    # universal-English fallback and find this entry.
    seed(canonical="Ibuprofen", translation="ibuprofen", country="US",
         lang_code="en", lang_name="English", brand="Advil")

    response = client.post("/translate", json={
        "term": "Ibuprofen", "lang": "de", "country": "US",
    })

    results = response.json()["results"]
    # Checking brand specifically, not just len() > 0: bug #5 causes a
    # non-empty result for the WRONG reason (a false "direct match" using
    # English data, with brand silently nulled by that same bug) --
    # len() alone can't tell that apart from a genuine fallback, which
    # would correctly preserve the seeded brand.
    assert len(results) > 0 and results[0]["brand"] == "Advil"


@pytest.mark.xfail(
    reason="get_translation_data()'s WHERE clause sits directly after an "
           "OPTIONAL MATCH for brand, so in Cypher it attaches to that "
           "optional match instead of filtering the whole row -- a "
           "non-matching language or country doesn't exclude the row, it "
           "just nulls `brand` (found 2026-11-30)",
    strict=True,
)
def test_get_translation_data_excludes_non_matching_language(driver, seed):
    seed(canonical="Ibuprofen", translation="ibuprofen", country="US",
         lang_code="en", lang_name="English", brand="Advil")

    from codex.neo4j_driver import get_translation_data
    with driver.session() as session:
        rows = get_translation_data(session, "ibuprofen", "de", "US")

    assert rows == [], (
        "expected no rows for a language ('de') that was never seeded, "
        f"got {rows!r}"
    )


@pytest.mark.xfail(
    reason="Same root cause as test_get_translation_data_excludes_non_matching_language "
           "above, exercised through the actual endpoint: a language with "
           "no Language node anywhere in the graph should return empty "
           "results, but get_translation_data() returns a row for it "
           "anyway (found 2026-11-30). This used to pass as a corner-case "
           "test in test_translate.py, but only because the now-fixed "
           "api.py language re-filter happened to also exclude this row, "
           "for an unrelated reason -- two bugs canceling out.",
    strict=True,
)
def test_translate_language_not_loaded_at_all_returns_empty_results(client, seed):
    seed(canonical="Ibuprofen", translation="ibuprofen", country="US",
         lang_code="en", lang_name="English")

    response = client.post("/translate", json={
        "term": "Ibuprofen", "lang": "es", "country": "US",
    })

    assert response.json()["results"] == []
