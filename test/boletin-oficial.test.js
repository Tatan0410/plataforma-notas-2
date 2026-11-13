// ─────────────────────────────────────────────────────────────────
// BOLETÍN OFICIAL (GET /api/boletin/:identificador)
//  * Permisos: estudiante solo el suyo; director solo su curso; admin todos.
//  * NOTA FINAL del año: promedio ponderado 20/30/20/30 solo sobre los
//    períodos con nota (renormalizado).
//  * Áreas con I.H.S., nivel del boletín, totales BAJO, promoción.
//  * Firmas: rector + secretaria (config) + director del curso.
//  * Observaciones editables por el director (o el admin).
// Fixtures propios (curso 9999/9998) en la copia temporal de la BD.
// ─────────────────────────────────────────────────────────────────
const { test, before, after } = require('node:test')
const assert = require('node:assert/strict')
const crypto = require('node:crypto')
const bcrypt = require('bcryptjs')
const { arrancarServidor } = require('./helpers/servidor')
const { crearApi, login, ADMIN, DOCENTE } = require('./helpers/api')

let srv, api, db, tokenAdmin, tokenDocente, tokenEst, tokenAjeno, anio
let curso, est1, est2, est3, estOtroCurso

const CURSO = '9999'
const CURSO_OTRO = '9998'

function uuid() { return crypto.randomUUID() }

function crearEstudiante(documento, nombre, cursoEst, grado, pass) {
  const idUsuario = uuid()
  const idEst = uuid()
  db.prepare(
    "INSERT INTO usuarios (id, correo, password, rol, nombre, documento, activo) VALUES (?, NULL, ?, 'ESTUDIANTE', ?, ?, 1)"
  ).run(idUsuario, bcrypt.hashSync(pass, 10), nombre, documento)
  db.prepare(
    'INSERT INTO estudiantes (id, usuarioId, documento, codigo, sede, jornada, grado, curso) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
  ).run(idEst, idUsuario, documento, 'F' + documento, 'PRINCIPAL', 'MAÑANA', grado, cursoEst)
  return { id: idEst, usuarioId: idUsuario, documento }
}

function crearDocente(documento, nombre, pass) {
  const idUsuario = uuid()
  const idDoc = uuid()
  db.prepare(
    "INSERT INTO usuarios (id, correo, password, rol, nombre, documento, activo) VALUES (?, NULL, ?, 'DOCENTE', ?, ?, 1)"
  ).run(idUsuario, bcrypt.hashSync(pass, 10), nombre, documento)
  db.prepare('INSERT INTO docentes (id, usuarioId) VALUES (?, ?)').run(idDoc, idUsuario)
  return { id: idDoc, documento }
}

