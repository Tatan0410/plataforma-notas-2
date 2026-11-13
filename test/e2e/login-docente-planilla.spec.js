// =====================================================
// test/e2e/login-docente-planilla.spec.js
//
// El flujo estrella de COLMETRO: el docente abre su planilla (con las
// notas y asistencias ficticias sembradas), escribe una nota 1-10 con
// guardado, toma asistencia con el botón (la fecha queda como columna
// verde/roja dentro de Saber Ser) y en el 4° período aparece el
// Examen Final.
// Corre contra una BD TEMPORAL en %TEMP% (nunca dev.db real).
// =====================================================
const { test, expect } = require('@playwright/test')
const { login, abrirPlanilla, hoyBogota, captura } = require('./helpers/flujo')

test('docente: login, planilla con notas sembradas y celdas de asistencia verde/roja', async ({ page }) => {
  await login(page, '30010001', 'test123')
  await expect(page.locator('#sc-teacher')).toHaveClass(/active/)

  await abrirPlanilla(page)

  // Encabezados de las categorías COLMETRO con sus pesos
  const catRow = page.locator('#gt-cat-row')
  await expect(catRow).toContainText('Saber Ser')
  await expect(catRow).toContainText('Saber Conocer')

  // Estudiantes de la planilla (curso con ~60 estudiantes sembrados)
  const filas = page.locator('#gtbody tr.stu-row')
  const nFilas = await filas.count()
  expect(nFilas).toBeGreaterThan(10)

  // Notas sembradas del P1: columnas de saber conocer (Taller/Evaluación)
  // y las fechas de asistencia como píldoras verdes (asistió=10)
  await expect(page.locator('#gt-header-row')).toContainText('Taller 1')
  const verdes = await page.locator('.cell-asist-ok').count()
  const rojas = await page.locator('.cell-asist-no').count()
  expect(verdes).toBeGreaterThan(0)
  expect(verdes + rojas).toBeGreaterThan(0)

  await captura(page, '01-planilla-docente')
})

test('docente: escribe una nota 1-10 y el guardado deja el indicador en verde', async ({ page }) => {
  await login(page, '30010001', 'test123')
  await abrirPlanilla(page)

  // Primera celda editable de la planilla (columna de notas normales)
  const celda = page.locator('#gtbody input.cell-input').first()
  await celda.fill('7,5')
  await celda.blur()

  // Guardado manual (determinista: no espera el autosave)
  await page.locator('#btn-save-all').click()

  // El indicador pasa a "Guardado ✓"
  await expect(page.locator('#save-status')).toContainText('Guardado', { timeout: 15_000 })

  // Nota inválida (>10): se rechaza y no marca el cambio
  await celda.fill('11')
  await celda.blur()
  await expect(page.locator('#toast')).toBeVisible()
})

test('docente: botón Asistencia — la fecha queda como columna en Saber Ser', async ({ page }) => {
  await login(page, '30010001', 'test123')
  await abrirPlanilla(page)

  // Abrir el modal de asistencia (la fecha de hoy viene precargada)
  await page.locator('#btn-asistencia').click()
  const modal = page.locator('#modal-asistencia-docente')
  await expect(modal).toBeVisible()
  await captura(page, '02-modal-asistencia')

  // La lista de estudiantes del curso cargó con los toggles Asistió/Faltó
  await expect(page.locator('#asist-lista')).toContainText('Asistió')
  const fechaHoy = hoyBogota()
  await expect(page.locator('#asist-fecha')).toHaveValue(fechaHoy)

  // Marcar al primer estudiante como FALTÓ (rectificación fácil: es un toggle)
  await page.locator('#asist-lista button[data-estado="AUSENTE"]').first().click()

  // Guardar: toast de confirmación con los conteos
  await page.locator('#btn-guardar-asistencia').click()
  await expect(page.locator('#toast')).toContainText('guardada', { timeout: 15_000 })

  // Cerrar el modal: la planilla se recargó con la columna de HOY
  await page.locator('#modal-asistencia-docente button', { hasText: 'Cerrar' }).click()
  await expect(modal).toBeHidden()
  await page.waitForFunction(() => {
    const tb = document.getElementById('gtbody')
    return tb && tb.querySelectorAll('tr.stu-row').length > 0
  }, null, { timeout: 30_000 })

  // La fecha de hoy quedó como columna dentro de Saber Ser
  await expect(page.locator('#gt-header-row')).toContainText(fechaHoy, { timeout: 15_000 })
  await captura(page, '03-columna-asistencia-hoy')
})

test('docente: en el 4° período aparece la columna del Examen Final (30%)', async ({ page }) => {
  await login(page, '30010001', 'test123')
  await abrirPlanilla(page)

  // En P1 la leyenda del examen y la columna NO existen
  await expect(page.locator('#leyenda-examen')).toBeHidden()
  await expect(page.locator('#gt-cat-row')).not.toContainText('Examen Final')

  // Cambiar a P4: la leyenda y la columna del examen aparecen
  await page.locator('.period-tab[data-p="4"]').click()
  await expect(page.locator('#leyenda-examen')).toBeVisible()
  await expect(page.locator('#gt-cat-row')).toContainText('Examen Final')
  await expect(page.locator('#gt-cat-row')).toContainText('50%') // conocer baja a 50
  await captura(page, '04-planilla-p4-examen')
})
