// =====================================================
// playwright.config.js — E2E de COLMETRO
//
// Los E2E NUNCA corren contra prisma/dev.db real: el webServer arranca
// test/e2e/helpers/arrancar-e2e.js, que copia la BD a %TEMP% y levanta
// el servidor contra ESA COPIA (patrón de test/helpers/servidor.js).
// Al terminar, Playwright mata el árbol de procesos del webServer.
//
//   npm run test:e2e            # headless, BD temporal
//   npm run test:e2e -- --headed # con navegador visible
// =====================================================
const { defineConfig } = require('@playwright/test')

module.exports = defineConfig({
  testDir: './test/e2e',
  testMatch: '**/*.spec.js', // la suite principal usa *.test.js con node:test
  timeout: 60_000,
  expect: { timeout: 10_000 },
  fullyParallel: false, // un solo servidor compartido por corrida
  workers: 1,
  retries: 0,
  reporter: [['list']],
  use: {
    baseURL: 'http://127.0.0.1:3457',
    headless: true,
    locale: 'es-CO',
    timezoneId: 'America/Bogota',
    screenshot: 'only-on-failure',
    trace: 'retain-on-failure',
  },
  projects: [
    { name: 'chromium', use: { browserName: 'chromium' } },
  ],
  webServer: {
    command: 'node test/e2e/helpers/arrancar-e2e.js',
    url: 'http://127.0.0.1:3457',
    reuseExistingServer: false,
    timeout: 90_000,
    stdout: 'pipe',
    stderr: 'pipe',
  },
  outputDir: 'C:/Users/sebas/AppData/Local/Temp/opencode/e2e-artifacts',
})
