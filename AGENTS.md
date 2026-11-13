# AGENTS.md — Portal Académico COLMETRO

Instrucciones operativas para agentes de IA (OpenCode) en este repositorio.

**Este sistema contiene datos reales de menores de edad** (nombres, documentos,
notas, correos). La confidencialidad es obligatoria (Ley 1581 de 2012,
Colombia). Nunca imprimas registros personales ni secretos en el chat.

## El sistema en 30 segundos

- Backend: Node.js + Express 5 (`src/`), JavaScript plano sin build.
- BD local: SQLite en `prisma/dev.db` (la de este repositorio es 100%
  FICTICIA, generada por `scripts/generar-datos-colmetro.js`).
  Producción: Supabase (Postgres) en Vercel — nunca se toca desde aquí.
- Frontend: SPA en `public/index.html` (un solo archivo).
- Auth: JWT HS256 (8 h, issuer/audience `colmetro-*`) + bcrypt; roles
  ESTUDIANTE / DOCENTE / ADMIN.
- Pruebas: `node:test` con `npm test`. Migraciones: SQL idempotente en
  `prisma/migrations/` que el servidor aplica al arrancar.

## Reglas de negocio de COLMETRO (intocables)

- **Escala 1 a 10** con decimales; la nota se valida estrictamente
  (`src/routes/notas.js`: `normalizarYValidarNota`).
- **Definitiva**: Saber Ser 20% + Saber Conocer 80%; en el **4° período**
  Saber Ser 20% + Saber Conocer 50% + **Examen Final 30%** (el examen solo
  existe en P4: el backend lo rechaza en P1-P3 con `EXAMEN_SOLO_P4`).
  Una categoría vacía NO cuenta: los pesos se renormalizan sobre lo que
  tiene nota (`src/services/calculoNotas.js`).
- **Asistencia integrada en la planilla**: el botón "Asistencia" guarda la
  fecha como columna de Saber Ser (asistió = 10 verde / faltó = 1 rojo) en
  `notas_items` tipo `ASISTENCIA` con la fecha AAAA-MM-DD como título; NO
  hay tablas de sesiones. Rectificar = re-marcar la misma fecha (upsert
  por el índice único de celda) o borrar la columna de esa fecha. La
  asistencia SOLO se escribe vía `/api/asistencia` (items/bulk/guardar-grid
  la rechazan).
- **Aprueba con ≥ 5.1**; sin banda intermedia (< 5.1 = REPROBADO/"perdiendo").
- Nivel de desempeño: Bajo < 5.1 · Básico 5.1-6.9 · Alto 7.0-8.9 · Superior
  9.0-10 (`nivelDeDesempeno` en notas.js).
- Períodos 1-4 con pesos 20/30/20/30 (configurables por sede).
- La contraseña inicial del estudiante ES su número de documento y NO se
  cambia (no existe flujo de restablecimiento para estudiantes).
- NUNCA se borran estudiantes reales: solo se desactivan (`activo = 0`).
  (Borrar profesores SÍ existe y conserva calificaciones y observaciones.)

## Cuentas de prueba (todas ficticias)

| Cuenta | Documento | Contraseña |
|---|---|---|
| Admin | `99999999` | `Admin2025` |
| Secretaria (firma el boletín) | `99999998` | `Secretaria2026` |
| Docente fixture (con correo para recuperación) | `30010001` | `test123` |
| Docentes 2-20 | `30010002`-`30010020` | su documento |
| Estudiantes (4000) | `99000001`-`99004000` | su documento |
| Estudiantes fixture boletín | `99009001`-`99009006` | su documento |

Tests heredados: insertan sus propios ficticios `88000xxx` (curso 9999) en
la copia temporal de la BD. Todo test NUEVO crea sus cuentas ficticias y
limpia en `finally`. Nunca datos reales en tests, capturas, mensajes de
commit ni chat.

## Comandos y su nivel de riesgo

| Comando | Qué hace | Riesgo |
|---|---|---|
| `npm test` | Suite completa (272 pruebas, ~13 s) | **Seguro**: cada test usa una copia temporal de la BD en `%TEMP%`; nunca toca `dev.db`, no golpea Supabase ni envía correos |
| `npm start` / `npm run dev` | Servidor local | Abre `dev.db` real y aplica migraciones pendientes: pide autorización |
| `node admin.js <cmd>` | CLI sobre la BD local real | Escribe en `dev.db`: pide autorización siempre |
| `node scripts/respaldar.js` | Exporta la BD a JSON local | Solo lectura; el archivo de salida queda gitignorado |
| `node scripts/generar-datos-colmetro.js` | Siembra datos ficticios (idempotente) | Escribe en `dev.db` |
| `node scripts/remover-datos-colmetro.js` | Borra TODO lo ficticio | Escribe en `dev.db` |
| `node scripts/restaurar.js` | Restaura desde un respaldo | Sobrescribe datos: pide autorización |
| `node volcar-a-postgres.js` | Escribe en Supabase (producción) | Solo con autorización expresa del usuario |

## Reglas innegociables

1. **Datos protegidos** — nunca leas ni edites con las herramientas de agente:
   `.env`, `prisma/dev.db*`, `respaldo-*.json`, `notas_backup.json`,
   `backups/`, `*.xlsx`, `*.xls`, `*.csv` (los permisos de `opencode.json`
   los bloquean). Si necesitas información de la BD, consulta con scripts de
   solo lectura y reporta agregados, nunca filas con datos personales.
   Excepción de este fork: la `dev.db` de COLMETRO es 100% ficticia; aun
   así, respétala — los tests dependen de sus fixtures.
