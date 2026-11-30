"""
Regression tests for known, pre-existing bugs -- kept separate from the
other test files so they're easy to find.

These are tests, not fixes: each still-open bug uses
pytest.mark.xfail(strict=True) rather than being skipped or left out, so
the test suite itself flags the moment it gets fixed -- strict=True turns
an unexpected pass into a reported failure, so nobody has to remember to
come back and remove the marker by hand. Four of the original five (the
/audit/{term} tuple bug, the /translate zero-match crash, the /translate
fallback-filtering bug, and get_translation_data()'s broken language/
country filter) are already fixed -- see the notes below where their
xfail tests used to be; their regression tests now live as plain passing
tests in test_audit.py and test_translate.py instead. Only bug #2
(search_database()'s early-return) remains open.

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

# The /translate fallback-filtering bug (bug #1, api.py's broken language
# re-filter) and get_translation_data()'s broken language/country filter
# (bug #5, a WHERE clause that attached to the preceding OPTIONAL MATCH
# instead of the whole row) were both fixed on 2026-11-30. Bug #1's fix
# alone wasn't enough to make its own regression test pass for the right
# reason -- it only became genuinely correct once bug #5 was also fixed,
# since bug #5 was silently feeding translate() the wrong "direct match"
# data before its fallback chain ever ran. All three regression tests
# (the bug #1 end-to-end test, and bug #5's direct-function and
# endpoint-level tests) now live as plain passing tests in
# test_translate.py rather than here.
