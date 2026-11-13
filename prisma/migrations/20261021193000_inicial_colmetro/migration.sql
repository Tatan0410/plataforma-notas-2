-- =====================================================
-- Migración inicial de COLMETRO (20261021193000_inicial_colmetro)
--
-- Esquema completo del sistema académico, consolidado desde cero:
-- este proyecto es nuevo (sin datos previos ni despliegues), así que
-- las 13 migraciones incrementales del sistema anterior se fusionan
-- en esta única migración con el esquema FINAL.
--
-- TODO es idempotente (CREATE ... IF NOT EXISTS): re-ejecutarla sobre
-- una BD ya migrada no rompe nada ni toca los datos.
--
-- Cambios de modelo vs. el sistema anterior (Sagrado Corazón):
--  * NOTAS: los items son SABER_SER / ASISTENCIA / SABER_CONOCER /
--    EXAMEN_FINAL (escala 1-10). La asistencia vive AQUÍ: un item tipo
--    ASISTENCIA con la fecha AAAA-MM-DD como descripcion (asistió=10,
--    faltó=1) dentro de la calificación; NO hay tablas de sesiones.
--  * Sin consultas_estudiantes (retirada en el sistema anterior).
-- =====================================================

-- ─── Usuarios ───
-- correo opcional (los admins nacen sin correo), nombres estructurados
-- solo para estudiantes creados desde el panel, y evidencia de aceptación
-- de términos legales (Ley 1581 de 2012).
-- cargo: solo informativo para rol ADMIN → 'ADMIN' (por defecto) o
-- 'SECRETARIO' (secretario/a: mismos permisos, firma el boletín).
CREATE TABLE IF NOT EXISTS "usuarios" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "correo" TEXT,
    "password" TEXT NOT NULL,
    "rol" TEXT NOT NULL,
    "nombre" TEXT NOT NULL,
    "documento" TEXT NOT NULL,
    "activo" BOOLEAN NOT NULL DEFAULT 1,
    "creadoEn" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "primer_nombre" TEXT,
    "segundo_nombre" TEXT,
    "primer_apellido" TEXT,
    "segundo_apellido" TEXT,
    "terminos_aceptados_en" TEXT,
    "terminos_version" TEXT,
    "cargo" TEXT
);
CREATE UNIQUE INDEX IF NOT EXISTS "usuarios_documento_key" ON "usuarios"("documento");
CREATE UNIQUE INDEX IF NOT EXISTS "usuarios_correo_key" ON "usuarios"("correo");

-- ─── Estudiantes ───
CREATE TABLE IF NOT EXISTS "estudiantes" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "usuarioId" TEXT NOT NULL,
    "documento" TEXT NOT NULL,
    "codigo" TEXT NOT NULL,
    "sede" TEXT NOT NULL,
    "jornada" TEXT NOT NULL,
    "grado" INTEGER NOT NULL,
    "curso" TEXT NOT NULL,
    "mesa" INTEGER,
    CONSTRAINT "estudiantes_usuarioId_fkey" FOREIGN KEY ("usuarioId") REFERENCES "usuarios" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE UNIQUE INDEX IF NOT EXISTS "estudiantes_usuarioId_key" ON "estudiantes"("usuarioId");
CREATE UNIQUE INDEX IF NOT EXISTS "estudiantes_documento_key" ON "estudiantes"("documento");
CREATE UNIQUE INDEX IF NOT EXISTS "estudiantes_codigo_key" ON "estudiantes"("codigo");
CREATE INDEX IF NOT EXISTS "estudiantes_curso_idx" ON "estudiantes"("curso");
CREATE INDEX IF NOT EXISTS "estudiantes_sede_idx" ON "estudiantes"("sede");

-- ─── Docentes ───
CREATE TABLE IF NOT EXISTS "docentes" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "usuarioId" TEXT NOT NULL,
    CONSTRAINT "docentes_usuarioId_fkey" FOREIGN KEY ("usuarioId") REFERENCES "usuarios" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE UNIQUE INDEX IF NOT EXISTS "docentes_usuarioId_key" ON "docentes"("usuarioId");

-- ─── Materias ───
-- Únicas por nombre (nombre_norm); grado queda como dato informativo.
CREATE TABLE IF NOT EXISTS "materias" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "nombre" TEXT NOT NULL,
    "grado" INTEGER,
    "nombre_norm" TEXT
);
CREATE INDEX IF NOT EXISTS "materias_nombre_norm_idx" ON "materias"("nombre_norm");

