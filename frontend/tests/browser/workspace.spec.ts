import { test, expect, type Page } from '@playwright/test'

// Deliberately synthetic records: these tests verify UI behavior, not clinical data.
const medications = [
  { name: 'Ibuprofen', language: 'EN', country: 'US' },
  { name: 'Ibuprofène', language: 'FR', country: 'FR' },
  { name: 'Ibuprofeno', language: 'ES', country: 'MX' },
].map((row, index) => ({ ...row, source_id: String(index), source_name: 'Test fixture', brand: null, type: 'ingredient', uploaded_at: '' }))

async function fixture(page: Page) {
  await page.route('http://localhost:8000/**', async route => {
    const path = new URL(route.request().url()).pathname
    const body = path === '/languages' ? { languages: ['en', 'es', 'fr'] }
      : path.startsWith('/search/') ? medications
      : { canonical: 'ibuprofen', results: [{ translation: 'Fixture translation', language: 'Spanish', country: 'MX', brand: 'Fixture brand' }] }
    await route.fulfill({ json: body })
  })
  await page.goto('/')
  await expect(page.getByRole('heading', { name: 'Start with a medication name' })).toBeVisible()
}


async function choose(page: Page, selector: string, value: string) {
  await page.locator(selector).click()
  await page.getByRole('option', { name: new RegExp(`\\(${value.toUpperCase()}\\)$`) }).click()
}

async function search(page: Page) {
  await page.getByLabel('Medication name', { exact: true }).fill('ibuprofen')
  await page.getByLabel('Medication name', { exact: true }).press('Enter')
  await expect(page.getByRole('button', { name: /^Ibuprofen(?: |$)/ })).toBeVisible()
}

test('search, keyboard selection, translation and destination changes', async ({ page }) => {
  await fixture(page)
  await search(page)
  const medication = page.getByRole('button', { name: 'Ibuprofen', exact: true })
  await medication.focus()
  await page.keyboard.press('Enter')
  await expect(medication).toHaveAttribute('aria-pressed', 'true')
  await page.getByRole('button', { name: 'Translate', exact: true }).click()
  await expect(page.locator('.workspace-translation-output dd').filter({ hasText: 'Fixture translation' })).toBeVisible()
  await choose(page, '#target-country', 'ES')
  await expect(page.locator('.workspace-translation-output dd')).toHaveCount(0)
})

test('language filters hide records and reset restores them without another search', async ({ page }) => {
  await fixture(page)
  await search(page)
  let searches = 0
  page.on('request', request => { if (new URL(request.url()).pathname.startsWith('/search/')) searches++ })
  await page.getByRole('button', { name: /Filter Languages/ }).click()
  await page.getByRole('checkbox', { name: /French/ }).uncheck()
  await page.getByRole('button', { name: /Apply Filter/ }).click()
  await expect(page.getByRole('button', { name: 'Ibuprofène', exact: true })).toHaveCount(0)
  await page.getByRole('button', { name: 'Reset to all languages' }).click()
  await expect(page.getByRole('button', { name: 'Ibuprofène', exact: true })).toBeVisible()
  expect(searches).toBe(0)
})

test('offline language options include the Russian and Ukrainian bundled packs', async ({ page }) => {
  await fixture(page)
  await page.route('**/languages', route => route.fulfill({ status: 503, json: { detail: 'Fixture unavailable' } }))
  await page.reload()
  await page.getByLabel('Search language', { exact: true }).click()
  await expect(page.getByRole('option')).toHaveText([
    'All languages', 'English (EN)', 'Spanish (ES)', 'French (FR)', 'Russian (RU)', 'Ukrainian (UK)',
  ])
  await page.keyboard.press('Escape')
  await page.getByRole('button', { name: 'Filter Languages (5/5)', exact: true }).click()
  await expect(page.getByRole('checkbox', { name: /Russian/ })).toBeChecked()
  await expect(page.getByRole('checkbox', { name: /Ukrainian/ })).toBeChecked()
})

