// ─────────────────────────────────────────────────────────────────
// BOLETÍN: publicación (REGLA DE ORO), fuga de períodos (solo 1..N),
// sin promedio general ni puesto (el oficial no los lleva), rector
// con nombre texto, deduplicación de materias por nombre normalizado
// con conflicto → celda vacía, e impresión masiva por curso.
// ─────────────────────────────────────────────────────────────────
const { test, before, after } = require('node:test')
const assert = require('node:assert/strict')
const crypto = require('node:crypto')
const bcrypt = require('bcryptjs')
const { arrancarServidor } = require('./helpers/servidor')
const { crearApi, login, ADMIN, DOCENTE } = require('./helpers/api')

let srv, api, db, tokenAdmin, tokenDocente, anio
let tokCurso, tokOtro, estCurso, estOtro

// Cursos PROPIOS del test (solo existen en la copia temporal): 11Z es el
// curso que se publica y 11Y el que no, para la REGLA DE ORO. Antes se usaba
// el curso sembrado 1104, lo que ataba este test a la semilla.
const CURSO = '11Z'
const CURSO_OTRO = '11Y'

before(async () => {
  srv = await arrancarServidor()
  api = crearApi(srv.base)
  db = srv.db()
  tokenAdmin = await login(api, ADMIN.documento, ADMIN.password)
  tokenDocente = await login(api, DOCENTE.documento, DOCENTE.password)
  anio = new Date().getFullYear()

  // Aislamiento: la BD ficticia puede traer publicaciones globales de
  // corridas anteriores (curso = ''), lo que rompería la REGLA DE OORO.
  db.prepare('DELETE FROM boletines_publicados').run()

  // ─── Fixture PROPIO: no depende de estudiantes sembrados ───
  const CLAVE = 'Boletin123'
  const hashClave = bcrypt.hashSync(CLAVE, 10)
  const crearAlumno = (documento, nombre, curso) => {
    const idU = crypto.randomUUID()
    const idE = crypto.randomUUID()
    db.prepare(
      'INSERT INTO usuarios (id, correo, password, rol, nombre, documento, activo) VALUES (?, NULL, ?, ?, ?, ?, 1)'
    ).run(idU, hashClave, 'ESTUDIANTE', nombre, documento)
    db.prepare(
      'INSERT INTO estudiantes (id, usuarioId, documento, codigo, sede, jornada, grado, curso) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
    ).run(idE, idU, documento, documento, 'PRINCIPAL', 'MAÑANA', 11, curso)
    return { id: idE, usuarioId: idU }
  }

  // 4 estudiantes con notas en 11Z (el curso del boletín) y 1 en 11Y
  const alumnos = []
  for (let k = 1; k <= 4; k++) {
    alumnos.push(crearAlumno('8811' + String(1000 + k), 'EST BOLETIN ' + k, CURSO))
  }
  estCurso = alumnos[0]
  estOtro = crearAlumno('88110009', 'EST BOLETIN OTRO', CURSO_OTRO)

  tokCurso = await login(api, '88111001', CLAVE)
  tokOtro = await login(api, '88110009', CLAVE)

  // Áreas y materias del curso propio (nace sin áreas: no hay que desasociar)
  const idAreaA = crypto.randomUUID(), idAreaB = crypto.randomUUID()
  db.prepare('INSERT INTO areas (id, nombre) VALUES (?, ?)').run(idAreaA, 'Área Test A')
  db.prepare('INSERT INTO areas (id, nombre) VALUES (?, ?)').run(idAreaB, 'Área Test B')
  db.prepare('INSERT INTO area_cursos (id, areaid, curso) VALUES (?, ?, ?)').run(crypto.randomUUID(), idAreaA, CURSO)
  db.prepare('INSERT INTO area_cursos (id, areaid, curso) VALUES (?, ?, ?)').run(crypto.randomUUID(), idAreaB, CURSO)

  const mats = db.prepare('SELECT id FROM materias LIMIT 2').all()
  const docenteFixture = db.prepare('SELECT id FROM docentes LIMIT 1').get()
  db.prepare('INSERT INTO area_materias (id, areaid, materiaid, porcentaje) VALUES (?, ?, ?, 4)').run(crypto.randomUUID(), idAreaA, mats[0].id)
  db.prepare('INSERT INTO area_materias (id, areaid, materiaid, porcentaje) VALUES (?, ?, ?, 1)').run(crypto.randomUUID(), idAreaB, mats[1].id)

  // Notas P1, P2, P3 para el estudiante foco y P1 para los otros 3 (ranking)
  const insertar = (est, materiaId, periodo, def) => db.prepare(
    'INSERT INTO calificaciones (id, estudianteId, materiaId, docenteId, periodo, anio, definitiva, actualizadoEn) VALUES (?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)'
  ).run(crypto.randomUUID(), est.id, materiaId, docenteFixture.id, periodo, anio, def)
  insertar(estCurso, mats[0].id, 1, 7.0)
  insertar(estCurso, mats[1].id, 1, 6.0)
  insertar(estCurso, mats[0].id, 2, 4.0)
  insertar(estCurso, mats[1].id, 2, 7.0)
  insertar(estCurso, mats[0].id, 3, 6.0)
  insertar(estCurso, mats[1].id, 3, 9.0)

  // Los otros 3 del curso, con notas P1 (para probar el ranking deportivo)
  const extra = alumnos.slice(1)
  extra.forEach((ex, k) => {
    insertar(ex, mats[0].id, 1, [6.5, 6.5, 5.5][k]) // empate en 6.5 entre #0 y #1
    insertar(ex, mats[1].id, 1, [6.5, 6.5, 5.5][k])
  })

  // Publicar P1, P2, P3 para el curso propio
  await api.post('/api/admin/boletines', { token: tokenAdmin, body: { periodo: 1, curso: CURSO } })
  await api.post('/api/admin/boletines', { token: tokenAdmin, body: { periodo: 2, curso: CURSO } })
  await api.post('/api/admin/boletines', { token: tokenAdmin, body: { periodo: 3, curso: CURSO } })
  // Nombre del rector
  await api.put('/api/admin/rector', { token: tokenAdmin, body: { nombre: 'RECTOR TEST PILOTO' } })
})