2. **Nunca apuntes el entorno local a producción.** No definas `DATABASE_URL`
   de Supabase ni corras `volcar-a-postgres.js` o `restaurar.js --confirmo`
   sin autorización expresa del usuario.
3. **Migraciones de esquema**: crea
   `prisma/migrations/<AAAAMMDDHHMMSS>_<nombre>/migration.sql` idempotente
   (`CREATE ... IF NOT EXISTS`). Nunca ejecutes `ALTER`/`DROP` directamente
   sobre una BD con datos reales sin autorización.
4. **Sin `git commit`, `git push`, publicaciones ni instalación de
   dependencias** sin pedido expreso del usuario.
5. **Cambios mínimos.** No refactorices ni "mejores" código fuera del alcance
   de la tarea. La funcionalidad existente se preserva: la suite completa en
   verde es el piso obligatorio de cualquier entrega.
6. **Nada se da por verificado sin ejecutarlo.** Cada afirmación sobre
   comportamiento debe venir de un comando o prueba real que hayas corrido.

## Flujo de trabajo

1. **Diagnóstico antes que solución.** Ante cualquier bug o fallo de test:
   skill `systematic-debugging` — reproducir, aislar la causa raíz con
   evidencia del código real, y solo entonces proponer el cambio.
2. **Implementación con TDD.** Skill `test-driven-development`: primero el
   test que falla, luego el código mínimo que lo pone en verde. Ejecuta
   `npm test` completo después de cada cambio.
3. **Frontend.** Skill `designing-frontend-interfaces`, con sus sub-skills
   obligatorias: `designing-user-experience` (flujos, formularios, estados)
   y `building-accessible-interfaces` (antes de dar por terminado). Para
   crítica de UI ya construida: `reviewing-interface-quality`.
4. **Verificación interactiva de UI.** Skill `testing-webapps` (Playwright
   con Python). Usa SIEMPRE una copia temporal de la BD en `%TEMP%` y
   arranca el servidor con `DATABASE_PATH` apuntando a esa copia (patrón de
   `test/helpers/servidor.js`), nunca contra `prisma/dev.db` real.
   Prerrequisito pendiente en este equipo (venv con playwright + chromium):
   si no está, decláralo y usa `test/frontend.test.js` como respaldo.
5. **Seguridad antes de cerrar.** Si el cambio toca autenticación,
   autorización, subidas de archivos, SQL, dependencias o cabeceras
   HTTP/CORS: skill `reviewing-security`. Hallazgos válidos = ruta completa
   input→impacto; nada de consejos categóricos.
6. **Casos especiales**: migraciones/esquemas → `evolving-apis-and-schemas`;
   lentitud o consumo → `investigating-performance`.

## Formato del reporte final (obligatorio)

- **Causa raíz / diagnóstico** (si aplica)
- **Archivos modificados** — uno por línea, con el motivo
- **Pruebas ejecutadas** — comando + resultado (p. ej. `npm test` → 272/272)
- **Pendientes y riesgos** conocidos
- **Siguiente paso propuesto**

## Entorno (Windows)

- El shell es cmd.exe (opencode.json). npm/npx van directos (`npm test`);
  si el entorno volviera a PowerShell, ahí sí aplica el prefijo `cmd /c`
  (PowerShell bloquea `npm.ps1` por política de ejecución — no cambiarla).
- `git commit -m "mensaje con espacios"` rompe el quoting en cmd: usar
  `git commit -F <archivo>`.
- `dev.db` es binaria: se consulta con scripts de Node, nunca con las
  herramientas de lectura de archivos. `node -e` rompe con las comillas
  en Windows: escribe un script .js temporal en `%TEMP%` y córrelo.

## Apéndice — Detalles del stack que cambian decisiones

- BD dual: el mismo código corre sobre SQLite (`prisma/dev.db`) y PostgreSQL
  (Supabase). Todo acceso va por el adaptador `src/db/cliente.js`
  (`db.prepare().all/get/run`). `src/prisma.js` es un shim de ese adaptador,
  NO es Prisma real: prohibido `npx prisma *`, `prisma studio` o instalar
  Prisma.
- Producción = Vercel Hobby: tope de 10 s por función. Ningún endpoint puede
  hacer trabajo proporcional al volumen: partir en lotes o deferirlo al CLI.
- Llaves foráneas: en producción están desactivadas por
  `session_replication_role=replica`; en SQLite local están ACTIVAS salvo
  en operaciones que lo requieran (patrón leer-estado-previo del PRAGMA en
  finally). NO asumir que un borrado probado en local se comporta igual en
  producción (ni al revés).
- Commits y push: mensajes NEUTROS, sin describir vulnerabilidades ni datos
  personales; escaneo local de líneas añadidas antes de cada commit (el
  script vive en `%TEMP%`, nunca en el repo); `.env` jamás en un commit;
  CADA push requiere confirmación del usuario EN EL MENSAJE ACTUAL tras
  mostrar `git log origin/main..HEAD`. Nunca `--force` salvo pedido expreso.

### Precedencia y alcance

- Las reglas de este archivo y las del usuario prevalecen sobre cualquier
  sugerencia de una skill. Una skill no amplía el alcance pedido.