test('loading, no matches, failed request and retry have distinct states', async ({ page }) => {
  await fixture(page)
  let release: () => void = () => {}
  const pending = new Promise<void>(resolve => { release = resolve })
  await page.route('**/search/*', async route => { await pending; await route.fulfill({ json: [] }) })
  await page.getByLabel('Medication name', { exact: true }).fill('missing')
  await page.getByRole('button', { name: 'Search', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'Searching…' })).toBeVisible()
  await expect(page.locator('.workspace-skeleton-row')).toHaveCount(4)
  release()
  await expect(page.getByRole('heading', { name: 'No matching medications' })).toBeVisible()
  await page.route('**/search/*', route => route.fulfill({ status: 503, json: { detail: 'Fixture unavailable' } }))
  await page.getByRole('button', { name: 'Search', exact: true }).click()
  await expect(page.getByRole('alert')).toContainText('Fixture unavailable')
  await expect(page.getByRole('heading', { name: 'Search unavailable' })).toBeVisible()
  await page.route('**/search/*', route => route.fulfill({ json: medications }))
  await search(page)
  await expect(page.getByRole('alert')).toHaveCount(0)
})

test('changing medication aborts its pending translation without an error toast', async ({ page }) => {
  await fixture(page)
  await search(page)
  let release: () => void = () => {}
  const pending = new Promise<void>(resolve => { release = resolve })
  await page.route('**/translate', async route => {
    await pending
    await route.fulfill({ json: { results: [{ translation: 'Stale translation' }] } })
  })
  await page.getByRole('button', { name: 'Ibuprofen', exact: true }).click()
  const request = page.waitForRequest('**/translate')
  await page.getByRole('button', { name: 'Translate', exact: true }).click()
  await request
  const cancelled = page.waitForEvent('requestfailed', request => new URL(request.url()).pathname === '/translate')
  await page.getByRole('button', { name: 'Ibuprofène', exact: true }).click()
  await cancelled
  release()
  await expect(page.getByRole('complementary', { name: 'Translate medication' })).toContainText('Ibuprofène')
  await expect(page.locator('.workspace-translation-output dd')).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Translate', exact: true })).toBeEnabled()
  await expect(page.getByRole('alert')).toHaveCount(0)
})

