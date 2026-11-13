// =====================================================
// src/routes/boletin.js
// Boletín oficial de COLMETRO (vista web + impresión).
//
// GET  /api/boletin/:identificador?anio=AAAA
//      identificador = id del estudiante (UUID) o su documento.
//      Permisos: el estudiante SOLO el suyo; el docente SOLO los de
//      los cursos que dirige; el admin, todos.
// PUT  /api/boletin/:identificador/observaciones
//      La caja de observaciones la edita el director(a) de grupo
//      (o el admin). Se guarda en config_institucion por estudiante+año.
//
// Reglas de negocio que NO se recalculan aquí: la definitiva de cada
// período ya viene calculada (calificaciones.definitiva, Saber Ser 20%
// + Saber Conocer 80%, y en P4 + Examen Final 30%). Este módulo solo
// agrega: NOTA FINAL del año = promedio ponderado de los períodos con
// nota (pesos de periodos_config, renormalizados), y los totales de
// área ponderados por I.H.S.
// =====================================================
const express = require('express')
const jwt = require('jsonwebtoken')
const prisma = require('../prisma')
const firmas = require('../services/firmas')
const { calcularBoletinCurso } = require('../services/boletin')

const db = prisma._db
const router = express.Router()

const MEMBRETE_DEFECTO =
  'Pre-Escolar Res: 20878 DE 1987- del M.E.N. · Básica Primaria Res: 12960 de 1998 del M.E.N · ' +
  'Básica Secundaria Res: 425 de 1990 de S.E. Dpto. Atlántico. - Media 686n de 1992 de S.E. Dpto. Atlántico. ' +
  '“Renovación de la aprobación, Resolución No 2309 de 15 Dic. de 1999 de S.E. Dpto Atlántico” · ' +
  'Inscripción DANE 308758001819'
const PIE_DEFECTO =
  'Carrera 12A No.51 37 Soledad - Atlántico  Teléfonos 3231283 - 3926611 - 3231107 - 3116799438'

function verificarToken(req, res, next) {
  const authHeader = req.headers.authorization
  if (!authHeader) {
    return res.status(401).json({ error: 'Acceso denegado. Inicia sesión primero.' })
  }
  try {
    const token = authHeader.split(' ')[1]
    const datos = jwt.verify(token, process.env.JWT_SECRET, { issuer: 'colmetro-sistema', audience: 'colmetro-web' })
    req.usuario = datos
    next()
  } catch {
    return res.status(401).json({ error: 'Sesión expirada. Inicia sesión nuevamente.' })
  }
}

router.use(verificarToken)

// Año en curso en America/Bogota (UTC-5 fijo, igual que el resto del portal)
function anioBogota() {
  return Number(new Date(Date.now() - 5 * 3600 * 1000).toISOString().slice(0, 4))
}

// Lee la configuración institucional (nombre/firma del rector y secretaria).
async function leerConfig(clave) {
  const fila = await db.prepare('SELECT valor FROM config_institucion WHERE clave = ?').get(clave)
  return fila ? fila.valor : null
}

// Resuelve el identificador (UUID o documento) a la fila del estudiante.
async function buscarEstudiante(identificador) {
  const id = String(identificador || '').trim()
  if (!id) return null
  return await db.prepare(`
    SELECT e.id, e.documento, e.curso, e.grado, e.jornada, e.sede, u.nombre
    FROM estudiantes e JOIN usuarios u ON u.id = e.usuarioId
    WHERE e.id = ? OR e.documento = ?
    LIMIT 1
  `).get(id, id)
}

// ¿El docente autenticado dirige el curso del estudiante?
async function docenteDirigeCurso(docenteId, curso) {
  if (!docenteId) return false
  const fila = await db.prepare(
    'SELECT id FROM directores_grupo WHERE docenteId = ? AND curso = ? LIMIT 1'
  ).get(docenteId, curso)
  return !!fila
}