before(async () => {
  srv = await arrancarServidor()
  api = crearApi(srv.base)
  db = srv.db()
  anio = new Date().getFullYear()
  tokenAdmin = await login(api, ADMIN.documento, ADMIN.password)
  tokenDocente = await login(api, DOCENTE.documento, DOCENTE.password)

  // Limpieza defensiva del curso fixture (por si la BD cambiara)
  db.prepare('DELETE FROM area_cursos WHERE curso IN (?, ?)').run(CURSO, CURSO_OTRO)
  db.prepare("DELETE FROM calificaciones WHERE estudianteId IN (SELECT id FROM estudiantes WHERE curso IN (?, ?))").run(CURSO, CURSO_OTRO)
  db.prepare("DELETE FROM estudiantes WHERE curso IN (?, ?)").run(CURSO, CURSO_OTRO)
  db.prepare("DELETE FROM usuarios WHERE documento IN ('88000901','88000902','88000903','88000904')").run()
  db.prepare('DELETE FROM directores_grupo WHERE curso IN (?, ?)').run(CURSO, CURSO_OTRO)

  est1 = crearEstudiante('88000901', 'ESTUDIANTE FIXTURE UNO', CURSO, 9, 'Boletin123')
  est2 = crearEstudiante('88000902', 'ESTUDIANTE FIXTURE DOS', CURSO, 9, 'Boletin123')
  est3 = crearEstudiante('88000903', 'ESTUDIANTE SIN AREAS', CURSO_OTRO, 9, 'Boletin123')
  estOtroCurso = est3

  tokenEst = await login(api, '88000901', 'Boletin123')
  tokenAjeno = await login(api, '88000902', 'Boletin123')

  // Docente director del curso fixture (30010001: el fixture con contraseña)
  const docente = db.prepare("SELECT d.id FROM docentes d JOIN usuarios u ON u.id = d.usuarioId WHERE u.documento = '30010001'").get()
  assert.ok(docente, 'existe el docente fixture')
  db.prepare('INSERT INTO directores_grupo (id, docenteId, curso) VALUES (?, ?, ?)').run(uuid(), docente.id, CURSO)
  // Otro curso con otro director: el docente fixture NO dirige 9998
  const otroDocente = db.prepare('SELECT id FROM docentes WHERE id != ? LIMIT 1').get(docente.id)
  db.prepare('INSERT INTO directores_grupo (id, docenteId, curso) VALUES (?, ?, ?)').run(uuid(), otroDocente.id, CURSO_OTRO)

  // Áreas y materias del curso (I.H.S. 4 y 1)
  const mats = db.prepare('SELECT id FROM materias ORDER BY nombre_norm LIMIT 2').all()
  const areaA = uuid()
  const areaB = uuid()
  db.prepare('INSERT INTO areas (id, nombre) VALUES (?, ?)').run(areaA, 'AREA OFICIAL A')
  db.prepare('INSERT INTO areas (id, nombre) VALUES (?, ?)').run(areaB, 'AREA OFICIAL B')
  db.prepare('INSERT INTO area_cursos (id, areaid, curso) VALUES (?, ?, ?)').run(uuid(), areaA, CURSO)
  db.prepare('INSERT INTO area_cursos (id, areaid, curso) VALUES (?, ?, ?)').run(uuid(), areaB, CURSO)
  db.prepare('INSERT INTO area_materias (id, areaid, materiaid, porcentaje) VALUES (?, ?, ?, 4)').run(uuid(), areaA, mats[0].id)
  db.prepare('INSERT INTO area_materias (id, areaid, materiaid, porcentaje) VALUES (?, ?, ?, 1)').run(uuid(), areaB, mats[1].id)

  // El docente director también debe tener asignadas las materias del curso
  // para poder registrar recuperaciones desde la planilla.
  db.prepare('INSERT INTO docente_materias (id, docenteId, materiaId, curso) VALUES (?, ?, ?, ?)').run(uuid(), docente.id, mats[0].id, CURSO)
  db.prepare('INSERT INTO docente_materias (id, docenteId, materiaId, curso) VALUES (?, ?, ?, ?)').run(uuid(), docente.id, mats[1].id, CURSO)

  const insertarNota = (estudianteId, materiaId, periodo, def) => db.prepare(
    'INSERT INTO calificaciones (id, estudianteId, materiaId, docenteId, periodo, anio, definitiva, actualizadoEn) VALUES (?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)'
  ).run(uuid(), estudianteId, materiaId, docente.id, periodo, anio, def)

  // est1: materia A 8/6/4/10 → 7.2 · materia B 5/5/5/5 → 5.0
  insertarNota(est1.id, mats[0].id, 1, 8.0)
  insertarNota(est1.id, mats[0].id, 2, 6.0)
  insertarNota(est1.id, mats[0].id, 3, 4.0)
  insertarNota(est1.id, mats[0].id, 4, 10.0)
  for (const p of [1, 2, 3, 4]) insertarNota(est1.id, mats[1].id, p, 5.0)

  // Recuperación del P3 en la materia A: la nota original fue 4.0 (< 5.1),
  // la recuperación 6.8 queda topeada a 5.1 en los cálculos.
  db.prepare(
    'INSERT INTO boletin_recuperaciones (id, estudianteId, materiaId, periodo, anio, valor) VALUES (?, ?, ?, ?, ?, ?)'
  ).run(uuid(), est1.id, mats[0].id, 3, anio, 6.8)

  // est2: todo 4 → promedio 4 (queda por debajo de est1)
  for (const p of [1, 2, 3, 4]) {
    insertarNota(est2.id, mats[0].id, p, 4.0)
    insertarNota(est2.id, mats[1].id, p, 4.0)
  }

  // Publicar los 4 períodos del curso fixture: el boletín oficial del
  // estudiante solo muestra períodos publicados.
  for (const p of [1, 2, 3, 4]) {
    const r = await api.post('/api/admin/boletines', { token: tokenAdmin, body: { periodo: p, curso: CURSO, anio } })
    assert.ok(r.status === 200 || r.status === 201 || r.status === 409, 'publicación P' + p)
  }

  // curso
  curso = { areaA, areaB, mats }
})

