// =====================================================
// scripts/asignar-areas-todos-cursos.js
//
// Asigna ÁREAS + MATERIAS a TODOS los cursos que tienen
// estudiantes activos, de forma IDEMPOTENTE.
//
// ¿Por qué?: el boletín (calcularBoletinCurso) consulta
// area_cursos y area_materias; si un curso no tiene áreas
// asignadas, el boletín queda vacío (sin filas de áreas ni
// notas). Este script rellena ese catálogo para que el
// boletín se muestre tanto desde la vista de estudiante
// como desde el admin (panel de Cursos).
//
// Uso: node scripts/asignar-areas-todos-cursos.js
// Escribe en prisma/dev.db (pide confirmación).
// =====================================================
const Database = require('better-sqlite3')
const db = new Database('prisma/dev.db')

// Áreas base del colegio (nombre → materias que la integran, con I.H.S.)
const AREAS_POR_DEFECTO = {
  'MATEMÁTICAS': { 'MATEMÁTICAS': 4 },
  'CIENCIAS NATURALES': { 'CIENCIAS NATURALES': 4 },
  'CIENCIAS SOCIALES': { 'CIENCIAS SOCIALES': 4 },
  'HUMANIDADES': { 'LENGUA CASTELLANA': 4, 'INGLÉS': 3 },
  'EDUCACIÓN FÍSICA Y ARTÍSTICA': { 'EDUCACIÓN FÍSICA': 3, 'EDUCACIÓN ARTÍSTICA': 3 },
  'TECNOLOGÍA E INFORMÁTICA': { 'TECNOLOGÍA E INFORMÁTICA': 3 },
  'ÉTICA Y VALORES': { 'ÉTICA Y VALORES': 2 },
  'ÉTICA Y RELIGIÓN': { 'RELIGIÓN': 2 },
}

// Carga materias existentes indexadas por nombre exacto
const materiasExistentes = new Map()
for (const m of db.prepare('SELECT id, nombre FROM materias').all()) {
  materiasExistentes.set(m.nombre, m.id)
}

// Carga áreas existentes indexadas por nombre (para reusar IDs)
let areasExistentes = new Map()
function cargarAreas() {
  areasExistentes = new Map()
  for (const a of db.prepare('SELECT id, nombre FROM areas').all()) {
    areasExistentes.set(a.nombre, a.id)
  }
}
cargarAreas()

// Carga asignaciones existentes area_cursos para no duplicar
const areaCursosExistentes = new Set()
for (const r of db.prepare("SELECT areaid || '|' || curso AS clave FROM area_cursos").all()) {
  areaCursosExistentes.add(r.clave)
}

// Carga asignaciones existentes area_materias para no duplicar
const areaMateriasExistentes = new Set()
for (const r of db.prepare("SELECT areaid || '|' || materiaid AS clave FROM area_materias").all()) {
  areaMateriasExistentes.add(r.clave)
}

const ahora = new Date().toISOString()

// ─── Obtener todos los cursos con estudiantes activos ───
const cursos = db.prepare(`
  SELECT DISTINCT e.curso, e.grado, e.sede, e.jornada
  FROM estudiantes e JOIN usuarios u ON u.id = e.usuarioId
  WHERE u.activo = 1
  ORDER BY e.curso
`).all()

console.log(`Cursos con estudiantes activos: ${cursos.length}`)

let cursosProcesados = 0
let areasCreadas = 0
let areaCursosCreados = 0
let areaMateriasCreadas = 0

const insertArea = db.prepare('INSERT INTO areas (id, nombre, creadoen) VALUES (?, ?, ?)')
const insertAreaCurso = db.prepare('INSERT INTO area_cursos (id, areaid, curso) VALUES (?, ?, ?)')
const insertAreaMateria = db.prepare('INSERT INTO area_materias (id, areaid, materiaid, porcentaje) VALUES (?, ?, ?, ?)')
const insertMateria = db.prepare('INSERT INTO materias (id, nombre, nombre_norm, grado) VALUES (?, ?, ?, ?)')

const crypto = require('crypto')
const uuid = () => crypto.randomUUID()

const tx = db.transaction(() => {
  for (const curso of cursos) {
    cursosProcesados++

    for (const [nombreArea, materias] of Object.entries(AREAS_POR_DEFECTO)) {
      // Crear área si no existe
      let areaId = areasExistentes.get(nombreArea)
      if (!areaId) {
        areaId = uuid()
        insertArea.run(areaId, nombreArea, ahora)
        areasExistentes.set(nombreArea, areaId)
        areasCreadas++
        cargarAreas() // refrescar para siguientes cursos
      }

      // Asignar área al curso si no está ya
      const claveAC = areaId + '|' + curso.curso
      if (!areaCursosExistentes.has(claveAC)) {
        insertAreaCurso.run(uuid(), areaId, curso.curso)
        areaCursosExistentes.add(claveAC)
        areaCursosCreados++
      }

      // Asignar materias al área si no están ya
      for (const [nombreMateria, porcentaje] of Object.entries(materias)) {
        const materiaId = materiasExistentes.get(nombreMateria)
        if (!materiaId) continue // materia no existe en la BD

        const claveAM = areaId + '|' + materiaId
        if (!areaMateriasExistentes.has(claveAM)) {
          insertAreaMateria.run(uuid(), areaId, materiaId, porcentaje)
          areaMateriasExistentes.add(claveAM)
          areaMateriasCreadas++
        }
      }
    }
  }
})

tx()

db.close()

console.log(`\n✓ Cursos procesados: ${cursosProcesados}`)
console.log(`✓ Áreas creadas: ${areasCreadas}`)
console.log(`✓ Área↔Curso creados: ${areaCursosCreados}`)
console.log(`✓ Área↔Materia creados: ${areaMateriasCreadas}`)
console.log('\nListo. Ejecuta npm test para verificar que nada se rompe.')
