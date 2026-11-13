// =====================================================
// src/routes/asistencia.js — Asistencia integrada en la planilla (COLMETRO)
//
// El botón "Asistencia" de la planilla: el docente elige una fecha,
// marca cada estudiante como presente (verde) o ausente (rojo) y al
// guardar la FECHA queda como columna dentro de la sección Saber Ser.
// Cada marca es un item de nota más del 20%:
//   * asistió  → valor 10 (celda verde)
//   * faltó    → valor 1  (celda roja)
//
// Rectificar es fácil: volver a elegir la MISMA fecha, ajustar las
// marcas y guardar (upsert por fecha: última escritura gana, sin
// duplicados). La columna de una fecha también se puede eliminar
// completa desde la planilla (DELETE /api/notas/columna con tipo
// ASISTENCIA). No hay límite de 30 días hacia atrás: solo se
// rechazan fechas futuras.
//
// Roles:
//  * DOCENTE: marca la lista SOLO de cursos+materias que tiene
//    asignados (verificarDocenteAsignado).
//  * DIRECTOR (DOCENTE con fila en directores_grupo): resumen de SU
//    curso. El curso permitido sale de directores_grupo + token, NUNCA
//    del cliente: pedir un curso ajeno es 403.
//  * ADMIN: guarda como autor al docente asignado a (materiaId, curso);
//    ve el resumen de cualquier curso.
//  * ESTUDIANTE: solo /mia (su propia asistencia, sin parámetros de
//    identidad).
//
// Almacenamiento: NO hay tablas de sesiones — la asistencia vive en
// notas_items (tipo ASISTENCIA, descripcion = fecha AAAA-MM-DD) dentro
// de la calificación (estudiante, materia, período, año) y la fecha
// aparece en la planilla vía columnas (tipo ASISTENCIA, titulo = fecha).
// =====================================================
const express = require('express')
const jwt     = require('jsonwebtoken')
const crypto  = require('node:crypto')
const prisma = require('../prisma')
const { verificarDocenteAsignado } = require('../services/autorizacion')
const { calcularDefinitiva } = require('../services/calculoNotas')

const db = prisma._db
const router = express.Router()

// Valores de la asistencia como nota de saber ser
const VALOR_PRESENTE = 10
const VALOR_AUSENTE = 1

function verificarToken(req, res, next) {
  const authHeader = req.headers.authorization

  if (!authHeader) {
    return res.status(401).json({ error: 'Acceso denegado. Inicia sesión primero.' })
  }

  try {
    const token  = authHeader.split(' ')[1]
    const datos  = jwt.verify(token, process.env.JWT_SECRET, { issuer: 'colmetro-sistema', audience: 'colmetro-web' })
    req.usuario  = datos
    next()
  } catch {
    return res.status(401).json({ error: 'Sesión expirada. Inicia sesión nuevamente.' })
  }
}

router.use(verificarToken)

// ─── Utilidades de fecha (AAAA-MM-DD; "hoy" = America/Bogota = UTC-5 fijo) ───

function hoyBogota() {
  return new Date(Date.now() - 5 * 3600 * 1000).toISOString().slice(0, 10)
}

// Fecha real de calendario en formato AAAA-MM-DD (rechaza 2026-02-30, 12-10-2026…)
function esFechaReal(f) {
  if (typeof f !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(f)) return false
  const d = new Date(f + 'T00:00:00Z')
  if (Number.isNaN(d.getTime())) return false
  const [y, m, dia] = f.split('-').map(Number)
  return d.getUTCFullYear() === y && d.getUTCMonth() + 1 === m && d.getUTCDate() === dia
}

function pct(parte, total) {
  if (!total) return 0
  return Math.round((parte / total) * 1000) / 10
}

async function estudiantesActivos(curso) {
  return db.prepare(`
    SELECT e.id AS "estudianteId", u.nombre
    FROM estudiantes e JOIN usuarios u ON u.id = e.usuarioId
    WHERE e.curso = ? AND u.activo = 1
    ORDER BY u.nombre ASC
  `).all(curso)
}

async function periodoAbierto(anio, sede, periodo) {
  // FAIL-CLOSED: igual que en notas.js — sin fila de periodos_config para
  // (año, sede, período) NO hay lista que tomar; tampoco ante error de BD.
  try {
    const cfg = await db.prepare(
      'SELECT abierto, fecha_fin, reapertura_manual FROM periodos_config WHERE anio = ? AND sede = ? AND periodo = ?'
    ).get(anio, sede, periodo)
    if (!cfg) return false
    if (!cfg.abierto) return false
    if (cfg.fecha_fin) {
      const finDate = new Date(cfg.fecha_fin + 'T23:59:59')
      if (finDate < new Date() && !cfg.reapertura_manual) {
        return false
      }
    }
    return true
  } catch { return false }
}

