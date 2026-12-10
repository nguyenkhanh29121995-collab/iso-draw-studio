import { defineConfig, devices } from '@playwright/test';

const executablePath = process.env.ISODRAW_CHROMIUM;
const BASE = process.env.E2E_BASE_URL ?? 'http://localhost:5179';
export default defineConfig({
  testDir: 'e2e',
  // CI and dev containers render WebGL in software (SwiftShader): a 3D frame or a canvas screenshot
  // can take a second or more, so the flows that orbit the camera need more than the 30 s default.
  timeout: 90_000,
  expect: { timeout: 10_000 },
  // v1.33: on CI a test that fails is run once more; one that then passes is reported as "flaky" in the
  // summary (not hidden, not failing the run), so a busy runner does not turn the build red by chance
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [['github'], ['list'], ['html', { open: 'never' }]] : 'list',
  // E2E_BASE_URL: test a server that is already running (e.g. `vite preview` of a build, so edits
  // made while the suite runs cannot reload the pages under test); otherwise the dev server.
  webServer: process.env.E2E_BASE_URL ? undefined : { command: 'npm run dev -- --port 5179', port: 5179, reuseExistingServer: true },
  use: { baseURL: BASE,
    // the tests drive the sample project (architecture + scaling + flowchart pages): new visitors
    // start on an empty project since 1.20.6, so ask for the sample explicitly
    storageState: { cookies: [], origins: [{ origin: BASE, localStorage: [{ name: 'isodraw.sample', value: '1' }, { name: 'isodraw.e2e', value: '1' },
      // v1.28: below 1440 px the editor shows one side panel at a time; the older flows were written for
      // both panels, so they keep that layout (ui-v128.spec.ts covers the one-panel default)
      { name: 'isodraw.settings', value: JSON.stringify({ onePanel: false }) }] }] }, launchOptions: { executablePath, args: ['--enable-unsafe-swiftshader', '--use-angle=swiftshader'] } },
  projects: [
    { name: 'desktop', use: { ...devices['Desktop Chrome'] } },
    { name: 'tablet', use: { ...devices['iPad (gen 7)'], browserName: 'chromium' } },
    { name: 'phone', use: { ...devices['Pixel 7'] } }
  ]
});
