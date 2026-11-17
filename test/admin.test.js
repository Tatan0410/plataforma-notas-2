const { test, before, after } = require('node:test')
const assert = require('node:assert/strict')
const { arrancarServidor } = require('./helpers/servidor')
const { crearApi, login, ADMIN, DOCENTE } = require('./helpers/api')

const NUEVO = { documento: '90099901', nombre: 'Docente Temporal', password: 'ClaveSegura123' }

let srv, api, tokenAdmin, tokenDocente, idNuevo, curso, materiaId

before(async () => {
  srv = await arrancarServidor()
  api = crearApi(srv.base)
  tokenAdmin = await login(api, ADMIN.documento, ADMIN.password)
  tokenDocente = await login(api, DOCENTE.documento, DOCENTE.password)
  const materias = (await api.get('/api/admin/materias', { token: tokenAdmin })).data
  materiaId = materias[0].id

  // Autosuficiente: si no hay asignaciones (podado de cursos), crea una del
  // docente de prueba en un curso vigente
  let todas = (await api.get('/api/admin/asignaciones', { token: tokenAdmin })).data
  if (!todas.length) {
    const profes = (await api.get('/api/admin/profesores', { token: tokenAdmin })).data
    const d = profes.find(p => p.nombre === DOCENTE.documento) || profes.find(p => p.docenteId)
    assert.ok(d && d.docenteId, 'hace falta un docente para la asignación de prueba')
    const cursos = (await api.get('/api/admin/cursos', { token: tokenAdmin })).data
    assert.ok(cursos.length >= 1, 'hace falta un curso vigente')
    await api.post('/api/admin/asignaciones', { token: tokenAdmin, body: { docenteId: d.docenteId, materiaId, curso: cursos[0] } })
    todas = (await api.get('/api/admin/asignaciones', { token: tokenAdmin })).data
  }
  assert.ok(todas.length >= 1, 'la BD debe traer asignaciones de ejemplo')
  curso = todas[0].curso
})
after(async () => { await srv.cerrar() })

test('GET /api/admin/cursos devuelve los vigentes de COLMETRO (1A-11F, con o sin estudiantes)', async () => {
  const r = await api.get('/api/admin/cursos', { token: tokenAdmin })
  assert.equal(r.status, 200)
  assert.ok(Array.isArray(r.data))
  assert.equal(r.data.length, 66, `esperaba los 66 cursos (11 grados × 6 salones), llegaron ${r.data.length}`)
  assert.ok(r.data.every(c => typeof c === 'string'))
  // Los cursos sin estudiantes también deben aparecer
  for (const vacio of ['1B', '5D', '11E']) {
    assert.ok(r.data.includes(vacio), `el curso ${vacio} debe aparecer`)
  }
  // El viejo curso de fixture 1104 ya NO es un curso del colegio
  assert.ok(!r.data.includes('1104'), 'el curso 1104 no debe aparecer en los desplegables')
})

test('GET /api/admin/profesores expone correo, estado, documento y asignaciones', async () => {
  const r = await api.get('/api/admin/profesores', { token: tokenAdmin })
  assert.equal(r.status, 200)
  assert.ok(Array.isArray(r.data) && r.data.length >= 1)

  for (const p of r.data) {
    assert.ok(Object.prototype.hasOwnProperty.call(p, 'correo'),
      'cada docente debe traer la clave correo (así la tabla del panel puede mostrar la columna)')
    assert.ok(p.nombre, 'nombre presente')
    assert.ok(p.documento, 'documento presente')
    assert.ok(p.docenteId, 'docenteId presente')
    assert.equal(typeof p.activo, 'number', 'activo viaja como 0/1')
    assert.ok(Array.isArray(p.asignaciones), 'asignaciones es un arreglo')
  }

  // El docente fixture tiene correo de recuperación configurado
  const fixture = r.data.find(p => p.documento === DOCENTE.documento)
  assert.ok(fixture, 'el docente fixture debe aparecer en el listado')
  assert.ok(fixture.correo && fixture.correo.includes('@'),
    'el correo del docente debe llegar a la tabla, no vacío')
})

