// =====================================================
// test/e2e/helpers/arrancar-e2e.js — Servidor para los E2E de COLMETRO
//
// Regla innegociable (AGENTS.md): los E2E NUNCA corren contra
// prisma/dev.db real. Este script (que Playwright lanza como `webServer`):
//   1. Borra copias temporales viejas de corridas anteriores
//   2. Copia prisma/dev.db a una carpeta nueva en %TEMP% (backup online
//      de better-sqlite3, mismo patrón de test/helpers/servidor.js)
//   3. Arranca src/index.js contra ESA COPIA en el puerto 3457
//   4. Se queda vivo: al terminar, Playwright mata el árbol de procesos
//      (taskkill /T) y la copia queda para limpieza de la próxima corrida.
// =====================================================
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { spawn } = require('node:child_process')
const Database = require('better-sqlite3')
const bcrypt = require('bcryptjs')

const RAIZ = path.resolve(__dirname, '..', '..', '..')
const PUERTO = process.env.E2E_PORT || '3457'
const PREFIX = path.join(os.tmpdir(), 'colmetro-e2e-')

async function main() {
  // 1. Limpiar corridas anteriores (solo quedan carpetas: taskkill
  //    ya cerró los procesos)
  for (const vieja of fs.readdirSync(os.tmpdir()).filter(n => n.startsWith('colmetro-e2e-'))) {
    try { fs.rmSync(path.join(os.tmpdir(), vieja), { recursive: true, force: true }) } catch { /* en uso */ }
  }

  // 2. Copia fresca de la BD (100% ficticia) a %TEMP%. El await es
  //    OBLIGATORIO (igual que en test/helpers/servidor.js): cerrar la
  //    conexión antes de que termine rompe la copia.
  const dir = fs.mkdtempSync(PREFIX)
  const dbPath = path.join(dir, 'dev.db')
  const origen = new Database(path.join(RAIZ, 'prisma', 'dev.db'), { readonly: true })
  await origen.backup(dbPath)
  origen.close()

  // El docente 30010001 es el fixture de los E2E: su contraseña debe ser
  // test123. Se ajusta SOLO en la copia temporal, nunca en dev.db.
  const ajuste = new Database(dbPath)
  ajuste.prepare("UPDATE usuarios SET password = ? WHERE documento = '30010001'").run(bcrypt.hashSync('test123', 10))
  ajuste.close()
  console.log('[e2e] BD temporal:', dbPath)

  // 3. Servidor contra la copia (NUNCA contra la real)
  const proc = spawn(process.execPath, ['src/index.js'], {
    cwd: RAIZ,
    env: {
      ...process.env,
      DATABASE_URL: '',
      DATABASE_PATH: dbPath,
      PORT: PUERTO,
      SMTP_HOST: '',
      SMTP_USER: '',
      SMTP_PASS: '',
      TRUST_PROXY: '0',
      ALLOWED_ORIGINS: '',
    },
    stdio: ['ignore', 'inherit', 'inherit'],
    windowsHide: true,
  })
  console.log('[e2e] Servidor PID', proc.pid, 'en http://127.0.0.1:' + PUERTO)

  proc.on('exit', code => {
    console.log('[e2e] El servidor terminó con código', code)
    process.exit(code === null ? 1 : 0)
  })
}

main().catch(e => { console.error('[e2e] FALLO al arrancar:', e); process.exit(1) })

// 4. Mantener el wrapper vivo hasta que Playwright lo mate
setInterval(() => {}, 60_000)