// ─── (a) POST /api/asistencia — guardar la lista de una fecha ───
router.post('/', async (req, res) => {
  try {
    if (req.usuario.rol !== 'DOCENTE' && req.usuario.rol !== 'ADMIN') {
      return res.status(403).json({ error: 'Solo docentes y administradores' })
    }
    const { materiaId, fecha, registros } = req.body
    const curso = String(req.body.curso || '').trim()
    const periodo = parseInt(req.body.periodo) || 1
    const anio = parseInt(req.body.anio) || new Date().getFullYear()

    if (!curso || !materiaId || !fecha) {
      return res.status(400).json({ error: 'curso, materiaId y fecha son requeridos' })
    }
    if (!esFechaReal(fecha)) {
      return res.status(400).json({ error: 'La fecha debe ser una fecha real en formato AAAA-MM-DD' })
    }
    if (fecha > hoyBogota()) {
      return res.status(400).json({ error: 'La fecha no puede ser futura' })
    }
    if (periodo < 1 || periodo > 4) {
      return res.status(400).json({ error: 'El período debe estar entre 1 y 4' })
    }

    let docenteAutor = req.usuario.docenteId
    if (req.usuario.rol === 'DOCENTE') {
      if (!(await verificarDocenteAsignado(db, req.usuario.docenteId, materiaId, curso))) {
        return res.status(403).json({ error: 'No tienes asignada esa materia en ese curso' })
      }
    } else {
      // ADMIN: la autoría es del docente asignado a esa materia/curso
      const asig = await db.prepare('SELECT docenteId FROM docente_materias WHERE materiaId = ? AND curso = ?').get(materiaId, curso)
      docenteAutor = asig ? asig.docenteId : null
    }

    if (!Array.isArray(registros)) {
      return res.status(400).json({ error: 'registros debe ser un arreglo' })
    }
    if (registros.length > 200) {
      return res.status(400).json({ error: 'Máximo 200 registros por fecha' })
    }
    const vistos = new Set()
    for (const r of registros) {
      if (!r || !r.estudianteId || typeof r.presente !== 'boolean') {
        return res.status(400).json({ error: 'Cada registro necesita estudianteId y presente (true o false)' })
      }
      if (vistos.has(r.estudianteId)) {
        return res.status(400).json({ error: 'Hay estudiantes repetidos en la lista' })
      }
      vistos.add(r.estudianteId)
    }
    if (registros.length) {
      const marcas = registros.map(() => '?').join(',')
      const filas = await db.prepare(`
        SELECT e.id FROM estudiantes e
        WHERE e.id IN (${marcas}) AND e.curso = ?
          AND EXISTS (SELECT 1 FROM usuarios u WHERE u.id = e.usuarioId AND u.activo = 1)
      `).all(...registros.map(r => r.estudianteId), curso)
      if (filas.length !== registros.length) {
        return res.status(400).json({ error: 'Hay estudiantes que no pertenecen a este curso o están inactivos' })
      }
    }

    // Período cerrado → no se rectifica nada hasta que el admin lo reabra
    const estCurso = await db.prepare('SELECT sede FROM estudiantes WHERE curso = ? LIMIT 1').get(curso)
    const sede = estCurso ? estCurso.sede : null
    if (!(await periodoAbierto(anio, sede, periodo))) {
      return res.status(403).json({ codigo: 'PERIODO_CERRADO', periodo, error: 'El período (' + periodo + ') está cerrado para esta sede' })
    }

    const ahora = new Date().toISOString()
    let presentes = 0
    let ausentes = 0

    // Upsert atómico: cada marca reemplaza la anterior de ESA fecha
    // (rectificar = volver a marcar el mismo día). Los estudiantes no
    // incluidos en la lista conservan su marca anterior.
    await db.transaction(async () => {
      for (const r of registros) {
        r.presente ? presentes++ : ausentes++

        let cal = await db.prepare(
          'SELECT id, definitiva FROM calificaciones WHERE estudianteId = ? AND materiaId = ? AND periodo = ? AND anio = ?'
        ).get(r.estudianteId, materiaId, periodo, anio)
        if (!cal) {
          const calId = crypto.randomUUID()
          await db.prepare(
            'INSERT INTO calificaciones (id, estudianteId, materiaId, docenteId, periodo, anio, definitiva, creadoEn, actualizadoEn) VALUES (?, ?, ?, ?, ?, ?, NULL, ?, ?)'
          ).run(calId, r.estudianteId, materiaId, docenteAutor, periodo, anio, ahora, ahora)
          cal = { id: calId }
        }

        const item = await db.prepare(
          "SELECT id FROM notas_items WHERE calificacionId = ? AND tipo = 'ASISTENCIA' AND descripcion = ?"
        ).get(cal.id, fecha)
        const valor = r.presente ? VALOR_PRESENTE : VALOR_AUSENTE
        if (item) {
          await db.prepare('UPDATE notas_items SET valor = ? WHERE id = ?').run(valor, item.id)
        } else {
          await db.prepare(
            "INSERT INTO notas_items (id, calificacionId, tipo, valor, descripcion, creadoEn) VALUES (?, ?, 'ASISTENCIA', ?, ?, ?)"
          ).run(crypto.randomUUID(), cal.id, valor, fecha, ahora)
        }

        // La fecha aparece como columna de la planilla (sección Saber Ser)
        await db.prepare(
          "INSERT INTO columnas (id, curso, materiaId, periodo, anio, tipo, titulo, creadoEn) VALUES (?, ?, ?, ?, ?, 'ASISTENCIA', ?, ?) ON CONFLICT DO NOTHING"
        ).run(crypto.randomUUID(), curso, materiaId, periodo, anio, fecha, ahora)
      }

      // Recalcular las definitivas afectadas: la asistencia cuenta como
      // nota de saber ser (asistió 10 / faltó 1)
      const calIds = [...new Set(
        (await db.prepare(`
          SELECT c.id FROM calificaciones c
          JOIN estudiantes e ON e.id = c.estudianteId
          WHERE e.curso = ? AND c.materiaId = ? AND c.periodo = ? AND c.anio = ?
            AND EXISTS (SELECT 1 FROM notas_items ni WHERE ni.calificacionId = c.id AND ni.tipo = 'ASISTENCIA' AND ni.descripcion = ?)
        `).all(curso, materiaId, periodo, anio, fecha)).map(c => c.id)
      )]
      for (const calId of calIds) {
        const items = await db.prepare('SELECT tipo, valor FROM notas_items WHERE calificacionId = ?').all(calId)
        const definitiva = calcularDefinitiva(items, periodo)
        await db.prepare('UPDATE calificaciones SET definitiva = ?, actualizadoEn = ? WHERE id = ?').run(definitiva, ahora, calId)
      }
    })()

    res.json({
      mensaje: 'Asistencia guardada',
      fecha,
      presentes,
      ausentes,
    })
  } catch (error) {
    console.error('Error POST /asistencia:', error)
    res.status(500).json({ error: 'Error interno' })
  }
})