after(async () => { db.close(); await srv.cerrar() })

test('admin: boletín por documento con notas, nota final y nivel', async () => {
  const r = await api.get('/api/boletin/88000901?anio=' + anio, { token: tokenAdmin })
  assert.equal(r.status, 200, JSON.stringify(r.data))
  assert.equal(r.data.estudiante.documento, '88000901')
  assert.equal(r.data.estudiante.curso, CURSO)
  assert.deepEqual(r.data.periodos, [1, 2, 3, 4])
  assert.equal(r.data.areas.length, 2)

  const areaA = r.data.areas.find(a => a.nombre === 'AREA OFICIAL A')
  assert.ok(areaA, 'el área A viaja en el boletín')
  assert.equal(areaA.unaSolaAsignatura, true)
  const matA = areaA.materias[0]
  assert.equal(matA.ihs, 4)
  assert.equal(matA.notas['1'], 8)
  assert.equal(matA.notas['2'], 6)
  assert.equal(matA.notas['3'], 4)
  assert.equal(matA.notas['4'], 10)
  // 0.2*8 + 0.3*6 + 0.2*5.1 + 0.3*10 = 7.42 → 7.4 (1 decimal)
  // (la recuperación del P3 se topea a 5.1 y SÍ cuenta para la nota final)
  assert.equal(matA.notaFinal, 7.4)
  assert.equal(matA.nivel, 'BÁSICO', '7.42 es Básico en la escala del boletín (5.1-7.9)')

  const areaB = r.data.areas.find(a => a.nombre === 'AREA OFICIAL B')
  assert.equal(areaB.materias[0].notaFinal, 5)
  assert.equal(areaB.materias[0].nivel, 'BAJO', '5.0 es Bajo en la escala del boletín (0.0-5.0)')

  // Promedio por I.H.S.: (7.4*4 + 5*1) / 5 = 6.92
  assert.equal(r.data.promedio, 6.92)
  assert.equal(r.data.puesto, 1)
  assert.equal(r.data.totalCurso, 2)
  assert.equal(r.data.areasBajo, 1)
  assert.equal(r.data.asignaturasBajo, 1)
  assert.equal(r.data.promovido, true)
  assert.match(r.data.textoPromocion, /PROMOVIDO AL GRADO DÉCIMO/)
  assert.equal(r.data.puedeEditarObservaciones, true)
})

test('boletín parcial P1: materia sin nota → vacío, sin nivel, sin promedio y sin puesto', async () => {
  // Estudiante con UNA sola materia calificada en P1 (Matemáticas 9.0).
  // La otra materia del curso no tiene nota: todo lo derivado debe quedar
  // vacío, no en 0.0 ni en BAJO.
  const est4 = crearEstudiante('88000904', 'ESTUDIANTE PARCIAL UNO', CURSO, 9, 'Boletin123')
  db.prepare(
    'INSERT INTO calificaciones (id, estudianteId, materiaId, docenteId, periodo, anio, definitiva, actualizadoEn) VALUES (?, ?, ?, ?, 1, ?, 9.0, CURRENT_TIMESTAMP)'
  ).run(uuid(), est4.id, curso.mats[0].id, db.prepare("SELECT d.id FROM docentes d JOIN usuarios u ON u.id = d.usuarioId WHERE u.documento = '30010001'").get().id, anio)

  const r = await api.get('/api/boletin/' + est4.id + '?anio=' + anio + '&periodo=1', { token: tokenAdmin })
  assert.equal(r.status, 200, JSON.stringify(r.data))
  assert.equal(r.data.periodoVisible, 1)
  assert.deepEqual(r.data.periodos, [1])

  const areaA = r.data.areas.find(a => a.nombre === 'AREA OFICIAL A')
  const areaB = r.data.areas.find(a => a.nombre === 'AREA OFICIAL B')
  assert.equal(areaA.materias[0].notas['1'], 9)
  assert.equal(areaA.materias[0].nivel, 'ALTO')
  assert.equal(areaB.materias[0].notas['1'], null, 'sin nota → null, no 0')
  assert.equal(areaB.materias[0].nivel, null, 'sin nota → sin nivel, no BAJO')
  assert.equal(areaB.materias[0].notaFinal, null, 'nota final vacía en boletín parcial')

  assert.equal(r.data.promedio, null, 'promedio vacío mientras falte una asignatura')
  assert.equal(r.data.puesto, null, 'puesto vacío mientras falte una asignatura')
  assert.equal(r.data.asignaturasBajo, 0, 'sin nota no cuenta como Bajo')
  assert.equal(r.data.textoPromocion, null, 'la promoción solo existe en el boletín final')
})

