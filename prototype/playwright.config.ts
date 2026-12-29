import { fileURLToPath } from 'node:url';
import { defineConfig } from '@playwright/test';

/** 前カメラの代わりに流す映像。fixture が無ければ、顔の無い模様が流れる */
const camera = (fixture?: string) => ({
  launchOptions: {
    executablePath: process.env.CHROMIUM_PATH || undefined,
    args: [
      '--use-fake-ui-for-media-stream',
      '--use-fake-device-for-media-stream',
      ...(fixture ? [`--use-file-for-fake-video-capture=${fileURLToPath(new URL(`tests/fixtures/${fixture}`, import.meta.url))}`] : []),
    ],
  },
});

export default defineConfig({
  testDir: 'tests/e2e',
  timeout: 90_000,
  forbidOnly: !!process.env.CI,
  reporter: process.env.CI ? [['github'], ['list']] : 'list',
  webServer: {
    command: 'npm run build:e2e && npx vite preview --outDir dist-e2e --port 4173 --strictPort',
    url: 'http://localhost:4173',
    reuseExistingServer: false,
  },
  use: { baseURL: 'http://localhost:4173', viewport: { width: 390, height: 844 } },
  projects: [
    { name: 'no-face', grepInvert: /@neutral|@smile/, use: camera() },
    { name: 'neutral', grep: /@neutral/, use: camera('neutral.mjpeg') },
    { name: 'smile', grep: /@smile/, use: camera('smile.mjpeg') },
  ],
});
