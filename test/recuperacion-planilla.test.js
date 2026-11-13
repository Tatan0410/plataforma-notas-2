// ─────────────────────────────────────────────────────────
// Reproducción del caso REAL reportado por el usuario:
// estudiante con 4.65 en una materia, el docente pone 10 en
// recuperación, guarda, y la planilla debe mostrar 5.1 y
// "Aprobado" (no 4.65 / "Reprobado").
// ─────────────────────────────────────────────────────────
const { test, before, after } = require('node:test')
const assert = require('node:assert/strict')
const crypto = require('node:crypto')
const bcrypt = require('bcryptjs')
const { arrancarServidor } = require('./helpers/servidor')
const { crearApi, login, ADMIN, DOCENTE } = require('./helpers/api')

let srv, api, db, tokenAdmin, tokenDocente, anio
let estPrueba, matIngles, docenteId

const CURSO = '9997'

before(async () => {
  srv = await arrancarServidor()
  api = crearApi(srv.base)
  db = srv.db()
  tokenAdmin = await login(api, ADMIN.documento, ADMIN.password)
  tokenDocente = await login(api, DOCENTE.documento, DOCENTE.password)
  anio = new Date().getFullYear()

  // ── Limpieza de corridas anteriores ──
  db.prepare('DELETE FROM calificaciones WHERE anio = ? AND estudianteId IN (SELECT id FROM estudiantes WHERE curso = ?)').run(anio, CURSO)
  db.prepare('DELETE FROM boletin_recuperaciones WHERE anio = ? AND estudianteId IN (SELECT id FROM estudiantes WHERE curso = ?)').run(anio, CURSO)
  db.prepare("DELETE FROM usuarios WHERE documento LIKE '880007%'").run()

  // ── Docente con la materia asignada ──
  const idUsuDoc = crypto.randomUUID()
  db.prepare("INSERT INTO usuarios (id, correo, password, rol, nombre, documento, activo) VALUES (?, NULL, ?, 'DOCENTE', 'DOCENTE RECUP TEST', '88000701', 1)")
    .run(idUsuDoc, bcrypt.hashSync('Recup717', 4))
  docenteId = crypto.randomUUID()
  db.prepare('INSERT INTO docentes (id, usuarioId) VALUES (?, ?)').run(docenteId, idUsuDoc)

  // ── Materia de INGLÉS ──
  matIngles = db.prepare("SELECT id FROM materias WHERE nombre_norm = 'ingles'").get()
  if (!matIngles) {
    const idMat = crypto.randomUUID()
    db.prepare("INSERT INTO materias (id, nombre, nombre_norm) VALUES (?, 'INGLÉS', 'ingles')").run(idMat)
    matIngles = { id: idMat }
  }
  db.prepare('INSERT OR IGNORE INTO docente_materias (id, docenteId, materiaId, curso) VALUES (?, ?, ?, ?)')
    .run(crypto.randomUUID(), docenteId, matIngles.id, CURSO)

  // ── Estudiante del curso 9997 ──
  const idUsuEst = crypto.randomUUID()
  db.prepare("INSERT INTO usuarios (id, correo, password, rol, nombre, documento, activo) VALUES (?, NULL, ?, 'ESTUDIANTE', 'MARTINA LOPEZ EST ANA', '88000702', 1)")
    .run(idUsuEst, bcrypt.hashSync('88000702', 4))
  estPrueba = crypto.randomUUID()
  db.prepare("INSERT INTO estudiantes (id, usuarioId, documento, codigo, sede, jornada, grado, curso) VALUES (?, ?, '88000702', '88000702', 'PPAL - TRIUNFO', 'MAÑANA', 11, ?)")
    .run(estPrueba, idUsuEst, CURSO)

  // ── Nota original: 4.65 en INGLÉS, P1 ──
  db.prepare('INSERT INTO calificaciones (id, estudianteId, materiaId, docenteId, periodo, anio, definitiva, actualizadoEn) VALUES (?, ?, ?, ?, 1, ?, 4.65, CURRENT_TIMESTAMP)')
    .run(crypto.randomUUID(), estPrueba, matIngles.id, docenteId, anio)
})

