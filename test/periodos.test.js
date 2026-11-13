const { test, before, after } = require('node:test')
const assert = require('node:assert/strict')
const crypto = require('node:crypto')
const { arrancarServidor } = require('./helpers/servidor')
const { crearApi, login, ADMIN, DOCENTE } = require('./helpers/api')

let srv, api, db, tokenAdmin, tokenDocente
let objetivo // { sede, periodo, anio, estudianteId, materiaId }

before(async () => {
  srv = await arrancarServidor()
  api = crearApi(srv.base)
  db = srv.db()
  tokenAdmin = await login(api, ADMIN.documento, ADMIN.password)
  tokenDocente = await login(api, DOCENTE.documento, DOCENTE.password)

  // Período abierto de la SEDE de un estudiante real + una materia cualquiera
  // (después del podado solo hay estudiantes en algunas sedes)
  const est = db.prepare('SELECT id, sede, curso FROM estudiantes LIMIT 1').get()
  const p = db.prepare('SELECT sede, periodo, anio FROM periodos_config WHERE abierto = 1 AND sede = ? ORDER BY periodo LIMIT 1').get(est.sede)
  const mat = db.prepare('SELECT id FROM materias LIMIT 1').get()
  objetivo = { sede: p.sede, periodo: p.periodo, anio: p.anio, estudianteId: est.id, materiaId: mat.id }

  // Desde el fix de IDOR, PUT /guardar valida que el docente tenga la
  // materia asignada en el curso del estudiante — se garantiza la asignación
  const usu = db.prepare('SELECT id FROM usuarios WHERE documento = ?').get(DOCENTE.documento)
  const doc = db.prepare('SELECT id FROM docentes WHERE usuarioId = ?').get(usu.id)
  db.prepare('INSERT OR IGNORE INTO docente_materias (id, docenteId, materiaId, curso) VALUES (?, ?, ?, ?)')
    .run(crypto.randomUUID(), doc.id, mat.id, est.curso)
})
after(async () => { db.close(); await srv.cerrar() })

const guardar = () => api.put('/api/notas/guardar', {
  token: tokenDocente,
  body: {
    estudianteId: objetivo.estudianteId,
    materiaId: objetivo.materiaId,
    periodo: objetivo.periodo,
    anio: objetivo.anio,
  },
})

test('GET /api/config/periodos es público y trae los 4 períodos por sede', async () => {
  const r = await api.get(`/api/config/periodos?anio=${objetivo.anio}`)
  assert.equal(r.status, 200)
  assert.ok(Array.isArray(r.data))
  assert.ok(r.data.length >= 4, 'debe haber al menos 4 períodos')
  for (const c of r.data) {
    assert.ok(c.sede && c.periodo !== undefined && c.abierto !== undefined)
  }
})

test('con el período abierto el docente puede guardar notas', async () => {
  const r = await guardar()
  assert.equal(r.status, 200, JSON.stringify(r.data))
  assert.equal(r.data.mensaje, 'Calificación guardada')
  assert.ok(r.data.calificacionId)
})

test('el admin cierra el período y el estado pasa a CERRADO_MANUAL', async () => {
  const cerrar = await api.post('/api/admin/periodos/cerrar', {
    token: tokenAdmin,
    body: { sede: objetivo.sede, periodo: objetivo.periodo, anio: objetivo.anio },
  })
  assert.equal(cerrar.status, 200)
  assert.match(cerrar.data.mensaje, /cerrado/)

  const lista = await api.get(`/api/admin/periodos?anio=${objetivo.anio}&sede=${encodeURIComponent(objetivo.sede)}`, { token: tokenAdmin })
  const actual = lista.data.find(x => x.periodo === objetivo.periodo)
  assert.equal(actual.abierto, 0)
  assert.equal(actual.estado, 'CERRADO_MANUAL')
})

test('cerrado el período, guardar notas devuelve 403', async () => {
  const r = await guardar()
  assert.equal(r.status, 403)
  assert.match(r.data.error, /cerrado para esta sede/)
})

test('el admin reabre y el docente vuelve a poder guardar', async () => {
  const reabrir = await api.post('/api/admin/periodos/reabrir', {
    token: tokenAdmin,
    body: { sede: objetivo.sede, periodo: objetivo.periodo, anio: objetivo.anio },
  })
  assert.equal(reabrir.status, 200)

  const lista = await api.get(`/api/admin/periodos?anio=${objetivo.anio}&sede=${encodeURIComponent(objetivo.sede)}`, { token: tokenAdmin })
  const actual = lista.data.find(x => x.periodo === objetivo.periodo)
  assert.equal(actual.abierto, 1)
  assert.equal(actual.estado, 'ABIERTO')

  const r = await guardar()
  assert.equal(r.status, 200, JSON.stringify(r.data))
})

