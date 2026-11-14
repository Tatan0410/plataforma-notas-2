-- =====================================================
-- 20261113000000_cursos_extra
--
-- Secciones de curso creadas desde el panel de administración,
-- además de las vigentes fijas (1A..11F + 1104). Una sección
-- nueva debe aparecer en los dropdowns aunque aún no tenga
-- estudiantes matriculados, por eso vive en la BD.
--
-- Solo catálogo: no se referencia desde otras tablas (los
-- cursos siguen siendo texto en estudiantes/docente_materias/
-- directores_grupo). El índice único evita duplicados.
-- =====================================================

CREATE TABLE IF NOT EXISTS "cursos_extra" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "curso" TEXT NOT NULL,
    "creadoEn" TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE UNIQUE INDEX IF NOT EXISTS "cursos_extra_curso_key" ON "cursos_extra" ("curso");
