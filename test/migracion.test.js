const { test, before, after } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const Database = require('better-sqlite3')
const { arrancarServidor, RAIZ } = require('./helpers/servidor')
const { aplicarMigraciones, listarMigraciones } = require('../src/db/migraciones')
const { ClienteSQLite } = require('../src/db/cliente')

const MIGRACION_1 = '20261021193000_inicial_colmetro'
const MIGRACION_2 = '20261023200000_boletin_recuperaciones'
const MIGRACION_3 = '20261113000000_cursos_extra'

// 23 tablas del esquema COLMETRO (la asistencia vive en notas_items:
// no hay tablas de sesiones) + el registro del runner
const TABLAS_ESPERADAS = [
  'usuarios', 'estudiantes', 'docentes', 'materias', 'docente_materias',
  'notas_items', 'calificaciones', 'informes',
  'observaciones', 'periodos_config', 'password_resets', 'directores_grupo',
  'columnas', 'intentos_login', 'areas', 'area_materias', 'area_cursos',
  'importaciones_log', 'boletines_publicados', 'config_institucion',
  'boletines_impresiones_log', 'boletin_recuperaciones', 'cursos_extra',
  '_prisma_migrations',
]

const INDICES_ESPERADOS = [
  ['estudiantes', 'estudiantes_curso_idx'],
  ['estudiantes', 'estudiantes_sede_idx'],
  ['observaciones', 'observaciones_estudianteId_idx'],
  ['observaciones', 'observaciones_materiaId_idx'],
  ['docente_materias', 'docente_materias_curso_idx'],
  ['calificaciones', 'calificaciones_materiaId_idx'],
  ['password_resets', 'password_resets_usuarioId_idx'],
  ['directores_grupo', 'directores_grupo_curso_idx'],
]

let dir, dbNueva, rutaNueva

before(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'colmetro-migracion-'))
  rutaNueva = path.join(dir, 'nueva.db')
})
after(() => {
  if (dbNueva) dbNueva.close()
  try { fs.rmSync(dir, { recursive: true, force: true }) } catch { /* ya temp borrado */ }
})

function tablas(db) {
  return db.prepare('SELECT name FROM sqlite_master').all().then(r => r.map(x => x.name))
}

function indices(db) {
  return db.prepare('SELECT name FROM sqlite_master').all().then(r => r.map(x => x.name))
}

test('una BD vacía queda con las 24 tablas y los índices nuevos', async () => {
  dbNueva = new ClienteSQLite(rutaNueva)
  const esperadas = listarMigraciones().map(m => m.nombre)
  assert.deepEqual(esperadas, [MIGRACION_1, MIGRACION_2, MIGRACION_3], 'el proyecto tiene la migración inicial, la de recuperaciones del boletín y la de cursos extra')
  const aplicadas = await aplicarMigraciones(dbNueva)
  assert.deepEqual(aplicadas, esperadas)

  const creadas = await tablas(dbNueva)
  const faltantes = TABLAS_ESPERADAS.filter(t => !creadas.includes(t))
  assert.deepEqual(faltantes, [], 'tablas que no se crearon: ' + faltantes.join(', '))
  assert.equal(creadas.filter(t => TABLAS_ESPERADAS.includes(t)).length, TABLAS_ESPERADAS.length)
  assert.ok(!creadas.includes('consultas_estudiantes'), 'la tabla de consultas fue retirada')
  assert.ok(!creadas.includes('asistencia_sesiones'), 'la asistencia vive en notas_items (sin sesiones)')
  assert.ok(!creadas.includes('asistencia_registros'), 'la asistencia vive en notas_items (sin registros)')

  const creados = await indices(dbNueva)
  for (const [tabla, nombre] of INDICES_ESPERADOS) {
    assert.ok(creados.includes(nombre), `falta el índice ${nombre} (${tabla})`)
  }
  assert.ok(creados.includes('docente_materias_materiaId_curso_key'), 'falta el índice único materiaId+curso')
  assert.ok(creados.includes('idx_nota_item_unique'), 'falta el índice único de celdas de nota (rectificación de asistencia)')
  assert.ok(creados.includes('columnas_unicas'), 'falta el índice único de columnas')

  // Los índices deben traducirse en un plan de consulta (SEARCH, no SCAN)
  const plan = await dbNueva
    .prepare('EXPLAIN QUERY PLAN SELECT e.id FROM estudiantes e WHERE e.curso = ?')
    .all('301').then(r => r.map(x => x.detail).join(' | '))
  assert.match(plan, /SEARCH/, 'se esperaba SEARCH gracias al índice, salió: ' + plan)

  const planObs = await dbNueva
    .prepare('EXPLAIN QUERY PLAN SELECT o.id FROM observaciones o WHERE o.estudianteId = ?')
    .all('x').then(r => r.map(x => x.detail).join(' | '))
  assert.match(planObs, /SEARCH/, 'se esperaba SEARCH gracias al índice, salió: ' + planObs)

  // docenteId ahora es opcional: una fila puede nacer sin maestro
  const info = await dbNueva.prepare('PRAGMA table_info(docente_materias)').all()
  const col = info.find(c => /docenteid/i.test(c.name))
  assert.equal(col.notnull, 0, 'docenteId debe admitir NULL (maestro opcional)')

  // correo del usuario ahora es opcional: los admins nacen sin correo
  const infoUsr = await dbNueva.prepare('PRAGMA table_info(usuarios)').all()
  const colCorreo = infoUsr.find(c => c.name === 'correo')
  assert.equal(colCorreo.notnull, 0, 'correo debe admitir NULL (admin sin correo)')
})