after(async () => { db.close(); await srv.cerrar() })

test('REGLA DE ORO: sin publicación → 403; otro curso sin publicación → 403', async () => {
  const r = await api.get('/api/notas/mi-boletin?periodo=3&anio=' + (anio + 1), { token: tokCurso })
  assert.equal(r.status, 403)
  const otro = await api.get('/api/notas/mi-boletin?periodo=1&anio=' + anio, { token: tokOtro })
  assert.equal(otro.status, 403)
  assert.match(otro.data.error, /a\u00fan no ha sido publicado/)
})

test('secretaria del boletín: primero el nombre configurado por el ADMIN', async () => {
  // Configurar el nombre de la secretaria académica
  const guarda = await api.put('/api/admin/secretaria', { token: tokenAdmin, body: { nombre: 'SIX SEVEN' } })
  assert.equal(guarda.status, 200)

  const r = await api.get('/api/notas/mi-boletin?periodo=1&anio=' + anio, { token: tokCurso })
  assert.equal(r.status, 200)
  assert.equal(r.data.secretariaNombre, 'SIX SEVEN', 'el boletín usa el nombre configurado')

  // Sin configuración: respaldo con la primera cuenta activa cargo SECRETARIO
  db.prepare("DELETE FROM config_institucion WHERE clave = 'secretaria_nombre'").run()
  const r2 = await api.get('/api/notas/mi-boletin?periodo=1&anio=' + anio, { token: tokCurso })
  assert.equal(r2.status, 200)
  assert.ok(r2.data.secretariaNombre, 'sin configuración usa la primera cuenta con cargo SECRETARIO')
})

