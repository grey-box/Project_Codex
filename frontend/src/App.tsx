import { useTranslation } from 'react-i18next'
import { useCallback, useEffect, useRef, useState } from 'react'
import { WorkspaceTools } from './components/layout/WorkspaceTools'
import { WorkspaceLayout } from './components/layout/WorkspaceLayout'
import { SearchBar } from './components/search/SearchBar'
import { ResultsTable } from './components/results/ResultsTable'
import { TranslationPanel } from './components/translation/TranslationPanel'
import type { SearchResultRow, TranslateResultRow, LanguageOption, CountryOption } from './types/codex'
import { LANGUAGE_COUNTRY_MAP, FALLBACK_LANGUAGES } from './types/codex'
import { getLanguageCatalog, searchDrug, translateDrug } from './services/api'
import { useToastError } from './services/toasts'

function App() {
  const { t, i18n } = useTranslation()
  const [searchQuery, setSearchQuery] = useState('')
  const [unfilteredResults, setSearchResults] = useState<SearchResultRow[]>([])
  const [selectedResult, setSelectedResult] = useState<SearchResultRow | null>(null)
  const [loadedLanguages, setLoadedLanguages] = useState<string[]>(FALLBACK_LANGUAGES)
  const [languageCountries, setLanguageCountries] = useState<Record<string, CountryOption[]>>(LANGUAGE_COUNTRY_MAP)
  const [availableLanguages, setAvailableLanguages] = useState<string[]>(FALLBACK_LANGUAGES)
  const [selectedLanguages, setSelectedLanguages] = useState<string[]>(FALLBACK_LANGUAGES)
  const [searchLanguage, setSearchLanguage] = useState('all')
  const [targetLanguage, setTargetLanguage] = useState('es')
  const [targetCountry, setTargetCountry] = useState('MX')
  const [translatedName, setTranslatedName] = useState('')
  const [translatedBrand, setTranslatedBrand] = useState('')
  const [fallbackLanguage, setFallbackLanguage] = useState<string | null>(null)
  const [translateError, setTranslateError] = useState('')
  const [searchError, setSearchError] = useState('')
  const [hasQueryError, setHasQueryError] = useState(false)
  const activeToastError =
      hasQueryError ? t('tools.searchRequired') : searchError || undefined
  useToastError(activeToastError)
  const [isLoading, setIsLoading] = useState(false)
  const [isTranslating, setIsTranslating] = useState(false)
  const [hasSearched, setHasSearched] = useState(false)
  const [searchedQuery, setSearchedQuery] = useState('')
  const searchRequest = useRef<AbortController | null>(null)
  const translationRequest = useRef<AbortController | null>(null)

  useEffect(() => () => {
    searchRequest.current?.abort()
    searchRequest.current = null
    translationRequest.current?.abort()
    translationRequest.current = null
  }, [])

  const handleSearchQueryChange = (query: string) => {
    if (searchRequest.current) {
      searchRequest.current.abort()
      searchRequest.current = null
      setIsLoading(false)
      setHasSearched(false)
      setSearchedQuery('')
    }
    setSearchQuery(query)
    setHasQueryError(false)
  }

  const clearTranslation = () => {
    translationRequest.current?.abort()
    translationRequest.current = null
    setIsTranslating(false)
    setTranslatedName('')
    setTranslatedBrand('')
    setFallbackLanguage(null)
    setTranslateError('')
  }

  const getLanguageLabel = (code: string) => {
    const raw = code.trim()
    const normalized = raw.toLowerCase()

    let label = raw
    if (normalized.length <= 3) {
      try {
        const displayNames = new Intl.DisplayNames([i18n.language], { type: 'language' })
        label = displayNames.of(normalized) ?? normalized.toUpperCase()
      } catch {
        label = normalized.toUpperCase()
      }
    }
    return label.charAt(0).toUpperCase() + label.slice(1)
  }

  const availableCountries = (languageCountries[targetLanguage] ?? []).map(country => ({
    ...country, label: new Intl.DisplayNames([i18n.language], { type: 'region' }).of(country.code) ?? country.label,
  }))

  const getFirstCountryForLanguage = (langCode: string): string => {
    const available = languageCountries[langCode] ?? []
    return available.length > 0 ? available[0].code : ''
  }

  const handleLanguageChange = (newLang: string) => {
    const newCountry = getFirstCountryForLanguage(newLang)
    setTargetLanguage(newLang)
    setTargetCountry(newCountry)
    clearTranslation()
  }

  const loadLanguages = useCallback(async (isActive: () => boolean) => {
    try {
      const catalog = await getLanguageCatalog()
      const nextLanguages = catalog.languages
      if (!isActive()) return
      setLoadedLanguages(nextLanguages)
      setLanguageCountries(catalog.countries ?? LANGUAGE_COUNTRY_MAP)
      setAvailableLanguages(nextLanguages)
      setSelectedLanguages(nextLanguages)
      setTargetLanguage((current) => (nextLanguages.includes(current) ? current : nextLanguages[0]))
    } catch {
      if (!isActive()) return
      setLoadedLanguages(FALLBACK_LANGUAGES)
      setAvailableLanguages(FALLBACK_LANGUAGES)
      setSelectedLanguages(FALLBACK_LANGUAGES)
      setTargetLanguage((current) => (FALLBACK_LANGUAGES.includes(current) ? current : FALLBACK_LANGUAGES[0]))
    }
  }, [])

  useEffect(() => {
    let isActive = true
    loadLanguages(() => isActive)
    return () => {
      isActive = false
    }
  }, [loadLanguages])

  useEffect(() => {
    const countries = languageCountries[targetLanguage] ?? []
    setTargetCountry(current => countries.some(country => country.code === current) ? current : countries[0]?.code ?? '')
  }, [languageCountries, targetLanguage])

  const hasActiveLanguageMatch = (
    itemLanguageString: string | null | undefined,
    activeLanguages: string[],
    selectedSearchLanguage: string = 'all'
  ): boolean => {
    // Keep medications without language information in the general search.
    if (!itemLanguageString?.trim()) {
      return selectedSearchLanguage.toLowerCase().trim() === 'all'
    }

    const activeNormalized = activeLanguages.map((l) => l.toLowerCase().trim())
    const itemLangs = itemLanguageString
      .split(',')
      .map((lang) => lang.trim().toLowerCase())

    const matchesActiveLanguages = itemLangs.some((lang) =>
      activeNormalized.includes(lang)
    )

    if (!matchesActiveLanguages) {
      return false
    }

    const searchLangNormalized = selectedSearchLanguage.toLowerCase().trim()
    if (searchLangNormalized !== 'all') {
      return itemLangs.includes(searchLangNormalized)
    }

    return true
  }

  const handleCheckboxToggle = (code: string) => {
    setSelectedLanguages((prev) =>
      prev.includes(code) ? prev.filter((c) => c !== code) : [...prev, code]
    )
  }

  const handleSelectAll = () => {
    setSelectedLanguages([...loadedLanguages])
  }

  const handleDeselectAll = () => {
    setSelectedLanguages([])
  }

  const handleApplyLanguageFilter = () => {
    const filtered = loadedLanguages.filter((code) => selectedLanguages.includes(code))
    setAvailableLanguages(filtered)
    if (!filtered.includes(targetLanguage) && filtered.length > 0) {
      handleLanguageChange(filtered[0])
    }

    if (selectedResult && !hasActiveLanguageMatch(selectedResult.language, filtered, searchLanguage)) {
      setSelectedResult(null)
      clearTranslation()
    }
  }

  const handleResetLanguages = () => {
    setSelectedLanguages([...loadedLanguages])
    setAvailableLanguages([...loadedLanguages])
    setSearchLanguage('all')
  }

  const searchResults = unfilteredResults.filter((item) =>
    hasActiveLanguageMatch(item.language, availableLanguages, searchLanguage)
  )
  const hasBrand = searchResults.some((item) => Boolean(item.brand))

  const extractTranslatedName = (rows: TranslateResultRow[]) => {
    const names = rows
      .map((row) => row.translation)
      .filter((name): name is string => Boolean(name && name.trim()))

    if (names.length === 0) return '-'
    return Array.from(new Set(names)).join(', ')
  }

  const extractTranslatedBrand = (rows: TranslateResultRow[]) => {
    const brands = rows
      .map((row) => row.brand)
      .filter((brand): brand is string => Boolean(brand && brand.trim()))

    if (brands.length === 0) return '-'
    return Array.from(new Set(brands)).join(', ')
  }

  const handleSearch = async (query = searchQuery) => {
    if (!query.trim()) {
      setHasQueryError(true)
      document.getElementById('drug-search')?.focus()
      return
    }
    setHasQueryError(false)

    searchRequest.current?.abort()
    const controller = new AbortController()
    searchRequest.current = controller
    clearTranslation()
    setHasSearched(true)
    setSearchedQuery(query.trim())
    setIsLoading(true)
    setSearchError('')
    setTranslateError('')
    setSearchResults([])
    setSelectedResult(null)
    setTranslatedName('')
    setTranslatedBrand('')

    try {
      const data = await searchDrug(query, controller.signal)
      if (controller.signal.aborted || searchRequest.current !== controller) return
      setSearchResults(data)
    } catch (err) {
      if (controller.signal.aborted || searchRequest.current !== controller) return
      setSearchError(err instanceof Error ? err.message : t('tools.searchFailed'))
      setSearchResults([])
    } finally {
      if (searchRequest.current === controller) {
        searchRequest.current = null
        setIsLoading(false)
      }
    }
  }

  const handleTranslateSelected = async () => {
    if (!selectedResult) {
      setTranslateError(t('tools.selectResult'))
      return
    }

    const validCountries = (languageCountries[targetLanguage] ?? []).map((c) => c.code)
    const finalCountry = validCountries.includes(targetCountry)
      ? targetCountry
      : getFirstCountryForLanguage(targetLanguage)

    translationRequest.current?.abort()
    const controller = new AbortController()
    translationRequest.current = controller
    setIsTranslating(true)
    setTranslateError('')
    setTranslatedName('')
    setTranslatedBrand('')
    setFallbackLanguage(null)

    try {
      const payload = await translateDrug(selectedResult.name, targetLanguage, finalCountry, controller.signal)
      if (controller.signal.aborted || translationRequest.current !== controller) return
      const results = payload.results ?? []
      const name = results.length > 0 ? extractTranslatedName(results) : '-'
      const brand = results.length > 0 ? extractTranslatedBrand(results) : '-'
      setTranslatedName(name)
      setTranslatedBrand(brand)
      setFallbackLanguage(payload.fallback_used ? (payload.used_language ?? null) : null)
      if (results.length === 0 || name === '-') {
        setTranslateError(t('tools.noTranslation'))
      }
    } catch (err) {
      if (!controller.signal.aborted && translationRequest.current === controller) {
        setTranslateError(err instanceof Error ? err.message : t('tools.translationFailed'))
      }
    } finally {
      if (translationRequest.current === controller) {
        translationRequest.current = null
        setIsTranslating(false)
      }
    }
  }

  const languages: LanguageOption[] = availableLanguages.map((code) => ({
    code,
    label: getLanguageLabel(code),
  }))

  const allLoadedLanguages: LanguageOption[] = loadedLanguages.map((code) => ({
    code,
    label: getLanguageLabel(code),
  }))

  return (
    <WorkspaceLayout languages={allLoadedLanguages} onImportSuccess={() => loadLanguages(() => true)}
      onSelectTerm={handleSearchQueryChange} currentSearchLanguage={searchLanguage}>
      <main id="main-content" className="workspace-main">
        <div className="workspace-results-layout">
          <div className="workspace-primary">
            <section className="workspace-intro" aria-labelledby="workspace-title">
              <div>
                <h1 id="workspace-title">{t('workspace.medications')}</h1>
              </div>
            </section>
            <section className="workspace-surface workspace-search-surface" aria-label={t('home.searchTitle')}>
              <SearchBar searchLanguage={searchLanguage} onSearchLanguageChange={(language) => {
                setSearchLanguage(language)
                setSelectedResult(null)
                clearTranslation()
              }} searchQuery={searchQuery} onSearchQueryChange={handleSearchQueryChange}
                queryError={hasQueryError ? t('tools.searchRequired') : undefined}
                onSearch={handleSearch} isLoading={isLoading} languages={languages} />
              {availableLanguages.length < loadedLanguages.length && (
                <div className="workspace-filter-notice">
                  <span>{t('workspace.activeLanguages', { languages: availableLanguages.map(l => l.toUpperCase()).join(', ') || '—' })}</span>
                  <button type="button" onClick={handleResetLanguages}>{t('workspace.resetLanguages')}</button>
                </div>
              )}
            </section>
            <ResultsTable results={searchResults} selectedResult={selectedResult}
              query={searchedQuery} tools={<WorkspaceTools
                allLoadedLanguages={allLoadedLanguages}
                selectedLanguages={selectedLanguages}
                onToggleLanguage={handleCheckboxToggle}
                onSelectAllLanguages={handleSelectAll}
                onDeselectAllLanguages={handleDeselectAll}
                onApplyLanguageFilter={handleApplyLanguageFilter}
              />}
              onRetry={() => handleSearch(searchedQuery)} onSelectResult={(result) => {
                setSelectedResult(result)
                clearTranslation()
              }} hasBrand={hasBrand} searchError={searchError} isLoading={isLoading} hasSearched={hasSearched} />
          </div>
          <aside id="medication-details" tabIndex={-1} className="workspace-surface workspace-translation" aria-label={t('workspace.translateTitle')}>
            {selectedResult ? (
              <TranslationPanel selectedResult={selectedResult} targetLanguage={targetLanguage}
                targetCountry={targetCountry} onTargetLanguageChange={handleLanguageChange}
                onTargetCountryChange={(country) => {
                  setTargetCountry(country)
                  clearTranslation()
                }} onTranslate={handleTranslateSelected} isTranslating={isTranslating}
                languages={languages} availableCountries={availableCountries}
                translatedName={translatedName} translatedBrand={translatedBrand} translateError={translateError}
                fallbackLanguage={fallbackLanguage} />
            ) : (
              <div className="workspace-translation-empty">
                <p className="workspace-eyebrow">{t('workspace.stepThree')}</p>
                <h2>{t('workspace.translateTitle')}</h2>
                <div className="workspace-empty-icon" aria-hidden="true">Aa <span>↔</span> 文</div>
                <h3>{t('workspace.selectTitle')}</h3>
                <p>{t('workspace.selectDescription')}</p>
              </div>
            )}
          </aside>
        </div>
      </main>
    </WorkspaceLayout>
  )
}

export default App