-- ─── Asignaciones docente-materia-curso ───
-- docenteId OPCIONAL: el admin primero asigna la materia al curso y
-- luego elige el maestro. Una materia se asigna UNA vez por curso.
CREATE TABLE IF NOT EXISTS "docente_materias" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "docenteId" TEXT,
    "materiaId" TEXT NOT NULL,
    "curso" TEXT NOT NULL,
    CONSTRAINT "docente_materias_docenteId_fkey" FOREIGN KEY ("docenteId") REFERENCES "docentes" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "docente_materias_materiaId_fkey" FOREIGN KEY ("materiaId") REFERENCES "materias" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE UNIQUE INDEX IF NOT EXISTS "docente_materias_materiaId_curso_key" ON "docente_materias"("materiaId", "curso");
CREATE INDEX IF NOT EXISTS "docente_materias_curso_idx" ON "docente_materias"("curso");

-- ─── Calificaciones ───
-- Una fila por (estudiante, materia, período, año).
CREATE TABLE IF NOT EXISTS "calificaciones" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "estudianteId" TEXT NOT NULL,
    "materiaId" TEXT NOT NULL,
    "docenteId" TEXT NOT NULL,
    "periodo" INTEGER NOT NULL,
    "anio" INTEGER NOT NULL,
    "definitiva" REAL,
    "creadoEn" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "actualizadoEn" DATETIME NOT NULL,
    CONSTRAINT "calificaciones_estudianteId_fkey" FOREIGN KEY ("estudianteId") REFERENCES "estudiantes" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "calificaciones_materiaId_fkey" FOREIGN KEY ("materiaId") REFERENCES "materias" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "calificaciones_docenteId_fkey" FOREIGN KEY ("docenteId") REFERENCES "docentes" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE UNIQUE INDEX IF NOT EXISTS "calificaciones_estudianteId_materiaId_periodo_anio_key" ON "calificaciones"("estudianteId", "materiaId", "periodo", "anio");
CREATE INDEX IF NOT EXISTS "calificaciones_materiaId_idx" ON "calificaciones"("materiaId");

-- ─── Items de nota ───
-- tipo: SABER_SER | ASISTENCIA | SABER_CONOCER | EXAMEN_FINAL.
-- ASISTENCIA: descripcion = fecha AAAA-MM-DD, valor 10 (asistió) / 1 (faltó);
-- cuenta dentro del 20% de saber ser.
-- UNIQUE (calificacionId, tipo, descripcion): un item por celda — la
-- rectificación de una fecha es un UPDATE, jamás un duplicado.
CREATE TABLE IF NOT EXISTS "notas_items" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "calificacionId" TEXT NOT NULL,
    "tipo" TEXT NOT NULL,
    "valor" REAL NOT NULL,
    "descripcion" TEXT,
    "creadoEn" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "notas_items_calificacionId_fkey" FOREIGN KEY ("calificacionId") REFERENCES "calificaciones" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX IF NOT EXISTS "idx_nota_item_unique" ON "notas_items"("calificacionId", "tipo", "descripcion");

-- ─── Informes históricos (rutas de PDF generados) ───
CREATE TABLE IF NOT EXISTS "informes" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "estudianteId" TEXT NOT NULL,
    "periodo" INTEGER NOT NULL,
    "anio" INTEGER NOT NULL,
    "rutaPdf" TEXT NOT NULL,
    "generadoEn" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "disponible" BOOLEAN NOT NULL DEFAULT 0,
    CONSTRAINT "informes_estudianteId_fkey" FOREIGN KEY ("estudianteId") REFERENCES "estudiantes" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE UNIQUE INDEX IF NOT EXISTS "informes_estudianteId_periodo_anio_key" ON "informes"("estudianteId", "periodo", "anio");

-- ─── Observaciones de los docentes ───
CREATE TABLE IF NOT EXISTS "observaciones" (
    "id" TEXT PRIMARY KEY,
    "estudianteId" TEXT NOT NULL,
    "docenteId" TEXT,
    "materiaId" TEXT NOT NULL,
    "texto" TEXT NOT NULL,
    "tipo" TEXT NOT NULL DEFAULT 'GENERAL',
    "creadoEn" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "fecha" TEXT
);
CREATE INDEX IF NOT EXISTS "observaciones_estudianteId_idx" ON "observaciones"("estudianteId");
CREATE INDEX IF NOT EXISTS "observaciones_materiaId_idx" ON "observaciones"("materiaId");

-- ─── Configuración de períodos (por sede y año) ───
CREATE TABLE IF NOT EXISTS "periodos_config" (
    "id" TEXT PRIMARY KEY,
    "sede" TEXT NOT NULL,
    "periodo" INTEGER NOT NULL,
    "nombre" TEXT NOT NULL DEFAULT 'Período 1',
    "peso" REAL NOT NULL DEFAULT 0.25,
    "fecha_inicio" TEXT,
    "fecha_fin" TEXT,
    "abierto" INTEGER NOT NULL DEFAULT 1,
    "anio" INTEGER NOT NULL DEFAULT 2026,
    "fecha_corte" TEXT,
    "reapertura_manual" INTEGER DEFAULT 0,
    UNIQUE("sede", "periodo", "anio")
);

