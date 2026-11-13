// =====================================================
// test/e2e/boletin-oficial.spec.js
//
// Hoja oficial del boletín (public/boletin.html):
//  * membrete institucional, tabla I..IV + NOTA FINAL, firmas con imagen
//  * impresión: se ocultan las acciones y se ven las firmas
//  * el estudiante ve SU boletín (sin ?documento) y no puede editar
//    las observaciones; el admin sí
//
// Corre contra la BD TEMPORAL de test/e2e/helpers/arrancar-e2e.js.
// =====================================================
const { test, expect } = require('@playwright/test')
const { login, captura } = require('./helpers/flujo')

const ANIO = new Date().getFullYear()
// PNG 1x1 válido (firma de prueba)
const PNG_B64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=='

test('boletín oficial: membrete, tabla, firmas con imagen e impresión', async ({ page }) => {
  // 1. Admin: sube las firmas del rector y la secretaria usando el MISMO
  //    compresor del navegador que usa la UI (comprimirFirma → canvas PNG)
  await login(page, '99999999', 'Admin2025')
  await expect(page.locator('#sc-admin')).toHaveClass(/active/)

  const subida = await page.evaluate(async ({ b64 }) => {
    const bytes = Uint8Array.from(atob(b64), c => c.charCodeAt(0))
    const file = new File([bytes], 'firma.png', { type: 'image/png' })
    const dataUrl = await new Promise(resolve => comprimirFirma(file, resolve))
    const cabeceras = { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + currentToken }
    const r1 = await fetch('/api/admin/firmas/rector', { method: 'PUT', headers: cabeceras, body: JSON.stringify({ imagen: dataUrl }) })
    const r2 = await fetch('/api/admin/firmas/secretaria', { method: 'PUT', headers: cabeceras, body: JSON.stringify({ imagen: dataUrl }) })
    return { conImagen: !!dataUrl && dataUrl.startsWith('data:image/png'), rector: r1.status, secretaria: r2.status }
  }, { b64: PNG_B64 })

  expect(subida.conImagen).toBe(true)
  expect(subida.rector).toBe(200)
  expect(subida.secretaria).toBe(200)

  // La sección de firmas es visible en el panel y el input de archivo real
  // comprime + previsualiza la firma (mismo flujo que usa el colegio)
  await page.locator('#nav-periodos').click()
  await expect(page.locator('#bol-rector-nombre')).toBeVisible()
  await expect(page.locator('#bol-secretaria-nombre')).toBeVisible()
  await page.locator('#admin-periodos-section input[type=file]').nth(0).setInputFiles({
    name: 'firma.png',
    mimeType: 'image/png',
    buffer: Buffer.from(PNG_B64, 'base64'),
  })
  await expect(page.locator('#bol-firma-rector-preview')).toBeVisible({ timeout: 15_000 })
  await expect(page.locator('#bol-firma-rector-estado')).toHaveText('Firma cargada')
  await captura(page, '14-admin-firmas-boletin')

  // 2. La hoja oficial del estudiante 99000001
  await page.goto('/boletin.html?documento=99000001&anio=' + ANIO)
  await expect(page.locator('#est-nombre')).not.toHaveText('—', { timeout: 20_000 })
  await expect(page.locator('#tabla-notas tbody tr').first()).toBeVisible()

  // Membrete exacto
  const hoja = page.locator('#hoja')
  await expect(hoja).toContainText('COLEGIO METROPOLITANO DE SOLEDAD 2000')
  await expect(hoja).toContainText('Inscripción DANE 308758001819')
  await expect(hoja).toContainText('INFORME DE DESEMPEÑO ACADÉMICO Y CONVIVENCIAL')
  await expect(hoja).toContainText('Carrera 12A No.51 37 Soledad - Atlántico')

  // Escudo nuevo y marca de agua institucional
  await expect(page.locator('.membrete .escudo')).toHaveAttribute('src', 'img/escudo-colmetro.png')
  const marca = await page.evaluate(() =>
    getComputedStyle(document.querySelector('.tabla-wrap'), '::before').content
  )
  expect(marca).toContain('COLEGIO METROPOLITANO DE SOLEDAD 2000')
  await expect(page.locator('#btn-imprimir')).toHaveText('Descargar PDF / Imprimir')

  // Encabezados de la tabla
  for (const col of ['ÁREAS Y ASIGNATURA', 'NIVEL', 'IH', 'R-I', 'R-II', 'R-III', 'NOTA FINAL']) {
    await expect(page.locator('#tabla-notas thead')).toContainText(col)
  }

  // Tres firmas en orden, con las dos imágenes subidas
  await expect(page.locator('.firma-nombre')).toHaveCount(3)
  const cargos = await page.locator('.firma-cargo').allTextContents()
  expect(cargos).toEqual(['Rector(a)', 'Secretaria Académica', 'Director(a) de grupo'])
  expect(await page.locator('.firma-espacio img').count()).toBeGreaterThanOrEqual(2)
  // El admin puede editar las observaciones
  await expect(page.locator('#obs-texto')).not.toHaveAttribute('readonly', '')
  await expect(page.locator('#btn-guardar-obs')).toBeVisible()

  // Convenciones y promoción están impresas
  await expect(hoja).toContainText('Bajo: 0.0 a 5.0')
  await expect(hoja).toContainText('Superior: 9.1 a 10.0')
  await expect(page.locator('#promocion')).not.toHaveText('—')

  await captura(page, '12-boletin-oficial-pantalla')

  // 3. Impresión: sin barra de acciones, firmas visibles y texto de
  //    observaciones (no el textarea)
  await page.emulateMedia({ media: 'print' })
  await expect(page.locator('.barra-acciones')).toBeHidden()
  await expect(page.locator('.firmas')).toBeVisible()
  await expect(page.locator('#obs-texto')).toBeHidden()
  await expect(page.locator('#obs-print')).toBeVisible()
  await captura(page, '13-boletin-oficial-impresion')
  await page.emulateMedia({ media: 'screen' })

  // 4. El estudiante ve SU boletín sin pasar ?documento y NO edita observaciones
  await page.evaluate(() => { localStorage.removeItem('sc-sesion') })
  await login(page, '99000001', '99000001')
  await expect(page.locator('#sc-student')).toHaveClass(/active/)
  await page.goto('/boletin.html')
  await expect(page.locator('#est-nombre')).not.toHaveText('—', { timeout: 20_000 })
  await expect(page.locator('#tabla-notas tbody tr').first()).toBeVisible()
  await expect(page.locator('#obs-texto')).toHaveAttribute('readonly', '')
  await expect(page.locator('#btn-guardar-obs')).toBeHidden()
  await expect(page.locator('.firma-nombre')).toHaveCount(3)
})