for (const width of [320, 390, 768, 1024, 1440]) {
  test(`workspace and utility controls fit at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 1000 })
    const errors: string[] = []
    page.on('pageerror', error => errors.push(error.message))
    await fixture(page)
    await search(page)
    await page.evaluate(() => document.fonts.ready)
    expect(await page.evaluate(() => Array.from(document.fonts).some(font => font.family === 'Geist' && font.status === 'loaded'))).toBe(true)
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
    await page.getByRole('button', { name: /Filter Languages/ }).click()
    await expect(page.getByRole('dialog', { name: 'Filter Active Languages' })).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(page.getByRole('dialog')).toHaveCount(0)
    await expect(page.getByRole('button', { name: /Filter Languages/ })).toBeFocused()
    if (width < 768) await page.getByRole('button', { name: 'Open navigation' }).click()
    await page.getByRole('button', { name: 'Populate sources', exact: true }).click()
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
    await page.keyboard.press('Escape')
    for (const name of ['Import Language File', 'Scan medication']) {
      await page.getByRole('button', { name, exact: true }).click()
      await expect(page.getByRole('dialog', { name: name === 'Scan medication' ? 'Scan Image for Drug Names (OCR)' : 'Import Language File', exact: true })).toBeVisible()
      await page.keyboard.press('Escape')
      await expect(page.getByRole('dialog', { name: 'Workspace tools', exact: true })).toHaveCount(width < 768 ? 1 : 0)
    }
    expect(errors).toEqual([])
  })
}

test('workspace copy follows the selected interface language', async ({ page }) => {
  await fixture(page)
  await page.getByRole('button', { name: 'English', exact: true }).click()
  await page.getByRole('button', { name: 'Spanish es', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'Medicamentos', exact: true })).toBeVisible()
  await expect(page.getByLabel('Nombre del medicamento', { exact: true })).toBeVisible()
})

test('desktop workspace follows the Purist split layout and results toolbar', async ({ page }, testInfo) => {
  await page.emulateMedia({ colorScheme: 'light' })
  await fixture(page)
  await search(page)
  await page.getByRole('button', { name: 'Ibuprofen', exact: true }).click()
  await page.getByRole('button', { name: 'Translate', exact: true }).click()
  await expect(page.locator('.workspace-translation-output')).toContainText('Fixture translation')
  const sidebar = await page.locator('.workspace-sidebar').boundingBox()
  const details = await page.getByRole('complementary', { name: 'Translate medication' }).boundingBox()
  const primary = await page.locator('.workspace-primary').boundingBox()
  expect(sidebar?.width).toBe(232)
  expect(details?.width).toBe(304)
  expect(details?.y).toBe(60)
  expect(details?.y).toBe(primary?.y)
  await expect(page.locator('.workspace-results-heading').getByRole('button', { name: /Filter Languages/ })).toBeVisible()
  await expect(page.locator('.workspace-result-query')).toHaveText('for “ibuprofen”')
  await expect(page.locator('.workspace-medication-facts')).toContainText('ingredient')
  await page.screenshot({ path: testInfo.outputPath('desktop-workspace.png'), fullPage: true })
  await page.setViewportSize({ width: 390, height: 844 })
  const medication = page.getByRole('button', { name: /^Ibuprofen(?: |$)/ })
  await expect(medication).toHaveAttribute('aria-pressed', 'true')
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  await page.screenshot({ path: testInfo.outputPath('mobile-workspace.png'), animations: 'disabled' })
})

test('long medication and brand names fit narrow and tablet layouts', async ({ page }) => {
  await fixture(page)
  const longName = 'SyntheticMedicationName'.repeat(8)
  await page.route('**/search/*', route => route.fulfill({ json: [{ ...medications[0], name: longName, brand: 'SyntheticBrand'.repeat(8) }] }))
  for (const width of [320, 768]) {
    await page.setViewportSize({ width, height: 844 })
    await page.getByLabel('Medication name', { exact: true }).fill('synthetic')
    await page.getByRole('button', { name: 'Search', exact: true }).click()
    await page.getByRole('button', { name: new RegExp(`^${longName}`) }).click()
    await expect(page.locator('.workspace-selected')).toContainText(longName)
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  }
})

test('mobile navigation traps focus, dismisses and keeps search state', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await fixture(page)
  await search(page)
  const toggle = page.getByRole('button', { name: 'Open navigation', exact: true })
  const drawer = page.getByRole('dialog', { name: 'Workspace tools', exact: true })
  await expect(drawer).toHaveCount(0)
  const menuBounds = await toggle.boundingBox()
  const languageBounds = await page.locator('header').getByRole('button', { name: 'English', exact: true }).boundingBox()
  expect(menuBounds!.x).toBeGreaterThanOrEqual(languageBounds!.x + languageBounds!.width)
  expect(menuBounds!.x + menuBounds!.width).toBe(390 - 16)
  await expect(page.getByRole('button', { name: 'Collapse sidebar', exact: true })).toHaveCount(0)
  await toggle.click()
  await expect(drawer.getByRole('button', { name: 'Close navigation', exact: true })).toBeFocused()
  await expect(page.locator('.workspace-content')).toHaveAttribute('inert', '')
  await page.screenshot({ path: testInfo.outputPath('mobile-navigation.png') })
  await drawer.getByRole('link', { name: 'Medical Codex', exact: true }).focus()
  await page.keyboard.press('Shift+Tab')
  await expect(drawer.getByRole('button', { name: 'Account', exact: true })).toBeFocused()
  await page.keyboard.press('Tab')
  await expect(drawer.getByRole('link', { name: 'Medical Codex', exact: true })).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(drawer).toHaveCount(0)
  await expect(toggle).toBeFocused()
  await expect(page.getByLabel('Medication name', { exact: true })).toHaveValue('ibuprofen')
  await expect(page.getByRole('button', { name: /^Ibuprofen(?: |$)/ })).toBeVisible()
  await toggle.click()
  await drawer.getByRole('link', { name: 'Medication search', exact: true }).click()
  await expect(drawer).toHaveCount(0)
  await expect(page.getByLabel('Medication name', { exact: true })).toBeFocused()
})

test('top navigation collapses the sidebar without clearing work and keeps resized tools accessible', async ({ page }) => {
  await fixture(page)
  await search(page)
  await page.getByRole('button', { name: 'Ibuprofen', exact: true }).click()
  await page.getByRole('button', { name: 'Translate', exact: true }).click()
  await expect(page.locator('.workspace-translation-output')).toContainText('Fixture translation')
  const collapse = page.getByRole('button', { name: 'Collapse sidebar', exact: true })
  const collapseBounds = await collapse.boundingBox()
  const breadcrumbBounds = await page.getByRole('navigation', { name: 'Breadcrumb', exact: true }).boundingBox()
  expect(collapseBounds!.x + collapseBounds!.width).toBeLessThanOrEqual(breadcrumbBounds!.x)
  await collapse.focus()
  await page.keyboard.press('Enter')
  const expand = page.getByRole('button', { name: 'Expand sidebar', exact: true })
  await expect(expand).toBeFocused()
  await expect(expand).toHaveAttribute('aria-expanded', 'false')
  await expect(page.getByRole('navigation', { name: 'Workspace tools', exact: true })).toHaveCount(0)
  await expect.poll(async () => (await page.locator('.workspace-content').boundingBox())?.x).toBe(0)
  await expect(page.getByLabel('Medication name', { exact: true })).toHaveValue('ibuprofen')
  await expect(page.getByRole('button', { name: 'Ibuprofen', exact: true })).toHaveAttribute('aria-pressed', 'true')
  await expect(page.locator('.workspace-translation-output')).toContainText('Fixture translation')
  await expand.click()
  await expect(collapse).toHaveAttribute('aria-expanded', 'true')
  await expect(page.getByRole('navigation', { name: 'Workspace tools', exact: true })).toBeVisible()
  await collapse.click()
  await page.setViewportSize({ width: 390, height: 844 })
  await page.getByRole('button', { name: 'Open navigation', exact: true }).click()
  await page.getByRole('button', { name: 'Import Language File', exact: true }).click()
  const tool = page.getByRole('dialog', { name: 'Import Language File', exact: true })
  await expect(tool).toBeVisible()
  await page.setViewportSize({ width: 1440, height: 1000 })
  await expect(tool).toBeVisible()
  await expect(tool.getByRole('button', { name: 'Close dialog', exact: true })).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(tool).toHaveCount(0)
  await expect(collapse).toHaveAttribute('aria-expanded', 'true')
})

test('mobile utility overlays handle Escape before navigation', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await fixture(page)
  await page.getByRole('button', { name: 'Open navigation', exact: true }).click()
  const drawer = page.getByRole('dialog', { name: 'Workspace tools', exact: true })
  await drawer.getByRole('button', { name: 'Scan medication', exact: true }).click()
  await expect(page.getByRole('dialog', { name: 'Scan Image for Drug Names (OCR)', exact: true })).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.getByRole('dialog', { name: 'Scan Image for Drug Names (OCR)', exact: true })).toHaveCount(0)
  await expect(drawer).toBeVisible()
  await expect(drawer.getByRole('button', { name: 'Scan medication', exact: true })).toBeFocused()
  await drawer.getByRole('button', { name: 'Populate sources', exact: true }).click()
  await expect(drawer.locator('[data-dropdown-panel]')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(drawer.locator('[data-dropdown-panel]')).toHaveCount(0)
  await expect(drawer).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(drawer).toHaveCount(0)
})

test('navigation restores page scrolling on backdrop dismissal and resize', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 568 })
  await fixture(page)
  const toggle = page.getByRole('button', { name: 'Open navigation', exact: true })
  await toggle.click()
  await expect(page.locator('body')).toHaveCSS('overflow', 'hidden')
  await page.locator('.workspace-navigation-backdrop').click({ position: { x: 370, y: 300 } })
  await expect(toggle).toBeFocused()
  await expect(page.locator('body')).not.toHaveCSS('overflow', 'hidden')
  await toggle.click()
  await page.setViewportSize({ width: 1440, height: 1000 })
  await expect(page.getByRole('dialog', { name: 'Workspace tools' })).toHaveCount(0)
  await expect(page.getByRole('navigation', { name: 'Workspace tools', exact: true })).toBeVisible()
  await expect(page.locator('body')).not.toHaveCSS('overflow', 'hidden')
  await expect(page.locator('.workspace-content')).not.toHaveAttribute('inert')
  await page.setViewportSize({ width: 390, height: 844 })
  await expect(page.getByRole('dialog', { name: 'Workspace tools' })).toHaveCount(0)
  await expect(toggle).toHaveAttribute('aria-expanded', 'false')
})

test('an open tool remains usable when resizing between desktop and mobile', async ({ page }) => {
  await fixture(page)
  await page.getByRole('button', { name: 'Import Language File', exact: true }).click()
  const tool = page.getByRole('dialog', { name: 'Import Language File', exact: true })
  await expect(tool.getByRole('button', { name: 'Close dialog', exact: true })).toBeFocused()
  await page.setViewportSize({ width: 390, height: 844 })
  await expect(tool).toBeVisible()
  await expect(tool.getByRole('button', { name: 'Close dialog', exact: true })).toBeFocused()
  await expect(page.locator('.workspace-content')).toHaveAttribute('inert', '')
  await page.setViewportSize({ width: 1440, height: 1000 })
  await expect(tool).toBeVisible()
  await expect(tool.getByRole('button', { name: 'Close dialog', exact: true })).toBeFocused()
  await expect(page.locator('.workspace-content')).not.toHaveAttribute('inert')
  await page.keyboard.press('Escape')
  await expect(tool).toHaveCount(0)
})

test('account menu remembers appearance and opens embedded help with focus restored', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'light' })
  await fixture(page)
  const searchButton = page.getByRole('button', { name: 'Search', exact: true })
  await page.getByRole('button', { name: 'Account', exact: true }).click()
  await expect(page.getByRole('button', { name: 'Light', exact: true })).toHaveAttribute('aria-pressed', 'true')
  await page.getByRole('button', { name: 'Dark', exact: true }).click()
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark')
  await expect(searchButton).toHaveCSS('color', 'rgb(255, 255, 255)')
  await expect(page.getByRole('button', { name: 'Dark', exact: true })).toHaveAttribute('aria-pressed', 'true')
  await expect(page.getByRole('button', { name: 'Light', exact: true })).toHaveAttribute('aria-pressed', 'false')
  await page.getByRole('button', { name: 'Project documentation' }).click()
  await expect(page.getByRole('dialog', { name: 'Project documentation' })).toContainText('Scan a medication')
  await page.keyboard.press('Escape')
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Project documentation' })).toBeFocused()
  await page.reload()
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark')
  await page.getByRole('button', { name: 'Account', exact: true }).click()
  await page.getByRole('button', { name: 'Light', exact: true }).click()
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light')
})

for (const width of [1440, 390]) {
  test(`sign-in requires a server token and sign-out clears authorization at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 })
    await fixture(page)
    if (width < 768) await page.getByRole('button', { name: 'Open navigation', exact: true }).click()
    await page.getByRole('button', { name: 'Account', exact: true }).click()
    await page.getByRole('button', { name: 'Sign in', exact: true }).click()
    await page.getByLabel('Email address').fill('fixture@example.test')
    await page.getByLabel('Password', { exact: true }).fill('synthetic-test-password')
    await page.getByRole('dialog', { name: 'Sign in', exact: true }).getByRole('button', { name: 'Sign in', exact: true }).click()
    await expect(page.getByRole('alert')).toContainText('did not return an access token')
    await expect(page.getByLabel('Password', { exact: true })).toHaveValue('')
    await page.route('**/auth', route => route.fulfill({ json: { access_token: 'synthetic-fixture-token', role: 'user', token_type: 'bearer' } }))
    await page.getByLabel('Password', { exact: true }).fill('synthetic-test-password')
    await page.getByRole('dialog', { name: 'Sign in', exact: true }).getByRole('button', { name: 'Sign in', exact: true }).click()
    await expect(page.getByRole('dialog', { name: 'Sign in', exact: true })).toHaveCount(0)
    await expect(page.getByRole('button', { name: 'Account', exact: true })).toContainText('fixture@example.test')
    await page.getByRole('button', { name: 'Account', exact: true }).click()
    if (width < 768) await page.keyboard.press('Escape')
    const signedRequest = page.waitForRequest('**/search/*')
    await search(page)
    expect((await signedRequest).headers().authorization).toBe('Bearer synthetic-fixture-token')
    if (width < 768) await page.getByRole('button', { name: 'Open navigation', exact: true }).click()
    await page.getByRole('button', { name: 'Account', exact: true }).click()
    await page.getByRole('button', { name: 'Sign out', exact: true }).click()
    if (width < 768) {
      await page.keyboard.press('Escape')
      await page.keyboard.press('Escape')
    }
    const unsignedRequest = page.waitForRequest('**/search/*')
    await page.getByLabel('Medication name', { exact: true }).press('Enter')
    expect((await unsignedRequest).headers().authorization).toBeUndefined()
  })
}

