# Demo Language Packs

This directory contains hand-written JSON language packs used to map canonical pharmaceutical terms to localized generic names and regional brand names.

## File Structure & Schema

Each language pack is a single JSON file named `<language>_pack.json` (e.g., `english_pack.json`, `french_pack.json`).

### Top-Level Fields

| Field | Type | Description |
| --- | --- | --- |
| `language` | `Object` | Metadata identifying the target language (`code` and `name`). |
| `terms` | `Array<Object>` | A list of canonical medication objects containing regional translations and brand names. |

### `language` Object

| Key | Type | Example | Description |
| --- | --- | --- | --- |
| `code` | `String` | `"en"`, `"fr"` | ISO 639-1 two-letter language code. |
| `name` | `String` | `"English"`, `"French"` | Human-readable name of the language. |

### `terms` Array Items

Each object in the `terms` array represents a single active ingredient or medication:

| Key | Type | Example | Description |
| --- | --- | --- | --- |
| `canonical` | `String` | `"Paracetamol"`, `"Albuterol"` | The base reference identifier for the drug across all language packs. |
| `entries` | `Array<Object>` | `[{...}, {...}]` | Country-specific localized generic names and common brand names. May be empty (`[]`) if not yet translated. |

### `entries` Array Items

| Key | Type | Example | Description |
| --- | --- | --- | --- |
| `translation` | `String` | `"acetaminophen"`, `"paracétamol"` | The localized generic name used in the specified country (lowercase). |
| `country` | `String` | `"US"`, `"GB"`, `"FR"`, `"CA"`, `"BE"` | ISO 3166-1 alpha-2 two-letter country code. |
| `brand` | `String` | `"Tylenol"`, `"Calpol"` | A recognizable commercial brand name sold in that country. |

### Example Snippet 

```json
{
    "language": {
        "code": "en",
        "name": "English"
    },
    "terms": [
        {
            "canonical": "Paracetamol",
            "entries": [
                {"translation": "acetaminophen", "country": "US", "brand": "Tylenol" },
                {"translation": "paracetamol", "country": "GB", "brand": "Calpol" },
                {"translation": "acetaminophen", "country": "CA", "brand": "Tylenol" }
            ]
        }
    ]
}
```

---

## Handling US vs. International Generic Names

Because active ingredients often have different official generic names depending on the jurisdiction—specifically **USAN** (United States Adopted Names) versus **INN** (International Nonproprietary Names)—translations are explicitly mapped per country inside each term's `entries` array rather than relying on automated 1-to-1 string translation.

### Guidelines for Contributors

1. **Keep `canonical` Consistent Across Packs:**
   Use the exact same `canonical` string across every language pack so entries align reliably (note that existing canonicals use a mix of INN like `Paracetamol` and USAN like `Albuterol`).
2. **Map Regional Generic Variants Explicitly:**
   Do not assume a single translation applies to all countries sharing a language. Always check whether the target country uses the USAN-derived name or the INN-derived name:
   * **Paracetamol vs. Acetaminophen:** Use `acetaminophen` / `acétaminophène` for North America (`US`, `CA`), and `paracetamol` / `paracétamol` for European markets (`GB`, `BE`). *(Note: Verify local clinical usage when adding new entries—for example, `FR` typically uses `paracétamol` rather than `acétaminophène`.)*
   * **Albuterol vs. Salbutamol:** Use `albuterol` for `US`, and `salbutamol` for `GB`, `CA`, and European regions.
3. **Pair with a Local `brand` Name:**
   Because brand names vary even between countries that share the same generic name (e.g., Cetirizine is sold as `Zyrtec` in the US, `Zirtek` in the UK, and `Reactine` in Canada), verify that the `brand` value matches a product marketed in that specific `country` code.
4. **Incomplete Terms:**
   If a term has not yet been localized for a language pack, keep the `canonical` object in the `terms` array and leave `"entries": []` empty rather than guessing a translation.

---

## Adding a New Language Pack

1. Copy an existing pack (such as `english_pack.json`) to `<language>_pack.json`.
2. Update the `language.code` and `language.name` fields.
3. For every `canonical` item in `terms`, populate the `entries` array with the target countries (`country`), the locally accepted generic name (`translation`), and a common local commercial brand (`brand`).
4. Validate the file with a JSON linter before committing to ensure there are no trailing commas or syntax errors.