// Firma del DIRECTOR DE GRUPO: la clave lleva SU docenteId sacado del
// token (nunca del cliente). Vive en /api/boletin/mi-firma porque este
// router sí acepta docentes (el de admin es exclusivo de ADMIN).
async function firmaDelDocente(req, res, incluirImagen) {
  try {
    if (req.usuario.rol !== 'DOCENTE' || !req.usuario.docenteId) {
      return res.status(403).json({ error: 'Solo docentes' })
    }
    if (incluirImagen) {
      const esDirector = await db.prepare(
        'SELECT id FROM directores_grupo WHERE docenteId = ? LIMIT 1'
      ).get(req.usuario.docenteId)
      if (!esDirector) {
        return res.status(403).json({ error: 'Solo los directores de grupo pueden subir su firma' })
      }
    }
    const clave = 'firma_director_' + req.usuario.docenteId
    if (!incluirImagen) {
      return res.json({ imagen: await firmas.leerFirma(clave) })
    }
    const { imagen } = req.body
    if (imagen === '') {
      await firmas.eliminarFirma(clave)
      return res.json({ mensaje: 'Firma del director eliminada' })
    }
    if (!imagen || !/^data:image\/(png|jpeg);base64,/.test(String(imagen))) {
      return res.status(400).json({ error: 'imagen debe ser un data URL PNG o JPEG' })
    }
    if (String(imagen).length > 400_000) {
      return res.status(400).json({ error: 'La imagen es demasiado grande (máx ~300 KB)' })
    }
    await firmas.guardarFirma(clave, String(imagen))
    return res.json({ mensaje: 'Firma del director guardada' })
  } catch (error) {
    if (error && error.message === 'DEMASIADO_GRANDE') {
      return res.status(400).json({ error: 'La imagen es demasiado grande (máx 1 MB)' })
    }
    console.error('Error /mi-firma:', error)
    return res.status(500).json({ error: 'Error interno' })
  }
}

// OJO: /mi-firma va ANTES de /:identificador para que no lo capture.
router.get('/mi-firma', (req, res) => firmaDelDocente(req, res, false))
router.put('/mi-firma', (req, res) => firmaDelDocente(req, res, true))

router.get('/:identificador', async (req, res) => {
  try {
    const anio = req.query.anio === undefined || req.query.anio === ''
      ? anioBogota()
      : parseInt(req.query.anio, 10)
    if (Number.isNaN(anio) || anio < 2020 || anio > 2100) {
      return res.status(400).json({ error: 'El año debe estar entre 2020 y 2100' })
    }

    const periodoPedido = req.query.periodo === undefined || req.query.periodo === ''
      ? null
      : parseInt(req.query.periodo, 10)
    if (periodoPedido !== null && (Number.isNaN(periodoPedido) || periodoPedido < 1 || periodoPedido > 4)) {
      return res.status(400).json({ error: 'El período debe estar entre 1 y 4' })
    }

    const est = await buscarEstudiante(req.params.identificador)
    if (!est) return res.status(404).json({ error: 'Estudiante no encontrado' })

    // ─── Autorización (server-side, siempre) ───
    if (req.usuario.rol === 'ESTUDIANTE') {
      if (req.usuario.estudianteId !== est.id) {
        return res.status(403).json({ error: 'Solo puedes ver tu propio boletín' })
      }
    } else if (req.usuario.rol === 'DOCENTE') {
      if (!(await docenteDirigeCurso(req.usuario.docenteId, est.curso))) {
        return res.status(403).json({ error: 'Solo el director(a) de grupo puede ver los boletines de su curso' })
      }
    } else if (req.usuario.rol !== 'ADMIN') {
      return res.status(403).json({ error: 'No autorizado' })
    }

    // ─── Publicación (solo estudiantes; admin y director ven todo) ───
    let periodoMax = 4
    if (req.usuario.rol === 'ESTUDIANTE') {
      const publicados = await db.prepare(`
        SELECT DISTINCT periodo FROM boletines_publicados
        WHERE anio = ? AND curso IN ('', ?)
        ORDER BY periodo DESC
      `).all(anio, est.curso)
      if (!publicados.length) {
        return res.status(403).json({ error: 'El boletín de este período aún no ha sido publicado' })
      }
      const ultimoPublicado = Number(publicados[0].periodo)
      if (periodoPedido !== null && periodoPedido > ultimoPublicado) {
        return res.status(403).json({ error: 'El boletín de este período aún no ha sido publicado' })
      }
      periodoMax = periodoPedido !== null ? periodoPedido : ultimoPublicado
    } else if (periodoPedido !== null) {
      periodoMax = periodoPedido
    }

    const boletines = await calcularBoletinCurso(db, est.curso, anio, periodoMax)
    const calculo = boletines.find(b => b.estudiante.id === est.id)
    if (!calculo) return res.status(404).json({ error: 'Estudiante no encontrado' })

    // ─── Textos configurables del boletín ───
    const membrete = (await leerConfig('boletin_membrete')) || MEMBRETE_DEFECTO
    const pie = (await leerConfig('boletin_pie')) || PIE_DEFECTO

    // ─── Firmas: rector y secretaria (configurables) + director del curso ───
    const rectorNombre = await leerConfig('rector_nombre')
    // La secretaria: primero el nombre configurado; si no, la primera
    // cuenta activa con cargo SECRETARIO.
    let secretariaNombre = await leerConfig('secretaria_nombre')
    if (!secretariaNombre) {
      const sec = await db.prepare(
        "SELECT nombre FROM usuarios WHERE rol = 'ADMIN' AND cargo = 'SECRETARIO' AND activo = 1 ORDER BY creadoEn ASC, nombre ASC LIMIT 1"
      ).get()
      secretariaNombre = sec ? sec.nombre : null
    }
    const firmaRector = await firmas.leerFirma('firma_rector')
    const firmaSecretaria = await firmas.leerFirma('firma_secretaria')

    const director = await db.prepare(`
      SELECT dg.docenteId AS "docenteId", u.nombre AS "directorNombre"
      FROM directores_grupo dg
      JOIN docentes d ON d.id = dg.docenteId
      JOIN usuarios u ON u.id = d.usuarioId
      WHERE dg.curso = ?
      LIMIT 1
    `).get(est.curso)
    const firmaDirector = director
      ? await firmas.leerFirma('firma_director_' + director.docenteId)
      : null

    const observaciones = await leerConfig('observacion_boletin_' + est.id + '_' + anio)

    // Quién puede editar la caja de observaciones (director del curso o admin)
    let puedeEditarObservaciones = req.usuario.rol === 'ADMIN'
    if (req.usuario.rol === 'DOCENTE') {
      puedeEditarObservaciones = await docenteDirigeCurso(req.usuario.docenteId, est.curso)
    }

    res.json({
      ...calculo,
      membrete,
      pie,
      puedeEditarObservaciones,
      firmas: {
        rectorNombre,
        secretariaNombre,
        directorNombre: director ? director.directorNombre : null,
        firmaRector,
        firmaSecretaria,
        firmaDirector,
      },
      observaciones,
    })
  } catch (error) {
    console.error('Error GET /boletin/:identificador:', error)
    res.status(500).json({ error: 'Error interno' })
  }
})

