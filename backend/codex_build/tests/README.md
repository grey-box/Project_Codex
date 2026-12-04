## Authentication Integration Coverage

The integration test suite includes coverage for the complete administrator authentication flow using the Neo4j test database.

The tests verify login through `/auth`, JWT generation with the `administrator` role, and access to the protected `/users` endpoint.

Additional authentication coverage verifies that incorrect passwords and unknown users are rejected with `401`, unauthenticated requests to `/users` are rejected with `401`, and authenticated medical professionals are denied access to administrator-only user routes with `403`.

## CRUD Integration Coverage

The integration test suite includes coverage for the access-list user CRUD workflow using the Neo4j test database.

Current CRUD coverage verifies that an authenticated administrator can create users, retrieve users, list users, update user information, change assigned roles, and delete users through the protected API endpoints.

The tests verify persistence by retrieving users after create, update, and role-change operations, and by confirming that deleted users can no longer be retrieved.

During role-update testing, a response validation issue was identified because the API response was missing the `affiliation` field required by the `UserResponse` model. The backend response was corrected.

## Running Integration Tests

### Primary workflow: Docker test environment

From `backend/codex_build/tests`, start the disposable Neo4j test database and the test runner:

```bash
docker compose -f docker-compose-test.yml up
# this may take a few moments
```

Wait until the test-runner container is initialized, then:

```bash
docker compose -f docker-compose-test.yml exec test-runner pytest -v ../app/tests/integration_tests.py
```

This allows for tests to be changed and run the above command multiple times without restarting the docker container.

The compose file supplies everything the suite needs: the `neo4j-test` database, `TESTING=true` (no demo data or default administrator seeding), a fixed test-only `JWT_SECRET_KEY`, and the test administrator credentials (`TEST_ADMIN_EMAIL` / `TEST_ADMIN_PASSWORD`). These credentials exist only in the test configuration; the application never creates an administrator unless `DEFAULT_ADMIN_EMAIL` and `DEFAULT_ADMIN_PASSWORD` are set.

### Alternative: local pytest

If you already run Neo4j locally with a database named `neo4j-test`, you can run the suite directly from `backend/codex_build/tests`:

```bash
pip install -r requirements-test.txt
TESTING=true TEST_NEO4J_DATABASE=neo4j-test \
NEO4J_URI=bolt://localhost:7687 NEO4J_USER=neo4j NEO4J_PASSWORD=changeme \
python -m pytest -v integration_tests.py
```

The suite refuses to run against any database other than `TEST_NEO4J_DATABASE`, because it deletes all data before and after the run. OCR libraries are stubbed in the test module, so they do not need to be installed locally.

### Running grouped tests
By default the above pytest command will run all tests Within `integration_tests.py`. Tests on similar functions are grouped using pytest marks. To run with these marks, add the following option to the exec command.
```bash
    pytest -m [arg]
```

#### Currently supported args include:
- **health**: Tests only api health.
- **packs**: Test cases for loading language packs, including validation and error handling.
- **fuzzy**: Test cases for fuzzy search.
- **auth**: Test cases for user and admin authentication.
- **regression**: Regression tests for known backend bugs (ported from Joshua's API test suite).

## Adding new integration tests

In `integration_tests.py` create a new test function:

```python
# Function name must begin with 'test' or pytest will not detect it.
def test_function_name_here(client, test_driver):
    response = client.get("/example_path")
    assert response.status_code == 200
```

Keep in mind that some API endpoints require permissions. Include `admin_headers` or `user_headers` when testing protected routes:

```python
# Swap with user_headers if you want to test a medical professional's access level
def test_function_name_here(client, test_driver, admin_headers):
    response = client.get("/example_path", headers=admin_headers)
    assert response.status_code == 200
```

## Corner-Case and Safeguard Coverage

The integration test suite includes error-handling and administrator safeguard coverage for the access-list API.

Current coverage verifies that duplicate user creation returns `409`, missing required user fields return `422`, nonexistent user and role operations return `404`, and invalid authentication tokens return `401`.

Administrator safeguards prevent an administrator from deleting their own account and prevent the last administrator from being demoted through either the dedicated role endpoint or the general user update endpoint. Demotion is still allowed when another administrator remains.

Authentication also validates the user against the current Neo4j database state. Tokens belonging to deleted users are rejected with `401`, and previously issued administrator tokens use the current database role for the user so a demoted administrator immediately loses administrator access.
## Dependency note: bcrypt

The backend pins `bcrypt==4.3.0`. During the ACL merge (December 2026) `bcrypt==5.0.0` was tested: the integration suites passed, but creating a user with a password longer than 72 bytes returned HTTP 500 (`password cannot be longer than 72 bytes`), because bcrypt 5 raises instead of truncating. With 4.3.0, registration and login with a 100-byte password both succeed (bcrypt only uses the first 72 bytes). Moving to 5.x needs an explicit password-length rule first, such as a `422` for passwords over 72 bytes.