test('cerrar/reabrir validan parámetros y rol', async () => {
  const sinDatos = await api.post('/api/admin/periodos/cerrar', { token: tokenAdmin, body: {} })
  assert.equal(sinDatos.status, 400)

  const sedeMala = await api.post('/api/admin/periodos/cerrar', {
    token: tokenAdmin, body: { sede: 'SEDE INEXISTENTE', periodo: 1, anio: objetivo.anio },
  })
  assert.equal(sedeMala.status, 404)

  const sinRol = await api.post('/api/admin/periodos/cerrar', {
    token: tokenDocente,
    body: { sede: objetivo.sede, periodo: objetivo.periodo, anio: objetivo.anio },
  })
  assert.equal(sinRol.status, 403)
})

// ═══════════════════════════════════════════════════════════════
// CACHÉ de GET /api/config/periodos (60 s): SOLO ese endpoint la usa.
// Este test prueba las tres garantías: (1) la caché existe y sirve
// datos de memoria, (2) cerrar desde el admin la invalida al instante,
// (3) el guardado de notas lee la BD directamente — con la caché
// caliente y desactualizada, guardar-grid sigue bloqueado de inmediato.
// ═══════════════════════════════════════════════════════════════
test('caché de periodos: sirve de memoria, se invalida al cerrar, y guardar-grid lee la BD directo', async () => {
  const urlConfig = `/api/config/periodos?anio=${objetivo.anio}&sede=${encodeURIComponent(objetivo.sede)}`

  // 1) Calentar la caché
  const calienta = await api.get(urlConfig)
  assert.equal(calienta.status, 200)

  // 2) Cambio DIRECTO en la BD (sin pasar por el admin → sin invalidación):
  //    la caché caliente debe seguir sirviendo el valor VIEJO (abierto)
  db.prepare('UPDATE periodos_config SET abierto = 0 WHERE sede = ? AND periodo = ? AND anio = ?')
    .run(objetivo.sede, objetivo.periodo, objetivo.anio)
  const servidoDeCache = await api.get(urlConfig)
  const enCache = servidoDeCache.data.find(p => p.periodo === objetivo.periodo)
  assert.equal(enCache.abierto, 1, 'la caché de 60s sirve el valor previo (prueba de que existe)')
  // y mientras tanto, guardar-grid YA está bloqueado (lee la BD directo)
  const bloqueado = await guardar()
  assert.equal(bloqueado.status, 403, 'guardar-grid usa la BD, no la caché: bloqueo inmediato')

  // 3) Cerrar desde el admin → invalida la caché → el endpoint sirve la verdad
  const cerrar = await api.post('/api/admin/periodos/cerrar', {
    token: tokenAdmin, body: { sede: objetivo.sede, periodo: objetivo.periodo, anio: objetivo.anio },
  })
  assert.equal(cerrar.status, 200)
  const trasCerrar = await api.get(urlConfig)
  const cerrado = trasCerrar.data.find(p => p.periodo === objetivo.periodo)
  assert.equal(cerrado.abierto, 0, 'la invalidación refleja el cierre al instante')

  // Limpieza: reabrir desde el admin
  await api.post('/api/admin/periodos/reabrir', {
    token: tokenAdmin, body: { sede: objetivo.sede, periodo: objetivo.periodo, anio: objetivo.anio },
  })
  const trasReabrir = await api.get(urlConfig)
  const abierto = trasReabrir.data.find(p => p.periodo === objetivo.periodo)
  assert.equal(abierto.abierto, 1)
})

// ═══════════════════════════════════════════════════════════════
// FAIL-CLOSED del período: si NO existe periodos_config para la
// combinación (año, sede, período), la escritura se RECHAZA. Antes
// el sistema abría el período ante la ausencia de configuración
// (fail-open): cualquiera podía escribir notas en un año o sede sin
// configurar (p. ej. año 2099) y ensuciar la base con notas fantasma.
// ═══════════════════════════════════════════════════════════════

// Calificación sintética en un año NADIE configuró (2099), para el
// estudiante/materia del objetivo (el docente ya tiene la asignación
// por curso, válida para cualquier año).
function crearCalAnio2099() {
  const usu = db.prepare('SELECT id FROM usuarios WHERE documento = ?').get(require('./helpers/api').DOCENTE.documento)
  const doc = db.prepare('SELECT id FROM docentes WHERE usuarioId = ?').get(usu.id)
  const id = crypto.randomUUID()
  db.prepare(
    'INSERT INTO calificaciones (id, estudianteId, materiaId, docenteId, periodo, anio, definitiva, actualizadoEn) VALUES (?, ?, ?, ?, 1, 2099, NULL, CURRENT_TIMESTAMP)'
  ).run(id, objetivo.estudianteId, objetivo.materiaId, doc.id)
  return id
}

