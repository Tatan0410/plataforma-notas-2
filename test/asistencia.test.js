// ─────────────────────────────────────────────────────────────────
// Asistencia integrada en la planilla (COLMETRO): el botón
// "Asistencia" guarda la fecha como COLUMNA dentro de Saber Ser.
// Asistió = 10 (verde), faltó = 1 (rojo) y ambas cuentan en el
// promedio del 20%. Rectificar = volver a marcar la misma fecha
// (upsert por fecha). Cuentas ficticias 88000801..88000809, curso 9999.
// ─────────────────────────────────────────────────────────────────
const { test, before, after } = require('node:test')
const assert = require('node:assert/strict')
const crypto = require('node:crypto')
const bcrypt = require('bcryptjs')
const { arrancarServidor } = require('./helpers/servidor')
const { crearApi, login, ADMIN } = require('./helpers/api')

const hoyBogota = () => new Date(Date.now() - 5 * 3600 * 1000).toISOString().slice(0, 10)
const restarDias = (f, n) => {
  const d = new Date(f + 'T12:00:00Z')
  d.setUTCDate(d.getUTCDate() - n)
  return d.toISOString().slice(0, 10)
}
const ANIO = new Date().getFullYear()

let srv, api, db, tokenAdmin, materiaId
let tokAsignado, tokDirector, tokSinAsignacion, tokEstA
let usuAsignado, docAsignado, usuDirector, docDirector, usuSinAsignacion, docSinAsignacion
let usuEstA, estA, usuEstB, estB, usuEstC, estC, usuOtroCurso, estOtroCurso