test('sidebar import refreshes the shared header languages and result filters', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await fixture(page)
  await page.route('**/packs/load', route => route.fulfill({ json: { message: 'Fixture import complete' } }))
  await page.route('**/languages', route => route.fulfill({ json: { languages: ['en', 'es', 'fr', 'de'] } }))
  await page.getByRole('button', { name: 'Open navigation', exact: true }).click()
  await page.getByRole('button', { name: 'Import Language File', exact: true }).click()
  const modal = page.getByRole('dialog', { name: 'Import Language File', exact: true })
  await modal.locator('input[type=file]').setInputFiles({ name: 'fixture-pack.json', mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify({ language: { code: 'de' }, terms: [] })) })
  await modal.getByRole('button', { name: 'Upload Pack', exact: true }).click()
  await expect(modal).toContainText('Fixture import complete')
  await expect(modal).toHaveCount(0)
  await page.keyboard.press('Escape')
  await expect(page.getByRole('dialog', { name: 'Workspace tools', exact: true })).toHaveCount(0)
  await page.locator('header').getByRole('button', { name: 'English', exact: true }).click()
  await expect(page.locator('header').getByRole('button', { name: /German/ })).toBeVisible()
  await page.keyboard.press('Escape')
  await page.getByRole('button', { name: /Filter Languages \(4\/4\)/ }).click()
  await expect(page.getByRole('checkbox', { name: /German/ })).toBeChecked()
})