test('fail-closed: escribir notas en un año SIN periodos_config → 403 PERIODO_CERRADO', async () => {
  const calId = crearCalAnio2099()
  try {
    const r = await api.post('/api/notas/items', {
      token: tokenDocente,
      body: { calificacionId: calId, tipo: 'SABER_CONOCER', valor: 7, descripcion: 'año sin config' },
    })
    assert.equal(r.status, 403, 'sin configuración no hay período abierto: ' + JSON.stringify(r.data))
    assert.equal(r.data.codigo, 'PERIODO_CERRADO')
  } finally {
    db.prepare('DELETE FROM notas_items WHERE calificacionId = ? AND descripcion = ?').run(calId, 'año sin config')
    db.prepare('DELETE FROM calificaciones WHERE id = ?').run(calId)
  }
})

test('fail-closed: guardar-grid con fila de año SIN configurar → fallido, nada guardado', async () => {
  const r = await api.post('/api/notas/guardar-grid', {
    token: tokenDocente,
    body: {
      items: [{
        estudianteId: objetivo.estudianteId,
        materiaId: objetivo.materiaId,
        periodo: 1,
        anio: 2099,
        tipo: 'SABER_CONOCER',
        titulo: 'grid fail-closed 2099',
        valor: 7,
      }],
    },
  })
  assert.equal(r.status, 200, JSON.stringify(r.data))
  assert.equal((r.data.guardados || []).length, 0, 'nada guardado en el año sin configurar')
  const fallido = (r.data.fallidos || [])[0]
  assert.ok(fallido, 'la fila queda como fallida visible')
  assert.equal(fallido.codigo, 'PERIODO_CERRADO')

  // Limpieza (por si acaso nada debió escribirse)
  db.prepare("DELETE FROM notas_items WHERE descripcion = 'grid fail-closed 2099'").run()
  db.prepare('DELETE FROM calificaciones WHERE anio = 2099').run()
})

test('fail-closed: estudiante de una sede SIN periodos_config → 403 (año corriente)', async () => {
  // El año corriente SÍ está configurado para PRINCIPAL; esta sede no.
  const usuId = crypto.randomUUID()
  const estId = crypto.randomUUID()
  const docEst = '88000771'
  try {
    db.prepare("INSERT INTO usuarios (id, correo, password, rol, nombre, documento, activo) VALUES (?, NULL, ?, 'ESTUDIANTE', 'EST SEDE SIN CONFIG', ?, 1)")
      .run(usuId, require('bcryptjs').hashSync(docEst, 10), docEst)
  } catch (err) {
    console.error('INSERT usuarios falló:', err.message, '| code:', err.code)
    throw err
  }
  try {
    db.prepare("INSERT INTO estudiantes (id, usuarioId, documento, codigo, sede, jornada, grado, curso) VALUES (?, ?, ?, ?, 'SEDE-SIN-CONFIG', 'MAÑANA', 9, '9999')")
      .run(estId, usuId, docEst, docEst)
  } catch (err) {
    console.error('INSERT estudiantes falló:', err.message, '| code:', err.code)
    throw err
  }
  const calId = crypto.randomUUID()
  // El docente debe tener la materia asignada en el curso 9999 (igual que
  // el resto de pruebas de notas) para llegar a la validación del período.
  const usuDoc = db.prepare('SELECT id FROM usuarios WHERE documento = ?').get(require('./helpers/api').DOCENTE.documento)
  const docDir = db.prepare('SELECT id FROM docentes WHERE usuarioId = ?').get(usuDoc.id)
  db.prepare('INSERT OR IGNORE INTO docente_materias (id, docenteId, materiaId, curso) VALUES (?, ?, ?, ?)')
    .run(crypto.randomUUID(), docDir.id, objetivo.materiaId, '9999')
  db.prepare(
    'INSERT INTO calificaciones (id, estudianteId, materiaId, docenteId, periodo, anio, definitiva, actualizadoEn) VALUES (?, ?, ?, ?, ?, ?, NULL, CURRENT_TIMESTAMP)'
  ).run(calId, estId, objetivo.materiaId, docDir.id, objetivo.periodo, objetivo.anio)
  try {
    const r = await api.post('/api/notas/items', {
      token: tokenDocente,
      body: { calificacionId: calId, tipo: 'SABER_CONOCER', valor: 7, descripcion: 'sede sin config' },
    })
    assert.equal(r.status, 403, 'sede sin periodos_config no permite escrituras: ' + JSON.stringify(r.data))
    assert.equal(r.data.codigo, 'PERIODO_CERRADO')
  } finally {
    db.prepare('DELETE FROM calificaciones WHERE id = ?').run(calId)
    db.prepare('DELETE FROM estudiantes WHERE id = ?').run(estId)
    db.prepare('DELETE FROM usuarios WHERE id = ?').run(usuId)
  }
})
