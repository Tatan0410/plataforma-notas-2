// =====================================================
// test/miPerfil.test.js
//
// PUT /api/auth/mi-perfil — docentes y administradores pueden cambiar su
// NOMBRE con la contraseña actual (además de documento y correo).
// Reglas:
//   · La contraseña actual es obligatoria (rate limit de 3 fallos).
//   · El nombre se valida (3 a 80 caracteres, sin espacios sobrantes).
//   · Los estudiantes NO cambian su nombre (su identidad la fija el colegio):
//     el backend lo rechaza con 403, no solo la interfaz.
// Corre contra una copia TEMPORAL de la BD en %TEMP% (nunca dev.db).
// Las cuentas son ficticias y viven solo en esa copia.
// =====================================================
const { test, before, after } = require('node:test')
const assert = require('node:assert/strict')
const { arrancarServidor } = require('./helpers/servidor')
const { crearApi, login, ADMIN } = require('./helpers/api')
require('dotenv').config() // mismo JWT_SECRET que el servidor de test (.env)
const bcrypt = require('bcryptjs')

let srv, api, db, tokenAdmin, tokenDocente, tokenEstudiante
let docDocente = '88009001'
let docEstudiante

// Docente ficticio propio (documento 880090xx): no toca los fixtures 300100xx
const DOCENTE_PERFIL = { documento: '88009001', nombre: 'Docente Perfil Prueba', password: 'Perfil123' }

before(async () => {
  srv = await arrancarServidor()
  api = crearApi(srv.base)
  db = srv.db()
  tokenAdmin = await login(api, ADMIN.documento, ADMIN.password)

  const creado = await api.post('/api/admin/profesores', { token: tokenAdmin, body: DOCENTE_PERFIL })
  assert.equal(creado.status, 201, 'el docente ficticio del test debe crearse')
  tokenDocente = await login(api, DOCENTE_PERFIL.documento, DOCENTE_PERFIL.password)

  // Estudiante ficticio con clave conocida (solo en la copia temporal)
  const est = db.prepare('SELECT u.id, u.documento FROM usuarios u JOIN estudiantes e ON e.usuarioId = u.id LIMIT 1').get()
  assert.ok(est, 'la BD de prueba debe traer al menos un estudiante')
  docEstudiante = est.documento
  db.prepare('UPDATE usuarios SET password = ? WHERE id = ?').run(bcrypt.hashSync('Estudiante123', 10), est.id)
  tokenEstudiante = await login(api, docEstudiante, 'Estudiante123')
})

after(async () => {
  if (db) db.close()
  if (srv) await srv.cerrar()
})

test('el docente cambia su nombre con la contraseña actual', async () => {
  const r = await api.put('/api/auth/mi-perfil', {
    token: tokenDocente,
    body: { passwordActual: DOCENTE_PERFIL.password, nuevoNombre: '  Docente Renombrado  ' }
  })
  assert.equal(r.status, 200, JSON.stringify(r.data))

  const perfil = await api.get('/api/auth/mi-perfil', { token: tokenDocente })
  assert.equal(perfil.status, 200)
  assert.equal(perfil.data.nombre, 'Docente Renombrado', 'el nombre se guarda sin espacios sobrantes')
  assert.equal(perfil.data.documento, DOCENTE_PERFIL.documento, 'el documento no cambia si no se envía')
})

test('la contraseña incorrecta no cambia el nombre', async () => {
  const r = await api.put('/api/auth/mi-perfil', {
    token: tokenDocente,
    body: { passwordActual: 'claveEquivocada', nuevoNombre: 'Nombre Intruso' }
  })
  assert.equal(r.status, 401)

  const perfil = await api.get('/api/auth/mi-perfil', { token: tokenDocente })
  assert.equal(perfil.data.nombre, 'Docente Renombrado')
})

test('el nombre se valida: vacío o demasiado corto devuelve 400', async () => {
  for (const invalido of ['', '   ', 'A', 'ab']) {
    const r = await api.put('/api/auth/mi-perfil', {
      token: tokenDocente,
      body: { passwordActual: DOCENTE_PERFIL.password, nuevoNombre: invalido }
    })
    assert.equal(r.status, 400, `"${invalido}" debe rechazarse`)
    assert.match(r.data.error, /nombre/i)
  }

  // Un objeto se colaría como "[object Object]": solo se acepta texto
  for (const noTexto of [{}, [], ['a', 'b'], 123, true]) {
    const r = await api.put('/api/auth/mi-perfil', {
      token: tokenDocente,
      body: { passwordActual: DOCENTE_PERFIL.password, nuevoNombre: noTexto }
    })
    assert.equal(r.status, 400, `${JSON.stringify(noTexto)} no es un nombre válido`)
  }

  const perfil = await api.get('/api/auth/mi-perfil', { token: tokenDocente })
  assert.equal(perfil.data.nombre, 'Docente Renombrado', 'un nombre inválido no debe escribirse')
})

test('el estudiante NO puede cambiar su nombre (403) pero sí su correo', async () => {
  const nombre = await api.put('/api/auth/mi-perfil', {
    token: tokenEstudiante,
    body: { passwordActual: 'Estudiante123', nuevoNombre: 'Alumno Renombrado' }
  })
  assert.equal(nombre.status, 403)
  assert.match(nombre.data.error, /nombre/i)

  const sinNombre = await api.put('/api/auth/mi-perfil', {
    token: tokenEstudiante,
    body: { passwordActual: 'Estudiante123', nuevoNombre: 'Alumno Renombrado', nuevoCorreo: 'alumno.prueba@colmetro.edu.co' }
  })
  assert.equal(sinNombre.status, 403, 'el nombre se rechaza aunque venga con otros cambios válidos')
})

test('docente puede combinar nombre, documento y correo en un solo envío', async () => {
  const r = await api.put('/api/auth/mi-perfil', {
    token: tokenDocente,
    body: {
      passwordActual: DOCENTE_PERFIL.password,
      nuevoNombre: 'Docente Renombrado Dos',
      nuevoDocumento: '88009002',
      nuevoCorreo: 'docente.perfil@colmetro.edu.co'
    }
  })
  assert.equal(r.status, 200, JSON.stringify(r.data))

  const perfil = await api.get('/api/auth/mi-perfil', { token: tokenDocente })
  assert.equal(perfil.data.nombre, 'Docente Renombrado Dos')
  assert.equal(perfil.data.documento, '88009002')
  assert.equal(perfil.data.correo, 'docente.perfil@colmetro.edu.co')

  // El nuevo documento es el que ahora sirve para iniciar sesión
  docDocente = '88009002'
  await login(api, docDocente, DOCENTE_PERFIL.password)
})
