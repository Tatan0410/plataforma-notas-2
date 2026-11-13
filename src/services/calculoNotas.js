// =====================================================
// src/services/calculoNotas.js
// Cálculo de la definitiva de COLMETRO a partir de los items
// de nota. Misma fuente de verdad para el guardado del docente
// (notas.js), el reporte de corte (reporteCorte.js), el panel de
// rendimiento y el visor de notas del admin (admin.js).
//
// Reglas del colegio (escala 1 a 10):
//   * Períodos 1-3: Saber Ser 20% + Saber Conocer 80%
//   * Período 4:    Saber Ser 20% + Saber Conocer 50% + Examen Final 30%
//     (el examen final SOLO existe en la planilla del 4° período)
//   * La ASISTENCIA cuenta como nota de Saber Ser:
//     asistió = 10, no asistió = 1 (items tipo ASISTENCIA con la fecha
//     como título, guardados desde el botón "Asistencia" de la planilla)
//   * Renormalización: los pesos se aplican SOLO sobre las categorías
//     que tienen notas (una categoría vacía no hunde la nota a mitad
//     de período; Σ(nota×peso)/Σ(pesos con nota))
//   * Aprueba con definitiva >= 5.1, sin banda intermedia
// =====================================================

// Nota mínima para aprobar la materia (escala 1-10 de COLMETRO)
const NOTA_APROBATORIA = 5.1

// Pesos por categoría según el período. El examen final (30%) solo
// entra en el 4° período; en P1-P3 un item EXAMEN_FINAL se ignora.
const PESOS_BASE = { SABER_SER: 0.20, SABER_CONOCER: 0.80 }
const PESOS_P4 = { SABER_SER: 0.20, SABER_CONOCER: 0.50, EXAMEN_FINAL: 0.30 }

function pesosDelPeriodo(periodo) {
  return Number(periodo) === 4 ? PESOS_P4 : PESOS_BASE
}

function promedio(valores) {
  const v = (valores || []).filter(x => x !== null && x !== undefined && !Number.isNaN(Number(x)))
  if (v.length === 0) return null
  return v.reduce((a, b) => a + Number(b), 0) / v.length
}

// items: [{ tipo: 'SABER_SER'|'ASISTENCIA'|'SABER_CONOCER'|'EXAMEN_FINAL', valor }]
// La asistencia promedia JUNTO con las notas normales de Saber Ser.
function calcularDefinitiva(items, periodo) {
  if (!items || items.length === 0) return null

  const pesos = pesosDelPeriodo(periodo)
  const porCategoria = {}
  for (const item of items) {
    if (item === null || item === undefined) continue
    // La asistencia es una nota más de Saber Ser
    const categoria = item.tipo === 'ASISTENCIA' ? 'SABER_SER' : item.tipo
    if (pesos[categoria] === undefined) continue // tipos que ya no existen
    if (item.valor === null || item.valor === undefined) continue
    if (!porCategoria[categoria]) porCategoria[categoria] = []
    porCategoria[categoria].push(item.valor)
  }

  let sumaPonderada = 0
  let sumaPesos = 0
  for (const [categoria, peso] of Object.entries(pesos)) {
    const prom = promedio(porCategoria[categoria])
    if (prom === null) continue
    sumaPonderada += prom * peso
    sumaPesos += peso
  }
  if (sumaPesos === 0) return null
  return parseFloat((sumaPonderada / sumaPesos).toFixed(2))
}

// Redondeo a 2 decimales antes de comparar: el 5.1 guardado en la BD
// llega como 5.099999… (flotante binario) y tendría que aprobar.
function redondear(v) {
  return Math.round(Number(v) * 100) / 100
}

function aprueba(definitiva) {
  if (definitiva === null || definitiva === undefined) return false
  return redondear(definitiva) >= NOTA_APROBATORIA
}

// Estado de una materia: SIN_NOTA / APROBADO / REPROBADO.
// COLMETRO no maneja banda "en riesgo": con menos de 5.1 se pierde.
function calcularEstado(definitiva) {
  if (definitiva === null || definitiva === undefined) return 'SIN_NOTA'
  return aprueba(definitiva) ? 'APROBADO' : 'REPROBADO'
}

module.exports = { calcularDefinitiva, calcularEstado, aprueba, redondear, NOTA_APROBATORIA, pesosDelPeriodo }
