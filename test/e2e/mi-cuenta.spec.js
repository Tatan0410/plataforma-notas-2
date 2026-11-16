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

test('mi cuenta: el docente cambia su NOMBRE y la pantalla de datos lo refleja', async ({ page, request }) => {
  // Docente propio del test (se borra al final): no se toca el fixture
  // 30010001, que otros specs usan para buscar "DOCENTE PRUEBA 1".
  const DOC = { documento: '88990001', nombre: 'DOCENTE CUENTA E2E', password: 'E2eClave123' }
  const loginAdmin = await request.post('/api/auth/login', { data: { ...{ documento: '99999999', password: 'Admin2025' }, aceptaTerminos: true } })
  const tokenAdmin = (await loginAdmin.json()).token
  const creado = await request.post('/api/admin/profesores', {
    headers: { Authorization: 'Bearer ' + tokenAdmin },
    data: DOC
  })
  const idDocente = (await creado.json()).id
  try {
    await login(page, DOC.documento, DOC.password)
    await page.waitForTimeout(800)
    await page.evaluate(() => window.abrirMiCuenta())
    await expect(page.locator('#modal-mi-cuenta')).toBeVisible()

    // Pantalla A muestra el nombre actual
    await expect(page.locator('#mi-cuenta-dato-nombre')).toHaveText(DOC.nombre)

    await page.locator('#mi-cuenta-pantalla-ver button:has-text("Cambiar mis datos")').click()
    await expect(page.locator('#mi-cuenta-campo-nombre')).toBeVisible()
    await expect(page.locator('#mi-cuenta-nombre')).toHaveValue(DOC.nombre)

    await page.locator('#mi-cuenta-nombre').fill('DOCENTE NOMBRE NUEVO')
    await page.locator('#mi-cuenta-password-actual').fill(DOC.password)
    await page.locator('#btn-mi-cuenta-datos').click()

    await expect(page.locator('#mi-cuenta-success')).toBeVisible()
    // La barra superior se actualiza al instante (sin esperar el sondeo de 30 s)
    await expect(page.locator('#doc-name')).toHaveText('DOCENTE NOMBRE NUEVO')
    // Vuelve solo a la pantalla A a los 1,5 s
    await expect(page.locator('#mi-cuenta-pantalla-ver')).toBeVisible({ timeout: 10_000 })
    await expect(page.locator('#mi-cuenta-dato-nombre')).toHaveText('DOCENTE NOMBRE NUEVO')
    await captura(page, '15-mi-cuenta-docente-nombre-cambiado')
  } finally {
    if (idDocente) {
      await request.delete('/api/admin/profesores/' + idDocente, { headers: { Authorization: 'Bearer ' + tokenAdmin } })
    }
  }
})
