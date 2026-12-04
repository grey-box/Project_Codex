import type {
  LanguagesResponse,
  SearchResponse,
  TranslateResponse,
} from '../types/codex'
import { FALLBACK_LANGUAGES } from '../types/codex'
import { getAuthHeaders, setAccessToken } from './session'

// Set this to the development computer's LAN URL when testing on a phone.
export const API_BASE_URL = (import.meta.env.VITE_API_BASE_URL || 'http://localhost:8000').replace(/\/$/, '')

// Matches the team's ACL branch contract; the backend must expose /auth.
export async function loginUser(email: string, password: string): Promise<void> {
  const response = await fetch(`${API_BASE_URL}/auth`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password }),
  })
  const data = await response.json().catch(() => null)
  if (!response.ok) throw new Error(typeof data?.detail === 'string' ? data.detail : 'Sign-in is unavailable on this backend.')
  if (typeof data?.access_token !== 'string' || !data.access_token.trim()) throw new Error('The server did not return an access token.')
  setAccessToken(data.access_token)
}

/**
 * Fetches available language codes that have data in Neo4j.
 */
export async function getLanguageCatalog(): Promise<LanguagesResponse> {
  try {
    const response = await fetch(`${API_BASE_URL}/languages`, { headers: getAuthHeaders() })
    if (!response.ok) {
      console.warn('Using fallback languages: failed to load languages')
      return { languages: FALLBACK_LANGUAGES }
    }
    const data = (await response.json()) as LanguagesResponse
    return Array.isArray(data.languages) && data.languages.length > 0
      ? data
      : { languages: FALLBACK_LANGUAGES }
  } catch (error) {
    console.warn('Using fallback languages due to error:', error)
    return { languages: FALLBACK_LANGUAGES }
  }
}

/**
 * Searches for a drug / medical term in Neo4j.
 */
export async function searchDrug(query: string, signal?: AbortSignal): Promise<SearchResponse[]> {
  const response = await fetch(
    `${API_BASE_URL}/search/${encodeURIComponent(query.toLowerCase())}`,
    {
      method: 'POST',
      signal,
      headers: {
        'Content-Type': 'application/json',
        ...getAuthHeaders(),
      },
      body: JSON.stringify({
        query: query,
        limit: 20,
      }),
    }
  )

  // POST /search/{term} answers 404 ("Translation term not found.") when no
  // medication matches. That is an ordinary empty result, not a failure, so
  // return no results and let the UI show its "no matching medications" state.
  if (response.status === 404) {
    return []
  }

  if (!response.ok) {
    const errorBody = await response.json().catch(() => null)
    throw new Error(errorBody?.detail ?? 'Failed to search')
  }

  const data = await response.json()
  if (Array.isArray(data)) {
    return data as SearchResponse[]
  }
  return data ? [data as SearchResponse] : []
}

/**
 * Translates a drug term to a destination language and country.
 */
export async function translateDrug(
  term: string,
  lang: string,
  country: string,
  signal?: AbortSignal
): Promise<TranslateResponse> {
  const response = await fetch(`${API_BASE_URL}/translate`, {
    method: 'POST',
    signal,
    headers: {
      'Content-Type': 'application/json',
      ...getAuthHeaders(),
    },
    body: JSON.stringify({
      term,
      lang,
      country,
    }),
  })

  if (!response.ok) {
    const errorBody = await response.json().catch(() => null)
    throw new Error(errorBody?.detail ?? 'Translation request failed')
  }

  return (await response.json()) as TranslateResponse
}

/**
 * Scans an image file using OCR and extracts medical terms with fuzzy matching.
 */
export async function scanOcrImage(file: File, sourceLanguage?: string, signal?: AbortSignal): Promise<import('../types/codex').OcrResultItem[]> {
  const formData = new FormData()
  formData.append('file', file)
  if (sourceLanguage && sourceLanguage !== 'all') {
    formData.append('source_language', sourceLanguage)
  }

  const response = await fetch(`${API_BASE_URL}/ocrmatching/`, {
    method: 'POST',
    headers: getAuthHeaders(),
    body: formData,
    signal,
  })

  if (!response.ok) {
    const errData = await response.json().catch(() => null)
    throw new Error(errData?.detail || 'OCR extraction failed')
  }

  const data = await response.json()
  if (Array.isArray(data)) {
    return data
  } else if (data && Array.isArray(data.results)) {
    return data.results
  }
  return []
}
