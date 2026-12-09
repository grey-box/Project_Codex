"""
Codex Translation API
=====================
FastAPI service that sits between the CLI (or any HTTP client) and the
Neo4j-backed translation engine.

All business logic lives in codex/.  This file only:
  - Defines request / response shapes (Pydantic models)
  - Routes HTTP calls to the right backend function
  - Formats errors consistently

Endpoints
---------
  GET  /health              Liveness check — API + Neo4j
  POST /translate           Translate a drug term
  GET  /audit/{term}        Quality audit (missing translations / brands)
  POST /demo/load           Load built-in sample data
  POST /packs/load          Upload and load a language pack JSON
  GET  /languages           List language codes that have data in Neo4j
"""

from __future__ import annotations

import os
import sys
import tempfile
import logging
from typing import Any, Dict, List, Optional

from fastapi import APIRouter, Depends, FastAPI, HTTPException, UploadFile, File, status, Query
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse, StreamingResponse
from contextlib import asynccontextmanager
from pathlib import Path
import ast
from pydantic import BaseModel
from dotenv import load_dotenv

from neo4j_sources.source_data import source_data
import ocr.schemas as schemas
from ocr.config import LOGGER_NAME
from ocr.extract_text_with_ocr import extract_text_with_ocr
from ocr.scan_and_clean_uploadfile import scan_and_clean_uploadfile

# ── Load .env before importing codex (which reads env vars at module level) ──
load_dotenv(os.path.join(os.path.dirname(__file__), ".env"))

# ── Import backend package ───────────────────────────────────────────────────
try:
    from codex.services.translation_service import (
        translate,
        load_language_pack,
    )
    from codex.neo4j_driver import (
        driver,
        language_exists,
        find_missing_translations,
        find_missing_brands,
        get_equivalent_brands,
        search_database,
        resolve_to_base_term,
        get_translation_data,
        get_countries_for_term,
        get_languages_for_term,
        get_countries_for_brand,
        get_languages_for_brand,
        resolve_ocr,
    )
except Exception as exc:
    logging.critical("Failed to import codex backend: %s", exc)
    raise exc

# ── App setup ────────────────────────────────────────────────────────────────
router = APIRouter(prefix="/ocrmatching", tags=["ocrmatching"])
logging.basicConfig(level=logging.INFO, format="%(levelname)s  %(name)s  %(message)s")
log = logging.getLogger("codex.api")

TARGET_FOLDER_PATH = Path("./codex/language_packs")
@asynccontextmanager
async def lifespan(app: FastAPI):
    print(f"Scanning directory: {TARGET_FOLDER_PATH.resolve()}")
    
    if TARGET_FOLDER_PATH.exists() and TARGET_FOLDER_PATH.is_dir():
        # Iterate over every file in the target folder
        for file_path in TARGET_FOLDER_PATH.iterdir():
            if file_path.is_file():
                print(f"Found file: {file_path.name}")
                
                # Open the local file from disk
                with open(file_path, "rb") as f:
                    # Construct a FastAPI UploadFile object dynamically
                    upload_file = UploadFile(
                        filename=file_path.name,
                        file=f
                    )
                    
                    # Call your load_pack function for each file
                    await load_pack(upload_file)
    else:
        print(f"Warning: Directory '{TARGET_FOLDER_PATH}' does not exist.")

    yield 

