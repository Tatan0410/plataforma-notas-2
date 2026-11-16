// =====================================================
// test/e2e/panel-profesores.spec.js
//
// El listado de docentes del panel admin: por defecto solo muestra nombre,
// documento, correo y estado. Las materias viven en una fila de detalle que
// se despliega con el botón "Ver (N)" y se colapsa sola al buscar.
// Corre contra una BD TEMPORAL en %TEMP%.
// =====================================================
const { test, expect } = require('@playwright/test')
const { login, captura } = require('./helpers/flujo')

test('admin: docentes compactos, con materias plegables y colapso al buscar', async ({ page }) => {
  await login(page, '99999999', 'Admin2025')
  await expect(page.locator('#sc-admin')).toHaveClass(/active/, { timeout: 15_000 })

  await page.locator('#nav-profesores').click()
  await expect(page.locator('#admin-profesores-section')).toBeVisible({ timeout: 15_000 })
  await page.waitForFunction(
    () => document.querySelectorAll('#admin-tb-profesores tr.prof-fila').length > 0,
    null,
    { timeout: 20_000 }
  )

  // Encabezado: sin la columna que amontonaba todas las materias
  const cabeceras = page.locator('#admin-profesores-section thead th')
  await expect(cabeceras).toHaveText(['Nombre', 'Documento', 'Correo', 'Estado', 'Asignaturas', 'Acciones'])
  await expect(page.locator('#admin-tb-profesores')).not.toContainText('Cursos / Materias')

  const fila = page.locator('#admin-tb-profesores tr.prof-fila').first()
  const detalle = page.locator('#admin-tb-profesores tr.prof-detalle').first()
  const boton = fila.locator('button[data-prof]')

  // Nace colapsado: el docente se identifica sin ver sus materias
  await expect(detalle).toBeHidden()
  await expect(boton).toHaveAttribute('aria-expanded', 'false')
  await expect(boton).toContainText('Ver')
  await captura(page, '16-admin-profesores-compactos')

  // Desplegar muestra las materias agrupadas por curso
  await boton.click()
  await expect(boton).toHaveAttribute('aria-expanded', 'true')
  await expect(boton).toHaveText('Ocultar')
  await expect(detalle).toBeVisible()
  await expect(detalle).toContainText('Materias que imparte')
  await captura(page, '17-admin-profesor-materias-desplegadas')

  // Volver a colapsar
  await boton.click()
  await expect(detalle).toBeHidden()
  await expect(boton).toHaveAttribute('aria-expanded', 'false')

  // Al buscar, TODOS los docentes se colapsan para agilizar el barrido
  await boton.click()
  await expect(detalle).toBeVisible()
  await page.locator('#admin-prof-busqueda').fill('DOCENTE PRUEBA')
  await expect(page.locator('#admin-tb-profesores tr.prof-detalle:visible')).toHaveCount(0)
  await expect(page.locator('#admin-tb-profesores tr.prof-fila').first()).toBeVisible()
})