for (const locale of [
  { code: 'ru', option: 'Russian ru', title: 'Лекарства', search: 'Поиск', scan: 'Сканировать лекарство', filter: 'Фильтр языков', country: 'Россия', close: 'Закрыть окно' },
  { code: 'uk', option: 'Ukrainian uk', title: 'Ліки', search: 'Пошук', scan: 'Сканувати ліки', filter: 'Фільтр мов', country: 'Україна', close: 'Закрити вікно' },
]) {
  test(`${locale.code} translates the workspace and tool dialogs on a phone`, async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 })
    await fixture(page)
    await page.route('**/languages', route => route.fulfill({ json: {
      languages: ['en', 'es', 'ru', 'uk'],
      countries: { en: [{ code: 'US', label: 'US' }], es: [{ code: 'ES', label: 'ES' }], ru: [{ code: 'RU', label: 'RU' }], uk: [{ code: 'UA', label: 'UA' }] },
    } }))
    await page.reload()
    await page.locator('header').getByRole('button', { name: 'English', exact: true }).click()
    await page.getByRole('button', { name: locale.option, exact: true }).click()
    await expect(page.getByRole('heading', { name: locale.title, exact: true })).toBeVisible()
    await page.locator('#drug-search').fill('ibuprofen')
    await page.getByRole('button', { name: locale.search, exact: true }).click()
    await page.getByRole('button', { name: /^Ibuprofen(?: |$)/ }).click()
    await choose(page, '#target-language', locale.code)
    await page.locator('#target-country').click()
    await expect(page.getByRole('option')).toHaveCount(1)
    await page.keyboard.press('Escape')
    await expect(page.locator('#target-country')).toContainText(locale.country)
    await page.getByRole('button', { name: new RegExp(locale.filter) }).click()
    await expect(page.getByRole('dialog')).toContainText(locale.code === 'ru' ? 'Фильтр активных языков' : 'Фільтр активних мов')
    await page.getByRole('button', { name: locale.close, exact: true }).click()
    await page.locator('.workspace-navigation-toggle').click()
    await page.getByRole('button', { name: locale.scan, exact: true }).click()
    await expect(page.getByRole('dialog').last()).toContainText(locale.code === 'ru' ? 'Распознать и найти' : 'Розпізнати та знайти')
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  })
}

