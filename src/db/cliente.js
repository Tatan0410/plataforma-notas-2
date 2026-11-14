// =====================================================
// src/db/cliente.js
// Adaptador de base de datos con una ÚNICA API para los dos motores:
//
//   const db = crearCliente()          // DATABASE_URL → Postgres, si no → SQLite
//   await db.prepare('... ? ...').all(a, b)
//   await db.prepare('...').get(a)      // undefined si no hay fila
//   await db.prepare('...').run(a)      // { changes, lastInsertRowid }
//   await db.exec('multi-sentencia')
//   await db.transaction(fn)()          // fn puede ser async
//
// Diseño:
//  * Todo devuelve Promesa (así el código lleva `await` universal y corre en
//    ambos motores sin bifurcaciones: en SQLite se resuelve de inmediato).
//  * `?` se traduce a `$1, $2…` en Postgres (contador propio, ignorando los
//    `?` que aparezcan dentro de literales de texto).
//  * Postgres SIN prepared statements con nombre (Supavisor transaction mode
//    de Supabase no los soporta; ver supabase/schema.sql).
//  * Las fechas viajan como TEXT ISO-8601 en ambos motores.
// =====================================================

const fs = require('fs')
const path = require('node:path')
const { AsyncLocalStorage } = require('node:async_hooks')

// Guarda el cliente dedicado cuando estamos dentro de una transacción,
// para que todas las queries de la transacción usen la MISMA conexión.
const transaccion = new AsyncLocalStorage()

function convertirMarcadores(sql) {
  // Reemplaza solo los `?` FUERA de literales de texto ('...'), como promete
  // el encabezado del módulo: un `?` dentro de un literal no consume número
  // de parámetro (defensa contra desalineación de binds en Postgres).
  let n = 0
  let salida = ''
  let enLiteral = false
  for (let i = 0; i < sql.length; i++) {
    const ch = sql[i]
    if (ch === "'") {
      if (enLiteral && sql[i + 1] === "'") { salida += "''"; i++; continue } // '' escapado
      enLiteral = !enLiteral
      salida += ch
      continue
    }
    salida += ch === '?' && !enLiteral ? '$' + (++n) : ch
  }
  return salida
}

// Postgres guarda los identificadores SIN comillas en minúscula: `usuarioId`
// se convierte en `usuarioid`. El código (y las respuestas JSON) esperan las
// claves en camelCase tal como las devuelve SQLite, así que restauramos el
// camelCase de las columnas conocidas al leer filas.
const CLAVES_CAMEL = {
  usuarioid: 'usuarioId',
  materiaid: 'materiaId',
  materiid: 'materiaId',
  materianombre: 'materiaNombre',
  docenteid: 'docenteId',
  estudianteid: 'estudianteId',
  calificacionid: 'calificacionId',
  creadoen: 'creadoEn',
  actualizadoen: 'actualizadoEn',
  rutapdf: 'rutaPdf',
  bloqueadohasta: 'bloqueadoHasta',
  areaid: 'areaId',
}

function normalizarFila(fila) {
  if (!fila || typeof fila !== 'object') return fila
  let cambiada = false
  const salida = {}
  for (const clave of Object.keys(fila)) {
    const alternativa = CLAVES_CAMEL[clave.toLowerCase()]
    if (alternativa && alternativa !== clave) {
      salida[alternativa] = fila[clave]
      cambiada = true
    } else if (clave.includes('_')) {
      // Postgres devuelve columnas sin comillas en snake_case (ej. materianombre,
      // areaid). Convertir automáticamente a camelCase para que el resto del
      // código (escrito para SQLite) las encuentre sin cambios.
      const camel = clave.replace(/_([a-z])/g, (_, letra) => letra.toUpperCase())
      salida[camel] = fila[clave]
      cambiada = true
    } else {
      salida[clave] = fila[clave]
    }
  }
  return cambiada ? salida : fila
}

function normalizarFilas(filas) {
  if (!Array.isArray(filas)) return filas
  return filas.map(normalizarFila)
}

// ─────────────────────────────────────────────────────
// SQLITE — desarrollo local y suite de pruebas (sin cambios de comportamiento)
// ─────────────────────────────────────────────────────
class ClienteSQLite {
  constructor(ruta) {
    const Database = require('better-sqlite3')
    this.motor = 'sqlite'
    this.ruta = ruta
    this._db = new Database(ruta)
    try { this._db.pragma('journal_mode = WAL') } catch { /* BD readonly */ }
  }

  prepare(sql) {
    const sentencia = this._db.prepare(sql)
    return {
      all: (...p) => Promise.resolve(sentencia.all(...p)),
      get: (...p) => Promise.resolve(sentencia.get(...p)),
      run: (...p) => {
        const r = sentencia.run(...p)
        return Promise.resolve({ changes: r.changes, lastInsertRowid: r.lastInsertRowid })
      },
    }
  }

  exec(sql) {
    this._db.exec(sql)
    return Promise.resolve()
  }