test('el runner es idempotente: segunda pasada no aplica nada', async () => {
  assert.deepEqual(await aplicarMigraciones(dbNueva), [])
  const filas = await dbNueva.prepare('SELECT COUNT(*) c FROM _prisma_migrations').get()
  assert.equal(filas.c, listarMigraciones().length, 'no debe duplicar registros de migración')
  assert.deepEqual(await aplicarMigraciones(dbNueva), [])
})

test('la migración es re-ejecutable: si se pierde el registro, se re-aplica sin tocar datos', async () => {
  await dbNueva.prepare('DELETE FROM _prisma_migrations').run()
  const aplicadas = await aplicarMigraciones(dbNueva)
  assert.deepEqual(aplicadas, [MIGRACION_1, MIGRACION_2, MIGRACION_3], 'las tres migraciones son 100% idempotentes')
  const creadas = await tablas(dbNueva)
  const faltantes = TABLAS_ESPERADAS.filter(t => !creadas.includes(t))
  assert.deepEqual(faltantes, [], 're-aplicar no destruye nada')
})

test('el servidor arranca sobre la BD recién migrada y sirve la API', async () => {
  await dbNueva.close()
  dbNueva = null
  const srv = await arrancarServidor({ dbPath: rutaNueva })
  try {
    const ping = await fetch(srv.base + '/api/ping')
    assert.equal(ping.status, 200)

    const periodos = await fetch(srv.base + '/api/config/periodos')
    assert.equal(periodos.status, 200)
    const body = await periodos.json()
    assert.ok(Array.isArray(body))
    // El servidor auto-crea los 4 períodos del año para la sede por defecto
    // aunque la BD esté vacía de estudiantes
    assert.equal(body.length, 4, 'una BD vacía queda con los 4 períodos de la sede por defecto')

    const login = await fetch(srv.base + '/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ documento: '99999999', password: 'Admin2025', aceptaTerminos: true }),
    })
    assert.equal(login.status, 401, 'una BD vacía no tiene usuarios (401, no 500)')
  } finally {
    await srv.cerrar()
  }
})

test('sobre la BD de prueba re-aplica las tres migraciones, sin tocar datos', async () => {
  const ruta = path.join(dir, 'actual.db')
  const origen = new Database(path.join(RAIZ, 'prisma', 'dev.db'), { readonly: true })
  await origen.backup(ruta)
  origen.close()

  const db = new ClienteSQLite(ruta)
  try {
    const antes = await db.prepare('SELECT COUNT(*) c FROM usuarios').get()
    assert.ok(antes.c >= 700, 'la BD de prueba debe traer la matrícula ficticia')

    // Forzar la re-aplicación total: la migración es idempotente
    await db.prepare('DELETE FROM _prisma_migrations').run()
    const aplicadas = await aplicarMigraciones(db)
    assert.deepEqual(aplicadas, [MIGRACION_1, MIGRACION_2, MIGRACION_3])

    const creadas = await tablas(db)
    const faltantes = TABLAS_ESPERADAS.filter(t => !creadas.includes(t))
    assert.deepEqual(faltantes, [])

    const despues = await db.prepare('SELECT COUNT(*) c FROM usuarios').get()
    assert.equal(despues.c, antes.c, 'los usuarios no deben cambiar')

    const plan = await db
      .prepare('EXPLAIN QUERY PLAN SELECT e.id FROM estudiantes e WHERE e.curso = ?')
      .all('301').then(r => r.map(x => x.detail).join(' | '))
    assert.match(plan, /SEARCH/, 'el índice debe estar activo en la BD de prueba: ' + plan)
  } finally {
    await db.close()
  }
})