test('server country mappings replace defaults for newly loaded packs', async ({ page }) => {
  await fixture(page)
  await page.route('**/languages', route => route.fulfill({ json: {
    languages: ['en', 'es'], countries: { en: [{ code: 'NZ', label: 'NZ' }], es: [{ code: 'AR', label: 'AR' }] },
  } }))
  await page.reload()
  await search(page)
  await page.getByRole('button', { name: 'Ibuprofen', exact: true }).click()
  await expect(page.locator('#target-country')).toHaveAttribute('data-value', 'AR')
  await choose(page, '#target-language', 'en')
  await expect(page.locator('#target-country')).toHaveAttribute('data-value', 'NZ')
  await page.locator('#target-country').click()
  await expect(page.getByRole('option')).toHaveCount(1)
  await page.keyboard.press('Escape')
})

test('reduced motion disables new menu and dialog animations', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await fixture(page)
  await page.getByRole('button', { name: 'Account', exact: true }).click()
  await expect(page.locator('[data-dropdown-panel]')).toHaveCSS('animation-name', 'none')
  await page.getByRole('button', { name: 'Project documentation', exact: true }).click()
  await expect(page.locator('.workspace-modal')).toHaveCSS('animation-name', 'none')
})

test('long sidebar translations keep their text aligned after wrapping', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 1024, height: 1000 })
  await fixture(page)
  await page.route('**/languages', route => route.fulfill({ json: { languages: ['en', 'es', 'fr', 'de', 'ru', 'uk'] } }))
  await page.reload()
  for (const code of ['es', 'fr', 'de', 'ru', 'uk']) {
    await page.locator('header [data-variant=nav]').click()
    await page.locator('header [data-dropdown-panel]').getByRole('button', { name: new RegExp(`${code}$`) }).click()
    await expect(page.locator('header [data-dropdown-panel]')).toHaveCount(0)
    const starts = await page.locator('.workspace-nav-active,.workspace-sidebar-group > button,.workspace-sidebar-group > div > div:first-child > button').evaluateAll(items => items.map(item => {
      const label = item.querySelector(':scope > span:last-of-type') ?? Array.from(item.childNodes).find(node => node.nodeType === Node.TEXT_NODE && node.textContent?.trim())!
      const range = document.createRange()
      range.selectNodeContents(label)
      const firstLine = range.getClientRects()[0]
      return { x: firstLine.x, right: firstLine.right, edge: item.getBoundingClientRect().right }
    }))
    for (const item of starts) {
      expect(Math.abs(item.x - starts[0].x)).toBeLessThan(1)
      expect(item.right).toBeLessThanOrEqual(item.edge)
    }
  }
  await page.screenshot({ path: testInfo.outputPath('ukrainian-sidebar.png'), animations: 'disabled' })
})