test('la búsqueda por nombre ignora tildes y ñ (ambas direcciones)', async () => {
  // Estudiante real de la BD con Ñ en el apellido (la matrícula trae 58)
  const r = await api.get('/api/admin/estudiantes?limite=100', { token: tokenAdmin })
  assert.equal(r.status, 200)
  const conEnie = r.data.estudiantes.find(e => /[\u00d1\u00f1\u00c1\u00e1\u00c9\u00e9\u00cd\u00ed\u00d3\u00f3\u00da\u00fa]/.test(e.nombre))
  assert.ok(conEnie, 'la BD de prueba debe traer al menos un nombre con ñ o tilde')

  // La palabra del nombre que tiene la tilde/ñ (puede ser el apellido:
  // la matrícula trae p. ej. "ABEL ANDRES CARREÑO BALLESTEROS")
  const palabras = conEnie.nombre.split(' ')
  const conAcento = palabras.find(p => /[\u00d1\u00f1\u00c1\u00e1\u00c9\u00e9\u00cd\u00ed\u00d3\u00f3\u00da\u00fa]/.test(p))
  assert.ok(conAcento, 'la palabra encontrada debe contener el carácter acentuado')

  // Término SIN acento encuentra al nombre CON acento
  const plegado = plegarEnPrueba(conAcento)
  const sinTilde = await api.get('/api/admin/estudiantes?nombre=' + encodeURIComponent(plegado), { token: tokenAdmin })
  assert.equal(sinTilde.status, 200)
  assert.ok(sinTilde.data.estudiantes.some(e => e.id === conEnie.id),
    `"${plegado}" (sin tilde) debe encontrar a "${conEnie.nombre}"`)

  // Y el término CON acento original también lo encuentra
  const conTilde = await api.get('/api/admin/estudiantes?nombre=' + encodeURIComponent(conAcento), { token: tokenAdmin })
  assert.equal(conTilde.status, 200)
  assert.ok(conTilde.data.estudiantes.some(e => e.id === conEnie.id),
    `"${conAcento}" (original) también debe encontrarlo`)
})

test('la búsqueda de estudiantes también encuentra por documento', async () => {
  // Fixture propio: el buscador del panel debe aceptar el documento pegado
  // (antes solo filtraba por nombre y el estudiante "no aparecía").
  const DOC = '90099911'
  const creado = await api.post('/api/admin/estudiantes', {
    token: tokenAdmin,
    body: { curso: '11F', documento: DOC, primerNombre: 'Buscable', primerApellido: 'Pordocumento' },
  })
  assert.equal(creado.status, 201)
  const idEst = creado.data.estudianteId
  try {
    const porDoc = await api.get('/api/admin/estudiantes?nombre=' + encodeURIComponent(DOC), { token: tokenAdmin })
    assert.equal(porDoc.status, 200)
    assert.ok(porDoc.data.estudiantes.some(e => e.id === idEst),
      'pegar el documento en el buscador debe encontrar al estudiante')

    // La búsqueda por nombre sigue funcionando igual
    const porNombre = await api.get('/api/admin/estudiantes?nombre=' + encodeURIComponent('Buscable'), { token: tokenAdmin })
    assert.ok(porNombre.data.estudiantes.some(e => e.id === idEst),
      'la búsqueda por nombre no se rompe')

    // Un documento que no existe no inventa resultados
    const otro = await api.get('/api/admin/estudiantes?nombre=' + encodeURIComponent('90099999'), { token: tokenAdmin })
    assert.equal(otro.status, 200)
    assert.equal(otro.data.estudiantes.length, 0)
  } finally {
    // Regla: los estudiantes NUNCA se borran, solo se desactivan
    await api.put('/api/admin/estudiantes/' + idEst + '/activo', { token: tokenAdmin, body: { activo: false } })
  }
})