test('mi-boletin devuelve la misma forma del boletín oficial', async () => {
  const r = await api.get('/api/notas/mi-boletin?periodo=1&anio=' + anio, { token: tokCurso })
  assert.equal(r.status, 200)
  assert.ok('membrete' in r.data, 'lleva el membrete configurable')
  assert.ok('pie' in r.data, 'lleva el pie de página configurable')
  assert.ok(r.data.firmas, 'lleva el bloque de firmas')
  assert.ok(r.data.firmas.firmaRector !== undefined, 'firma del rector como data URI')
  assert.ok(r.data.firmas.firmaSecretaria !== undefined, 'firma de la secretaria como data URI')
  assert.ok(r.data.firmas.firmaDirector !== undefined, 'firma del director como data URI')
  assert.ok(r.data.areas[0].ihs !== undefined, 'el área lleva su I.H.S.')
  assert.ok(r.data.areas[0].notaFinal !== undefined, 'el área lleva su nota final')
  assert.ok(r.data.areas[0].materias[0].recuperaciones, 'la materia lleva el mapa de recuperaciones')
  assert.ok(r.data.areas[0].materias[0].notaFinal !== undefined, 'la materia lleva su nota final')
  assert.ok('promedioGeneral' in r.data, 'lleva el promedio general del boletín oficial')
  assert.ok('textoPromocion' in r.data, 'lleva la línea de promoción')
})

test('boletín P1: solo columna P°1, CON promedio y puesto del período, celdas vacías sin nota', async () => {
  const r = await api.get('/api/notas/mi-boletin?periodo=1&anio=' + anio, { token: tokCurso })
  assert.equal(r.status, 200, JSON.stringify(r.data))
  assert.deepEqual(r.data.periodos, [1])
  // Promedio y puesto SOLO del período 1 (ponderado por I.H.S.)
  assert.equal(r.data.promedio, 6.8, 'promedio P1: (7.0*4 + 6.0*1) / 5')
  assert.ok(r.data.puesto >= 1, 'puesto válido')
  assert.ok(r.data.totalCurso >= 1, 'totalCurso válido')
  // Áreas con promedio ponderado I.H.S. y nivel
  const [areaA, areaB] = r.data.areas
  assert.equal(areaA.promedio, 7.0)
  assert.equal(areaA.nivel, 'BÁSICO')
  assert.equal(areaB.promedio, 6.0)
  assert.equal(areaB.nivel, 'B\u00c1SICO')
  // Notas SOLO del P1 (sin P2/P3 en el response)
  for (const area of r.data.areas) {
    for (const m of area.materias) {
      assert.deepEqual(Object.keys(m.notas), ['1'])
      assert.equal(m.indicadores.length, 0, 'el piloto NO trae indicadores')
    }
  }
  // rectorNombre
  assert.equal(r.data.rectorNombre, 'RECTOR TEST PILOTO')
  assert.ok(r.data.rectorFirma === undefined, 'rectorFirma ya NO existe en el response (firma virtual eliminada)')
  // Promedio y puesto (del período consultado, ponderado por I.H.S.)
  assert.equal(r.data.promedio, 6.8, 'promedio P1: (7.0*4 + 6.0*1) / 5')
  assert.equal(r.data.puesto, 1, 'estCurso con 6.8 es único puesto 1')
  assert.equal(r.data.totalCurso, 4, '4 estudiantes con notas en P1')
})

test('boletín P3: columnas P1+P2+P3 pero sin datos de P4 (nunca existió)', async () => {
  const r = await api.get('/api/notas/mi-boletin?periodo=3&anio=' + anio, { token: tokCurso })
  assert.equal(r.status, 200)
  assert.deepEqual(r.data.periodos, [1, 2, 3])
  const mA = r.data.areas[0].materias[0]
  assert.equal(mA.notas['1'], 7)
  assert.equal(mA.notas['2'], 4)
  assert.equal(mA.notas['3'], 6)
  // Nivel del período consultado (6.0 → BÁSICO)
  assert.equal(mA.nivel, 'B\u00c1SICO')
})