test('empty input keeps previous results and exposes a dismissible validation toast', async ({ page }) => {
  await fixture(page)
  await search(page)
  await page.locator('#drug-search').fill('')
  await page.getByRole('button', { name: 'Search', exact: true }).click()
  await expect(page.locator('#drug-search')).toBeFocused()
  await expect(page.locator('#drug-search')).toHaveAttribute('aria-invalid', 'true')
  await expect(page.getByRole('alert')).toHaveText('Please enter a search term')
  await expect(page.getByRole('button', { name: 'Ibuprofen', exact: true })).toBeVisible()
  await page.getByRole('button', { name: 'Dismiss message', exact: true }).click()
  await expect(page.getByRole('alert')).toHaveCount(0)
  await page.locator('#drug-search').fill('ibuprofen')
  await expect(page.locator('#drug-search')).not.toHaveAttribute('aria-invalid', 'true')
})

test('custom language picker supports keyboard selection and restores focus', async ({ page }) => {
  await fixture(page)
  const picker = page.getByRole('combobox', { name: 'Search language', exact: true })
  await picker.focus()
  await page.keyboard.press('ArrowDown')
  await expect(page.getByRole('listbox')).toBeVisible()
  await page.keyboard.press('End')
  await expect(page.getByRole('option', { name: 'French (FR)', exact: true })).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(picker).toHaveText('French (FR)')
  await expect(picker).toBeFocused()
  await picker.click()
  await page.keyboard.press('Escape')
  await expect(page.getByRole('listbox')).toHaveCount(0)
  await expect(picker).toBeFocused()
})