test('boletín parcial P1 completo: promedio, puesto y sin promoción', async () => {
  const r = await api.get('/api/boletin/88000901?anio=' + anio + '&periodo=1', { token: tokenAdmin })
  assert.equal(r.status, 200, JSON.stringify(r.data))
  assert.equal(r.data.periodoVisible, 1)

  // P1 completo: (8.0*4 + 5.0*1) / 5 = 7.4
  assert.equal(r.data.promedio, 7.4)
  assert.equal(r.data.puesto, 1)
  assert.equal(r.data.totalCurso, 2)
  assert.equal(r.data.textoPromocion, null, 'P1 no lleva línea de promoción')

  const areaA = r.data.areas.find(a => a.nombre === 'AREA OFICIAL A')
  assert.equal(areaA.materias[0].notaFinal, null, 'NOTA FINAL vacía hasta P4')
  assert.equal(areaA.materias[0].nivel, 'ALTO', 'el nivel parcial usa la nota del período mostrado')
})

test('estudiante: solo su propio boletín; otro estudiante → 403', async () => {
  const propio = await api.get('/api/boletin/88000901?anio=' + anio, { token: tokenEst })
  assert.equal(propio.status, 200)
  const ajeno = await api.get('/api/boletin/88000902?anio=' + anio, { token: tokenEst })
  assert.equal(ajeno.status, 403)
  const porId = await api.get('/api/boletin/' + est1.id + '?anio=' + anio, { token: tokenEst })
  assert.equal(porId.status, 200, 'también se puede pedir por id')
})

test('docente: director del curso sí; otro curso → 403', async () => {
  const suyo = await api.get('/api/boletin/88000901?anio=' + anio, { token: tokenDocente })
  assert.equal(suyo.status, 200)
  assert.equal(suyo.data.puedeEditarObservaciones, true, 'el director edita las observaciones')

  const otro = await api.get('/api/boletin/88000903?anio=' + anio, { token: tokenDocente })
  assert.equal(otro.status, 403, 'no dirige el curso del otro estudiante')
})

test('curso sin áreas: boletín vacío, sin promedio y sin datos de promoción', async () => {
  const r = await api.get('/api/boletin/88000903?anio=' + anio, { token: tokenAdmin })
  assert.equal(r.status, 200)
  assert.deepEqual(r.data.areas, [])
  assert.equal(r.data.promedio, null)
  assert.equal(r.data.promovido, null)
  assert.equal(r.data.textoPromocion, null)
  assert.equal(r.data.puesto, null)
})

test('año inválido → 400; estudiante inexistente → 404; sin token → 401', async () => {
  assert.equal((await api.get('/api/boletin/88000901?anio=1999', { token: tokenAdmin })).status, 400)
  assert.equal((await api.get('/api/boletin/00000000', { token: tokenAdmin })).status, 404)
  assert.equal((await api.get('/api/boletin/88000901')).status, 401)
})

test('estudiante de un curso sin boletines publicados → 403', async () => {
  const tokenSinPublicacion = await login(api, '88000903', 'Boletin123')
  const r = await api.get('/api/boletin/88000903?anio=' + anio, { token: tokenSinPublicacion })
  assert.equal(r.status, 403)
  assert.match(r.data.error, /a\u00fan no ha sido publicado/)
})

