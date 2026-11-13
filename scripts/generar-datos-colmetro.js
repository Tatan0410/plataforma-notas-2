// =====================================================
// scripts/generar-datos-colmetro.js
// Genera la base de datos de PRUEBA de COLMETRO con datos 100%
// ficticios (Ley 1581: jamás datos reales de menores):
//
//   node scripts/generar-datos-colmetro.js            # usuarios y estructura
//   node scripts/generar-datos-colmetro.js --con-notas # además notas P1
//
// Qué crea (todo idempotente: re-ejecutar no duplica):
//   * 1 ADMIN de prueba: documento 99999999 / contraseña Admin2025
//   * 20 DOCENTES: 30010001 (contraseña test123, el docente de los
//     tests) y 30010002..30010020 (contraseña = documento)
//   * 10 MATERIAS (6 para primaria 1°-5°, 10 para bachillerato 6°-11°)
//   * 66 CURSOS: grados 1° a 11°, salones A-F (1A..11F)
//   * 4000 ESTUDIANTES: documentos 99000001..99004000, contraseña =
//     documento, ~60 por salón, sede PRINCIPAL, jornada MAÑANA
//   * Curso extra 1104 (6 estudiantes): lo usan las pruebas de boletín
//   * Asignaciones materia-curso: la MATEMÁTICAS de cada curso es del
//     docente 30010001 (los tests dependen de ello); el resto round-robin
//   * Directores de grupo: los 67 cursos repartidos entre los 20 docentes
//   * Áreas con I.H.S. por curso (para el boletín)
//   * Períodos 1-4 del año en curso para la sede PRINCIPAL (20/30/20/30)
//   * --con-notas: notas aleatorias 1-10 del período 1 + asistencia de
//     los últimos días hábiles, con definitivas ya calculadas
//
// LIMPIEZA: scripts/remover-datos-colmetro.js borra todo lo anterior.
// =====================================================
require('dotenv').config({ override: false })
const crypto = require('node:crypto')
const bcrypt = require('bcryptjs')
const { crearCliente } = require('../src/db/cliente')
const { aplicarMigraciones } = require('../src/db/migraciones')
const { calcularDefinitiva } = require('../src/services/calculoNotas')

const CON_NOTAS = process.argv.includes('--con-notas')
const ANIO = new Date().getFullYear()
const SEDE = 'PRINCIPAL'
const JORNADA = 'MAÑANA'

// ─── Catálogos ficticios ───
// Con tildes y ñ: el panel admin usa una búsqueda que las ignora y los
// tests lo verifican contra la BD de prueba.
const NOMBRES = ['ANA', 'CARLOS', 'DIANA', 'JORGE', 'LUISA', 'MIGUEL', 'PAULA', 'ANDRÉS', 'SOFIA', 'JUAN',
  'VALENTINA', 'DANIEL', 'CAMILA', 'FELIPE', 'ISABELA', 'SEBASTIAN', 'GABRIELA', 'MATEO', 'JULIANA', 'SANTIAGO',
  'MANUELA', 'NICOLÁS', 'SARA', 'SAMUEL', 'ELENA', 'DAVID', 'MARIANA', 'ADRIANA', 'ESTEBAN', 'NATALIA',
  'JOAQUÍN', 'MARTÍN', 'ÚRSULA', 'BÁRBARA', 'RENÉ', 'INÉS']
const APELLIDOS = ['GÓMEZ', 'RODRÍGUEZ', 'MARTÍNEZ', 'LÓPEZ', 'PÉREZ', 'SÁNCHEZ', 'RAMÍREZ', 'TORRES', 'FLORES', 'MORA',
  'VARGAS', 'CASTRO', 'MORENO', 'HERRERA', 'JIMÉNEZ', 'RINCÓN', 'ORTIZ', 'NAVARRO', 'OSORIO', 'PINEDA',
  'QUINTERO', 'ROJAS', 'SALAZAR', 'URIBE', 'ZAMBRANO', 'BARRIOS', 'CABRERA', 'DUARTE', 'ESPINOSA', 'GARCÍA',
  'MUÑOZ', 'ORDOÑEZ', 'PEÑA', 'ÑUSTES', 'VALDÉS', 'FERNÁNDEZ']