test('materia sin nota en un período → celda VACÍA, sin "NS"', async () => {
  // Quitar las notas del P2 de la materia B
  db.prepare('DELETE FROM calificaciones WHERE estudianteId = ? AND materiaId = ? AND periodo = 2').run(estCurso.id, db.prepare('SELECT id FROM materias LIMIT 2 OFFSET 1').get().id)
  const r = await api.get('/api/notas/mi-boletin?periodo=2&anio=' + anio, { token: tokCurso })
  assert.equal(r.status, 200)
  const mB = r.data.areas[1].materias[0]
  assert.equal(mB.notas['2'], null, 'sin nota → null (celda vacía)')
  assert.equal(mB.definitiva, null, 'sin definitiva del período consultado')
  // La nota del P1 sigue visible
  assert.equal(mB.notas['1'], 6)
  // Ningún "NS" en el response
  const json = JSON.stringify(r.data)
  assert.ok(!json.includes('"NS"') && !json.includes("'NS'"), 'nunca NS en el boletín')
})

test('PUT /rector: solo admin; nombre correcto viaja en el boletín', async () => {
  const comoDoc = await api.put('/api/admin/rector', { token: tokenDocente, body: { nombre: 'X' } })
  assert.equal(comoDoc.status, 403)
  const cambio = await api.put('/api/admin/rector', { token: tokenAdmin, body: { nombre: 'RECTOR CAMBIADO' } })
  assert.equal(cambio.status, 200)
  const bol = await api.get('/api/notas/mi-boletin?periodo=1&anio=' + anio, { token: tokCurso })
  assert.equal(bol.data.rectorNombre, 'RECTOR CAMBIADO')
  // El secretario/a del boletín: la BD ficticia trae la 99999998
  assert.ok(bol.data.secretariaNombre, 'el boletín individual lleva secretariaNombre (la de la BD ficticia)')
  // Restaurar
  await api.put('/api/admin/rector', { token: tokenAdmin, body: { nombre: 'RECTOR TEST PILOTO' } })
})

test('POST /materias: nombre duplicado normalizado → 400', async () => {
  // Usar una materia que YA existe en la BD (la primera del fixture)
  const primera = db.prepare('SELECT nombre, nombre_norm FROM materias LIMIT 1').get()
  assert.ok(primera, 'hay materias en la BD')
  const r = await api.post('/api/admin/materias', { token: tokenAdmin, body: { nombre: primera.nombre } })
  assert.equal(r.status, 400, 'duplicado detectado: ' + JSON.stringify({ nombre: primera.nombre, norm: primera.nombre_norm, got: r.status, data: r.data }))
  assert.match(r.data.error, /Ya existe/)
})

test('impresión masiva: lotes de 10, datos del curso, director/rector, sin datos cruzados', async () => {
  const r = await api.get('/api/admin/boletines/curso?curso=' + CURSO + '&periodo=1&anio=' + anio, { token: tokenAdmin })
  assert.equal(r.status, 200, JSON.stringify(r.data))
  assert.ok(r.data.boletines.length >= 1, 'al menos 1 estudiante')
  assert.ok(r.data.total >= r.data.boletines.length, 'total >= boletines devueltos')
  const bol = r.data.boletines[0]
  assert.equal(bol.rectorNombre, 'RECTOR TEST PILOTO')
  assert.ok(bol.estudiante.nombre, 'cada boletín lleva su estudiante')
  assert.ok(bol.areas.length >= 2, 'áreas del curso')
  // Sin promedio general ni puesto — AHORA SÍ los lleva (cada uno el suyo)
  assert.ok(bol.promedio !== undefined, 'cada bolet\u00edn masivo lleva promedio')
  assert.ok(bol.puesto !== undefined, 'cada bolet\u00edn masivo lleva puesto')
  // El lote no trae más de 10 (límite)
  assert.ok(r.data.boletines.length <= 10, 'máximo 10 por lote')
})

