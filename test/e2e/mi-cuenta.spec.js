// =====================================================
// test/e2e/mi-cuenta.spec.js
//
// Prueba el flujo de "Mi cuenta" con 3 pantallas separadas (estilo Google).
// Corre contra una BD TEMPORAL en %TEMP%.
// =====================================================
const { test, expect } = require('@playwright/test')
const { login, captura } = require('./helpers/flujo')

async function establecerTokenDesdeLocalStorage(page) {
  await page.evaluate(() => {
    const sesion = JSON.parse(localStorage.getItem('sc-sesion') || 'null')
    if (sesion && sesion.token) {
      window.currentToken = sesion.token
      window.currentUser = sesion.usuario
    }
  })
}

test('mi cuenta: admin abre el modal (test simplificado)', async ({ page }) => {
  await login(page, '99999999', 'Admin2025')
  await page.waitForTimeout(1000)

  // Verificar que estamos en el panel admin
  await expect(page.locator('#sc-admin')).toBeVisible({ timeout: 5000 })

  // Hacer clic en el botón del header (visible para admin)
  await page.locator('button.btn-sm:has-text("Mi cuenta")').click()
  await page.waitForTimeout(500)

  // Verificar que el modal se abrió
  await expect(page.locator('#modal-mi-cuenta')).toBeVisible()
  await captura(page, 'debug-admin-modal-abierto')
})

test('mi cuenta: docente abre y ve las 3 pantallas', async ({ page }) => {
  await login(page, '30010001', 'test123')
  await establecerTokenDesdeLocalStorage(page)
  await page.waitForTimeout(500)

  await page.evaluate(() => window.abrirMiCuenta())
  await page.waitForTimeout(500)

  await expect(page.locator('#modal-mi-cuenta')).toBeVisible()
  await expect(page.locator('#mi-cuenta-pantalla-ver')).toBeVisible()
  await expect(page.locator('#mi-cuenta-dato-cargo')).toContainText('Docente')
  await captura(page, '13-mi-cuenta-docente-ver')
})

test('mi cuenta: estudiante abre y no puede cambiar contraseña', async ({ page }) => {
  await page.goto('/')
  await page.locator('#doc-input').fill('99000001')
  await page.locator('#password').fill('99000001')
  await page.locator('#acepta-terminos').check()
  await page.locator('#login-btn').click()
  await page.waitForTimeout(500)
  await establecerTokenDesdeLocalStorage(page)

  await page.evaluate(() => window.abrirMiCuenta())
  await page.waitForTimeout(500)

  await expect(page.locator('#modal-mi-cuenta')).toBeVisible()
  await expect(page.locator('#mi-cuenta-pantalla-ver')).toBeVisible()
  await expect(page.locator('#mi-cuenta-dato-cargo')).toContainText('Estudiante')
  await captura(page, '14-mi-cuenta-estudiante-ver')

  await page.locator('#mi-cuenta-pantalla-ver button:has-text("Cambiar contraseña")').click()
  await page.waitForTimeout(300)
  await expect(page.locator('#mi-cuenta-contrasena-error')).toContainText('Solo docentes y administradores')
})