test('language fades do not temporarily add page overflow', async ({ page }) => {
  await page.setViewportSize({ width: 1024, height: 1000 })
  await fixture(page)
  await page.locator('header').getByRole('button', { name: 'English', exact: true }).click()
  const [samples] = await Promise.all([
    page.evaluate(async () => {
      const frames: { h: number; w: number }[] = []
      for (let i = 0; i < 30; i++) {
        await new Promise(requestAnimationFrame)
        frames.push({ h: document.documentElement.scrollHeight, w: document.documentElement.scrollWidth })
      }
      return frames
    }),
    page.getByRole('button', { name: 'French fr', exact: true }).click(),
  ])
  expect(Math.max(...samples.map(sample => sample.h))).toBeLessThanOrEqual(Math.max(samples[0].h, samples.at(-1)!.h))
  expect(Math.max(...samples.map(sample => sample.w))).toBeLessThanOrEqual(1024)
})

test('failed searches offer retry and clear the error toast after success', async ({ page }) => {
  await fixture(page)
  await page.route('**/search/*', route => route.fulfill({ status: 503, json: { detail: 'Fixture connection unavailable' } }))
  await page.locator('#drug-search').fill('ibuprofen')
  await page.getByRole('button', { name: 'Search', exact: true }).click()
  await expect(page.getByRole('alert')).toContainText('Fixture connection unavailable')
  await page.route('**/search/*', route => route.fulfill({ json: medications }))
  await page.getByRole('button', { name: 'Try again', exact: true }).click()
  await expect(page.getByRole('button', { name: 'Ibuprofen', exact: true })).toBeVisible()
  await expect(page.getByRole('alert')).toHaveCount(0)
})

test('a 404 from search shows the no-matches state, not an error', async ({ page }) => {
  await fixture(page)
  let requested = ''
  await page.route('**/search/*', route => {
    requested = new URL(route.request().url()).pathname
    return route.fulfill({ status: 404, json: { detail: 'Translation term not found.' } })
  })
  await page.locator('#drug-search').fill('Not a drug/x')
  await page.getByRole('button', { name: 'Search', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'No matching medications' })).toBeVisible()
  await expect(page.getByRole('alert')).toHaveCount(0)
  await expect(page.getByText('Translation term not found.')).toHaveCount(0)
  expect(requested).toBe('/search/not%20a%20drug%2Fx')
})

test('population errors use the shared toast and retain selected sources', async ({ page }) => {
  await fixture(page)
  await page.route('**/api/populate-sources', route => route.fulfill({ status: 401, json: { detail: 'Fixture sign in required' } }))
  await page.getByRole('button', { name: 'Populate sources', exact: true }).click()
  await page.getByRole('checkbox', { name: /RxNorm/ }).check()
  await page.getByRole('button', { name: 'Populate (1)', exact: true }).click()
  await expect(page.locator('.workspace-toast')).toContainText('Please sign in before populating data sources.')
  await expect(page.getByRole('checkbox', { name: /RxNorm/ })).toBeChecked()
})
