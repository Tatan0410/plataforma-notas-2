// =====================================================
// src/services/boletin.js
// Cálculo del boletín oficial de COLMETRO.
//
// Reglas de negocio que NO se tocan aquí:
//  * La definitiva de cada período ya viene calculada en
//    calificaciones.definitiva (Saber Ser 20% + Saber Conocer 80%,
//    y en P4 + Examen Final 30%).
//  * La publicación de boletines la decide boletines_publicados.
//
// Aquí solo se AGREGA la presentación del boletín oficial:
//  * Boletín parcial (P1-P3): muestra el período consultado, con
//    NOTA FINAL vacía y nivel basado en la nota de ese período.
//  * Boletín final (P4): calcula la nota final del año con los
//    pesos de periodos_config.
//  * Sin nota es NULL, nunca 0.
//  * La recuperación solo aplica si la nota original es < 5.1 y
//    queda topeada a 5.1 en los cálculos.
// =====================================================
const { redondear1, nivelDeDesempeno } = require('./niveles')

const PESOS_DEFECTO = { 1: 0.20, 2: 0.30, 3: 0.20, 4: 0.30 }
const TOPE_RECUPERACION = 5.1

const GRADOS = {
  1: 'PRIMERO', 2: 'SEGUNDO', 3: 'TERCERO', 4: 'CUARTO', 5: 'QUINTO',
  6: 'SEXTO', 7: 'SÉPTIMO', 8: 'OCTAVO', 9: 'NOVENO', 10: 'DÉCIMO', 11: 'ONCE',
}

function normalizarNombre(txt) {
  return String(txt).toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/\s+/g, ' ').trim()
}

async function pesosDelAnio(db, anio, sede) {
  try {
    const filas = await db.prepare(
      'SELECT periodo, peso FROM periodos_config WHERE anio = ? AND sede = ? ORDER BY periodo'
    ).all(anio, sede)
    if (filas.length) {
      const pesos = {}
      for (const f of filas) pesos[f.periodo] = Number(f.peso)
      return pesos
    }
  } catch { /* sin configuración: se usan los pesos por defecto */ }
  return PESOS_DEFECTO
}

function redondear2(n) {
  if (n === null || n === undefined || n === '') return null
  const v = Number(n)
  if (!Number.isFinite(v)) return null
  return Math.round((v + Number.EPSILON) * 100) / 100
}

// ─────────────────────────────────────────────────────────
// REGLA ÚNICA DE RECUPERACIÓN (fuente de verdad del sistema):
//   * Solo existe si original < 5.1 (valor crudo de la BD).
//   * Recuperación redondeada a 1 dec >= 5.1 → efectiva = exactamente 5.1.
//   * Recuperación < 5.1 → efectiva = original SIN CAMBIOS
//     (4.9 sobre 4.65 → sigue 4.65: la recuperación NO sube la nota).
//   * Sin recuperación → efectiva = original.
//   * Original >= 5.1 → recuperación ignorada.
//   * Sin original → null (la recuperación no crea nota).
// El retorno es el valor crudo (4.65) o 5.1; el llamador redondea
// para display (redondear1) o estado (>= 5.1).
// ─────────────────────────────────────────────────────────
function notaEfectivaConRecuperacion(original, recuperacion) {
  const o = original === null || original === undefined ? null : Number(original)
  if (o === null || !Number.isFinite(o)) return null
  if (o >= TOPE_RECUPERACION) return o // ya aprobó: recuperación ignorada
  const r = redondear1(recuperacion)
  if (r === null) return o // sin recuperación → original
  if (r >= TOPE_RECUPERACION) return TOPE_RECUPERACION // ganó → exactamente 5.1
  return o // recuperación < 5.1: NO gana, original sin cambios
}

// Promedio ponderado por período. Solo se usa cuando TODOS los períodos
// tienen nota; el boletín parcial no muestra nota final.
function promedioPonderadoPeriodos(notas, pesos, periodos) {
  for (const p of periodos) {
    const v = notas[String(p)]
    if (v === null || v === undefined) return null
  }
  let suma = 0
  let sumaPesos = 0
  for (const p of periodos) {
    const peso = pesos[p] !== undefined ? pesos[p] : PESOS_DEFECTO[p]
    suma += Number(notas[String(p)]) * peso
    sumaPesos += peso
  }
  if (sumaPesos === 0) return null
  return redondear1(suma / sumaPesos)
}

