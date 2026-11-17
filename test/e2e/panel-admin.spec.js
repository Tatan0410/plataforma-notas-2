// =====================================================
// test/e2e/panel-admin.spec.js
//
// El admin ficticio 99999999 navega el panel: profesores, materias y
// el listado de estudiantes con búsqueda.
// Corre contra una BD TEMPORAL en %TEMP%.
// =====================================================
const { test, expect } = require('@playwright/test')
const { login, captura } = require('./helpers/flujo')

test('admin: login y navegación del panel', async ({ page }) => {
  await login(page, '99999999', 'Admin2025')
  await expect(page.locator('#sc-admin')).toHaveClass(/active/)

  // Profesores: los 20 docentes ficticios aparecen en el listado
  await page.locator('#nav-profesores').click()
  await expect(page.locator('#admin-profesores-section')).toBeVisible({ timeout: 15_000 })
  await page.waitForTimeout(800) // el listado llega por fetch tras abrir la sección
  await expect(page.locator('body')).toContainText('DOCENTE PRUEBA 1')
  await captura(page, '08-admin-profesores')

  // Estudiantes: los ficticios con ñ/tildes aparecen en el listado
  await page.locator('#nav-estudiantes').click()
  await expect(page.locator('#admin-estudiantes-section')).toBeVisible({ timeout: 15_000 })
  await page.waitForTimeout(800)
  await expect(page.locator('body')).toContainText('AARÓN MUÑOZ')
  await captura(page, '09-admin-estudiantes')

  // El buscador acepta también el documento (antes solo filtraba por nombre:
  // el estudiante existía pero "no aparecía")
  const fila = page.locator('#admin-tb-estudiantes tr').first()
  const doc = (await fila.locator('td').nth(1).innerText()).trim()
  await page.locator('#admin-est-nombre').fill(doc)
  await page.locator('#admin-est-nombre').press('Escape') // cierra el autocompletado
  await page.getByRole('button', { name: 'Filtrar' }).click()
  await expect(page.locator('#admin-tb-estudiantes')).toContainText(doc)
  await captura(page, '09b-admin-estudiantes-documento')
})