// Plega un término igual que lo hace el backend (para armar la búsqueda sin tildes)
function plegarEnPrueba(s) {
  return String(s).toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\u00f1/g, 'n').replace(/\u00d1/g, 'n')
}

test('GET /api/admin/asignaciones filtra por curso y expone profesor/materia', async () => {
  const r = await api.get('/api/admin/asignaciones?curso=' + encodeURIComponent(curso), { token: tokenAdmin })
  assert.equal(r.status, 200)
  assert.ok(r.data.length >= 1)
  for (const a of r.data) {
    assert.equal(a.curso, curso)
    assert.ok(a.profesor, 'cada asignación debe traer el profesor')
    assert.ok(a.materia, 'cada asignación debe traer la materia')
    assert.ok(a.id)
  }
})

test('crear profesor valida contraseña corta (400) y documento duplicado (409)', async () => {
  const corta = await api.post('/api/admin/profesores', {
    token: tokenAdmin, body: { documento: NUEVO.documento, nombre: NUEVO.nombre, password: '123' },
  })
  assert.equal(corta.status, 400)
  assert.match(corta.data.error, /6 caracteres/)

  const ok = await api.post('/api/admin/profesores', {
    token: tokenAdmin, body: { documento: NUEVO.documento, nombre: NUEVO.nombre, password: NUEVO.password },
  })
  assert.equal(ok.status, 201)
  idNuevo = ok.data.id

  const dup = await api.post('/api/admin/profesores', {
    token: tokenAdmin, body: { documento: NUEVO.documento, nombre: 'Otro', password: NUEVO.password },
  })
  assert.equal(dup.status, 409)
})

test('el profesor recién creado puede iniciar sesión', async () => {
  const r = await api.post('/api/auth/login', { body: { documento: NUEVO.documento, password: NUEVO.password, aceptaTerminos: true } })
  assert.equal(r.status, 200)
  assert.equal(r.data.usuario.rol, 'DOCENTE')
  assert.ok(r.data.usuario.docenteId)
})

test('cambiar contraseña del profesor: corta 400, válida 200 y sirve para entrar', async () => {
  const corta = await api.put(`/api/admin/profesores/${idNuevo}/password`, {
    token: tokenAdmin, body: { password: '12345' },
  })
  assert.equal(corta.status, 400)

  const ok = await api.put(`/api/admin/profesores/${idNuevo}/password`, {
    token: tokenAdmin, body: { password: 'OtraClave456' },
  })
  assert.equal(ok.status, 200)

  const vieja = await api.post('/api/auth/login', { body: { documento: NUEVO.documento, password: NUEVO.password, aceptaTerminos: true } })
  assert.equal(vieja.status, 401)
  const nueva = await api.post('/api/auth/login', { body: { documento: NUEVO.documento, password: 'OtraClave456', aceptaTerminos: true } })
  assert.equal(nueva.status, 200)
})

test('CRUD de asignaciones: crear, duplicado 409, listar, eliminar', async () => {
  const creada = await api.post('/api/admin/asignaciones', {
    token: tokenAdmin, body: { docenteDocumento: NUEVO.documento, materiaId, curso },
  })
  assert.equal(creada.status, 201)
  const idAsig = creada.data.id

  const dup = await api.post('/api/admin/asignaciones', {
    token: tokenAdmin, body: { docenteDocumento: NUEVO.documento, materiaId, curso },
  })
  assert.equal(dup.status, 409)

  const lista = await api.get('/api/admin/asignaciones?curso=' + encodeURIComponent(curso), { token: tokenAdmin })
  const creadaEnLista = lista.data.find(a => a.id === idAsig)
  assert.ok(creadaEnLista, 'la asignación creada debe aparecer en el listado')
  assert.equal(creadaEnLista.profesor, NUEVO.nombre)

  const borrada = await api.delete('/api/admin/asignaciones/' + idAsig, { token: tokenAdmin })
  assert.equal(borrada.status, 200)

  const trasBorrar = await api.get('/api/admin/asignaciones?curso=' + encodeURIComponent(curso), { token: tokenAdmin })
  assert.ok(!trasBorrar.data.some(a => a.id === idAsig), 'ya no debe aparecer')
})