// Promedio ponderado por I.H.S. de las materias con nota.
// Una materia sin nota NO cuenta: no se convierte en 0.
function promedioPorIhs(materias, decimales = 1) {
  let suma = 0
  let sumaPesos = 0
  for (const m of materias) {
    const v = m.nota === null || m.nota === undefined ? null : Number(m.nota)
    if (v === null || !Number.isFinite(v)) continue
    const peso = Number(m.ihs) > 0 ? Number(m.ihs) : 1
    suma += v * peso
    sumaPesos += peso
  }
  if (sumaPesos === 0) return null
  return decimales === 2 ? redondear2(suma / sumaPesos) : redondear1(suma / sumaPesos)
}

function notaFmt(v) {
  if (v === null || v === undefined) return null
  const n = Number(v)
  if (!Number.isFinite(n)) return null
  return redondear1(n)
}

// Calcula el boletín de TODOS los estudiantes de un curso en una sola
// pasada (sin N+1). Cada elemento es un boletín individual.
async function calcularBoletinCurso(db, curso, anio, periodoMax = 4) {
  const periodos = [1, 2, 3, 4].filter(p => p <= periodoMax)
  const esFinal = periodoMax === 4

  // Estudiantes activos del curso
  const estudiantes = await db.prepare(`
    SELECT e.id, e.documento, e.curso, e.grado, e.jornada, e.sede, u.nombre
    FROM estudiantes e JOIN usuarios u ON u.id = e.usuarioId
    WHERE e.curso = ? AND u.activo = 1
    ORDER BY u.nombre ASC
  `).all(curso)
  if (!estudiantes.length) return []

  const sede = estudiantes[0].sede
  const pesos = await pesosDelAnio(db, anio, sede)

  // Áreas y materias del curso (opcionales: si la instancia no las tiene
  // configuradas, el boletín sigue funcionando sin áreas en lugar de 500)
  let areas = []
  try {
    areas = await db.prepare(`
      SELECT a.id AS "areaId", a.nombre
      FROM area_cursos ac JOIN areas a ON a.id = ac.areaid
      WHERE ac.curso = ?
      ORDER BY a.creadoen ASC, a.nombre ASC
    `).all(curso)
  } catch { /* tabla de áreas no configurada en esta instancia */ }

  const materiasPorArea = new Map()
  if (areas.length) {
    try {
      const ids = areas.map(a => a.areaId)
      const marcas = ids.map(() => '?').join(',')
      const filas = await db.prepare(`
        SELECT am.areaid AS "areaId", am.materiaid AS "materiaId", am.porcentaje, m.nombre
        FROM area_materias am JOIN materias m ON m.id = am.materiaid
        WHERE am.areaid IN (${marcas})
        ORDER BY m.nombre ASC
      `).all(...ids)
      for (const f of filas) {
        if (!materiasPorArea.has(f.areaId)) materiasPorArea.set(f.areaId, [])
        materiasPorArea.get(f.areaId).push({ materiaId: f.materiaId, nombre: f.nombre, ihs: f.porcentaje })
      }
    } catch { /* tabla de area_materias no configurada en esta instancia */ }
  }

  // Notas originales del curso (una sola consulta)
  const filasNotas = await db.prepare(`
    SELECT c.estudianteId, c.materiaId, c.periodo, c.definitiva
    FROM calificaciones c
    JOIN estudiantes e ON e.id = c.estudianteId
    WHERE e.curso = ? AND c.anio = ? AND c.periodo <= ?
  `).all(curso, anio, periodoMax)
  const notasPorEstudiante = new Map()
  for (const f of filasNotas) {
    if (!notasPorEstudiante.has(f.estudianteId)) notasPorEstudiante.set(f.estudianteId, new Map())
    notasPorEstudiante.get(f.estudianteId).set(f.materiaId + '|' + f.periodo, f.definitiva)
  }

  // Recuperaciones del curso (una sola consulta, opcional)
  let filasRecuperaciones = []
  try {
    filasRecuperaciones = await db.prepare(`
      SELECT r.estudianteId, r.materiaId, r.periodo, r.valor
      FROM boletin_recuperaciones r
      JOIN estudiantes e ON e.id = r.estudianteId
      WHERE e.curso = ? AND r.anio = ? AND r.periodo <= ?
    `).all(curso, anio, Math.min(periodoMax, 3))
  } catch { /* tabla de recuperaciones no configurada en esta instancia */ }
  const recuperacionesPorEstudiante = new Map()
  for (const f of filasRecuperaciones) {
    if (!recuperacionesPorEstudiante.has(f.estudianteId)) recuperacionesPorEstudiante.set(f.estudianteId, new Map())
    recuperacionesPorEstudiante.get(f.estudianteId).set(f.materiaId + '|' + f.periodo, f.valor)
  }

  // Construye el boletín de un estudiante
  function construirBoletin(est) {
    const mapaNotas = notasPorEstudiante.get(est.id) || new Map()
    const mapaRecuperaciones = recuperacionesPorEstudiante.get(est.id) || new Map()

    const areasBoletin = []
    const materiasTotales = []

    for (const a of areas) {
      const brutas = materiasPorArea.get(a.areaId) || []
      const porNorm = new Map()
      for (const m of brutas) {
        const k = normalizarNombre(m.nombre)
        if (!porNorm.has(k)) porNorm.set(k, m)
      }

      const materias = []
      for (const m of porNorm.values()) {
        const notas = {}
        const notasEfectivas = {}
        const recuperaciones = {}

        for (const p of periodos) {
          const original = notaFmt(mapaNotas.get(m.materiaId + '|' + p))
          notas[String(p)] = original
          const rec = p <= 3 ? notaFmt(mapaRecuperaciones.get(m.materiaId + '|' + p)) : null
          const efectiva = notaEfectivaConRecuperacion(original, rec)
          notasEfectivas[String(p)] = efectiva
          if (original !== null && original < TOPE_RECUPERACION && rec !== null) {
            recuperaciones[String(p)] = rec
          }
        }

        const notaFinal = esFinal
          ? promedioPonderadoPeriodos(notasEfectivas, pesos, [1, 2, 3, 4])
          : null

        const notaNivel = esFinal ? notaFinal : notasEfectivas[String(periodoMax)]
        materias.push({
          nombre: m.nombre,
          ihs: m.ihs,
          notas,
          notasEfectivas,
          recuperaciones,
          definitiva: notas[String(periodoMax)],
          notaFinal,
          nivel: nivelDeDesempeno(notaNivel),
          indicadores: [],
        })
        materiasTotales.push({ ...m, nota: notaNivel, ihs: m.ihs })
      }

      const ihs = materias.reduce((suma, m) => {
        const v = Number(m.ihs)
        return suma + (Number.isFinite(v) && v > 0 ? v : 0)
      }, 0)

      let areaNotaFinal = null
      if (esFinal) {
        areaNotaFinal = promedioPorIhs(materias.map(m => ({ ...m, nota: m.notaFinal })))
      }

      // Nota del área en el período mostrado (promedio ponderado por I.H.S.
      // de las asignaturas que SÍ tienen nota efectiva en ese período).
      const efectivasPeriodo = materias.map(m => ({
        ihs: m.ihs,
        nota: m.notasEfectivas[String(periodoMax)],
      }))
      const notaAreaPeriodo = promedioPorIhs(efectivasPeriodo)

      areasBoletin.push({
        nombre: a.nombre,
        unaSolaAsignatura: materias.length === 1,
        ihs,
        materias,
        notaFinal: areaNotaFinal,
        promedio: esFinal ? areaNotaFinal : notaAreaPeriodo,
        nivel: esFinal
          ? nivelDeDesempeno(areaNotaFinal)
          : nivelDeDesempeno(notaAreaPeriodo),
      })
    }

    // ¿El estudiante tiene nota en TODAS las asignaturas del período?
    // En el boletín final exige los 4 períodos completos.
    const periodoCompleto = esFinal
      ? materiasTotales.every(m => m.nota !== null && m.nota !== undefined)
      : materiasTotales.every(m => m.nota !== null && m.nota !== undefined)

    let promedio = null
    if (periodoCompleto && materiasTotales.length) {
      if (esFinal) {
        promedio = promedioPorIhs(
          areasBoletin.flatMap(a => a.materias.map(m => ({ ihs: m.ihs, nota: m.notaFinal }))),
          2
        )
      } else {
        promedio = promedioPorIhs(
          areasBoletin.flatMap(a => a.materias.map(m => ({
            ihs: m.ihs,
            nota: m.notasEfectivas[String(periodoMax)],
          }))),
          2
        )
      }
    }

    const areasBajo = areasBoletin.filter(a => a.nivel === 'BAJO').length
    const asignaturasBajo = areasBoletin
      .flatMap(a => a.materias)
      .filter(m => m.nivel === 'BAJO')
      .length

    return {
      estudiante: {
        id: est.id,
        nombre: est.nombre,
        documento: est.documento,
        curso: est.curso,
        grado: est.grado,
        jornada: est.jornada,
        sede: est.sede,
      },
      anio,
      periodoVisible: periodoMax,
      periodos,
      areas: areasBoletin,
      periodoCompleto,
      promedio,
      promedioGeneral: promedio,
      areasBajo,
      asignaturasBajo,
    }
  }

  const boletines = estudiantes.map(construirBoletin)

  // Config del admin: ¿se muestra el puesto en el boletín?
  const mostrarPuestoCfg = await db.prepare(
    "SELECT valor FROM config_institucion WHERE clave = 'mostrar_puesto'"
  ).get()
  const mostrarPuesto = !mostrarPuestoCfg || mostrarPuestoCfg.valor !== '0'

  // Puesto: SOLO entre estudiantes con el período completo.
  const conPuesto = mostrarPuesto
    ? boletines.filter(b => b.periodoCompleto && b.promedio !== null)
    : []
  conPuesto.sort((a, b) => b.promedio - a.promedio)

  let rango = 0
  let anterior = null
  for (let i = 0; i < conPuesto.length; i++) {
    if (anterior === null || conPuesto[i].promedio !== anterior) rango = i + 1
    anterior = conPuesto[i].promedio
    conPuesto[i].puesto = rango
    conPuesto[i].totalCurso = conPuesto.length
  }
  for (const b of boletines) {
    b.totalCurso = mostrarPuesto ? conPuesto.length : 0
    if (!mostrarPuesto || !b.periodoCompleto || b.promedio === null) {
      b.puesto = null
    }
  }

  // Promoción: solo en el boletín final con los 4 períodos completos.
  for (const b of boletines) {
    if (!esFinal || !b.periodoCompleto || b.promedio === null) {
      b.promovido = null
      b.textoPromocion = null
      continue
    }
    b.promovido = redondear1(b.promedio) >= TOPE_RECUPERACION
    if (b.promovido) {
      b.textoPromocion = Number(b.estudiante.grado) >= 11
        ? 'PROMOVIDO — CULMINA EL GRADO ONCE'
        : 'PROMOVIDO AL GRADO ' + (GRADOS[Number(b.estudiante.grado) + 1] || '')
    } else {
      b.textoPromocion = 'NO PROMOVIDO'
    }
  }

  return boletines
}

// Wrapper de compatibilidad: calcula el boletín de UN estudiante.
async function calcularBoletin(db, est, anio, periodoMax = 4) {
  const boletines = await calcularBoletinCurso(db, est.curso, anio, periodoMax)
  return boletines.find(b => b.estudiante.id === est.id) || null
}

module.exports = {
  PESOS_DEFECTO,
  GRADOS,
  TOPE_RECUPERACION,
  normalizarNombre,
  pesosDelAnio,
  redondear2,
  calcularNotaEfectiva: notaEfectivaConRecuperacion, // alias backward-compat
  notaEfectivaConRecuperacion,
  promedioPonderadoPeriodos,
  promedioPorIhs,
  notaFmt,
  calcularBoletinCurso,
  calcularBoletin,
}