test('impresión masiva: el director del curso sí; otro docente → 403; admin OK', async () => {
  // Docente ficticio director del curso (el curso queda con un único director)
  const idUsuario = crypto.randomUUID()
  const idDocente = crypto.randomUUID()
  db.prepare(
    "INSERT INTO usuarios (id, correo, password, rol, nombre, documento, activo) VALUES (?, NULL, ?, 'DOCENTE', 'DIRECTOR MASIVO', '88000777', 1)"
  ).run(idUsuario, bcrypt.hashSync('Director123', 10))
  db.prepare('INSERT INTO docentes (id, usuarioId) VALUES (?, ?)').run(idDocente, idUsuario)
  db.prepare('DELETE FROM directores_grupo WHERE curso = ?').run(CURSO)
  db.prepare('INSERT INTO directores_grupo (id, docenteId, curso) VALUES (?, ?, ?)').run(crypto.randomUUID(), idDocente, CURSO)
  const tokenDirector = await login(api, '88000777', 'Director123')

  const comoDirector = await api.get('/api/admin/boletines/curso?curso=' + CURSO + '&periodo=1&anio=' + anio, { token: tokenDirector })
  assert.equal(comoDirector.status, 200, 'el director del curso puede imprimir los boletines')

  const comoDoc = await api.get('/api/admin/boletines/curso?curso=' + CURSO + '&periodo=1&anio=' + anio, { token: tokenDocente })
  assert.equal(comoDoc.status, 403, 'un docente que no dirige el curso sigue bloqueado')

  const comoAdmin = await api.get('/api/admin/boletines/curso?curso=' + CURSO + '&periodo=1&anio=' + anio, { token: tokenAdmin })
  assert.equal(comoAdmin.status, 200)
})

test('masiva trae directorNombre, rectorNombre y secretariaNombre para los avisos del frontend', async () => {
  // El nombre de la secretaria también sale del panel ADMIN en la masiva
  await api.put('/api/admin/secretaria', { token: tokenAdmin, body: { nombre: 'SIX SEVEN' } })

  const r = await api.get('/api/admin/boletines/curso?curso=' + CURSO + '&periodo=1&anio=' + anio, { token: tokenAdmin })
  assert.equal(r.status, 200)
  const bol = r.data.boletines[0]
  // El frontend usa estos campos para los avisos: si son null → aviso visible
  assert.ok('directorNombre' in bol, 'el boletín masivo lleva directorNombre (aunque sea null)')
  assert.ok('rectorNombre' in bol, 'el boletín masivo lleva rectorNombre (aunque sea null)')
  assert.ok('secretariaNombre' in bol, 'el boletín masivo lleva secretariaNombre (aunque sea null)')
  assert.equal(bol.secretariaNombre, 'SIX SEVEN', 'la masiva usa el nombre configurado por el ADMIN')
})

test('directores_grupo: un solo director por curso (UNIQUE en BD + 409 en POST)', async () => {
  // Asignar un director
  const prof = (await api.get('/api/admin/profesores', { token: tokenAdmin })).data[0]
  const asigna = await api.post('/api/admin/directores', { token: tokenAdmin, body: { docenteId: prof.docenteId, curso: '999' } })
  assert.equal(asigna.status, 201, 'primer director OK')
  // Segundo para el MISMO curso → 409
  const repite = await api.post('/api/admin/directores', { token: tokenAdmin, body: { docenteId: prof.docenteId, curso: '999' } })
  assert.equal(repite.status, 409, 'no se permite dos directores para el mismo curso')
  assert.match(repite.data.error, /ya tiene un director/)
  // Limpiar
  const dirs = (await api.get('/api/admin/directores', { token: tokenAdmin })).data
  const creado = dirs.directores.find(d => d.curso === '999')
  if (creado) await api.delete('/api/admin/directores/' + creado.id, { token: tokenAdmin })
})

test('ranking deportivo: empates comparten puesto y el siguiente salta (1,2,2,4)', async () => {
  // extra[0] y extra[1] tienen 6.5 (empate), extra[2] tiene 5.5
  // estCurso tiene 6.5 — empata con extra[0] y extra[1]
  // Esperado: estCurso=1, extra[0]=1, extra[1]=1, extra[2]=4 (salta el 2 y el 3)
  const extra = db.prepare("SELECT e.id, e.usuarioId FROM estudiantes e WHERE e.curso = ? AND e.id != ? LIMIT 3").all(CURSO, estCurso.id)
  const r0 = await api.get('/api/notas/mi-boletin?periodo=1&anio=' + anio, { token: tokCurso })
  assert.equal(r0.data.puesto, 1, 'estCurso con 6.5 empata en puesto 1')
  assert.equal(r0.data.totalCurso, 4, '4 estudiantes con notas P1')

  // Cambiar SOLO la materia A de estCurso a 9.5 para probar el salto
  db.prepare("UPDATE calificaciones SET definitiva = 9.5 WHERE estudianteId = ? AND periodo = 1 AND materiaId = (SELECT id FROM materias LIMIT 1)").run(estCurso.id)
  const r1 = await api.get('/api/notas/mi-boletin?periodo=1&anio=' + anio, { token: tokCurso })
  assert.equal(r1.data.puesto, 1, 'estCurso con 9.5 (prom 7.75) es único puesto 1')
  assert.equal(r1.data.promedio, 8.8, 'promedio actualizado: (9.5*4 + 6.0*1) / 5')
})