// ─── (b) GET /api/asistencia — la lista de una fecha (para rectificar) ───
router.get('/', async (req, res) => {
  try {
    if (req.usuario.rol !== 'DOCENTE' && req.usuario.rol !== 'ADMIN') {
      return res.status(403).json({ error: 'Solo docentes y administradores' })
    }
    const { materiaId, fecha } = req.query
    const curso = String(req.query.curso || '').trim()
    const periodo = parseInt(req.query.periodo) || 1
    const anio = parseInt(req.query.anio) || new Date().getFullYear()
    if (!curso || !materiaId || !fecha) {
      return res.status(400).json({ error: 'curso, materiaId y fecha son requeridos' })
    }
    if (!esFechaReal(fecha)) {
      return res.status(400).json({ error: 'La fecha debe ser una fecha real en formato AAAA-MM-DD' })
    }
    if (req.usuario.rol === 'DOCENTE' && !(await verificarDocenteAsignado(db, req.usuario.docenteId, materiaId, curso))) {
      return res.status(403).json({ error: 'No tienes asignada esa materia en ese curso' })
    }

    const activos = await estudiantesActivos(curso)
    const marcas = new Map()
    const filas = await db.prepare(`
      SELECT c.estudianteId, ni.valor
      FROM notas_items ni JOIN calificaciones c ON c.id = ni.calificacionId
      WHERE c.materiaId = ? AND c.periodo = ? AND c.anio = ? AND ni.tipo = 'ASISTENCIA' AND ni.descripcion = ?
        AND c.estudianteId IN (SELECT id FROM estudiantes WHERE curso = ?)
    `).all(materiaId, periodo, anio, fecha, curso)
    for (const f of filas) marcas.set(f.estudianteId, Number(f.valor) === VALOR_PRESENTE)

    res.json({
      curso, materiaId, periodo, anio, fecha,
      estudiantes: activos.map(e => ({
        estudianteId: e.estudianteId,
        nombre: e.nombre,
        presente: marcas.has(e.estudianteId) ? marcas.get(e.estudianteId) : null,
      })),
    })
  } catch (error) {
    console.error('Error GET /asistencia:', error)
    res.status(500).json({ error: 'Error interno' })
  }
})

