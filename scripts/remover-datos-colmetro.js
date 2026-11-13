// =====================================================
// scripts/remover-datos-colmetro.js
// Borra TODOS los datos ficticios generados por
// scripts/generar-datos-colmetro.js:
//   * Estudiantes con documento 9900xxxx (y sus calificaciones)
//   * Docentes 30010001..30010020 (y sus asignaciones/direcciones)
//   * Áreas, columnas y períodos creados por el generador
// El ADMIN de prueba (99999999) se conserva: es la cuenta de acceso.
//
//   node scripts/remover-datos-colmetro.js
// =====================================================
require('dotenv').config({ override: false })
const { crearCliente } = require('../src/db/cliente')

;(async () => {
  const db = crearCliente()
  console.log('Motor:', db.motor)

  const borrar = async (sql, ...args) => {
    const r = await db.prepare(sql).run(...args)
    return r.changes
  }

  // Estudiantes ficticios (9900*) — FK-seguro: primero calificaciones/items
  const idsEst = (await db.prepare("SELECT e.id FROM estudiantes e WHERE e.documento LIKE '9900%'").all()).map(r => r.id)
  let n = 0
  if (idsEst.length) {
    const marcas = idsEst.map(() => '?').join(',')
    // notas_items cae por ON DELETE CASCADE de calificaciones
    n += await borrar(`DELETE FROM calificaciones WHERE estudianteId IN (${marcas})`, ...idsEst)
    n += await borrar(`DELETE FROM estudiantes WHERE id IN (${marcas})`, ...idsEst)
    n += await borrar("DELETE FROM usuarios WHERE documento LIKE '9900%'", )
  }
  console.log('✓ Estudiantes 9900* eliminados:', idsEst.length, '(calificaciones borradas:', n > 0 ? 'sí' : 'no', ')')
  await borrar("DELETE FROM usuarios WHERE documento LIKE '9900%'")

  // Docentes ficticios (3001xxxx) — asignaciones y direcciones primero
  const idsUsuDoc = (await db.prepare("SELECT id FROM usuarios WHERE documento LIKE '30010%' AND rol = 'DOCENTE'").all()).map(r => r.id)
  if (idsUsuDoc.length) {
    const marcas = idsUsuDoc.map(() => '?').join(',')
    await db.prepare(`DELETE FROM directores_grupo WHERE docenteId IN (SELECT id FROM docentes WHERE usuarioId IN (${marcas}))`).run(...idsUsuDoc)
    await db.prepare(`DELETE FROM docente_materias WHERE docenteId IN (SELECT id FROM docentes WHERE usuarioId IN (${marcas}))`).run(...idsUsuDoc)
    await db.prepare(`DELETE FROM docentes WHERE usuarioId IN (${marcas})`).run(...idsUsuDoc)
    await db.prepare(`DELETE FROM usuarios WHERE id IN (${marcas})`).run(...idsUsuDoc)
  }
  console.log('✓ Docentes 30010001-20 eliminados:', idsUsuDoc.length)

  // Áreas, columnas y períodos del generador
  const nAreas = await borrar('DELETE FROM areas') // cascada a area_materias y area_cursos
  const nCols = await borrar('DELETE FROM columnas')
  const nPer = await borrar("DELETE FROM periodos_config WHERE sede = 'PRINCIPAL'")
  console.log('✓ Áreas eliminadas:', Number(nAreas), '· columnas:', Number(nCols), '· períodos PRINCIPAL:', Number(nPer))

  const conteo = await db.prepare('SELECT COUNT(*) c FROM usuarios').get()
  console.log('Usuarios restantes:', Number(conteo.c), '(el admin 99999999 se conserva)')
  await db.close()
  console.log('Limpieza lista.')
})().catch(e => { console.error('FALLO:', e); process.exit(1) })
