// =====================================================
// test/e2e/boletin-masivo.spec.js
//
// Impresión masiva por curso: la MISMA hoja oficial
// (public/boletin.html) en modo masivo. Un boletín por estudiante,
// con membrete, pie de página y firmas en cada hoja.
// =====================================================
const { test, expect } = require('@playwright/test')
const { login, captura } = require('./helpers/flujo')

const ANIO = new Date().getFullYear()

test('boletín masivo: el director de grupo lo abre desde su portal', async ({ page }) => {
  await login(page, '30010001', 'test123')
  await expect(page.locator('#sc-teacher')).toHaveClass(/active/)
  await expect(page.locator('#nav-doc-micurso')).toBeVisible({ timeout: 20_000 })

  const cursos = await page.evaluate(() => window._directorCursos || [])
  expect(cursos.length).toBeGreaterThan(0)

  await page.locator('#nav-doc-micurso').click()
  const [popup] = await Promise.all([
    page.waitForEvent('popup'),
    page.locator('#nav-doc-boletines-curso').click(),
  ])
  await expect(popup).toHaveURL(/boletin\.html\?masivo=1/)
  await expect(popup).toHaveURL(new RegExp('curso=' + encodeURIComponent(cursos[0])))
  await expect(popup.locator('#hojas')).toHaveClass(/masiva/)
  await expect(popup.locator('#hojas .hoja').first()).toBeVisible({ timeout: 30_000 })
})

test('boletín masivo: un boletín por estudiante con el diseño oficial', async ({ page }) => {
  await login(page, '99999999', 'Admin2025')
  await expect(page.locator('#sc-admin')).toHaveClass(/active/)

  const url = '/boletin.html?masivo=1&curso=1A&periodo=1&anio=' + ANIO
  await page.goto(url)

  // La hoja oficial entra en modo masivo y oculta la plantilla individual
  await expect(page.locator('#hojas')).toHaveClass(/masiva/)
  await expect(page.locator('#hoja')).toBeHidden()

  // Un boletín por estudiante del curso
  const hojas = page.locator('#hojas .hoja')
  await expect(hojas.first()).toBeVisible({ timeout: 30_000 })
  const total = await hojas.count()
  expect(total).toBeGreaterThanOrEqual(1)

  // Cada hoja tiene el membrete, la tabla, las firmas y el pie
  for (let i = 0; i < total; i++) {
    const hoja = hojas.nth(i)
    await expect(hoja.locator('.membrete-resoluciones')).toBeVisible()
    await expect(hoja.locator('.tabla-notas tbody tr').first()).toBeVisible()
    await expect(hoja.locator('.firma-cargo')).toHaveCount(3)
    await expect(hoja.locator('.pie-texto')).toBeVisible()
  }

  // El diseño es el mismo de la hoja individual: marca de agua tenue
  const marca = await page.evaluate(() =>
    getComputedStyle(document.querySelector('#hojas .hoja .tabla-wrap'), '::before').content
  )
  expect(marca).toContain('COLEGIO METROPOLITANO DE SOLEDAD 2000')

  // La CSS marca un salto de página después de cada boletín
  const css = await page.evaluate(() => {
    const hoja = document.querySelector('#hojas .hoja')
    return getComputedStyle(hoja).breakAfter || getComputedStyle(hoja).pageBreakAfter
  })
  expect(css).toBe('page')

  await captura(page, '16-boletin-masivo-oficial')
})
