// =====================================================
// src/services/niveles.js
// Escala única de desempeño del boletín de COLMETRO.
//
//   Bajo     1.0 – 5.0
//   Básico   5.1 – 7.9
//   Alto     8.0 – 9.0
//   Superior 9.1 – 10.0
//
// El nivel SIEMPRE se calcula con la nota redondeada a 1 decimal.
// El redondeo usa Number.EPSILON para evitar el error binario de
// 8.95 → 8.9 (debe ser 9.0).
// =====================================================

const NIVELES_DESEMPENO = [
  { nombre: 'BAJO',     min: 1.0, max: 5.0 },
  { nombre: 'BÁSICO',   min: 5.1, max: 7.9 },
  { nombre: 'ALTO',     min: 8.0, max: 9.0 },
  { nombre: 'SUPERIOR', min: 9.1, max: 10.0 },
]

function redondear1(n) {
  if (n === null || n === undefined || n === '') return null
  const v = Number(n)
  if (!Number.isFinite(v)) return null
  return Math.round((v + Number.EPSILON) * 10) / 10
}

function nivelDeDesempeno(nota) {
  const v = redondear1(nota)
  if (v === null) return null
  if (v < 5.1) return 'BAJO'
  if (v < 8.0) return 'BÁSICO'
  if (v < 9.1) return 'ALTO'
  return 'SUPERIOR'
}

module.exports = { NIVELES_DESEMPENO, redondear1, nivelDeDesempeno }
