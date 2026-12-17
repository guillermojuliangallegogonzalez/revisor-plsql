import { defineConfig } from 'vitest/config';

export default defineConfig({
  // En GitHub Pages la web cuelga del nombre del repositorio
  base: './',
  build: { outDir: 'sitio', target: 'es2022' },
  test: { include: ['pruebas/**/*.test.ts'] },
});
