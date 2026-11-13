const { test } = require('node:test')
const assert = require('node:assert/strict')
const { notaEfectivaConRecuperacion, promedioPorIhs } = require('../src/services/boletin')
const { redondear1, nivelDeDesempeno } = require('../src/services/niveles')

// ─────────────────────────────────────────────────────────
// REGLA ÚNICA DE RECUPERACIÓN:
//   * Solo existe si original < 5.1 (crudo de la BD).
//   * Recuperación >= 5.1 (redondeada a 1 dec) → efectiva = exactamente 5.1.
//   * Recuperación < 5.1 → efectiva = original SIN CAMBIOS (4.9 sobre 4.65 → 4.65).
//   * Sin recuperación → efectiva = original.
//   * Original >= 5.1 → recuperación ignorada.
// ─────────────────────────────────────────────────────────

test('original 4.65 + recuperación 10 → efectiva 5.1, Aprobado', () => {
  const e = notaEfectivaConRecuperacion(4.65, 10)
  assert.equal(e, 5.1, 'la recuperación que gana da exactamente 5.1')
  assert.ok(e >= 5.1, 'estado Aprobado')
})

test('original 4.65 + recuperación 5.1 → efectiva 5.1, Aprobado', () => {
  const e = notaEfectivaConRecuperacion(4.65, 5.1)
  assert.equal(e, 5.1)
  assert.ok(e >= 5.1, 'estado Aprobado')
})

test('original 4.65 + recuperación 4.9 → efectiva 4.65, Reprobado (NO sube)', () => {
  const e = notaEfectivaConRecuperacion(4.65, 4.9)
  assert.equal(e, 4.65, 'recuperación < 5.1 no gana: la nota original queda sin cambios')
  assert.ok(e < 5.1, 'estado Reprobado')
})

test('original 4.65 sin recuperación → efectiva 4.65, Reprobado', () => {
  const e = notaEfectivaConRecuperacion(4.65, null)
  assert.equal(e, 4.65)
  assert.ok(e < 5.1, 'estado Reprobado')
})

test('original >= 5.1 con recuperación en BD → se ignora, efectiva = original', () => {
  assert.equal(notaEfectivaConRecuperacion(5.1, 10), 5.1)
  assert.equal(notaEfectivaConRecuperacion(7, 9), 7)
  assert.equal(notaEfectivaConRecuperacion(8.5, 3), 8.5)
})

test('original 3.0 + recuperación 5.05 → efectiva 5.1 (>= 5.1 tras redondeo a 1 dec)', () => {
  const e = notaEfectivaConRecuperacion(3.0, 5.05)
  assert.equal(e, 5.1, '5.05 se redondea a 5.1 antes de comparar con la nota aprobatoria')
  assert.ok(e >= 5.1, 'estado Aprobado')
})

test('original 3.0 + recuperación 5.04 → efectiva 3.0 (5.04 redondea a 5.0, no gana)', () => {
  const e = notaEfectivaConRecuperacion(3.0, 5.04)
  assert.equal(e, 3.0, '5.04 redondea a 5.0 < 5.1: no gana, original sin cambios')
})

test('borrar la recuperación (null) → efectiva vuelve a la original', () => {
  const conRec = notaEfectivaConRecuperacion(4.65, 10)
  assert.equal(conRec, 5.1)
  const sinRec = notaEfectivaConRecuperacion(4.65, null)
  assert.equal(sinRec, 4.65, 'sin recuperación la efectiva es la original')
})

test('sin nota original → efectiva null (la recuperación no crea nota)', () => {
  assert.equal(notaEfectivaConRecuperacion(null, 10), null)
  assert.equal(notaEfectivaConRecuperacion(undefined, 5), null)
})

test('nivel del boletín usa la efectiva: 4.65+rec 10 → BÁSICO (5.1)', () => {
  const e = notaEfectivaConRecuperacion(4.65, 10)
  assert.equal(nivelDeDesempeno(e), 'BÁSICO')
})

test('nivel del boletín con recuperación que no gana: 4.65+rec 4.9 → BAJO', () => {
  const e = notaEfectivaConRecuperacion(4.65, 4.9)
  assert.equal(nivelDeDesempeno(e), 'BAJO')
})

test('promedioPorIhs: una materia sin nota no cuenta como 0', () => {
  const materias = [
    { ihs: 4, nota: 9 },
    { ihs: 1, nota: null },
  ]
  assert.equal(promedioPorIhs(materias), 9)
})

test('redondear1 y nivelDeDesempeno: null se mantiene null', () => {
  assert.equal(redondear1(null), null)
  assert.equal(nivelDeDesempeno(null), null)
})
