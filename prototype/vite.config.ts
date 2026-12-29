import { defineConfig } from 'vitest/config';

export default defineConfig({
  // どの場所に置いても動くように、相対のアドレスで書き出す
  base: './',
  test: { include: ['tests/unit/**/*.test.ts'] },
});
