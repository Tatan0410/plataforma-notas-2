// =====================================================
// test/e2e/boletin-firmas.spec.js
//
// El portal ya NO tiene una vista de boletín propia: el botón
// "Boletín período N" abre directamente la hoja oficial
// (public/boletin.html). Esta prueba verifica que esa hoja salga
// con las TRES firmas: Rector(a), Secretaria Académica y
// Director(a) de grupo.
// Corre contra una BD TEMPORAL en %TEMP%.
// =====================================================
const { test, expect } = require('@playwright/test')
const { login, captura } = require('./helpers/flujo')

const ANIO = new Date().getFullYear()

test('boletín: el portal abre la hoja oficial con las tres firmas', async ({ page }) => {
  // 1. El admin publica el boletín del período 1 para todos los cursos
  await login(page, '99999999', 'Admin2025')
  await expect(page.locator('#sc-admin')).toHaveClass(/active/)

  const pub = await page.evaluate(async () => {
    const res = await fetch('/api/admin/boletines', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + currentToken },
      body: JSON.stringify({ periodo: 1, anio: new Date().getFullYear() }),
    })
    return res.status
  })
  expect(pub === 200 || pub === 201 || pub === 409).toBeTruthy() // 409 = ya estaba publicado

  // Configurar el nombre del rector para que salga en la firma
  await page.evaluate(async () => {
    await fetch('/api/admin/rector', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + currentToken },
      body: JSON.stringify({ nombre: 'RECTOR DE PRUEBA COLMETRO' }),
    })
  })

  // 2. Entrar como estudiante del 1A y abrir el boletín del P1.
  //    El botón abre la hoja oficial en una pestaña nueva.
  await page.evaluate(() => { doLogout() })
  await login(page, '99000001', '99000001')
  await expect(page.locator('#sc-student')).toHaveClass(/active/)

  await page.locator('#nav-est-boletin').click()
  await page.waitForTimeout(1500) // el submenú despliega los períodos
  const opcion = page.locator('#est-boletin-lista button', { hasText: 'Período 1' }).first()

  const [popup] = await Promise.all([
    page.waitForEvent('popup'),
    opcion.click(),
  ])
  await expect(popup).toHaveURL(/boletin\.html/)

  // 3. La hoja oficial renderiza las TRES firmas
  await expect(popup.locator('#est-nombre')).not.toHaveText('—', { timeout: 20_000 })
  await expect(popup.locator('#tabla-notas tbody tr').first()).toBeVisible({ timeout: 20_000 })

  const firmas = popup.locator('.firma-nombre')
  await expect(firmas).toHaveCount(3)
  const nombres = await firmas.allTextContents()
  expect(nombres[0]).toContain('RECTOR DE PRUEBA COLMETRO')
  expect(nombres[1].length).toBeGreaterThan(0, 'la secretaria académica tiene nombre')
  expect(nombres[2].length).toBeGreaterThan(0, 'el director(a) de grupo tiene nombre')

  const cargos = await popup.locator('.firma-cargo').allTextContents()
  expect(cargos).toEqual(['Rector(a)', 'Secretaria Académica', 'Director(a) de grupo'])

  await captura(popup, '10-boletin-tres-firmas')

  // 4. El panel de admins muestra la secretaria con su insignia
  await page.evaluate(() => { doLogout() })
  await login(page, '99999999', 'Admin2025')
  await page.locator('#nav-admins').click()
  await page.waitForTimeout(1500)
  const cuerpo = await page.locator('#admin-tb-admins').innerHTML()
  expect(cuerpo).toContain('Secretario/a')
  expect(cuerpo).toContain('SECRETARIA PRUEBA COLMETRO')
  await captura(page, '11-panel-admins-secretaria')
})
