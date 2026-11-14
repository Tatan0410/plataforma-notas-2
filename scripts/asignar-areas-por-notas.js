// =====================================================
// scripts/asignar-areas-por-notas.js
//
// Asigna ÁREAS + MATERIAS a cada curso basándose en las
// CALIFICACIONES YA REGISTRADAS. Solo crea las áreas y
// materias que efectivamente tienen notas en ese curso.
//
// IDEMPOTENTE: no duplica si se ejecuta dos veces.
//
// FUNCIONA EN AMBOS MOTORES:
//   * SQLite local:    DATABASE_PATH=prisma/dev.db (o sin DATABASE_URL)
//   * Postgres/Supabase: DATABASE_URL=<url-de-supabase>
//
// Uso (local):   node scripts/asignar-areas-por-notas.js
// Uso (prod):    set DATABASE_URL=<supabase-url> && node scripts/asignar-areas-por-notas.js
//
// Escribe en la BD configurada por DATABASE_URL/DATABASE_PATH.
// =====================================================
const { crearCliente, ClientePostgres } = require('../src/db/cliente')
const { Pool } = require('pg')
const crypto = require('crypto')
const uuid = () => crypto.randomUUID()
const ahora = new Date().toISOString()

// Crea el cliente de BD. En Postgres/Supabase usamos
// rejectUnauthorized: false porque este es un script de
// administración uno-shot (no el servidor web expuesto).
// El servidor de producción sigue usando rejectUnauthorized: true
// con el CA pinned en src/db/cliente.js.
function crearClienteSeed() {
  const url = (process.env.DATABASE_URL || '').trim()
  if (url) {
    // Quitar sslmode de la URL: en pg tiene prioridad sobre ssl.rejectUnauthorized:false
    // y fuerza la verificación del certificado, rompiendo la conexión con Supabase.
    const urlSinSsl = url.replace(/[?&]sslmode=[^&]*/, '').replace(/[?&]$/, '')
    const pool = new Pool({
      connectionString: urlSinSsl,
      max: 2,
      prepare: false,
      statement_timeout: 20000,
      idleTimeoutMillis: 30000,
      ssl: { rejectUnauthorized: false },
    })
    return new ClientePostgres(pool, { esPoolPg: true })
  }
  return crearCliente()
}

const db = crearClienteSeed()

// ─── Mapeo: nombre de materia (normalizado) → nombre de área ───
const MATERIA_A_AREA = {
  'matematicas': 'MATEMÁTICAS',
  'ciencias naturales': 'CIENCIAS NATURALES',
  'ciencias sociales': 'CIENCIAS SOCIALES',
  'lengua castellana': 'HUMANIDADES',
  'ingles': 'HUMANIDADES',
  'educacion fisica': 'EDUCACIÓN FÍSICA Y ARTÍSTICA',
  'educacion artistica': 'EDUCACIÓN FÍSICA Y ARTÍSTICA',
  'tecnologia e informatica': 'TECNOLOGÍA E INFORMÁTICA',
  'etica y valores': 'ÉTICA Y VALORES',
  'religion': 'ÉTICA Y RELIGIÓN',
}

// Normaliza nombre de materia igual que el sistema
function normalizarNombre(txt) {
  return String(txt)
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
}

