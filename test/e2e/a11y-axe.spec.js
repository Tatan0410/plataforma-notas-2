// =====================================================
// test/e2e/a11y-axe.spec.js — Auditoría automatizada de accesibilidad
//
// axe-core sobre la planilla del docente (la pantalla densa) y el login.
// Falla solo con violaciones CRÍTICAS; las demás se reportan en consola
// para revisión humana (un scan automático cubre ~30-40% según WCAG).
// Corre contra una BD TEMPORAL en %TEMP%.
// =====================================================
const { test, expect } = require('@playwright/test')
const { login, abrirPlanilla } = require('./helpers/flujo')

const CDN_AXE = 'https://cdn.jsdelivr.net/npm/axe-core@4/axe.min.js'

async function correrAxe(page, etiqueta) {
  let axeDisponible = true
  try {
    await page.addScriptTag({ url: CDN_AXE })
  } catch {
    axeDisponible = false
  }
  if (!axeDisponible) {
    test.skip(true, 'axe-core no pudo cargarse desde el CDN (sin conexión)')
    return null
  }
  return await page.evaluate(async () => {
    const r = await window.axe.run(document, { resultTypes: ['violations'] })
    return r.violations.map(v => ({ id: v.id, impact: v.impact, nodes: v.nodes.length, help: v.help }))
  })
}

test('a11y: login sin violaciones críticas', async ({ page }) => {
  await page.goto('/')
  const violaciones = await correrAxe(page, 'login')
  if (violaciones === null) return
  const criticas = violaciones.filter(v => v.impact === 'critical')
  console.log('[a11y login]', JSON.stringify(violaciones, null, 2))
  expect(criticas, 'violaciones críticas en el login').toHaveLength(0)
})

test('a11y: planilla del docente sin violaciones críticas', async ({ page }) => {
  await login(page, '30010001', 'test123')
  await abrirPlanilla(page)
  const violaciones = await correrAxe(page, 'planilla')
  if (violaciones === null) return
  const criticas = violaciones.filter(v => v.impact === 'critical')
  console.log('[a11y planilla]', JSON.stringify(violaciones, null, 2))
  expect(criticas, 'violaciones críticas en la planilla').toHaveLength(0)
})

test('a11y: modal de asistencia con controles operables por teclado', async ({ page }) => {
  await login(page, '30010001', 'test123')
  await abrirPlanilla(page)
  await page.locator('#btn-asistencia').click()
  const modal = page.locator('#modal-asistencia-docente')
  await expect(modal).toBeVisible()

  // El primer toggle de la lista recibe foco con Tab y se activa con Enter
  const primerToggle = page.locator('#asist-lista button[data-estado="PRESENTE"]').first()
  await primerToggle.focus()
  await expect(primerToggle).toBeFocused()
  await page.keyboard.press('Enter')
  // El botón queda marcado como activo (aria-pressed)
  await expect(primerToggle).toHaveAttribute('aria-pressed', 'true')
})