-- ─── Recuperación de contraseña (docentes/admins con correo) ───
CREATE TABLE IF NOT EXISTS "password_resets" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "usuarioId" TEXT NOT NULL,
    "codigo" TEXT NOT NULL,
    "expira" TEXT NOT NULL,
    "usado" INTEGER NOT NULL DEFAULT 0,
    "creadoEn" TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS "password_resets_usuarioId_idx" ON "password_resets"("usuarioId");

-- ─── Directores de grupo ───
CREATE TABLE IF NOT EXISTS "directores_grupo" (
    "id" TEXT PRIMARY KEY,
    "docenteId" TEXT NOT NULL,
    "curso" TEXT NOT NULL,
    "creadoEn" TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE("docenteId", "curso"),
    CONSTRAINT "directores_grupo_docenteId_fkey" FOREIGN KEY ("docenteId") REFERENCES "docentes" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE INDEX IF NOT EXISTS "directores_grupo_curso_idx" ON "directores_grupo"("curso");
-- Un solo director de grupo por curso (defensa en profundidad: la app
-- ya valida con 409, pero la BD también lo garantiza)
CREATE UNIQUE INDEX IF NOT EXISTS "directores_grupo_curso_unico" ON "directores_grupo"("curso");

-- ─── Columnas de la planilla ───
-- Títulos de las columnas por (curso, materia, período, año, tipo).
-- tipo: SABER_SER | ASISTENCIA (titulo = fecha) | SABER_CONOCER.
-- El Examen Final es una columna fija del 4° período: no lleva fila aquí.
CREATE TABLE IF NOT EXISTS "columnas" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "curso" TEXT NOT NULL,
    "materiaId" TEXT NOT NULL,
    "periodo" INTEGER NOT NULL,
    "anio" INTEGER NOT NULL,
    "tipo" TEXT NOT NULL,
    "titulo" TEXT NOT NULL,
    "creadoEn" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE UNIQUE INDEX IF NOT EXISTS "columnas_unicas" ON "columnas"("curso", "materiaId", "periodo", "anio", "tipo", "titulo");

-- ─── Rate limit de login por documento ───
CREATE TABLE IF NOT EXISTS "intentos_login" (
    "documento" TEXT PRIMARY KEY,
    "intentos" INTEGER NOT NULL DEFAULT 0,
    "bloqueadoHasta" TEXT
);

-- ─── Áreas (boletín: agrupan materias con I.H.S.) ───
CREATE TABLE IF NOT EXISTS "areas" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "nombre" TEXT NOT NULL,
    "creadoen" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS "area_materias" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "areaid" TEXT NOT NULL REFERENCES "areas"("id") ON DELETE CASCADE,
    "materiaid" TEXT NOT NULL REFERENCES "materias"("id"),
    "porcentaje" REAL NOT NULL,
    UNIQUE ("areaid", "materiaid")
);
CREATE TABLE IF NOT EXISTS "area_cursos" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "areaid" TEXT NOT NULL REFERENCES "areas"("id") ON DELETE CASCADE,
    "curso" TEXT NOT NULL,
    UNIQUE ("areaid", "curso")
);

-- ─── Auditoría de importaciones de matrícula ───
CREATE TABLE IF NOT EXISTS "importaciones_log" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "fecha" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "adminid" TEXT NOT NULL,
    "archivo_nombre" TEXT NOT NULL,
    "nuevos" INTEGER NOT NULL DEFAULT 0,
    "actualizados" INTEGER NOT NULL DEFAULT 0,
    "reactivados" INTEGER NOT NULL DEFAULT 0,
    "desactivados" INTEGER NOT NULL DEFAULT 0
);

-- ─── Boletines: publicación por período y firma virtual ───
CREATE TABLE IF NOT EXISTS "boletines_publicados" (
    "id" TEXT PRIMARY KEY,
    "anio" INTEGER NOT NULL,
    "periodo" INTEGER NOT NULL,
    "curso" TEXT NOT NULL DEFAULT '',
    "generadopor" TEXT,
    "generadoen" TEXT NOT NULL,
    CONSTRAINT "boletines_unicos" UNIQUE ("anio", "periodo", "curso")
);
CREATE TABLE IF NOT EXISTS "config_institucion" (
    "clave" TEXT PRIMARY KEY,
    "valor" TEXT
);
CREATE TABLE IF NOT EXISTS "boletines_impresiones_log" (
    "id" TEXT PRIMARY KEY,
    "usuarioId" TEXT NOT NULL,
    "curso" TEXT NOT NULL,
    "periodo" INTEGER NOT NULL,
    "anio" INTEGER NOT NULL,
    "cantidad" INTEGER NOT NULL DEFAULT 0,
    "fecha" TEXT NOT NULL
);
