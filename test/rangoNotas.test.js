const { test, before, after } = require('node:test')
const assert = require('node:assert/strict')
const { arrancarServidor } = require('./helpers/servidor')
const { crearApi, login, ADMIN, DOCENTE } = require('./helpers/api')

let srv, api, db, tokenDocente, tokenAdmin, estudiante, materiaId, anio

before(async () => {
  srv = await arrancarServidor()
  api = crearApi(srv.base)
  db = srv.db()
  tokenAdmin = await login(api, ADMIN.documento, ADMIN.password)
  tokenDocente = await login(api, DOCENTE.documento, DOCENTE.password)

  // La asignación PROPIA del docente de prueba, directo de la BD (el endpoint
  // de asignaciones no devuelve materiaId, solo el nombre)
  const docRow = db.prepare(
    "SELECT dm.materiaId, dm.curso FROM docentes d JOIN usuarios u ON u.id = d.usuarioId JOIN docente_materias dm ON dm.docenteId = d.id WHERE u.documento = ? LIMIT 1"
  ).get(DOCENTE.documento)
  assert.ok(docRow, 'hace falta una asignación para el docente de prueba')

  // Un estudiante del curso de esa asignación
  materiaId = docRow.materiaId
  anio = new Date().getFullYear() + 50 // año imposible: aísla la prueba
  const est = db.prepare('SELECT id, sede FROM estudiantes WHERE curso = ? LIMIT 1').get(docRow.curso)
  assert.ok(est, 'hace falta un estudiante en el curso de la asignación')
  estudiante = est.id
  // FAIL-CLOSED: el año aislado necesita SU periodos_config (período 1 abierto)
  // para que las escrituras de prueba se acepten — antes el fail-open abría
  // el período ante la ausencia de configuración. También el P4 (el test de
  // EXAMEN_SOLO_P4 escribe el examen del 4° período).
  const crypto = require('node:crypto')
  for (const p of [1, 4]) {
    db.prepare('INSERT OR IGNORE INTO periodos_config (id, sede, periodo, nombre, peso, abierto, anio) VALUES (?, ?, ?, ?, ?, 1, ?)')
      .run(crypto.randomUUID(), est.sede, p, 'PERIODO ' + p + ' ' + anio, p === 1 ? 0.20 : 0.30, anio)
  }
})

after(async () => { db.close(); await srv.cerrar() })

function itemCon(valor) {
  return { estudianteId: estudiante, materiaId, periodo: 1, anio, tipo: 'SABER_CONOCER', titulo: 'Test Rango', valor }
}

test('guardar-grid rechaza notas fuera de 1 a 10 con el mensaje exacto', async () => {
  const cero = await api.post('/api/notas/guardar-grid', { token: tokenDocente, body: { items: [itemCon(0)] } })
  assert.equal(cero.status, 400)
  assert.match(cero.data.error, /de 1 a 10/)

  const negativo = await api.post('/api/notas/guardar-grid', { token: tokenDocente, body: { items: [itemCon(-1)] } })
  assert.equal(negativo.status, 400)
  assert.match(negativo.data.error, /de 1 a 10/)

  const decima = await api.post('/api/notas/guardar-grid', { token: tokenDocente, body: { items: [itemCon(10.1)] } })
  assert.equal(decima.status, 400)

  // El 1 y el 10 SÍ son válidos (extremos de la escala) — verificando el
  // guardado REAL (actualizados > 0), no solo el status
  const uno = await api.post('/api/notas/guardar-grid', { token: tokenDocente, body: { items: [itemCon(1)] } })
  assert.equal(uno.status, 200)
  assert.ok((uno.data.actualizados || 0) >= 1, 'el 1 debe guardarse de verdad')

  const diez = await api.post('/api/notas/guardar-grid', { token: tokenDocente, body: { items: [itemCon(10)] } })
  assert.equal(diez.status, 200)
  assert.ok((diez.data.actualizados || 0) >= 1, 'el 10 debe guardarse de verdad')

  // Limpieza del item de prueba
  const limpiar = await api.post('/api/notas/guardar-grid', { token: tokenDocente, body: { items: [{ estudianteId: estudiante, materiaId, periodo: 1, anio, tipo: 'SABER_CONOCER', titulo: 'Test Rango', valor: null, _delete: true }] } })
  assert.equal(limpiar.status, 200)
})

test('el examen final solo se acepta en el 4° período (EXAMEN_SOLO_P4)', async () => {
  const enP1 = await api.post('/api/notas/guardar-grid', {
    token: tokenDocente,
    body: { items: [{ estudianteId: estudiante, materiaId, periodo: 1, anio, tipo: 'EXAMEN_FINAL', titulo: '', valor: 7 }] },
  })
  assert.equal(enP1.status, 200)
  assert.equal(enP1.data.fallidos.length, 1)
  assert.equal(enP1.data.fallidos[0].codigo, 'EXAMEN_SOLO_P4')

  const enP4 = await api.post('/api/notas/guardar-grid', {
    token: tokenDocente,
    body: { items: [{ estudianteId: estudiante, materiaId, periodo: 4, anio, tipo: 'EXAMEN_FINAL', titulo: '', valor: 7 }] },
  })
  assert.equal(enP4.status, 200, JSON.stringify(enP4.data))
  assert.equal(enP4.data.fallidos.length, 0, 'en el 4° período el examen SÍ se guarda')

  // Limpieza
  await api.post('/api/notas/guardar-grid', {
    token: tokenDocente,
    body: { items: [{ estudianteId: estudiante, materiaId, periodo: 4, anio, tipo: 'EXAMEN_FINAL', titulo: '', valor: null, _delete: true }] },
  })
})
