// =====================================================
// src/services/firmas.js
// Guardado y lectura de las firmas del boletín.
//
// Las firmas son institucionales: se guardan como ARCHIVOS en
// uploads/firmas/ y en config_institucion queda la ruta relativa.
// La API siempre las devuelve como data URL listas para <img>, así el
// boletín no expone la ruta real del servidor.
//
// Compatibilidad: si una firma antigua quedó guardada como base64 en
// config_institucion, se sirve tal cual (data:) sin romper nada.
// =====================================================
const fs = require('fs').promises
const path = require('path')
const crypto = require('crypto')
const prisma = require('../prisma')

const db = prisma._db
const RAIZ = path.join(__dirname, '..', '..')
const DIRECTORIO = path.join(RAIZ, 'uploads', 'firmas')

async function leerConfig(clave) {
  const fila = await db.prepare('SELECT valor FROM config_institucion WHERE clave = ?').get(clave)
  return fila ? fila.valor : null
}

async function guardarConfig(clave, valor) {
  await db.prepare(
    'INSERT INTO config_institucion (clave, valor) VALUES (?, ?) ON CONFLICT (clave) DO UPDATE SET valor = excluded.valor'
  ).run(clave, valor)
}

async function borrarConfig(clave) {
  await db.prepare('DELETE FROM config_institucion WHERE clave = ?').run(clave)
}

function rutaSegura(valor) {
  const absoluta = path.resolve(RAIZ, String(valor))
  if (!absoluta.startsWith(RAIZ + path.sep)) return null
  return absoluta
}

function mimePorExtension(ruta) {
  const ext = path.extname(ruta).toLowerCase()
  if (ext === '.png') return 'image/png'
  if (ext === '.jpg' || ext === '.jpeg') return 'image/jpeg'
  return null
}

async function eliminarArchivoSiExiste(valor) {
  if (!valor || String(valor).startsWith('data:')) return
  const absoluta = rutaSegura(valor)
  if (!absoluta) return
  await fs.rm(absoluta, { force: true })
}

// Guarda la firma y devuelve la ruta relativa del archivo.
// dataUrl vacío = quitar la firma.
async function guardarFirma(clave, dataUrl) {
  if (dataUrl === '') {
    await eliminarFirma(clave)
    return null
  }

  const match = /^data:image\/(png|jpeg);base64,(.+)$/.exec(String(dataUrl || ''))
  if (!match) {
    throw new Error('FORMATO_INVALIDO')
  }

  const [, tipo, base64] = match
  const buffer = Buffer.from(base64, 'base64')
  if (!buffer.length) throw new Error('FORMATO_INVALIDO')
  if (buffer.length > 1024 * 1024) throw new Error('DEMASIADO_GRANDE')

  await fs.mkdir(DIRECTORIO, { recursive: true })

  const anterior = await leerConfig(clave)
  await eliminarArchivoSiExiste(anterior)

  const ext = tipo === 'png' ? 'png' : 'jpg'
  const seguro = String(clave).replace(/[^a-zA-Z0-9_-]/g, '_')
  const nombre = `${seguro}-${crypto.randomUUID()}.${ext}`
  const rutaAbsoluta = path.join(DIRECTORIO, nombre)
  await fs.writeFile(rutaAbsoluta, buffer)

  const relativa = path.relative(RAIZ, rutaAbsoluta).replace(/\\/g, '/')
  await guardarConfig(clave, relativa)
  return relativa
}

// Devuelve la firma como data URL lista para <img>.
async function leerFirma(clave) {
  const valor = await leerConfig(clave)
  if (!valor) return null
  if (String(valor).startsWith('data:')) return valor

  const absoluta = rutaSegura(valor)
  if (!absoluta) return null
  const mime = mimePorExtension(absoluta)
  if (!mime) return null

  try {
    const buffer = await fs.readFile(absoluta)
    return `data:${mime};base64,${buffer.toString('base64')}`
  } catch {
    return null
  }
}

// Quita la firma: borra el archivo y la fila de configuración.
async function eliminarFirma(clave) {
  const valor = await leerConfig(clave)
  await eliminarArchivoSiExiste(valor)
  await borrarConfig(clave)
}

module.exports = { guardarFirma, leerFirma, eliminarFirma, DIRECTORIO }
