# Portal Académico — Institución Educativa COLMETRO

Sistema de calificaciones y observaciones en tiempo real para un colegio
colombiano: estudiantes, docentes (con rol director de grupo) y
administración. Basado en el sistema del I.E. Técnica Sagrado Corazón,
adaptado a las reglas académicas de COLMETRO.

## Reglas académicas de COLMETRO

| Aspecto | Regla |
|---|---|
| Escala de notas | **1 a 10** (decimales permitidos) |
| Categorías | **Saber Ser 20% + Saber Conocer 80%** |
| 4° período | **+ Examen Final 30%**: Ser 20 / Conocer 50 / Examen 30 (la columna del examen solo aparece en la planilla del P4) |
| Asistencia | Botón **"Asistencia"** en la planilla: el docente elige una fecha, marca cada estudiante y la fecha queda como **columna dentro de Saber Ser** — asistió = **10** (verde), no asistió = **1** (rojo); cuenta en el promedio del 20% |
| Rectificar asistencia | Volver a marcar la MISMA fecha (upsert, sin duplicados) o eliminar la columna de esa fecha; sin límite de 30 días, solo se rechazan fechas futuras |
| Aprobación | **≥ 5.1 aprueba, < 5.1 pierde** (sin banda "en riesgo") |
| Nivel de desempeño | Bajo < 5.1 · Básico 5.1-6.9 · Alto 7.0-8.9 · Superior 9.0-10 |
| Categoría vacía | Los pesos se renormalizan sobre las categorías con notas (una categoría vacía no hunde la nota a mitad de período) |
| Períodos | P1-P4 con pesos 20/30/20/30 (configurables por sede desde el panel) |

## Stack

| Capa | Tecnología |
|---|---|
| Backend | Node.js + Express 5 |
| Base de datos | SQLite (`better-sqlite3`) — ver [GUIA_PRODUCCION.md](GUIA_PRODUCCION.md) para producción (Supabase/Postgres) |
| Autenticación | JWT (HS256, 8 h, issuer/audience `colmetro-*`) + bcrypt |
| Frontend | HTML/CSS/JS plano (`public/index.html`), sin build |
| Correo | nodemailer (Gmail SMTP) para recuperación de contraseña de docentes/admins |
| Zona horaria | Fijada a `America/Bogota` en todo el servidor |

## Ejecutar en local

```bash
npm install
cp .env.example .env      # llena JWT_SECRET y SMTP_*
npm start                 # http://localhost:3000
```

### Datos de prueba

La base de desarrollo (`prisma/dev.db`) es **100% ficticia** (Ley 1581 de
2012: jamás datos reales de menores) y se genera con:

```bash
node scripts/generar-datos-colmetro.js             # usuarios y estructura
node scripts/generar-datos-colmetro.js --con-notas # además notas de P1
node scripts/remover-datos-colmetro.js             # limpieza total
```

Crea: 1 admin (`99999999` / `Admin2025`), 1 secretaria (`99999998` /
`Secretaria2026`, firma el boletín), 20 docentes (`30010001` con
contraseña `test123` y correo; el resto contraseña = documento),
4000 estudiantes (documentos `99000001`-`99004000`, contraseña =
documento) en 66 cursos (`1A`-`11F`, grados 1° a 11°, ~60 por salón),
6 estudiantes del curso fixture `1104`, 10 materias, 550 asignaciones,
directores de grupo, áreas con I.H.S. y los 4 períodos del año.

## Estructura

```
src/
  index.js            Arranque, middlewares globales, CORS, TZ, rutas
  prisma.js           Acceso a SQLite + validador de identificadores `col()`
  services/
    calculoNotas.js   Fórmula de la definitiva (ser/conocer/examen/asistencia) y estado
    reporteCorte.js   Reporte de corte (compartido admin/docente)
    consolidado.js    Nota mínima para llegar a 5.1
  routes/
    auth.js           Login, perfil, recuperación de contraseña
    notas.js          Calificaciones, columnas, observaciones, boletín, reporte
    docente.js        Cursos y materias del docente
    asistencia.js     Botón "Asistencia": toma/rectifica por fecha, resúmenes
    rendimiento.js    Panel de rendimiento del director de grupo
    admin.js          Panel admin: usuarios, asignaciones, períodos, reportes
admin.js              CLI offline: importar Excel de matrícula por año
public/index.html     Toda la interfaz (una sola página)
prisma/migrations/    Esquema SQL idempotente (una migración inicial)
test/                 Pruebas de API, reglas de negocio y frontend (node:test)
scripts/              Generador de datos ficticios, respaldos, utilidades
```

## Comandos útiles

```bash
npm start                     # servidor
npm run dev                   # con --watch (reinicia al guardar)
npm test                      # suite completa (272 pruebas, ~13 s)
node admin.js migrar          # aplicar migraciones pendientes de la BD
node admin.js importar-excel RUTA.xlsx --anio 2026   # importar matrícula (offline)
node admin.js                 # lista todos los comandos del CLI
```

## Pruebas

`npm test` corre con el runner de `node:test` (sin dependencias extra). Cada
archivo arranca su propio servidor en un puerto libre con una **copia
temporal** de `prisma/dev.db`, así que nunca toca la base real.

| Archivo | Qué cubre |
| --- | --- |
| `test/calculoNotas.test.js` | Pesos 20/80 y 20/50/30, asistencia en saber ser, renormalización, umbral 5.1 |
| `test/asistencia.test.js` | Botón de asistencia: upsert por fecha, rectificación, permisos, /mia, resumen |
| `test/rangoNotas.test.js` | Rango 1-10 y examen solo en el 4° período |
| `test/auth.test.js` | login, JWT (iss/aud), rate limit por fallos, bloqueo por IP |
| `test/recuperacion.test.js` | flujo de código por correo, 5 intentos, anti-DoS `INVALID-` |
| `test/roles.test.js` | permisos por rol (ESTUDIANTE/DOCENTE/ADMIN) e IDOR |
| `test/seguridad.test.js` | XSS, validación estricta, períodos cerrados, CORS, M12/M13 |
| `test/boletin.test.js` | boletín por período: niveles, ranking, publicación |
| `test/frontend.test.js` | XSS del render, carreras del autoguardado, menús, marcado |
| `test/migracion.test.js` | BD nueva desde cero: 21 tablas, índices, idempotencia |

## Migraciones del esquema

Al arrancar, el servidor aplica solo las migraciones pendientes de
`prisma/migrations/` (registradas en `_prisma_migrations`, igual que el CLI
de Prisma). El proyecto nace con UNA migración inicial consolidada
(`20261021193000_inicial_colmetro`), 100% idempotente.

Para agregar una: crea
`prisma/migrations/<AAAAMMDDHHMMSS>_<nombre>/migration.sql`
y reinicia el servidor.

## Documentación

- [SECURITY.md](SECURITY.md) — auditoría de seguridad, controles y riesgos residuales.
- [GUIA_PRODUCCION.md](GUIA_PRODUCCION.md) — despliegue (Supabase/Vercel) y escala.