test('crear asignación sin datos → 400 y con profesor inexistente → 404', async () => {
  const vacia = await api.post('/api/admin/asignaciones', { token: tokenAdmin, body: {} })
  assert.equal(vacia.status, 400)

  const noExiste = await api.post('/api/admin/asignaciones', {
    token: tokenAdmin, body: { docenteDocumento: '00000000', materiaId, curso },
  })
  assert.equal(noExiste.status, 404)
})

test('eliminar profesor → desaparece del listado', async () => {
  const listaAntes = (await api.get('/api/admin/profesores', { token: tokenAdmin })).data
  assert.ok(listaAntes.some(p => p.id === idNuevo))

  const del = await api.delete('/api/admin/profesores/' + idNuevo, { token: tokenAdmin })
  assert.equal(del.status, 200)

  const listaDespues = (await api.get('/api/admin/profesores', { token: tokenAdmin })).data
  assert.ok(!listaDespues.some(p => p.id === idNuevo))
})

// ─── CURSOS: creación de secciones nuevas (ej. 1G, 6H) ───

test('POST /api/admin/cursos crea una sección nueva y aparece en el listado', async () => {
  const ok = await api.post('/api/admin/cursos', { token: tokenAdmin, body: { curso: '1G' } })
  assert.equal(ok.status, 201)
  assert.equal(ok.data.curso, '1G')

  // Persistente: vive en BD, no solo en la respuesta
  const lista = (await api.get('/api/admin/cursos', { token: tokenAdmin })).data
  assert.ok(lista.includes('1G'), 'la sección nueva debe aparecer en GET /admin/cursos')
})

test('POST /api/admin/cursos: formato inválido → 400 (grado 1-11 + una letra A-Z)', async () => {
  for (const mal of ['12A', 'G', '1', '1a', '1GG', 'abc', '', '  ', null]) {
    const r = await api.post('/api/admin/cursos', { token: tokenAdmin, body: { curso: mal } })
    assert.equal(r.status, 400, `"${mal}" debe ser 400`)
  }
})

test('POST /api/admin/cursos: duplicado (vigente o ya creado) → 409', async () => {
  const vigente = await api.post('/api/admin/cursos', { token: tokenAdmin, body: { curso: '1A' } })
  assert.equal(vigente.status, 409)
  const repetido = await api.post('/api/admin/cursos', { token: tokenAdmin, body: { curso: '1G' } })
  assert.equal(repetido.status, 409)
})

test('POST /api/admin/cursos requiere ADMIN (docente → 403)', async () => {
  const r = await api.post('/api/admin/cursos', { token: tokenDocente, body: { curso: '2G' } })
  assert.equal(r.status, 403)
})

test('GET /api/admin/cursos/extra lista solo las secciones creadas desde el panel', async () => {
  const r = await api.get('/api/admin/cursos/extra', { token: tokenAdmin })
  assert.equal(r.status, 200)
  assert.ok(Array.isArray(r.data))
  const e = r.data.find(x => x.curso === '1G')
  assert.ok(e, 'la sección 1G creada antes en este archivo debe aparecer')
  assert.ok(e.id, 'cada extra trae su id')
})

test('DELETE /api/admin/cursos/:curso elimina una sección creada y desaparece del listado', async () => {
  const r = await api.delete('/api/admin/cursos/1G', { token: tokenAdmin })
  assert.equal(r.status, 200)
  const lista = (await api.get('/api/admin/cursos', { token: tokenAdmin })).data
  assert.ok(!lista.includes('1G'), 'la sección eliminada ya no aparece en GET /cursos')
  const extra = (await api.get('/api/admin/cursos/extra', { token: tokenAdmin })).data
  assert.ok(!extra.some(x => x.curso === '1G'), 'ya no aparece en GET /cursos/extra')
})

