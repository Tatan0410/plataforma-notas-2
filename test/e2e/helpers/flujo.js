// =====================================================
// test/e2e/helpers/flujo.js — Acciones compartidas de los E2E
// =====================================================
const fs = require('node:fs')

// Carpeta fija aprobada para capturas (fuera del repo)
const CARPETA = 'C:/Users/sebas/AppData/Local/Temp/opencode/e2e-capturas'
try { fs.mkdirSync(CARPETA, { recursive: true }) } catch { /* ya existe */ }

async function login(page, documento, password) {
  await page.goto('/')
  await page.locator('#doc-input').fill(documento)
  await page.locator('#password').fill(password)
  await page.locator('#acepta-terminos').check()
  await page.locator('#login-btn').click()
}

// Abre la planilla del docente: primer curso (la materia se autoselecciona
// con onCursoChange) y espera las filas de estudiantes.
async function abrirPlanilla(page) {
  await page.waitForFunction(() => {
    const s = document.getElementById('sel-curso')
    return s && s.options.length > 1
  }, null, { timeout: 20_000 })
  await page.locator('#sel-curso').selectOption({ index: 1 })
  await page.waitForFunction(() => {
    const tb = document.getElementById('gtbody')
    return tb && tb.querySelectorAll('tr.stu-row').length > 0
  }, null, { timeout: 30_000 })
}

function hoyBogota() {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Bogota', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date())
}

async function captura(page, nombre) {
  await page.screenshot({ path: CARPETA + '/' + nombre + '.png', fullPage: false })
}

module.exports = { login, abrirPlanilla, hoyBogota, captura, CARPETA }
