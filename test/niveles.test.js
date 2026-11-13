const { test } = require('node:test')
const assert = require('node:assert/strict')
const { redondear1, nivelDeDesempeno, NIVELES_DESEMPENO } = require('../src/services/niveles')

test('redondear1 corrige la coma flotante: 8.95 → 9.0 y 9.05 → 9.1', () => {
  assert.equal(redondear1(8.95), 9.0)
  assert.equal(redondear1(9.05), 9.1)
  assert.equal(redondear1(5.05), 5.1)
  assert.equal(redondear1(5.0), 5.0)
  assert.equal(redondear1(7.95), 8.0)
})

test('redondear1 trata el SIN NOTA como null, nunca como 0', () => {
  assert.equal(redondear1(null), null)
  assert.equal(redondear1(undefined), null)
  assert.equal(redondear1(''), null)
  assert.equal(redondear1('abc'), null)
})

test('nivelDeDesempeno usa la nota ya redondeada a 1 decimal', () => {
  assert.equal(nivelDeDesempeno(8.95), 'ALTO', '8.95 → 9.0 → Alto')
  assert.equal(nivelDeDesempeno(9.1), 'SUPERIOR', '9.1 → Superior')
  assert.equal(nivelDeDesempeno(5.05), 'BÁSICO', '5.05 → 5.1 → Básico')
  assert.equal(nivelDeDesempeno(5.0), 'BAJO', '5.0 → Bajo')
  assert.equal(nivelDeDesempeno(7.95), 'ALTO', '7.95 → 8.0 → Alto')
})

test('nivelDeDesempeno sin nota devuelve null, nunca Bajo', () => {
  assert.equal(nivelDeDesempeno(null), null)
  assert.equal(nivelDeDesempeno(undefined), null)
  assert.equal(nivelDeDesempeno(''), null)
})

test('NIVELES_DESEMPENO es la escala única del boletín', () => {
  assert.deepEqual(
    NIVELES_DESEMPENO.map(n => n.nombre),
    ['BAJO', 'BÁSICO', 'ALTO', 'SUPERIOR']
  )
})