const SALONES = ['A', 'B', 'C', 'D', 'E', 'F']

// Materias: las 10 de bachillerato contienen las 6 de primaria
const MATERIAS = [
  { nombre: 'MATEMÁTICAS',              ihs: 5, primaria: true },
  { nombre: 'LENGUA CASTELLANA',        ihs: 5, primaria: true },
  { nombre: 'CIENCIAS NATURALES',       ihs: 4, primaria: true },
  { nombre: 'CIENCIAS SOCIALES',        ihs: 3, primaria: true },
  { nombre: 'INGLÉS',                   ihs: 4, primaria: true },
  { nombre: 'ÉTICA Y VALORES',          ihs: 2, primaria: true },
  { nombre: 'TECNOLOGÍA E INFORMÁTICA', ihs: 2, primaria: false },
  { nombre: 'EDUCACIÓN FÍSICA',         ihs: 2, primaria: false },
  { nombre: 'EDUCACIÓN ARTÍSTICA',      ihs: 2, primaria: false },
  { nombre: 'RELIGIÓN',                 ihs: 2, primaria: false },
]

// Áreas ÚNICAS con su cohorte (el porcentaje de area_materias es el I.H.S.).
// Cada área se crea UNA vez y se asigna a muchos cursos vía area_cursos:
//  * general: todos los cursos (1° a 11°)
//  * bachillerato: solo 6° a 11° (allí existen Religión, Tecnología, Ed. Física y Artística)
//  * primaria: solo 1° a 5° (allí Ética existe sin Religión)
const AREAS = [
  { nombre: 'MATEMÁTICAS',                 cohorte: 'general',     materias: ['MATEMÁTICAS'] },
  { nombre: 'CIENCIAS NATURALES',          cohorte: 'general',     materias: ['CIENCIAS NATURALES'] },
  { nombre: 'CIENCIAS SOCIALES',           cohorte: 'general',     materias: ['CIENCIAS SOCIALES'] },
  { nombre: 'HUMANIDADES',                 cohorte: 'general',     materias: ['LENGUA CASTELLANA', 'INGLÉS'] },
  { nombre: 'TECNOLOGÍA E INFORMÁTICA',     cohorte: 'bachillerato', materias: ['TECNOLOGÍA E INFORMÁTICA'] },
  { nombre: 'EDUCACIÓN FÍSICA Y ARTÍSTICA', cohorte: 'bachillerato', materias: ['EDUCACIÓN FÍSICA', 'EDUCACIÓN ARTÍSTICA'] },
  { nombre: 'ÉTICA Y RELIGIÓN',            cohorte: 'bachillerato', materias: ['ÉTICA Y VALORES', 'RELIGIÓN'] },
  { nombre: 'ÉTICA Y VALORES',             cohorte: 'primaria',    materias: ['ÉTICA Y VALORES'] },
]

const norm = t => String(t).toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/\s+/g, ' ').trim()

function nombreFicticio(i) {
  const n = NOMBRES[i % NOMBRES.length]
  const a1 = APELLIDOS[Math.floor(i / NOMBRES.length) % APELLIDOS.length]
  const a2 = APELLIDOS[(i * 7 + 3) % APELLIDOS.length]
  return n + ' ' + a1 + ' ' + a2
}

// "Hoy" en America/Bogota (UTC-5 fijo) y últimos días hábiles
function hoyBogota() {
  return new Date(Date.now() - 5 * 3600 * 1000).toISOString().slice(0, 10)
}
function ultimosDiasHabiles(n) {
  const dias = []
  let d = new Date(hoyBogota() + 'T12:00:00Z')
  while (dias.length < n) {
    d.setUTCDate(d.getUTCDate() - 1)
    const diaSem = d.getUTCDay()
    if (diaSem !== 0 && diaSem !== 6) dias.push(d.toISOString().slice(0, 10))
  }
  return dias.reverse()
}