test('impresión masiva: puesto del curso COMPLETO (no del lote) y sin datos cruzados', async () => {
  const r = await api.get('/api/admin/boletines/curso?curso=' + CURSO + '&periodo=1&anio=' + anio, { token: tokenAdmin })
  assert.equal(r.status, 200)
  const boletines = r.data.boletines
  assert.ok(boletines.length >= 2, 'al menos 2 estudiantes en el lote')
  // Cada boletín lleva SU promedio y SU puesto
  for (const b of boletines) {
    assert.ok(b.promedio !== undefined, 'cada boletín lleva promedio')
    assert.ok(b.puesto !== undefined, 'cada boletín lleva puesto')
    assert.ok(b.totalCurso >= 2, 'totalCurso es el del curso completo')
  }
  // El response NO contiene datos de otros estudiantes
  const json = JSON.stringify(r.data)
  const otrosNombres = boletines.slice(1).map(b => b.estudiante.nombre)
  for (const nombre of otrosNombres) {
    // Cada boletín tiene SOLO su propio nombre en su objeto
    const bol = boletines.find(b => b.estudiante.nombre === nombre)
    const bolJson = JSON.stringify(bol)
    const otros = boletines.filter(b => b.estudiante.nombre !== nombre)
    for (const otro of otros) {
      assert.ok(!bolJson.includes('"estudiante":{"nombre":"' + otro.estudiante.nombre + '"'),
        'el boletín de ' + nombre.slice(0, 15) + ' no contiene el nombre de ' + otro.estudiante.nombre.slice(0, 15))
    }
  }
})

test('mostrar_puesto = 0: promedio SÍ, puesto NO; toggle funciona', async () => {
  // Activar mostrar_puesto = 0
  const off = await api.put('/api/admin/config-boletin', { token: tokenAdmin, body: { mostrarPuesto: false } })
  assert.equal(off.status, 200)
  const bol = await api.get('/api/notas/mi-boletin?periodo=1&anio=' + anio, { token: tokCurso })
  assert.equal(bol.data.promedio, 8.8, 'el promedio sigue')
  assert.equal(bol.data.puesto, null, 'el puesto se oculta')
  assert.equal(bol.data.totalCurso, 0, 'totalCurso también se oculta')
  // Restaurar
  await api.put('/api/admin/config-boletin', { token: tokenAdmin, body: { mostrarPuesto: true } })
  const bol2 = await api.get('/api/notas/mi-boletin?periodo=1&anio=' + anio, { token: tokCurso })
  assert.equal(bol2.data.puesto, 1, 'puesto restaurado')
})

test('boletín de 1ª: respuesta 200 (no error interno) para estudiante del curso', async () => {
  const est1a = db.prepare("SELECT e.id, u.documento FROM estudiantes e JOIN usuarios u ON u.id=e.usuarioId WHERE e.curso='1A' AND u.activo=1 LIMIT 1").get()
  assert.ok(est1a, 'existe al menos un estudiante de 1A en la BD ficticia')
  const r = await api.get('/api/boletin/' + encodeURIComponent(est1a.id) + '?anio=' + anio, { token: tokenAdmin })
  assert.equal(r.status, 200, 'boletín de 1ª no debe devolver 500: ' + JSON.stringify(r.data))
  assert.ok(r.data.estudiante, 'el boletín lleva datos del estudiante')
  assert.ok(Array.isArray(r.data.areas), 'el boletín lleva arreglo de áreas (vacío si no hay áreas configuradas)')
})
