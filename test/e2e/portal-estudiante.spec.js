// =====================================================
// test/e2e/portal-estudiante.spec.js
//
// El estudiante ficticio 99000001 (curso 1A) entra a su portal: notas
// del P1 sembradas, su asistencia y la pestaña Mi rendimiento.
// Corre contra una BD TEMPORAL en %TEMP%.
// =====================================================
const { test, expect } = require('@playwright/test')
const { login, captura } = require('./helpers/flujo')

test('estudiante: portal con notas, asistencia y rendimiento', async ({ page }) => {
  await login(page, '99000001', '99000001')
  await expect(page.locator('#sc-student')).toHaveClass(/active/)

  // El portal abre en el PERÍODO ACTIVO (P4: todos los períodos están
  // abiertos en la BD ficticia). Las notas sembradas viven en P1:
  // seleccionarlo y esperar las tarjetas.
  await page.waitForFunction(() => {
    const s = document.getElementById('stu-sel-periodo')
    return s && s.options.length >= 4
  }, null, { timeout: 15_000 })
  await page.locator('#stu-sel-periodo').selectOption('1')

  // Tarjetas de notas del P1 (las materias del curso 1A tienen notas sembradas)
  await expect(page.locator('.nota-card').first()).toBeVisible({ timeout: 20_000 })
  const tarjetas = await page.locator('.nota-card').count()
  expect(tarjetas).toBeGreaterThan(0)

  // El promedio general aparece en la barra superior
  await expect(page.locator('#promedio')).not.toHaveText('--')
  await captura(page, '05-portal-estudiante')

  // Mi asistencia: los grandes números de asistencias/inasistencias
  await page.locator('#nav-est-asistencia').click()
  await expect(page.locator('#stu-asistencia')).toContainText('Asistencias', { timeout: 15_000 })
  await expect(page.locator('#stu-asistencia')).toContainText('Inasistencias')
  await captura(page, '06-mi-asistencia')

  // Mi rendimiento: la línea del promedio por período con la guía 5.1
  await page.locator('#nav-est-notas').click()
  await page.locator('#vista-rendimiento').click()
  await expect(page.locator('#notas-grid svg').first()).toBeVisible({ timeout: 20_000 })
  await expect(page.locator('#notas-grid')).toContainText('5.1 Aprueba')
  await captura(page, '07-mi-rendimiento')
})