test('firmas: rector, secretaria y director salen en el boletín y se pueden quitar', async () => {
  const firmaFalsa = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=='

  assert.equal((await api.put('/api/admin/firmas/rector', { token: tokenAdmin, body: { imagen: firmaFalsa } })).status, 200)
  assert.equal((await api.put('/api/admin/firmas/secretaria', { token: tokenAdmin, body: { imagen: firmaFalsa } })).status, 200)
  assert.equal((await api.put('/api/admin/secretaria', { token: tokenAdmin, body: { nombre: 'SECRETARIA OFICIAL' } })).status, 200)

  // El director sube SU firma (el docenteId sale del token)
  const sube = await api.put('/api/boletin/mi-firma', { token: tokenDocente, body: { imagen: firmaFalsa } })
  assert.equal(sube.status, 200, JSON.stringify(sube.data))

  const r = await api.get('/api/boletin/88000901?anio=' + anio, { token: tokenAdmin })
  assert.equal(r.status, 200)
  assert.equal(r.data.firmas.firmaRector, firmaFalsa)
  assert.equal(r.data.firmas.firmaSecretaria, firmaFalsa)
  assert.equal(r.data.firmas.firmaDirector, firmaFalsa)
  assert.equal(r.data.firmas.secretariaNombre, 'SECRETARIA OFICIAL')
  assert.ok(r.data.firmas.directorNombre, 'el nombre del director sale de directores_grupo')

  // Quitar (cadena vacía) deja el espacio en blanco
  assert.equal((await api.put('/api/admin/firmas/rector', { token: tokenAdmin, body: { imagen: '' } })).status, 200)
  const sin = await api.get('/api/boletin/88000901?anio=' + anio, { token: tokenAdmin })
  assert.equal(sin.data.firmas.firmaRector, null)
})

test('firma del director: un docente que no dirige no puede subirla', async () => {
  // Docente ficticio SIN fila en directores_grupo
  crearDocente('88000905', 'DOCENTE SIN DIRECCION', 'Docente123')
  const tokenOtro = await login(api, '88000905', 'Docente123')
  const r = await api.put('/api/boletin/mi-firma', {
    token: tokenOtro, body: { imagen: 'data:image/png;base64,AAAA' },
  })
  assert.equal(r.status, 403)
})

test('membrete y pie: configurables por el admin y viajan en el boletín', async () => {
  const guarda = await api.put('/api/admin/config-boletin', {
    token: tokenAdmin,
    body: { membrete: 'MEMBRETE TEST', pie: 'PIE TEST' },
  })
  assert.equal(guarda.status, 200, JSON.stringify(guarda.data))

  const r = await api.get('/api/boletin/88000901?anio=' + anio, { token: tokenAdmin })
  assert.equal(r.status, 200)
  assert.equal(r.data.membrete, 'MEMBRETE TEST')
  assert.equal(r.data.pie, 'PIE TEST')

  // Limpieza: vuelve al texto institucional por defecto
  await api.put('/api/admin/config-boletin', {
    token: tokenAdmin,
    body: { membrete: '', pie: '' },
  })
})

test('firmas: se guardan como archivo en uploads/firmas y la API devuelve data URL', async () => {
  const firmaFalsa = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=='
  const subida = await api.put('/api/admin/firmas/rector', { token: tokenAdmin, body: { imagen: firmaFalsa } })
  assert.equal(subida.status, 200, JSON.stringify(subida.data))

  const fila = db.prepare("SELECT valor FROM config_institucion WHERE clave = 'firma_rector'").get()
  assert.ok(fila, 'la firma quedó registrada')
  assert.ok(String(fila.valor).startsWith('uploads/firmas/'), 'en la BD queda la RUTA del archivo, no el base64')

  const r = await api.get('/api/boletin/88000901?anio=' + anio, { token: tokenAdmin })
  assert.equal(r.status, 200)
  assert.ok(String(r.data.firmas.firmaRector).startsWith('data:image/'), 'la API devuelve un data URL listo para <img>')
})