test('DELETE /api/admin/cursos: los vigentes (1A-11F) NO se eliminan', async () => {
  for (const c of ['1A', '11F']) {
    const r = await api.delete('/api/admin/cursos/' + c, { token: tokenAdmin })
    assert.equal(r.status, 400, `el vigente ${c} no se puede eliminar`)
    const lista = (await api.get('/api/admin/cursos', { token: tokenAdmin })).data
    assert.ok(lista.includes(c), `${c} sigue existiendo`)
  }
  // '1104' ya no es un código válido de COLMETRO (solo grado + letra)
  const viejo = await api.delete('/api/admin/cursos/1104', { token: tokenAdmin })
  assert.equal(viejo.status, 400, 'el código 1104 se rechaza por formato')
  assert.match(viejo.data.error, /inválido/i)
})

test('DELETE /api/admin/cursos: curso con estudiantes → 409 y no borra nada', async () => {
  const crear = await api.post('/api/admin/cursos', { token: tokenAdmin, body: { curso: '5G' } })
  assert.equal(crear.status, 201)
  const est = await api.post('/api/admin/estudiantes', {
    token: tokenAdmin,
    body: { curso: '5G', documento: '90099902', primerNombre: 'Temporal', primerApellido: 'Prueba' },
  })
  assert.equal(est.status, 201, 'el estudiante de prueba se matricula en 5G')
  assert.ok(est.data.id, 'la creación del estudiante devuelve su id')

  const del = await api.delete('/api/admin/cursos/5G', { token: tokenAdmin })
  assert.equal(del.status, 409)
  const lista = (await api.get('/api/admin/cursos', { token: tokenAdmin })).data
  assert.ok(lista.includes('5G'), 'el curso con estudiantes sigue existiendo')

  // Regla: los estudiantes NUNCA se borran, solo se desactivan (limpieza del test)
  const off = await api.put('/api/admin/estudiantes/' + est.data.id + '/activo', { token: tokenAdmin, body: { activo: false } })
  assert.equal(off.status, 200)
})

test('DELETE /api/admin/cursos: inexistente → 404 y docente → 403', async () => {
  const r = await api.delete('/api/admin/cursos/9Z', { token: tokenAdmin })
  assert.equal(r.status, 404)
  const d = await api.delete('/api/admin/cursos/3Z', { token: tokenDocente })
  assert.equal(d.status, 403)
})

test('GET /api/admin/cursos-disponibles: cada curso trae su total de estudiantes activos y las secciones creadas sin estudiantes no desaparecen', async () => {
  const r = await api.get('/api/admin/cursos-disponibles', { token: tokenAdmin })
  assert.equal(r.status, 200)
  assert.ok(r.data.cursos.length > 0)
  for (const c of r.data.cursos) {
    assert.equal(typeof c.totalEstudiantes, 'number', 'totalEstudiantes numérico en ' + c.curso)
  }
  // La sección 5G creada antes en este archivo quedó con su estudiante
  // desactivado: sigue listada (vive en cursos_extra) con conteo 0
  const g = r.data.cursos.find(c => c.curso === '5G')
  assert.ok(g, 'la sección creada 5G sigue listada aunque no tenga estudiantes activos')
  assert.equal(g.totalEstudiantes, 0)
  // Consistencia con el listado paginado de estudiantes (mismo criterio activo=1)
  const conEst = r.data.cursos.find(c => c.totalEstudiantes > 0)
  if (conEst) {
    const l = await api.get('/api/admin/estudiantes?curso=' + encodeURIComponent(conEst.curso) + '&limite=1', { token: tokenAdmin })
    assert.equal(l.data.total, conEst.totalEstudiantes, 'el conteo de ' + conEst.curso + ' coincide con GET /estudiantes')
  }
})