// Nota aleatoria 1-10 con distribución escolar (mayoría 5-9)
function notaAleatoria() {
  const r = Math.random()
  if (r < 0.08) return 1 + Math.floor(Math.random() * 4)      // 1-4 (perdiendo)
  if (r < 0.25) return 5 + Math.floor(Math.random() * 2)      // 5-6
  if (r < 0.80) return 6.5 + Math.random() * 2.4              // 6.5-8.9
  return 9 + Math.random()                                     // 9-10
}

;(async () => {
  const db = crearCliente()
  console.log('Motor:', db.motor)
  const aplicadas = await aplicarMigraciones(db)
  if (aplicadas.length) console.log('Migraciones aplicadas:', aplicadas.join(', '))

  const uuid = () => crypto.randomUUID()
  const existeUsuario = async doc => !!(await db.prepare('SELECT id FROM usuarios WHERE documento = ?').get(doc))
  const hash = p => bcrypt.hashSync(p, 10)

  // ─── 1. ADMIN de prueba y SECRETARIO/A de prueba ───
  if (!(await existeUsuario('99999999'))) {
    await db.prepare(
      "INSERT INTO usuarios (id, correo, password, rol, nombre, documento, activo, cargo) VALUES (?, '99999999@admin.edu.co', ?, 'ADMIN', 'ADMIN PRUEBA COLMETRO', '99999999', 1, 'ADMIN')"
    ).run(uuid(), hash('Admin2025'))
    console.log('✓ Admin de prueba: 99999999 / Admin2025')
  } else {
    console.log('· Admin 99999999 ya existía')
  }
  // Secretario/a: mismo rol ADMIN con cargo 'SECRETARIO' — firma el boletín
  if (!(await existeUsuario('99999998'))) {
    await db.prepare(
      "INSERT INTO usuarios (id, correo, password, rol, nombre, documento, activo, cargo) VALUES (?, '99999998@admin.edu.co', ?, 'ADMIN', 'SECRETARIA PRUEBA COLMETRO', '99999998', 1, 'SECRETARIO')"
    ).run(uuid(), hash('Secretaria2026'))
    console.log('✓ Secretaria de prueba: 99999998 / Secretaria2026 (firma el boletín)')
  } else {
    console.log('· Secretaria 99999998 ya existía')
  }

  // ─── 2. Materias (MATEMÁTICAS primero: los tests usan LIMIT 1) ───
  const materiaId = {}
  for (const m of MATERIAS) {
    let fila = await db.prepare('SELECT id FROM materias WHERE nombre_norm = ?').get(norm(m.nombre))
    if (!fila) {
      fila = { id: uuid() }
      await db.prepare('INSERT INTO materias (id, nombre, nombre_norm) VALUES (?, ?, ?)').run(fila.id, m.nombre, norm(m.nombre))
    }
    materiaId[m.nombre] = fila.id
  }
  console.log('✓ Materias:', MATERIAS.length)

  // ─── 3. Docentes: 20 (30010001 es el de los tests) ───
const docentes = []
  for (let i = 1; i <= 20; i++) docentes.push('30010' + String(i).padStart(3, '0'))
  const docenteId = {}
  for (let i = 0; i < 20; i++) {
    const doc = docentes[i]
    if (await existeUsuario(doc)) {
      const u = await db.prepare('SELECT id FROM usuarios WHERE documento = ?').get(doc)
      const d = await db.prepare('SELECT id FROM docentes WHERE usuarioId = ?').get(u.id)
      docenteId[doc] = d ? d.id : (await (async () => {
        const idD = uuid()
        await db.prepare('INSERT INTO docentes (id, usuarioId) VALUES (?, ?)').run(idD, u.id)
        return idD
      })())
      continue
    }
    const idU = uuid()
    const idD = uuid()
    const contrasena = i === 0 ? 'test123' : doc
    // El docente 30010001 (fixture de los tests) lleva correo: el flujo de
    // recuperación de contraseña se prueba con 30010001@ejemplo.edu.co
    const correo = i === 0 ? '30010001@ejemplo.edu.co' : null
    await db.prepare(
      'INSERT INTO usuarios (id, correo, password, rol, nombre, documento, activo) VALUES (?, ?, ?, ?, ?, ?, 1)'
    ).run(idU, correo, hash(contrasena), 'DOCENTE', 'DOCENTE PRUEBA ' + (i + 1), doc)
    await db.prepare('INSERT INTO docentes (id, usuarioId) VALUES (?, ?)').run(idD, idU)
    docenteId[doc] = idD
  }
  console.log('✓ Docentes: 20 (30010001=test123 con correo, resto contraseña = documento)')

  // ─── 4. Cursos: 66 (grados 1-11 × salones A-F) + 1104 ───
  const cursos = []
  for (let grado = 1; grado <= 11; grado++) {
    for (const s of SALONES) cursos.push({ nombre: String(grado) + s, grado })
  }
  cursos.push({ nombre: '1104', grado: 11 }) // fixture de las pruebas de boletín
  const materiasDe = grado => (grado <= 5 ? MATERIAS.filter(m => m.primaria) : MATERIAS)

  // ─── 5. Asignaciones + directores + áreas ───
  let nAsig = 0
  for (let c = 0; c < cursos.length; c++) {
    const { nombre: curso, grado } = cursos[c]
    const mats = materiasDe(grado)
    for (let j = 0; j < mats.length; j++) {
      const mat = mats[j]
      // La MATEMÁTICAS de cada curso es del docente 30010001 (los tests
      // dependen de esa asignación); el resto round-robin.
      // EXCEPCIONES para los tests del panel admin: el CRUD de asignaciones
      // crea (materias[0] = CIENCIAS NATURALES por nombre_norm, todas[0]
      // = '10A' por orden binario de curso) — ese par se deja LIBRE. En
      // '1A' se deja MATEMÁTICAS libre (periodos.test la inserta con OR
      // IGNORE).
      const excepciones = (curso === '1A' && mat.nombre === 'MATEMÁTICAS') ||
                          (curso === '10A' && mat.nombre === 'CIENCIAS NATURALES')
      if (excepciones) continue
      const docente = mat.nombre === 'MATEMÁTICAS' ? docenteId['30010001'] : docenteId[docentes[(c * 3 + j) % 20]]
      const ya = await db.prepare('SELECT id FROM docente_materias WHERE materiaId = ? AND curso = ?').get(materiaId[mat.nombre], curso)
      if (ya) continue
      await db.prepare('INSERT INTO docente_materias (id, docenteId, materiaId, curso) VALUES (?, ?, ?, ?)').run(uuid(), docente, materiaId[mat.nombre], curso)
      nAsig++
    }
    // Director: round-robin
    const dir = docenteId[docentes[c % 20]]
    const yaDir = await db.prepare('SELECT id FROM directores_grupo WHERE curso = ?').get(curso)
    if (!yaDir) await db.prepare('INSERT INTO directores_grupo (id, docenteId, curso) VALUES (?, ?, ?)').run(uuid(), dir, curso)
  }
  console.log('✓ Asignaciones nuevas:', nAsig, '· cursos:', cursos.length, '· todos con director')

  // ─── 4b. ÁREAS ÚNICAS (una por nombre) asignadas a muchos cursos ───
  // Cada área se crea UNA vez y se enlaza a su cohorte de cursos vía
  // area_cursos: el panel de Áreas muestra 8 filas, no una por curso.
  // El curso 1104 es fixture de las pruebas de boletín — no se le asigna nada.
  const cursosArea = cohorte => cursos.filter(({ nombre, grado }) => {
    if (nombre === '1104') return false
    if (cohorte === 'general') return true
    if (cohorte === 'bachillerato') return grado >= 6
    return grado <= 5 // primaria
  }).map(c => c.nombre)

  // Normalización idempotente: si existen áreas duplicadas por curso (las
  // ~470 del generador viejo), se borran todas y se reconstruyen las 8
  const totalAreas = await db.prepare('SELECT COUNT(*) c FROM areas').get()
  if (Number(totalAreas.c) > AREAS.length) {
    await db.prepare('DELETE FROM areas').run() // cascada a area_materias y area_cursos
    console.log('✓ Áreas duplicadas del generador viejo eliminadas:', Number(totalAreas.c))
  }

  let nAreas = 0, nAsigsArea = 0
  for (const areaDef of AREAS) {
    let idArea = null
    const ya = await db.prepare('SELECT id FROM areas WHERE nombre = ?').get(areaDef.nombre)
    if (!ya) {
      idArea = uuid()
      await db.prepare('INSERT INTO areas (id, nombre) VALUES (?, ?)').run(idArea, areaDef.nombre)
      for (const mn of areaDef.materias) {
        const ihs = MATERIAS.find(m => m.nombre === mn).ihs
        await db.prepare('INSERT INTO area_materias (id, areaid, materiaid, porcentaje) VALUES (?, ?, ?, ?)').run(uuid(), idArea, materiaId[mn], ihs)
      }
      nAreas++
    } else {
      idArea = ya.id
    }
    for (const curso of cursosArea(areaDef.cohorte)) {
      const yaAc = await db.prepare('SELECT id FROM area_cursos WHERE areaid = ? AND curso = ?').get(idArea, curso)
      if (!yaAc) {
        await db.prepare('INSERT INTO area_cursos (id, areaid, curso) VALUES (?, ?, ?)').run(uuid(), idArea, curso)
        nAsigsArea++
      }
    }
  }
  console.log('✓ Áreas únicas:', AREAS.length, '(' + nAreas + ' nuevas) · asignaciones a cursos:', nAsigsArea)

  // ─── 6. Períodos 1-4 del año en curso (pesos 20/30/20/30) ───
  const pesos = { 1: 0.20, 2: 0.30, 3: 0.20, 4: 0.30 }
  for (let p = 1; p <= 4; p++) {
    const ya = await db.prepare('SELECT id FROM periodos_config WHERE sede = ? AND periodo = ? AND anio = ?').get(SEDE, p, ANIO)
    if (!ya) {
      await db.prepare(
        'INSERT INTO periodos_config (id, sede, periodo, nombre, peso, abierto, anio) VALUES (?, ?, ?, ?, ?, 1, ?)'
      ).run(uuid(), SEDE, p, 'Período ' + p, pesos[p], ANIO)
    }
  }
  console.log('✓ Períodos 1-4 del año', ANIO, '(', Object.values(pesos).join('/'), ')')

  // ─── 7. 4000 estudiantes (99000001..99004000) + 6 del curso 1104 ───
  const TOTAL = 4000
  // Distribución: 66 cursos → 40 con 61 y 26 con 60 = 4000
  const porCurso = cursos.slice(0, 66).map((_, idx) => idx < 40 ? 61 : 60)
  const totalCheck = porCurso.reduce((a, b) => a + b, 0)
  if (totalCheck !== TOTAL) throw new Error('Distribución mal: ' + totalCheck)

  const yaGenerados = await db.prepare("SELECT COUNT(*) c FROM usuarios WHERE documento LIKE '9900%' AND length(documento) = 8").get()
  if (Number(yaGenerados.c) >= TOTAL + 6) {
    console.log('· Estudiantes ficticios ya existían:', Number(yaGenerados.c))
  } else {
    console.log('Generando', TOTAL + 6, 'estudiantes (bcrypt cost 10: esto tarda unos minutos)...')
    let i = 0
    for (let c = 0; c < 66; c++) {
      const { nombre: curso, grado } = cursos[c]
      for (let k = 0; k < porCurso[c]; k++) {
        i++
        const documento = String(99000000 + i)
        const nombre = 'EST ' + nombreFicticio(i)
        await db.transaction(async () => {
          const idU = uuid()
          const idE = uuid()
          await db.prepare(
            'INSERT INTO usuarios (id, correo, password, rol, nombre, documento, activo) VALUES (?, NULL, ?, ?, ?, ?, 1)'
          ).run(idU, hash(documento), 'ESTUDIANTE', nombre, documento)
          await db.prepare(
            'INSERT INTO estudiantes (id, usuarioId, documento, codigo, sede, jornada, grado, curso) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
          ).run(idE, idU, documento, documento, SEDE, JORNADA, grado, curso)
        })()
      }
      if ((c + 1) % 6 === 0) process.stdout.write('\r  cursos poblados: ' + (c + 1) + '/66 (estudiantes: ' + i + ')   ')
    }
    console.log('')
    // Curso 1104: 6 estudiantes
    for (let k = 1; k <= 6; k++) {
      const documento = '99009' + String(k).padStart(3, '0')
      if (await existeUsuario(documento)) continue
      await db.transaction(async () => {
        const idU = uuid()
        const idE = uuid()
        await db.prepare(
          'INSERT INTO usuarios (id, correo, password, rol, nombre, documento, activo) VALUES (?, NULL, ?, ?, ?, ?, 1)'
        ).run(idU, hash(documento), 'ESTUDIANTE', 'EST BOLETIN ' + k, documento)
        await db.prepare(
          'INSERT INTO estudiantes (id, usuarioId, documento, codigo, sede, jornada, grado, curso) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
        ).run(idE, idU, documento, documento, SEDE, JORNADA, 11, '1104')
      })()
    }
    console.log('✓ Estudiantes: 4000 en 66 cursos (~60 c/u) + 6 en 1104')
    console.log('  Contraseña de todos: su número de documento · ej: 99000001 / 99000001')

    // Nombres con ñ/tildes que ordenan PRIMEROS (AARÓN < ADRIANA): la
    // búsqueda del panel admin se prueba con las primeras 100 filas
    const renombrar = await db.prepare(
      "SELECT e.usuarioId FROM estudiantes e JOIN usuarios u ON u.id = e.usuarioId WHERE e.curso = '1A' ORDER BY e.documento LIMIT 15"
    ).all()
    for (let i = 0; i < renombrar.length; i++) {
      await db.prepare('UPDATE usuarios SET nombre = ? WHERE id = ?').run('EST AARÓN MUÑOZ ' + (i + 1), renombrar[i].usuarioId)
    }
    console.log('✓ 15 estudiantes con ñ/tildes ordenan al inicio (búsqueda del panel)')
  }

  // ─── 8. Notas ficticias del período 1 (opcional) ───
  if (CON_NOTAS) {
    const yaNotas = await db.prepare('SELECT COUNT(*) c FROM calificaciones WHERE periodo = 1 AND anio = ?').get(ANIO)
    if (Number(yaNotas.c) > 0) {
      console.log('· Ya hay', Number(yaNotas.c), 'calificaciones de P1: no se duplican notas')
    } else {
      console.log('Generando notas del período 1...')
      const fechasAsistencia = ultimosDiasHabiles(3)
      let nCal = 0
      for (const { nombre: curso, grado } of cursos) {
        if (curso === '1104') continue // fixture de las pruebas de boletín: sin notas
        const ests = await db.prepare('SELECT e.id, e.usuarioId FROM estudiantes e WHERE e.curso = ?').all(curso)
        const asigs = await db.prepare(
          'SELECT dm.materiaId, dm.docenteId FROM docente_materias dm WHERE dm.curso = ?'
        ).all(curso)
        for (const asig of asigs) {
          for (const est of ests) {
            await db.transaction(async () => {
              const calId = uuid()
              await db.prepare(
                'INSERT INTO calificaciones (id, estudianteId, materiaId, docenteId, periodo, anio, definitiva, creadoEn, actualizadoEn) VALUES (?, ?, ?, ?, 1, ?, NULL, ?, ?)'
              ).run(calId, est.id, asig.materiaId, asig.docenteId, ANIO, new Date().toISOString(), new Date().toISOString())
              const items = []
              // 2 notas de saber conocer + 1 de saber ser + asistencia.
              // Las columnas son por CURSO (no por estudiante): se crean con
              // ON CONFLICT DO NOTHING — el índice único columnas_unicas se
              // encarga de que solo exista una.
              for (const titulo of ['Taller 1', 'Evaluación 1']) {
                const v = Math.round(notaAleatoria() * 10) / 10
                items.push({ tipo: 'SABER_CONOCER', valor: v })
                await db.prepare(
                  "INSERT INTO notas_items (id, calificacionId, tipo, valor, descripcion) VALUES (?, ?, 'SABER_CONOCER', ?, ?)"
                ).run(uuid(), calId, v, titulo)
                await db.prepare(
                  "INSERT INTO columnas (id, curso, materiaId, periodo, anio, tipo, titulo) VALUES (?, ?, ?, 1, ?, 'SABER_CONOCER', ?) ON CONFLICT DO NOTHING"
                ).run(uuid(), curso, asig.materiaId, ANIO, titulo)
              }
              const vs = Math.round(notaAleatoria() * 10) / 10
              items.push({ tipo: 'SABER_SER', valor: vs })
              await db.prepare(
                "INSERT INTO notas_items (id, calificacionId, tipo, valor, descripcion) VALUES (?, ?, 'SABER_SER', ?, 'Conducta 1')"
              ).run(uuid(), calId, vs)
              await db.prepare(
                "INSERT INTO columnas (id, curso, materiaId, periodo, anio, tipo, titulo) VALUES (?, ?, ?, 1, ?, 'SABER_SER', 'Conducta 1') ON CONFLICT DO NOTHING"
              ).run(uuid(), curso, asig.materiaId, ANIO)
              for (const fecha of fechasAsistencia) {
                const presente = Math.random() < 0.92
                const va = presente ? 10 : 1
                items.push({ tipo: 'ASISTENCIA', valor: va })
                await db.prepare(
                  "INSERT INTO notas_items (id, calificacionId, tipo, valor, descripcion) VALUES (?, ?, 'ASISTENCIA', ?, ?)"
                ).run(uuid(), calId, va, fecha)
                await db.prepare(
                  "INSERT INTO columnas (id, curso, materiaId, periodo, anio, tipo, titulo) VALUES (?, ?, ?, 1, ?, 'ASISTENCIA', ?) ON CONFLICT DO NOTHING"
                ).run(uuid(), curso, asig.materiaId, ANIO, fecha)
              }
              const definitiva = calcularDefinitiva(items, 1)
              await db.prepare('UPDATE calificaciones SET definitiva = ? WHERE id = ?').run(definitiva, calId)
            })()
            nCal++
          }
        }
        process.stdout.write('\r  curso con notas: ' + curso + '   ')
      }
      console.log('')
      console.log('✓ Calificaciones de P1:', nCal, '(saber ser + saber conocer + asistencia)')
    }
  }

  const conteos = {
    usuarios: await db.prepare('SELECT COUNT(*) c FROM usuarios').get(),
    estudiantes: await db.prepare('SELECT COUNT(*) c FROM estudiantes').get(),
    docentes: await db.prepare('SELECT COUNT(*) c FROM docentes').get(),
    asignaciones: await db.prepare('SELECT COUNT(*) c FROM docente_materias').get(),
    calificaciones: await db.prepare('SELECT COUNT(*) c FROM calificaciones').get(),
  }
  console.log('─ Resumen de', 'prisma/dev.db', '─')
  for (const [k, v] of Object.entries(conteos)) console.log('  ' + k + ':', Number(v.c))
  await db.close()
  console.log('Listo.')
})().catch(e => { console.error('FALLO:', e); process.exit(1) })
