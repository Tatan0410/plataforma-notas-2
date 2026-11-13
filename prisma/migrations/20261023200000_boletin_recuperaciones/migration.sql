-- =====================================================
-- 20261023200000_boletin_recuperaciones
--
-- Tabla aditiva para las recuperaciones que se imprimen en el
-- boletín oficial (columnas R-I, R-II y R-III).
--
-- Es SOLO presentación: el boletín la lee, pero el cálculo de la
-- definitiva de cada período NO la tiene en cuenta.
-- =====================================================

CREATE TABLE IF NOT EXISTS "boletin_recuperaciones" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "estudianteId" TEXT NOT NULL,
    "materiaId" TEXT NOT NULL,
    "periodo" INTEGER NOT NULL CHECK (periodo BETWEEN 1 AND 3),
    "anio" INTEGER NOT NULL,
    "valor" REAL NOT NULL CHECK (valor >= 1 AND valor <= 10),
    "creadoEn" TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "boletin_recuperaciones_estudianteId_fkey"
        FOREIGN KEY ("estudianteId") REFERENCES "estudiantes" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "boletin_recuperaciones_materiaId_fkey"
        FOREIGN KEY ("materiaId") REFERENCES "materias" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE UNIQUE INDEX IF NOT EXISTS "boletin_recuperaciones_unicas"
    ON "boletin_recuperaciones" ("estudianteId", "materiaId", "periodo", "anio");