function crearUsuario(db, doc, nombre, rol, password) {
  const id = crypto.randomUUID()
  db.prepare("INSERT INTO usuarios (id, correo, password, rol, nombre, documento, activo) VALUES (?, NULL, ?, ?, ?, ?, 1)")
    .run(id, bcrypt.hashSync(password, 10), rol, nombre, doc)
  return id
}
function crearEstudiante(db, usuId, doc, curso, activo = true) {
  const id = crypto.randomUUID()
  db.prepare('INSERT INTO estudiantes (id, usuarioId, documento, codigo, sede, jornada, grado, curso) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
    .run(id, usuId, doc, doc, 'PRINCIPAL', 'MAÑANA', 9, curso)
  if (!activo) db.prepare('UPDATE usuarios SET activo = 0 WHERE id = ?').run(usuId)
  return id
}

before(async () => {
  srv = await arrancarServidor()
  api = crearApi(srv.base)
  db = srv.db()
  tokenAdmin = await login(api, ADMIN.documento, ADMIN.password)
  materiaId = db.prepare('SELECT id FROM materias LIMIT 1').get().id
  assert.ok(materiaId, 'hace falta una materia en el fixture')

  // Docente ASIGNADO a la materia en el curso 9999 (toma la lista)
  usuAsignado = crearUsuario(db, '88000801', 'DOCENTE ASIGNADO ASIST', 'DOCENTE', 'Asignado801')
  docAsignado = crypto.randomUUID()
  db.prepare('INSERT INTO docentes (id, usuarioId) VALUES (?, ?)').run(docAsignado, usuAsignado)
  db.prepare('INSERT INTO docente_materias (id, docenteId, materiaId, curso) VALUES (?, ?, ?, ?)').run(crypto.randomUUID(), docAsignado, materiaId, '9999')
  tokAsignado = await login(api, '88000801', 'Asignado801')

  // DIRECTOR del curso 9999 (ve el resumen)
  usuDirector = crearUsuario(db, '88000802', 'DOCENTE DIRECTOR ASIST', 'DOCENTE', 'Director802')
  docDirector = crypto.randomUUID()
  db.prepare('INSERT INTO docentes (id, usuarioId) VALUES (?, ?)').run(docDirector, usuDirector)
  db.prepare("INSERT INTO directores_grupo (id, docenteId, curso) VALUES (?, ?, '9999')").run(crypto.randomUUID(), docDirector)
  tokDirector = await login(api, '88000802', 'Director802')

  // Docente SIN ninguna asignación
  usuSinAsignacion = crearUsuario(db, '88000808', 'DOCENTE SIN ASIGNACION', 'DOCENTE', 'SinAsig808')
  docSinAsignacion = crypto.randomUUID()
  db.prepare('INSERT INTO docentes (id, usuarioId) VALUES (?, ?)').run(docSinAsignacion, usuSinAsignacion)
  tokSinAsignacion = await login(api, '88000808', 'SinAsig808')

  // Estudiantes activos del curso 9999
  usuEstA = crearUsuario(db, '88000803', 'EST A ASIST', 'ESTUDIANTE', '88000803')
  estA = crearEstudiante(db, usuEstA, '88000803', '9999')
  usuEstB = crearUsuario(db, '88000804', 'EST B ASIST', 'ESTUDIANTE', '88000804')
  estB = crearEstudiante(db, usuEstB, '88000804', '9999')
  usuEstC = crearUsuario(db, '88000805', 'EST C ASIST', 'ESTUDIANTE', '88000805')
  estC = crearEstudiante(db, usuEstC, '88000805', '9999')
  tokEstA = await login(api, '88000803', '88000803')

  // Estudiante de OTRO curso (9998)
  usuOtroCurso = crearUsuario(db, '88000806', 'EST OTRO CURSO', 'ESTUDIANTE', '88000806')
  estOtroCurso = crearEstudiante(db, usuOtroCurso, '88000806', '9998')
})

after(async () => {
  const ests = [estA, estB, estC, estOtroCurso]
  db.prepare(`DELETE FROM calificaciones WHERE estudianteId IN (${ests.map(() => '?').join(',')})`).run(...ests)
  db.prepare("DELETE FROM columnas WHERE curso IN ('9999', '9998') AND tipo = 'ASISTENCIA'").run()
  const ids = [usuAsignado, usuDirector, usuSinAsignacion, usuEstA, usuEstB, usuEstC, usuOtroCurso]
  db.prepare(`DELETE FROM estudiantes WHERE usuarioId IN (${ids.map(() => '?').join(',')})`).run(...ids)
  db.prepare('DELETE FROM directores_grupo WHERE docenteId = ?').run(docDirector)
  db.prepare('DELETE FROM docente_materias WHERE docenteId = ?').run(docAsignado)
  db.prepare(`DELETE FROM docentes WHERE usuarioId IN (${ids.map(() => '?').join(',')})`).run(...ids)
  db.prepare(`DELETE FROM usuarios WHERE id IN (${ids.map(() => '?').join(',')})`).run(...ids)
  db.close()
  await srv.cerrar()
})

const postAsistencia = (token, body) => api.post('/api/asistencia', { token, body })
const getAsistencia = (token, query) => api.get('/api/asistencia?' + query, { token })

test('docente asignado guarda la asistencia de la fecha; asistió=10 y faltó=1 dentro de saber ser', async () => {
  const hoy = hoyBogota()
  const r = await postAsistencia(tokAsignado, {
    curso: '9999', materiaId, periodo: 1, anio: ANIO, fecha: hoy,
    registros: [
      { estudianteId: estA, presente: true },
      { estudianteId: estB, presente: false },
    ],
  })
  assert.equal(r.status, 200, JSON.stringify(r.data))
  assert.equal(r.data.fecha, hoy)
  assert.equal(r.data.presentes, 1)
  assert.equal(r.data.ausentes, 1)

  // Items tipo ASISTENCIA con la fecha como título
  const filas = db.prepare(
    "SELECT ni.valor, ni.descripcion, ni.tipo FROM notas_items ni JOIN calificaciones c ON c.id = ni.calificacionId WHERE c.estudianteId IN (?, ?) AND ni.tipo = 'ASISTENCIA' AND ni.descripcion = ?"
  ).all(estA, estB, hoy)
  assert.equal(filas.length, 2)
  assert.ok(filas.some(f => f.valor === 10), 'asistió vale 10')
  assert.ok(filas.some(f => f.valor === 1), 'faltó vale 1')

  // La columna de la fecha existe para la planilla
  const col = db.prepare(
    "SELECT id FROM columnas WHERE curso = '9999' AND materiaId = ? AND periodo = 1 AND anio = ? AND tipo = 'ASISTENCIA' AND titulo = ?"
  ).get(materiaId, ANIO, hoy)
  assert.ok(col, 'la fecha queda registrada como columna')

  // La asistencia CUENTA como nota de saber ser (renormalizada):
  // estA solo tiene la asistencia 10 → definitiva 10
  const calA = db.prepare('SELECT definitiva FROM calificaciones WHERE estudianteId = ? AND materiaId = ? AND periodo = 1 AND anio = ?').get(estA, materiaId, ANIO)
  assert.equal(calA.definitiva, 10, 'la asistencia presente cuenta como nota de saber ser')
  // estB faltó → definitiva 1
  const calB = db.prepare('SELECT definitiva FROM calificaciones WHERE estudianteId = ? AND materiaId = ? AND periodo = 1 AND anio = ?').get(estB, materiaId, ANIO)
  assert.equal(calB.definitiva, 1)
})

test('rectificar es fácil: volver a marcar la MISMA fecha reemplaza los valores', async () => {
  const hoy = hoyBogota()
  // estA había asistido; el docente corrige: no asistió
  const r = await postAsistencia(tokAsignado, {
    curso: '9999', materiaId, periodo: 1, anio: ANIO, fecha: hoy,
    registros: [{ estudianteId: estA, presente: false }],
  })
  assert.equal(r.status, 200, JSON.stringify(r.data))

  const filas = db.prepare(
    "SELECT ni.valor FROM notas_items ni JOIN calificaciones c ON c.id = ni.calificacionId WHERE c.estudianteId = ? AND ni.tipo = 'ASISTENCIA' AND ni.descripcion = ?"
  ).all(estA, hoy)
  assert.equal(filas.length, 1, 'sin duplicados por fecha')
  assert.equal(filas[0].valor, 1, 'el valor quedó rectificado')

  const calA = db.prepare('SELECT definitiva FROM calificaciones WHERE estudianteId = ? AND materiaId = ? AND periodo = 1 AND anio = ?').get(estA, materiaId, ANIO)
  assert.equal(calA.definitiva, 1, 'la definitiva se recalculó tras la rectificación')
})

test('GET de la fecha trae la lista actual para rectificar', async () => {
  const hoy = hoyBogota()
  const r = await getAsistencia(tokAsignado, 'curso=9999&materiaId=' + materiaId + '&periodo=1&anio=' + ANIO + '&fecha=' + hoy)
  assert.equal(r.status, 200)
  assert.equal(r.data.fecha, hoy)
  const map = {}
  for (const e of r.data.estudiantes) map[e.estudianteId] = e.presente
  assert.equal(map[estA], false, 'estA quedó como ausente tras la rectificación')
  assert.equal(map[estB], false)
  assert.equal(map[estC], null, 'estC no tiene marca aún')
})

test('la asistencia de una fecha pasada cualquiera se puede registrar (rectificación sin límite de 30 días)', async () => {
  const vieja = restarDias(hoyBogota(), 45)
  const r = await postAsistencia(tokAsignado, {
    curso: '9999', materiaId, periodo: 1, anio: ANIO, fecha: vieja,
    registros: [{ estudianteId: estC, presente: true }],
  })
  assert.equal(r.status, 200, JSON.stringify(r.data))
})

test('la fecha futura se rechaza', async () => {
  const manana = restarDias(hoyBogota(), -1)
  const r = await postAsistencia(tokAsignado, {
    curso: '9999', materiaId, periodo: 1, anio: ANIO, fecha: manana,
    registros: [{ estudianteId: estA, presente: true }],
  })
  assert.equal(r.status, 400)
  assert.match(r.data.error, /futura/)
})

test('docente sin la materia asignada no puede tomar la lista (403)', async () => {
  const r = await postAsistencia(tokSinAsignacion, {
    curso: '9999', materiaId, periodo: 1, anio: ANIO, fecha: hoyBogota(),
    registros: [{ estudianteId: estA, presente: true }],
  })
  assert.equal(r.status, 403)
})

test('el estudiante no puede tomar listas (403)', async () => {
  const r = await postAsistencia(tokEstA, {
    curso: '9999', materiaId, periodo: 1, anio: ANIO, fecha: hoyBogota(),
    registros: [{ estudianteId: estA, presente: true }],
  })
  assert.equal(r.status, 403)
})

test('un estudiante de OTRO curso no puede ser marcado aquí (400)', async () => {
  const r = await postAsistencia(tokAsignado, {
    curso: '9999', materiaId, periodo: 1, anio: ANIO, fecha: hoyBogota(),
    registros: [{ estudianteId: estOtroCurso, presente: true }],
  })
  assert.equal(r.status, 400)
  assert.match(r.data.error, /curso/)
})

test('guardar-grid y /items rechazan items tipo ASISTENCIA (solo el botón)', async () => {
  const rGrid = await api.post('/api/notas/guardar-grid', {
    token: tokAsignado,
    body: { items: [{ estudianteId: estA, materiaId, periodo: 1, anio: ANIO, tipo: 'ASISTENCIA', titulo: hoyBogota(), valor: 10 }] },
  })
  assert.equal(rGrid.status, 200)
  assert.ok(rGrid.data.fallidos.length > 0, 'el item de asistencia es reportado como fallido')
  assert.match(rGrid.data.fallidos[0].error, /Asistencia/)

  const cal = db.prepare('SELECT id FROM calificaciones WHERE estudianteId = ? AND materiaId = ? AND periodo = 1 AND anio = ?').get(estA, materiaId, ANIO)
  const rItem = await api.post('/api/notas/items', {
    token: tokAsignado,
    body: { calificacionId: cal.id, tipo: 'ASISTENCIA', valor: 10, descripcion: hoyBogota() },
  })
  assert.equal(rItem.status, 400)
  assert.match(rItem.data.error, /Asistencia/)
})

test('borrar la columna de una fecha elimina esa asistencia completa y recalcula', async () => {
  const hoy = hoyBogota()
  const antes = db.prepare(
    "SELECT COUNT(*) c FROM notas_items ni JOIN calificaciones c2 ON c2.id = ni.calificacionId WHERE c2.estudianteId = ? AND ni.tipo = 'ASISTENCIA' AND ni.descripcion = ?"
  ).get(estA, hoy).c
  assert.ok(antes > 0, 'hay asistencia que borrar')

  const r = await api.delete('/api/notas/columna', {
    token: tokAsignado,
    body: { curso: '9999', materiaId, periodo: 1, anio: ANIO, tipo: 'ASISTENCIA', titulo: hoy },
  })
  assert.equal(r.status, 200, JSON.stringify(r.data))

  const despues = db.prepare(
    "SELECT COUNT(*) c FROM notas_items ni JOIN calificaciones c2 ON c2.id = ni.calificacionId WHERE c2.estudianteId = ? AND ni.tipo = 'ASISTENCIA' AND ni.descripcion = ?"
  ).get(estA, hoy).c
  assert.equal(despues, 0, 'la fecha quedó eliminada para todos')
})

test('GET /mia: el estudiante ve su propia asistencia (sin datos de terceros)', async () => {
  const hoy = hoyBogota()
  // Regenerar una marca para estA
  const r = await postAsistencia(tokAsignado, {
    curso: '9999', materiaId, periodo: 1, anio: ANIO, fecha: hoy,
    registros: [{ estudianteId: estA, presente: true }],
  })
  assert.equal(r.status, 200)

  const m = await api.get('/api/asistencia/mia', { token: tokEstA })
  assert.equal(m.status, 200)
  assert.ok(m.data.totales, 'trae totales')
  assert.ok(m.data.totales.asistencias >= 1, 'la asistencia presente cuenta')
  assert.ok(Array.isArray(m.data.ultimas) && m.data.ultimas.length >= 1)
  assert.equal(m.data.ultimas[0].presente, true)
  assert.equal(m.data.ultimas[0].fecha, hoy)
})

test('GET /resumen: solo el director del curso (o admin) ve el resumen', async () => {
  const hoy = hoyBogota()
  const query = 'curso=9999&desde=' + restarDias(hoy, 90) + '&hasta=' + hoy
  const rDir = await api.get('/api/asistencia/resumen?' + query, { token: tokDirector })
  assert.equal(rDir.status, 200, JSON.stringify(rDir.data))
  assert.ok(Array.isArray(rDir.data.porEstudiante))
  const estAResumen = rDir.data.porEstudiante.find(e => e.estudianteId === estA)
  assert.ok(estAResumen, 'estA aparece en el resumen')
  assert.ok(estAResumen.asistencias >= 1)
  assert.ok(rDir.data.sesiones >= 1, 'las fechas distintas cuentan como sesiones')

  const rAjeno = await api.get('/api/asistencia/resumen?' + query, { token: tokSinAsignacion })
  assert.equal(rAjeno.status, 403)

  const rAdmin = await api.get('/api/asistencia/resumen?' + query, { token: tokenAdmin })
  assert.equal(rAdmin.status, 200)
})