app = FastAPI(
    title="Codex Medical Translation API",
    description="Translate drug names across languages and countries using Neo4j.",
    version="1.0.0",
    lifespan=lifespan
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["http://localhost:9000",
                   "http://localhost:9001",
                   "http://localhost:9002",
                   "http://localhost:9003",
                   "http://localhost:9004",
                   "http://localhost:9005",
                   "http://localhost:9006",
                   "http://localhost:9007",
                   "http://localhost:9008",
                   "http://localhost:9009",
                   "http://localhost:9010"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


class SourceSelection(BaseModel):
    selectedSources: List[str]
    DBAPIKey: str
    ICDID: str
    ICDSecret: str

@app.post(
    "/api/populate-sources",
    tags=["data"]
)
async def handle_populate(data: SourceSelection):
    sources = data.selectedSources
    drugbankAPIKey = data.DBAPIKey
    icdID = data.ICDID
    icdSecret= data.ICDSecret
    return StreamingResponse(
        source_data(sources, drugbankAPIKey, icdID, icdSecret),
        media_type="application/x-ndjson",
        headers={
            "Cache-Control": "no-cache",
            "X-Accel-Buffering": "no", 
            "Connection": "keep-alive",
        }
    )

# ── Request / response models ────────────────────────────────────────────────

class SearchResponse(BaseModel):
    source_id: str
    source_name: str
    name: str
    brand: Optional[str]
    type: str
    country: str
    language: str
    uploaded_at: str

class TranslateRequest(BaseModel):
    term: str
    lang: str
    country: str

    model_config = {"json_schema_extra": {"example": {
        "term": "ibuprofen",
        "lang": "es",
        "country": "MX",
    }}}

class TranslationResult(BaseModel):
    translation: str
    language: str
    brand: Optional[str]
    country: Optional[str]


class TranslateResponse(BaseModel):
    canonical: str
    results: list[TranslationResult]


class AuditEntry(BaseModel):
    country: str
    country_name: str
    reason: Optional[str] = None


class BrandEntry(BaseModel):
    brand: str
    country: str
    country_name: str


class AuditResponse(BaseModel):
    term: str
    canonical: str
    missing_translations: list[AuditEntry]
    missing_brands: list[AuditEntry]
    equivalent_brands: list[BrandEntry]


class LanguagesResponse(BaseModel):
    languages: list[str]


class MessageResponse(BaseModel):
    message: str


class HealthResponse(BaseModel):
    status: str
    neo4j: bool
    api_version: str


# ── Routes ───────────────────────────────────────────────────────────────────

@app.get(
    "/health",
    response_model=HealthResponse,
    summary="Liveness check",
    tags=["meta"],
)
def health():
    """Returns API status and whether Neo4j is reachable."""
    neo4j_ok = False
    try:
        with driver.session() as session:
            result = session.run("RETURN 1 AS ok").single()
            neo4j_ok = result and result["ok"] == 1
    except Exception as exc:
        log.warning("Neo4j health check failed: %s", exc)

    return HealthResponse(
        status="ok" if neo4j_ok else "degraded",
        neo4j=neo4j_ok,
        api_version=app.version,
    )

@app.post(
    "/search",
    response_model=List[SearchResponse],
    tags=["translation"],
)
def search(term: str):
    search_results = []
    try:
        with driver.session() as session:
            results = search_database(session, term)
            if not results:
                return []
            for result in results:
                canonical = result[0]
                brand = result[1]
                if not brand:
                    countries = get_countries_for_term(session, canonical)
                    languages = get_languages_for_term(session, canonical)
                    if not countries:
                        countries = "US"
                    if not languages:
                        languages = "EN"
                    search_results.append(SearchResponse(
                        source_id="0",
                        source_name="",
                        name=canonical,
                        # Include brand name even if generic drug is searched
                        brand=brand,
                        type="drug",
                        country=countries,
                        language=languages,
                        uploaded_at=""
                    ))
                else:
                    countries = get_countries_for_brand(session, brand)
                    languages = get_languages_for_brand(session, brand)
                    if not countries:
                        countries = "US"
                    if not languages:
                        languages = "EN"
                    search_results.append(SearchResponse(
                        source_id="0",
                        source_name="",
                        name=canonical,
                        brand=brand,
                        type="brand name drug",
                        country=countries,
                        language=languages,
                        uploaded_at=""
                    ))
    except Exception as exc:
        log.exception("search raised an unexpected error")
        raise HTTPException(status_code=500, detail=str(exc))
    
    return search_results

@app.post(
    "/translate",
    response_model=TranslateResponse,
    summary="Translate a drug term",
    tags=["translation"],
)
def translate_term(body: TranslateRequest):
    """
    Translate a medical term into the requested language.

    - Resolves brand names and fuzzy input to a canonical term first.
    - Falls back through configured language chains if no direct match.

    JSON SETUP
      incoming
      { "term": "ibuprofen", "source_lang": "en", "target_lang": "es", "country": "MX" }
      
      outgoing
      {
      "canonical": "ibuprofen",
      "results": [
        { "translation": "ibuprofeno", "language": "Spanish", "brand": "Advil", "country": "MX" }
      ]
      }
    """
    log.info("Translate  term=%r  lang=%s  country=%s", body.term, body.lang, body.country)

    try:
        raw_data = translate(term=body.term, lang=body.lang, country=body.country)
        if isinstance(raw_data, str):
            raw = ast.literal_eval(raw_data)
        else:
            raw = raw_data
    except Exception as exc:
        log.exception("translate() raised an unexpected error")
        raise HTTPException(status_code=500, detail=str(exc))

    raw_results = raw.get("results", []) if isinstance(raw, dict) else []
    target_lang_str = (body.lang or "").strip().lower()
    # Build dynamic language map
    LANGUAGE_MAP = {
        "fr": "french",
        "es": "spanish",
        "en": "english",
        "ru": "russian",
        "uk": "ukrainian",
    }
    mapped_lang_name = LANGUAGE_MAP.get(target_lang_str, target_lang_str)

    results = [
        TranslationResult(
            translation=r.get("translation", ""),
            language=r.get("language", ""),
            brand=r.get("brand"),
            country=r.get("country"),
        )
        for r in raw_results
        if (
            not body.lang 
            or str(r.get("language", "")).lower() == target_lang_str
            or str(r.get("lang_code", "")).lower() == target_lang_str
            or str(r.get("language_code", "")).lower() == target_lang_str
            or str(r.get("language", "")).lower() == mapped_lang_name
        )
        and (
            not body.country 
            or str(r.get("country", "")).lower() == body.country.lower()
        )
    ]

    return TranslateResponse(
        canonical=body.term,
        results=results,
    )

@app.post(
    "/packs/load",
    response_model=MessageResponse,
    status_code=status.HTTP_201_CREATED,
    summary="Upload and load a language pack",
    tags=["data"],
)
async def load_pack(file: UploadFile = File(...)):
    """
    Upload a language pack JSON file and load it into Neo4j.

    The file must follow the standard pack format:
    ```json
    {
      "language": {"code": "pt", "name": "Portuguese"},
      "terms": [
        {
          "canonical": "Ibuprofen",
          "entries": [
            {"translation": "ibuprofeno", "country": "BR", "brand": "Advil"}
          ]
        }
      ]
    }
    ```
    """
    if not file.filename or not file.filename.endswith(".json"):
        raise HTTPException(status_code=400, detail="File must be a .json language pack")

    log.info("Loading language pack: %s", file.filename)

    # Write to a temp file so load_language_pack() (which expects a path) works
    try:
        content = await file.read()
        with tempfile.NamedTemporaryFile(suffix=".json", delete=False) as tmp:
            tmp.write(content)
            tmp_path = tmp.name

        message = load_language_pack(tmp_path)
        return MessageResponse(message=message)
    except Exception as exc:
        log.exception("load_pack failed")
        raise HTTPException(status_code=500, detail=str(exc))
    finally:
        if "tmp_path" in locals() and os.path.exists(tmp_path):
            os.unlink(tmp_path)


@app.get(
    "/languages",
    response_model=LanguagesResponse,
    summary="List languages with data in Neo4j",
    tags=["meta"],
)
def list_languages():
    """Returns every language code that has at least one translation node in Neo4j."""
    try:
        with driver.session() as session:
            records = session.run(
                "MATCH (l:Language) RETURN l.code AS code ORDER BY code"
            )
            codes = [r["code"] for r in records if r["code"]]
        return LanguagesResponse(languages=codes)
    except Exception as exc:
        log.exception("list_languages failed")
        raise HTTPException(status_code=500, detail=str(exc))

@app.post(
    "/ocrmatching",
    response_model=List[schemas.OCRExtractionResult],
    status_code=status.HTTP_200_OK,
    tags=["ocr"],
)
async def ocr_matching_endpoint(
    file: UploadFile = File(...),
) -> List[schemas.OCRExtractionResult]:
    try:
        cleaned_file = scan_and_clean_uploadfile(file)
        if cleaned_file is not None:
            extracted_texts = extract_text_with_ocr(cleaned_file)
            database_result_list = list()
            with driver.session() as session:
                for result in extracted_texts:
                    database_result = resolve_ocr(session, result["rec_text"])
                    if database_result is not None:
                        database_result_list.append(result)
            return database_result_list

        log.error("Could Not Read File")
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Could not read uploaded image file."
        )

    except HTTPException:
        raise
    except Exception as e:
        error_message = f"Error performing OCR extraction: {str(e)}"
        log.error(error_message)
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail=error_message
        )

# ── Entry point (for running directly) ──────────────────────────────────────
if __name__ == "__main__":
    import uvicorn
    port = int(os.getenv("API_PORT", 8000))
    log.info("Starting Codex API on port %d", port)
    uvicorn.run("api:app", host="0.0.0.0", port=port, reload=True)