test('recuperaciones: cada materia trae R-I/R-II/R-III y el área su IH sumado', async () => {
  const r = await api.get('/api/boletin/88000901?anio=' + anio, { token: tokenAdmin })
  assert.equal(r.status, 200)

  const areaA = r.data.areas.find(a => a.nombre === 'AREA OFICIAL A')
  assert.ok(areaA, 'el área A viaja en el boletín')
  assert.equal(areaA.ihs, 4, 'el área suma el IH de sus asignaturas')

  const matA = areaA.materias[0]
  assert.ok(matA.recuperaciones, 'cada materia trae el mapa de recuperaciones')
  assert.deepEqual(matA.recuperaciones, { 3: 6.8 }, 'la recuperación del P3 viaja en R-III')
  assert.equal(matA.notaFinal, 7.4, 'la recuperación topeada a 5.1 SÍ cambia la nota final del año')

  const areaB = r.data.areas.find(a => a.nombre === 'AREA OFICIAL B')
  assert.deepEqual(areaB.materias[0].recuperaciones, {}, 'sin recuperaciones el mapa es un objeto vacío')
})

test('recuperación < 5.1 NO gana: la nota efectiva queda en la original', async () => {
  // est2 tiene 4.0 en la materia A del P1; la recuperación 4.5 es mayor
  // que la original pero menor que 5.1: NO gana, la efectiva sigue en 4.0.
  const guarda = await api.put('/api/notas/recuperacion', {
    token: tokenDocente,
    body: {
      estudianteId: est2.id,
      materiaId: curso.mats[0].id,
      periodo: 1,
      anio,
      valor: 4.5,
    },
  })
  assert.equal(guarda.status, 200, JSON.stringify(guarda.data))
  assert.equal(guarda.data.definitivaEfectiva, 4, 'recuperación 4.5 < 5.1: la efectiva es la original 4.0')
  assert.equal(guarda.data.estado, 'REPROBADO', '4.0 sigue siendo Reprobado')

  const r = await api.get('/api/boletin/' + est2.id + '?anio=' + anio + '&periodo=1', { token: tokenAdmin })
  assert.equal(r.status, 200, JSON.stringify(r.data))

  const areaA = r.data.areas.find(a => a.nombre === 'AREA OFICIAL A')
  const matA = areaA.materias[0]
  assert.equal(matA.notas['1'], 4, 'la columna I muestra la nota original')
  assert.equal(matA.recuperaciones['1'], 4.5, 'la columna R-I muestra la recuperación')
  assert.equal(matA.nivel, 'BAJO', 'la efectiva sigue siendo 4.0: Bajo')
  assert.equal(matA.notaFinal, null, 'NOTA FINAL vacía en boletín parcial')

  // Promedio con la efectiva (4.0, no 4.5): (4.0*4 + 4.0*1) / 5 = 4.0
  assert.equal(r.data.promedio, 4.0)
  assert.equal(r.data.puesto, 2, 'solo compite con los estudiantes con el período completo')
  assert.equal(r.data.totalCurso, 2)
})