// La caja de observaciones la edita el director(a) del curso del estudiante
// o el admin. Se guarda por estudiante y año (no por materia).
router.put('/:identificador/observaciones', async (req, res) => {
  try {
    const est = await buscarEstudiante(req.params.identificador)
    if (!est) return res.status(404).json({ error: 'Estudiante no encontrado' })

    if (req.usuario.rol === 'DOCENTE') {
      if (!(await docenteDirigeCurso(req.usuario.docenteId, est.curso))) {
        return res.status(403).json({ error: 'Solo el director(a) de grupo puede editar estas observaciones' })
      }
    } else if (req.usuario.rol !== 'ADMIN') {
      return res.status(403).json({ error: 'No autorizado' })
    }

    const anio = req.body.anio === undefined ? anioBogota() : parseInt(req.body.anio, 10)
    if (Number.isNaN(anio) || anio < 2020 || anio > 2100) {
      return res.status(400).json({ error: 'El año debe estar entre 2020 y 2100' })
    }
    const texto = req.body.observaciones === undefined ? '' : String(req.body.observaciones).slice(0, 2000)

    const clave = 'observacion_boletin_' + est.id + '_' + anio
    if (texto.trim() === '') {
      await db.prepare('DELETE FROM config_institucion WHERE clave = ?').run(clave)
    } else {
      await db.prepare(
        'INSERT INTO config_institucion (clave, valor) VALUES (?, ?) ON CONFLICT (clave) DO UPDATE SET valor = excluded.valor'
      ).run(clave, texto.trim())
    }
    res.json({ mensaje: 'Observaciones guardadas', observaciones: texto.trim() || null })
  } catch (error) {
    console.error('Error PUT /boletin/:identificador/observaciones:', error)
    res.status(500).json({ error: 'Error interno' })
  }
})

module.exports = router