test('director(a) de grupo: "Mi firma" sube y previsualiza su propia firma', async ({ page }) => {
  await login(page, '30010001', 'test123')
  await expect(page.locator('#sc-teacher')).toHaveClass(/active/)
  await expect(page.locator('#nav-doc-micurso')).toBeVisible({ timeout: 20_000 })
  await page.locator('#nav-doc-micurso').click()
  await page.locator('#nav-doc-firma').click()
  await expect(page.locator('#modal-mi-firma')).toBeVisible()

  await page.locator('#modal-mi-firma input[type=file]').setInputFiles({
    name: 'mi-firma.png',
    mimeType: 'image/png',
    buffer: Buffer.from(PNG_B64, 'base64'),
  })
  await expect(page.locator('#mi-firma-preview')).toBeVisible({ timeout: 15_000 })

  // El backend la guardó bajo el docenteId del token (nunca del cliente)
  const estado = await page.evaluate(async () => {
    const r = await fetch('/api/boletin/mi-firma', { headers: { Authorization: 'Bearer ' + currentToken } })
    const d = await r.json()
    return { status: r.status, tiene: !!d.imagen }
  })
  expect(estado.status).toBe(200)
  expect(estado.tiene).toBe(true)
  await captura(page, '15-director-mi-firma')
})

test('boletín oficial: sin firma el espacio queda en blanco y el nombre sigue visible', async ({ page }) => {
  await login(page, '99999999', 'Admin2025')
  await expect(page.locator('#sc-admin')).toHaveClass(/active/)
  const sesion = await page.evaluate(() => JSON.parse(localStorage.getItem('sc-sesion')))
  const cabeceras = { Authorization: 'Bearer ' + sesion.token }

  const rNombre = await page.request.put('/api/admin/rector', {
    headers: cabeceras,
    data: { nombre: 'RECTOR DE PRUEBA' },
  })
  expect(rNombre.ok()).toBe(true)

  const rFirma = await page.request.put('/api/admin/firmas/rector', {
    headers: cabeceras,
    data: { imagen: '' },
  })
  expect(rFirma.ok()).toBe(true)

  await page.goto('/boletin.html?documento=99000001&anio=' + ANIO)
  await expect(page.locator('#est-nombre')).not.toHaveText('—', { timeout: 20_000 })

  await expect(page.locator('#espacio-rector img')).toHaveCount(0)
  await expect(page.locator('#espacio-rector')).toBeVisible()
  const caja = await page.locator('#espacio-rector').boundingBox()
  expect(Math.round(caja.height)).toBe(70)
  await expect(page.locator('#nombre-rector')).toHaveText('RECTOR DE PRUEBA')
  await expect(page.locator('.firma-cargo').first()).toHaveText('Rector(a)')
})