test('recuperación >= 5.1 gana: la nota efectiva es exactamente 5.1', async () => {
  // est2 tiene 4.0 en la materia A del P1; recuperación 10 → efectiva 5.1.
  const guarda = await api.put('/api/notas/recuperacion', {
    token: tokenDocente,
    body: {
      estudianteId: est2.id,
      materiaId: curso.mats[0].id,
      periodo: 1,
      anio,
      valor: 10,
    },
  })
  assert.equal(guarda.status, 200, JSON.stringify(guarda.data))
  assert.equal(guarda.data.definitivaEfectiva, 5.1, 'recuperación 10 >= 5.1: efectiva exactamente 5.1')
  assert.equal(guarda.data.estado, 'APROBADO', '5.1 es Aprobado')

  const r = await api.get('/api/boletin/' + est2.id + '?anio=' + anio + '&periodo=1', { token: tokenAdmin })
  const areaA = r.data.areas.find(a => a.nombre === 'AREA OFICIAL A')
  const matA = areaA.materias[0]
  assert.equal(matA.notas['1'], 4, 'la columna I sigue mostrando la original')
  assert.equal(matA.recuperaciones['1'], 10, 'la columna R-I muestra la recuperación')
  assert.equal(matA.nivel, 'BÁSICO', 'la efectiva 5.1 es Básico')
  // (5.1*4 + 4.0*1) / 5 = 4.88
  assert.equal(r.data.promedio, 4.88)

  // ── La planilla (/grupo) refleja la nota efectiva ──
  const planilla = await api.get('/api/notas/grupo?curso=' + CURSO + '&materiaId=' + curso.mats[0].id + '&periodo=1&anio=' + anio, { token: tokenDocente })
  assert.equal(planilla.status, 200, JSON.stringify(planilla.data))
  const fila = planilla.data.estudiantes.find(e => e.estudianteId === est2.id)
  assert.ok(fila, 'est2 está en la planilla')
  assert.equal(fila.definitivaOriginal, 4, 'definitivaOriginal = la cruda de la BD')
  assert.equal(fila.definitivaEfectiva, 5.1, 'definitivaEfectiva = 5.1 (recuperación que gana)')
  assert.equal(fila.definitiva, 5.1, 'definitiva = la efectiva (lo que la columna muestra)')
  assert.equal(fila.estado, 'APROBADO', 'estado calculado con la efectiva')
  assert.equal(fila.porRecuperacion, true, 'porRecuperacion marca la fila')

  // Borrar la recuperación para no afectar los tests siguientes
  await api.put('/api/notas/recuperacion', {
    token: tokenDocente,
    body: { estudianteId: est2.id, materiaId: curso.mats[0].id, periodo: 1, anio, valor: null },
  })
})

test('recuperación: se rechaza si la nota original es >= 5.1 y se puede borrar', async () => {
  // est1 tiene 6.0 en la materia A del P2: no necesita recuperación.
  const rechaza = await api.put('/api/notas/recuperacion', {
    token: tokenDocente,
    body: {
      estudianteId: est1.id,
      materiaId: curso.mats[0].id,
      periodo: 2,
      anio,
      valor: 9,
    },
  })
  assert.equal(rechaza.status, 400)
  assert.match(rechaza.data.error, /menor a 5\.1/)

  // Borrar la recuperación de est2 deja la celda R vacía.
  const borra = await api.put('/api/notas/recuperacion', {
    token: tokenDocente,
    body: {
      estudianteId: est2.id,
      materiaId: curso.mats[0].id,
      periodo: 1,
      anio,
      valor: null,
    },
  })
  assert.equal(borra.status, 200, JSON.stringify(borra.data))

  const r = await api.get('/api/boletin/' + est2.id + '?anio=' + anio + '&periodo=1', { token: tokenAdmin })
  const areaA = r.data.areas.find(a => a.nombre === 'AREA OFICIAL A')
  assert.equal(areaA.materias[0].recuperaciones['1'], undefined, 'la celda R-I queda vacía')
})

test('observaciones: las edita el director y el admin; el estudiante no', async () => {
  const guarda = await api.put('/api/boletin/' + est1.id + '/observaciones', {
    token: tokenDocente, body: { observaciones: 'Felicitaciones por el esfuerzo.', anio },
  })
  assert.equal(guarda.status, 200, JSON.stringify(guarda.data))

  const r = await api.get('/api/boletin/' + est1.id + '?anio=' + anio, { token: tokenDocente })
  assert.equal(r.data.observaciones, 'Felicitaciones por el esfuerzo.')

  const estudiante = await api.put('/api/boletin/' + est1.id + '/observaciones', {
    token: tokenEst, body: { observaciones: 'X', anio },
  })
  assert.equal(estudiante.status, 403)

  const admin = await api.put('/api/boletin/' + est1.id + '/observaciones', {
    token: tokenAdmin, body: { observaciones: 'Observación del admin.', anio },
  })
  assert.equal(admin.status, 200)
  const luego = await api.get('/api/boletin/' + est1.id + '?anio=' + anio, { token: tokenAdmin })
  assert.equal(luego.data.observaciones, 'Observación del admin.')

  // Quitar el texto borra la fila de configuración
  await api.put('/api/boletin/' + est1.id + '/observaciones', { token: tokenAdmin, body: { observaciones: '', anio } })
  const vacio = await api.get('/api/boletin/' + est1.id + '?anio=' + anio, { token: tokenAdmin })
  assert.equal(vacio.data.observaciones, null)
})