  transaction(fn) {
    return async (...args) => {
      this._db.exec('BEGIN')
      try {
        const r = await transaccion.run({ cliente: this }, () => fn(...args))
        this._db.exec('COMMIT')
        return r
      } catch (e) {
        try { this._db.exec('ROLLBACK') } catch { /* ya revertida */ }
        throw e
      }
    }
  }

  close() { this._db.close() }
}

// ─────────────────────────────────────────────────────
// POSTGRES — Supabase en producción (Vercel) y tests con PGlite
// ─────────────────────────────────────────────────────
class ClientePostgres {
  // `pool` puede ser un pg.Pool (producción) o un objeto con .query() tipo
  // PGlite (tests): ambos entienden query({ text, values }).
  constructor(pool, opciones = {}) {
    this.motor = 'postgres'
    this.pool = pool
    this.opciones = opciones
    this._contextoListo = false
  }

  static desdeUrl(url) {
    const { Pool } = require('pg')
    const ca = fs.readFileSync(path.resolve(__dirname, '../../supabase/supabase-root-2021-ca.pem'), 'utf8')
    const pool = new Pool({
      connectionString: url,
      // Supavisor transaction mode (Supabase 6543) multiplexa de por sí: cada
      // conexión del app es un slot de los ~200 del pooler Free. Con 10 por
      // instancia serverless, ~20 instancias agotaban el pooler y caían
      // errores "too many clients". Con 2 por instancia el límite real son
      // las ~100 instancias. Las transacciones cortas apenas esperan.
      max: 2,
      // Supavisor transaction mode (Supabase 6543): sin prepared statements
      prepare: false,
      statement_timeout: 20000,
      idleTimeoutMillis: 30000,
      ssl: { ca, rejectUnauthorized: true },
    })
    return new ClientePostgres(pool, { esPoolPg: true })
  }

  // SQLite nace con las FKs deshabilitadas (PRAGMA foreign_keys=off); en
  // Postgres las recreamos con session_replication_role=replica para que las
  // operaciones de la app se comporten idénticas. Se ignora si no hay permiso.
  async _contexto(cliente) {
    if (cliente._colmetroContexto) return
    await cliente.query('SET session_replication_role = replica').catch(() => {})
    cliente._colmetroContexto = true
  }

  async _ejecutar(texto, valores) {
    const enTx = transaccion.getStore()?.cliente
    if (enTx) return enTx.query({ text: texto, values: valores })

    if (this.opciones.esPoolPg) {
      const cliente = await this.pool.connect()
      try {
        await this._contexto(cliente)
        return await cliente.query({ text: texto, values: valores })
      } finally {
        cliente.release()
      }
    }
    // PGlite u otro cliente simple
    await this._contexto(this.pool)
    return this.pool.query({ text: texto, values: valores })
  }

  prepare(sql) {
    const texto = convertirMarcadores(sql)
    return {
      all: async (...p) => normalizarFilas((await this._ejecutar(texto, p)).rows),
      get: async (...p) => normalizarFila((await this._ejecutar(texto, p)).rows[0]),
      run: async (...p) => {
        const r = await this._ejecutar(texto, p)
        return { changes: r.rowCount, lastInsertRowid: null }
      },
    }
  }

  exec(sql) {
    // Dentro de una transacción se usa SU cliente: ir al pool tomaría OTRA
    // conexión (riesgo de espera mutua con pools chicos) y además la
    // sentencia quedaría FUERA del BEGIN/COMMIT (sin rollback).
    const enTx = transaccion.getStore()?.cliente
    if (enTx) return enTx.query(sql)
    return this._ejecutar(sql, [])
  }

  async _conexionTransaccion() {
    if (this.opciones.esPoolPg) {
      const cliente = await this.pool.connect()
      await this._contexto(cliente)
      return { query: t => cliente.query(t), liberar: () => cliente.release() }
    }
    return { query: t => this.pool.query(t), liberar: () => {} }
  }

  transaction(fn) {
    return async (...args) => {
      const con = await this._conexionTransaccion()
      await con.query('BEGIN')
      try {
        const r = await transaccion.run({ cliente: con }, () => fn(...args))
        await con.query('COMMIT')
        return r
      } catch (e) {
        await con.query('ROLLBACK').catch(() => {})
        throw e
      } finally {
        con.liberar()
      }
    }
  }

  async close() {
    if (this.opciones.esPoolPg) await this.pool.end()
  }
}

// Elige motor: DATABASE_URL (Supabase/Vercel) → Postgres; si no → SQLite local.
// Se recortan espacios: `set DATABASE_URL= &&` de cmd deja " " y sería truthy.
function crearCliente() {
  const url = (process.env.DATABASE_URL || '').trim()
  if (url) return ClientePostgres.desdeUrl(url)
  const ruta = process.env.DATABASE_PATH || path.resolve(__dirname, '../../prisma/dev.db')
  return new ClienteSQLite(ruta)
}

module.exports = { crearCliente, ClienteSQLite, ClientePostgres, convertirMarcadores, normalizarFilas, normalizarFila }