async function main() {
  // ─── Cargar áreas existentes ───
  const areasExistentes = new Map()
  for (const a of await db.prepare('SELECT id, nombre FROM areas').all()) {
    areasExistentes.set(a.nombre, a.id)
  }

  // ─── Cargar materias existentes ───
  const materiasExistentes = new Map()
  for (const m of await db.prepare('SELECT id, nombre FROM materias').all()) {
    materiasExistentes.set(normalizarNombre(m.nombre), { id: m.id, nombre: m.nombre })
  }

  // ─── Cargar asignaciones existentes para no duplicar ───
  const areaCursosExistentes = new Set()
  for (const r of await db.prepare("SELECT areaid || '|' || curso AS clave FROM area_cursos").all()) {
    areaCursosExistentes.add(r.clave)
  }
  const areaMateriasExistentes = new Set()
  for (const r of await db.prepare("SELECT areaid || '|' || materiaid AS clave FROM area_materias").all()) {
    areaMateriasExistentes.add(r.clave)
  }

  const insertArea = db.prepare('INSERT INTO areas (id, nombre, creadoen) VALUES (?, ?, ?)')
  const insertAreaCurso = db.prepare('INSERT INTO area_cursos (id, areaid, curso) VALUES (?, ?, ?)')
  const insertAreaMateria = db.prepare('INSERT INTO area_materias (id, areaid, materiaid, porcentaje) VALUES (?, ?, ?, ?)')

  // ─── Obtener cursos con estudiantes activos ───
  const cursos = await db.prepare(`
    SELECT DISTINCT e.curso, e.grado
    FROM estudiantes e JOIN usuarios u ON u.id = e.usuarioId
    WHERE u.activo = 1
    ORDER BY e.curso
  `).all()

  console.log(`Cursos con estudiantes activos: ${cursos.length}`)

  let cursosProcesados = 0
  let areasCreadas = 0
  let materiasCreadas = 0
  let areaCursosCreados = 0
  let areaMateriasCreadas = 0

  const tx = db.transaction(async () => {
    for (const curso of cursos) {
      cursosProcesados++

      // Qué materias tienen calificaciones en este curso (cualquier año/período)
      const materiasConNotas = await db.prepare(`
        SELECT DISTINCT m.id AS materiaId, m.nombre AS materiaNombre
        FROM calificaciones c
        JOIN estudiantes e ON e.id = c.estudianteId
        JOIN materias m ON m.id = c.materiaId
        WHERE e.curso = ?
      `).all(curso.curso)

      if (materiasConNotas.length === 0) {
        console.log(`  ${curso.curso}: sin notas, se salta`)
        continue
      }

      // Agrupar materias por área
      const areasDelCurso = new Map() // nombreArea → Set de materiaIds
      for (const m of materiasConNotas) {
        const claveMateria = normalizarNombre(m.materiaNombre)
        const nombreArea = MATERIA_A_AREA[claveMateria]
        if (!nombreArea) {
          console.log(`  ${curso.curso}: materia "${m.materiaNombre}" no tiene área asignada, se salta`)
          continue
        }
        if (!areasDelCurso.has(nombreArea)) areasDelCurso.set(nombreArea, new Set())
        areasDelCurso.get(nombreArea).add(m.materiaId)
      }

      for (const [nombreArea, materiaIds] of areasDelCurso) {
        // Crear área si no existe
        let areaId = areasExistentes.get(nombreArea)
        if (!areaId) {
          areaId = uuid()
          await insertArea.run(areaId, nombreArea, ahora)
          areasExistentes.set(nombreArea, areaId)
          areasCreadas++
        }

        // Asignar área al curso
        const claveAC = areaId + '|' + curso.curso
        if (!areaCursosExistentes.has(claveAC)) {
          await insertAreaCurso.run(uuid(), areaId, curso.curso)
          areaCursosExistentes.add(claveAC)
          areaCursosCreados++
        }

        // Asignar materias al área
        for (const materiaId of materiaIds) {
          const claveAM = areaId + '|' + materiaId
          if (!areaMateriasExistentes.has(claveAM)) {
            await insertAreaMateria.run(uuid(), areaId, materiaId, 3)
            areaMateriasExistentes.add(claveAM)
            areaMateriasCreadas++
          }
        }
      }
    }
  })

  await tx()

  console.log(`\n✓ Cursos procesados: ${cursosProcesados}`)
  console.log(`✓ Áreas creadas: ${areasCreadas}`)
  console.log(`✓ Materias creadas: ${materiasCreadas}`)
  console.log(`✓ Área↔Curso creados: ${areaCursosCreados}`)
  console.log(`✓ Área↔Materia creados: ${areaMateriasCreadas}`)
  console.log('\nListo.')

  await db.close()
}

main().catch(e => {
  console.error('ERROR:', e)
  process.exit(1)
})
