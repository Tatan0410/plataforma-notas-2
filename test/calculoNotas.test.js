// =====================================================
// test/calculoNotas.test.js
// Reglas de cálculo de notas de COLMETRO (escala 1 a 10):
//   * Saber Ser 20% + Saber Conocer 80% (períodos 1-3)
//   * Período 4: Saber Ser 20% + Saber Conocer 50% + Examen Final 30%
//   * La ASISTENCIA (asistió 10 / faltó 1) promedia dentro de Saber Ser
//   * Los pesos se renormalizan sobre las categorías que tienen notas
//   * Aprueba con definitiva >= 5.1 (sin banda intermedia)
// =====================================================
const { test } = require('node:test')
const assert = require('node:assert/strict')

const { calcularDefinitiva, calcularEstado, aprueba, NOTA_APROBATORIA } = require('../src/services/calculoNotas')

const item = (tipo, valor, descripcion) => ({ tipo, valor, ...(descripcion ? { descripcion } : {}) })

// ─── Definitiva por período ───

test('sin items la definitiva es null', () => {
  assert.equal(calcularDefinitiva([], 1), null)
  assert.equal(calcularDefinitiva(null, 1), null)
  assert.equal(calcularDefinitiva(undefined, 4), null)
})

test('P1: solo saber conocer renormaliza su promedio al 100%', () => {
  const items = [item('SABER_CONOCER', 8), item('SABER_CONOCER', 6)]
  assert.equal(calcularDefinitiva(items, 1), 7)
})

test('P1: saber ser 20% + saber conocer 80%', () => {
  const items = [item('SABER_SER', 10), item('SABER_CONOCER', 5)]
  assert.equal(calcularDefinitiva(items, 1), 6)
})

test('P2 y P3 usan los mismos pesos que P1', () => {
  const items = [item('SABER_SER', 10), item('SABER_CONOCER', 5)]
  assert.equal(calcularDefinitiva(items, 2), 6)
  assert.equal(calcularDefinitiva(items, 3), 6)
})

test('P4: saber ser 20% + saber conocer 50% + examen 30%', () => {
  const items = [item('SABER_SER', 10), item('SABER_CONOCER', 8), item('EXAMEN_FINAL', 6)]
  assert.equal(calcularDefinitiva(items, 4), 7.8)
})

test('P4 sin examen renormaliza 20/50 sobre ser y conocer', () => {
  const items = [item('SABER_SER', 10), item('SABER_CONOCER', 8)]
  // (0.2*10 + 0.5*8) / 0.7 = 6 / 0.7 = 8.57
  assert.equal(calcularDefinitiva(items, 4), 8.57)
})

test('P1 ignora items de examen final (solo existe en P4)', () => {
  const items = [item('SABER_SER', 10), item('SABER_CONOCER', 8), item('EXAMEN_FINAL', 6)]
  assert.equal(calcularDefinitiva(items, 1), 8.4)
})

test('la asistencia promedia dentro de saber ser (asistió 10 / faltó 1)', () => {
  const items = [
    item('SABER_SER', 10),
    item('ASISTENCIA', 10, '2026-10-20'),
    item('ASISTENCIA', 1, '2026-10-21'),
    item('SABER_CONOCER', 8),
  ]
  // ser = (10+10+1)/3 = 7 → 0.2*7 + 0.8*8 = 7.8
  assert.equal(calcularDefinitiva(items, 1), 7.8)
})

test('solo asistencia también forma el promedio de saber ser', () => {
  const items = [item('ASISTENCIA', 10, '2026-10-20'), item('ASISTENCIA', 10, '2026-10-21')]
  assert.equal(calcularDefinitiva(items, 1), 10)
})

test('las categorías del sistema anterior ya no cuentan', () => {
  const items = [
    item('ACTITUDINAL', 5), item('RESPONSABILIDAD', 5),
    item('ACTIVIDAD', 5), item('EVALUACION', 5),
  ]
  assert.equal(calcularDefinitiva(items, 1), null)
})

test('varias notas en una categoría se promedian', () => {
  const items = [
    item('SABER_CONOCER', 10, 'Taller 1'), item('SABER_CONOCER', 6, 'Taller 2'),
    item('SABER_CONOCER', 8, 'Taller 3'),
  ]
  assert.equal(calcularDefinitiva(items, 2), 8)
})

test('períodos fuera de 1-4 usan los pesos de P1-P3', () => {
  const items = [item('SABER_SER', 10), item('SABER_CONOCER', 5)]
  assert.equal(calcularDefinitiva(items, undefined), 6)
  assert.equal(calcularDefinitiva(items, 7), 6)
})

test('la definitiva se redondea a 2 decimales', () => {
  const items = [item('SABER_SER', 10), item('SABER_CONOCER', 8.555)]
  // 0.2*10 + 0.8*8.555 = 2 + 6.844 = 8.844 → 8.84
  assert.equal(calcularDefinitiva(items, 1), 8.84)
})

// ─── Estado / aprobación (escala 1-10, aprueba >= 5.1) ───

test('la nota aprobatoria es 5.1', () => {
  assert.equal(NOTA_APROBATORIA, 5.1)
})

test('aprueba exactamente con 5.1 aunque el flotante venga sucio', () => {
  assert.ok(aprueba(5.1))
  assert.ok(aprueba(5.099999999999999)) // 5.1 binario desde la BD
  assert.ok(!aprueba(5.09))
  assert.ok(!aprueba(5))
  assert.ok(aprueba(10))
  assert.ok(!aprueba(1))
})

test('calcularEstado: APROBADO / REPROBADO / SIN_NOTA sin banda intermedia', () => {
  assert.equal(calcularEstado(null), 'SIN_NOTA')
  assert.equal(calcularEstado(undefined), 'SIN_NOTA')
  assert.equal(calcularEstado(5.1), 'APROBADO')
  assert.equal(calcularEstado(5.09), 'REPROBADO')
  assert.equal(calcularEstado(10), 'APROBADO')
  assert.equal(calcularEstado(3), 'REPROBADO')
})