// ─── (c) GET /api/asistencia/resumen — SOLO director del curso o admin ───
router.get('/resumen', async (req, res) => {
  try {
    if (req.usuario.rol !== 'DOCENTE' && req.usuario.rol !== 'ADMIN') {
      return res.status(403).json({ error: 'Solo el director de grupo puede ver el resumen de asistencia' })
    }
    const { materiaId } = req.query
    const curso = String(req.query.curso || '').trim()
    const desde = req.query.desde, hasta = req.query.hasta
    if (!curso || !desde || !hasta) {
      return res.status(400).json({ error: 'curso, desde y hasta son requeridos' })
    }
    if (!esFechaReal(desde) || !esFechaReal(hasta)) {
      return res.status(400).json({ error: 'desde y hasta deben ser fechas reales en formato AAAA-MM-DD' })
    }
    if (desde > hasta) {
      return res.status(400).json({ error: 'desde no puede ser posterior a hasta' })
    }
    if (new Date(hasta + 'T00:00:00Z') - new Date(desde + 'T00:00:00Z') > 366 * 24 * 3600 * 1000) {
      return res.status(400).json({ error: 'El rango no puede superar un año' })
    }

    if (req.usuario.rol === 'DOCENTE') {
      // El curso permitido sale de directores_grupo + token, NUNCA del cliente
      const dir = await db.prepare('SELECT id FROM directores_grupo WHERE docenteId = ? AND curso = ?')
        .get(req.usuario.docenteId, curso)
      if (!dir) {
        return res.status(403).json({ error: 'No eres el director de grupo de este curso' })
      }
    }

    // Toda la asistencia del curso en el rango, en UNA query
    let filas
    if (materiaId) {
      filas = await db.prepare(`
        SELECT c.estudianteId, c.materiaId, ni.descripcion AS fecha, ni.valor
        FROM notas_items ni
        JOIN calificaciones c ON c.id = ni.calificacionId
        JOIN estudiantes e ON e.id = c.estudianteId
        WHERE ni.tipo = 'ASISTENCIA' AND ni.descripcion BETWEEN ? AND ?
          AND e.curso = ? AND c.materiaId = ?
      `).all(desde, hasta, curso, materiaId)
    } else {
      filas = await db.prepare(`
        SELECT c.estudianteId, c.materiaId, ni.descripcion AS fecha, ni.valor
        FROM notas_items ni
        JOIN calificaciones c ON c.id = ni.calificacionId
        JOIN estudiantes e ON e.id = c.estudianteId
        WHERE ni.tipo = 'ASISTENCIA' AND ni.descripcion BETWEEN ? AND ?
          AND e.curso = ?
      `).all(desde, hasta, curso)
    }

    // Sesiones: fechas distintas por materia
    const sesionesPorMateria = new Map()
    const claveSesion = new Set()
    for (const f of filas) {
      const k = f.materiaId + '|' + f.fecha
      if (!claveSesion.has(k)) {
        claveSesion.add(k)
        sesionesPorMateria.set(f.materiaId, (sesionesPorMateria.get(f.materiaId) || 0) + 1)
      }
    }

    const nombresMaterias = new Map(
      (await db.prepare('SELECT id, nombre FROM materias').all()).map(m => [m.id, m.nombre])
    )
    const activos = await estudiantesActivos(curso)

    const porEstudiante = activos.map(e => {
      const propias = filas.filter(f => f.estudianteId === e.estudianteId)
      let asistencias = 0, ausencias = 0
      const porMat = {}
      for (const f of propias) {
        const presente = Number(f.valor) === VALOR_PRESENTE
        presente ? asistencias++ : ausencias++
        if (!porMat[f.materiaId]) porMat[f.materiaId] = { asistencias: 0, ausencias: 0 }
        presente ? porMat[f.materiaId].asistencias++ : porMat[f.materiaId].ausencias++
      }
      const sesionesEst = propias.length
      return {
        estudianteId: e.estudianteId,
        nombre: e.nombre,
        asistencias,
        ausencias,
        porcentajeInasistencia: pct(ausencias, sesionesEst),
        porMateria: [...sesionesPorMateria.keys()].map(mid => {
          const m = porMat[mid] || { asistencias: 0, ausencias: 0 }
          const sesionesMat = m.asistencias + m.ausencias
          return {
            materiaId: mid,
            materiaNombre: nombresMaterias.get(mid) || '—',
            sesiones: sesionesMat,
            asistencias: m.asistencias,
            ausencias: m.ausencias,
            porcentajeInasistencia: pct(m.ausencias, sesionesMat),
          }
        }),
      }
    })

    res.json({ curso, desde, hasta, sesiones: claveSesion.size, porEstudiante })
  } catch (error) {
    console.error('Error GET /asistencia/resumen:', error)
    res.status(500).json({ error: 'Error interno' })
  }
})

