// =====================================================
// test/e2e/login-movil.spec.js
//
// El login debe caber en un teléfono: el consentimiento de términos ocupa
// una sola frase (con sus enlaces) y "¿Olvidaste tu contraseña?" queda a la
// vista sin desplazar. Corre contra una BD TEMPORAL en %TEMP%.
// =====================================================
const { test, expect } = require('@playwright/test')
const { captura } = require('./helpers/flujo')

const TAMANOS = [
  { ancho: 360, alto: 640, nombre: '360x640' }, // Android típico
  { ancho: 320, alto: 568, nombre: '320x568' }, // iPhone SE
  { ancho: 390, alto: 844, nombre: '390x844' }, // iPhone 12/13
]

// Verifica que el elemento está COMPLETAMENTE dentro del viewport sin scroll.
async function dentroDelViewport(page, selector) {
  const caja = await page.locator(selector).boundingBox()
  const alto = page.viewportSize().height
  expect(caja, selector + ' debe existir').not.toBeNull()
  expect(caja.y).toBeGreaterThanOrEqual(0)
  expect(caja.y + caja.height).toBeLessThanOrEqual(alto)
  const desplazamiento = await page.evaluate(() => {
    const el = document.getElementById('sc-login')
    return el ? el.scrollTop : 0
  })
  expect(desplazamiento, 'no debe hacer falta desplazar').toBe(0)
}

for (const t of TAMANOS) {
  test('login en móvil ' + t.nombre + ': el enlace de recuperación se ve sin desplazar', async ({ page }) => {
    await page.setViewportSize({ width: t.ancho, height: t.alto })
    await page.goto('/')
    await page.locator('#r-doc').click()

    await expect(page.locator('#recuperar-link')).toBeVisible()
    await dentroDelViewport(page, '#recuperar-link')
    await dentroDelViewport(page, '#login-btn')

    await page.waitForTimeout(350) // deja terminar el deslizamiento del pill de rol
    await captura(page, '11-login-movil-' + t.nombre)
  })
}

test('login en escritorio: el diseño no cambió y el enlace sigue a la vista', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 })
  await page.goto('/')
  await page.locator('#r-doc').click()

  await expect(page.locator('#recuperar-link')).toBeVisible()
  await dentroDelViewport(page, '#recuperar-link')

  // La tarjeta sigue centrada verticalmente (no se pegó arriba)
  const tarjeta = await page.locator('.login-card').boundingBox()
  expect(tarjeta.y).toBeGreaterThan(40)
  expect(tarjeta.y + tarjeta.height).toBeLessThan(760)

  await page.waitForTimeout(350)
  await captura(page, '11-login-escritorio')
})

test('login en móvil: el consentimiento es una sola frase con sus enlaces', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 640 })
  await page.goto('/')

  // Ya no queda la caja de 3 viñetas
  await expect(page.locator('#sc-login ul')).toHaveCount(0)

  const etiqueta = page.locator('label[for="acepta-terminos"]')
  await expect(etiqueta).toHaveText('He leído y acepto')
  await expect(page.locator('#acepta-terminos')).toBeChecked()

  // El lector de pantalla anuncia QUÉ se acepta (no solo "He leído y acepto")
  await expect(page.locator('#acepta-terminos')).toHaveAttribute('aria-describedby', 'terminos-detalle')

  // Los documentos siguen accesibles desde el login
  await expect(page.getByRole('link', { name: 'Política de Tratamiento de Datos' })).toBeVisible()
  await expect(page.getByRole('link', { name: 'Términos y Condiciones' })).toBeVisible()

  // Tocar el enlace abre el documento y NO desmarca la aceptación
  const [popup] = await Promise.all([
    page.waitForEvent('popup'),
    page.getByRole('link', { name: 'Política de Tratamiento de Datos' }).click(),
  ])
  await popup.close()
  await expect(page.locator('#acepta-terminos')).toBeChecked()
})
