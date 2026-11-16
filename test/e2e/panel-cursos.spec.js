// =====================================================
// test/e2e/panel-cursos.spec.js
//
// La vista Cursos del admin NO muestra la sede (COLMETRO tiene una sola:
// mostrarla era ruido) y ya NO lista el viejo curso de fixture 1104.
// Corre contra una BD TEMPORAL en %TEMP%.
// =====================================================
const { test, expect } = require('@playwright/test')
const { login, captura } = require('./helpers/flujo')

test('admin: la vista Cursos no muestra sede ni el viejo curso 1104', async ({ page }) => {
  await login(page, '99999999', 'Admin2025')
  await expect(page.locator('#sc-admin')).toHaveClass(/active/)

  await page.locator('#nav-cursos').click()
  await expect(page.locator('#admin-cursos-section')).toBeVisible({ timeout: 15_000 })

  const grid = page.locator('#cursos-grid')
  await expect(grid.locator('button').first()).toBeVisible({ timeout: 15_000 })

  // La tarjeta trae curso y grado…
  await expect(grid).toContainText('Grado')
  // …pero no la sede ni el curso de fixture que se retiró
  await expect(grid).not.toContainText('PRINCIPAL')
  await expect(grid).not.toContainText('1104')

  await captura(page, '10-admin-cursos')
})