// Helper compartido: resumen de asistencia de UN estudiante en un rango.
// Lo usan GET /api/asistencia/mia (portal del estudiante) y el panel de
// rendimiento del director (vista individual para reuniones con padres).
// Solo agregados del estudiante: nunca expone datos de terceros.
async function resumenAsistenciaEstudiante(db, estudianteId, curso, desde, hasta) {
  const filas = await db.prepare(`
    SELECT c.materiaId, ni.descripcion AS fecha, ni.valor
    FROM notas_items ni
    JOIN calificaciones c ON c.id = ni.calificacionId
    WHERE ni.tipo = 'ASISTENCIA' AND ni.descripcion BETWEEN ? AND ?
      AND c.estudianteId = ?
    ORDER BY ni.descripcion DESC
  `).all(desde, hasta, estudianteId)

  const nombresMaterias = new Map(
    (await db.prepare('SELECT id, nombre FROM materias').all()).map(m => [m.id, m.nombre])
  )

  let asistencias = 0, ausencias = 0
  const porMat = {}
  for (const f of filas) {
    const presente = Number(f.valor) === VALOR_PRESENTE
    presente ? asistencias++ : ausencias++
    if (!porMat[f.materiaId]) porMat[f.materiaId] = { asistencias: 0, ausencias: 0 }
    presente ? porMat[f.materiaId].asistencias++ : porMat[f.materiaId].ausencias++
  }

  return {
    totales: { asistencias, ausencias },
    porMateria: Object.keys(porMat).map(mid => {
      const m = porMat[mid]
      return {
        materiaId: mid,
        materiaNombre: nombresMaterias.get(mid) || '—',
        sesiones: m.asistencias + m.ausencias,
        asistencias: m.asistencias,
        ausencias: m.ausencias,
        porcentajeInasistencia: pct(m.ausencias, m.asistencias + m.ausencias),
      }
    }),
    ultimas: filas.slice(0, 10).map(r => ({
      fecha: r.fecha,
      materiaNombre: nombresMaterias.get(r.materiaId) || '—',
      presente: Number(r.valor) === VALOR_PRESENTE,
    })),
  }
}

// ─── (d) GET /api/asistencia/mia — SOLO el estudiante del token ───
router.get('/mia', async (req, res) => {
  try {
    if (req.usuario.rol !== 'ESTUDIANTE' || !req.usuario.estudianteId) {
      return res.status(403).json({ error: 'Solo estudiantes' })
    }
    const hoy = hoyBogota()
    let desde = req.query.desde, hasta = req.query.hasta
    if (desde !== undefined && !esFechaReal(desde)) {
      return res.status(400).json({ error: 'desde debe ser una fecha real en formato AAAA-MM-DD' })
    }
    if (hasta !== undefined && !esFechaReal(hasta)) {
      return res.status(400).json({ error: 'hasta debe ser una fecha real en formato AAAA-MM-DD' })
    }
    if (!desde) desde = hoy.slice(0, 4) + '-01-01'
    if (!hasta) hasta = hoy
    if (desde > hasta) {
      return res.status(400).json({ error: 'desde no puede ser posterior a hasta' })
    }

    const estudianteId = req.usuario.estudianteId
    const est = await db.prepare('SELECT curso FROM estudiantes WHERE id = ?').get(estudianteId)
    if (!est) return res.status(404).json({ error: 'Estudiante no encontrado' })

    const resumen = await resumenAsistenciaEstudiante(db, estudianteId, est.curso, desde, hasta)
    res.json({ desde, hasta, ...resumen })
  } catch (error) {
    console.error('Error GET /asistencia/mia:', error)
    res.status(500).json({ error: 'Error interno' })
  }
})

module.exports = router
// Reutilizable (panel de rendimiento del director): el resumen de asistencia
// del estudiante, compartido sin duplicar la lógica.
module.exports.resumenAsistenciaEstudiante = resumenAsistenciaEstudiante
module.exports.VALOR_PRESENTE = VALOR_PRESENTE
module.exports.VALOR_AUSENTE = VALOR_AUSENTE
