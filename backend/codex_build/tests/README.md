# API-Level Tests: Search / Translate / Languages / Packs / Audit

API-level integration tests for the drug-name translation system
(`/search`, `/translate`, `/languages`, `/packs/load`, `/audit/{term}`).
Every test hits the real FastAPI app and a real, disposable Neo4j
instance — nothing is mocked.

## Running the tests

No dev stack (`docker-compose.yml`) required — this is fully self-contained.

```bash
docker compose -f docker-compose.test.yml run --rm test-runner pytest -v
```

First run builds the test-runner image (~155s, installing dependencies
from scratch). Every run after that, as long as
`tests/requirements-test.txt` hasn't changed, reuses the cached image
and starts in a couple of seconds.

Run a single file or test the normal pytest way:
```bash
docker compose -f docker-compose.test.yml run --rm test-runner pytest tests/test_search.py -v
docker compose -f docker-compose.test.yml run --rm test-runner pytest tests/test_search.py::test_search_is_case_insensitive -v
```

Run with coverage:
```bash
docker compose -f docker-compose.test.yml run --rm test-runner pytest --cov=api --cov=codex --cov-report=term-missing
```

## What's here

| File | Covers |
| --- | --- |
| `conftest.py` | Shared fixtures — `driver`, `client`, `clean_db` (autouse, wipes the graph before every test), `seed` (factory for writing test data directly) |
| `test_smoke.py` | One test proving the whole chain works end to end |
| `test_search.py` | `POST /search` — happy paths + corner cases |
| `test_translate.py` | `POST /translate` — happy paths + corner cases |
| `test_languages.py` | `GET /languages` — happy paths + corner cases |
| `test_packs_load.py` | `POST /packs/load` — happy paths + corner cases |
| `test_audit.py` | `GET /audit/{term}` |
| `test_fuzzy_matching.py` | The `apoc.text.jaroWinklerDistance()` matching threshold specifically |
| `test_known_bugs.py` | Historical index of regression tests for bugs that used to live here as `xfail(strict=True)` — see below |

## Adding a new test

Seed exactly the data your test needs, then call the endpoint through
`client`:

```python
def test_something(client, seed):
    seed(canonical="Ibuprofen", translation="ibuprofen", country="US",
         lang_code="en", lang_name="English", brand="Advil")

    response = client.post("/search", params={"term": "Ibuprofen"})

    assert response.status_code == 200
```

Don't rely on the demo language packs for test data — `clean_db` wipes
them before every test runs specifically so tests never depend on
what's in `demo_language_packs/` at any given time. Seed what the test
actually needs, every time.

## Known bugs

All five bugs originally found in this code (in `/search`, `/translate`,
and `/audit/{term}`) are fixed as of 2026-11-30. Their regression tests
now live as plain passing tests in `test_audit.py`, `test_translate.py`,
and `test_search.py`. `test_known_bugs.py` is kept as a historical index
of where each one moved, in case a future regression needs an
`xfail(strict=True)` test of its own again.

## A second test suite also lives in this folder

`test.py`, `integration_tests.py`, `test_acl_integration.py`,
`test_export_integration.py`, `test_population_credentials.py`,
`test_language_catalog.py`, and `docker-compose-test.yml` (note the
hyphen, not a dot — a different file from this suite's
`docker-compose.test.yml`) belong to a separate integration-test suite
that merged in from `main` alongside this one. It uses a different
setup:

## Running Unit Tests
```bash
python -m pytest -v test.py
```

## Setup for Integration Tests
```bash
docker compose -f docker-compose-test.yml up
# Wait ~30 seconds for Neo4j, frontend, and api to be ready
```

## Running Integration Tests

```bash
python -m pytest -v integration_tests.py
```

## Adding new integration tests
In ```integration_test.py``` create a new test function:
```python
#Function name must begin with 'test' or pytest will not detect it.
 def test_function_name_here(client, test_driver):

    #Call api endpoints using
    response = client.get("/example_path")
    assert response.status_code == 200
 ```