after(async () => {
  db.close()
  await srv.cerrar()
})

test('CASO REAL: 4.65 + recuperación 10 → planilla muestra 5.1 y Aprobado', async () => {
  // 1. Verificar que /grupo trae la original sin recuperación
  const antes = await api.get('/api/notas/grupo?curso=' + CURSO + '&materiaId=' + matIngles.id + '&periodo=1&anio=' + anio, { token: tokenAdmin })
  assert.equal(antes.status, 200, JSON.stringify(antes.data))
  const filaAntes = antes.data.estudiantes.find(e => e.estudianteId === estPrueba)
  assert.ok(filaAntes, 'el estudiante está en la planilla')
  assert.equal(filaAntes.definitivaOriginal, 4.65, 'la original es 4.65')
  assert.equal(filaAntes.definitiva, 4.65, 'sin recuperación la efectiva = original')
  assert.equal(filaAntes.estado, 'REPROBADO', 'sin recuperación está Reprobado')
  assert.equal(filaAntes.porRecuperacion, false, 'sin recuperación no lleva marca')

  // 2. Guardar recuperación 10 vía el endpoint (lo que hace guardarGrid)
  const guarda = await api.put('/api/notas/recuperacion', {
    token: tokenAdmin,
    body: {
      estudianteId: estPrueba,
      materiaId: matIngles.id,
      periodo: 1,
      anio,
      valor: 10,
    },
  })
  assert.equal(guarda.status, 200, JSON.stringify(guarda.data))
  assert.equal(guarda.data.definitivaEfectiva, 5.1, 'la respuesta trae la efectiva 5.1')
  assert.equal(guarda.data.estado, 'APROBADO', 'la respuesta trae Aprobado')

  // 3. Verificar que /grupo AHORA trae la efectiva
  const despues = await api.get('/api/notas/grupo?curso=' + CURSO + '&materiaId=' + matIngles.id + '&periodo=1&anio=' + anio, { token: tokenAdmin })
  assert.equal(despues.status, 200, JSON.stringify(despues.data))
  const fila = despues.data.estudiantes.find(e => e.estudianteId === estPrueba)
  assert.ok(fila, 'el estudiante sigue en la planilla')
  assert.equal(fila.definitivaOriginal, 4.65, 'la original sigue siendo 4.65')
  assert.equal(fila.definitiva, 5.1, 'la DEFINITIVA que la planilla muestra es 5.1')
  assert.equal(fila.definitivaEfectiva, 5.1, 'la efectiva es 5.1')
  assert.equal(fila.estado, 'APROBADO', 'el estado es Aprobado')
  assert.equal(fila.porRecuperacion, true, 'lleva la marca de por recuperación')
  assert.equal(fila.recuperacion, 10, 'la recuperación guardada es 10')

  // 4. Borrar la recuperación → vuelve a 4.65 y Reprobado
  const borra = await api.put('/api/notas/recuperacion', {
    token: tokenAdmin,
    body: { estudianteId: estPrueba, materiaId: matIngles.id, periodo: 1, anio, valor: null },
  })
  assert.equal(borra.status, 200, JSON.stringify(borra.data))
  assert.equal(borra.data.definitivaEfectiva, 4.65, 'al borrar vuelve a 4.65')
  assert.equal(borra.data.estado, 'REPROBADO', 'al borrar vuelve a Reprobado')

  const final = await api.get('/api/notas/grupo?curso=' + CURSO + '&materiaId=' + matIngles.id + '&periodo=1&anio=' + anio, { token: tokenAdmin })
  const filaFinal = final.data.estudiantes.find(e => e.estudianteId === estPrueba)
  assert.equal(filaFinal.definitiva, 4.65, 'la planilla vuelve a mostrar 4.65')
  assert.equal(filaFinal.estado, 'REPROBADO', 'el estado vuelve a Reprobado')
})
