import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';

// base должен совпадать с именем репозитория на GitHub Pages
export default defineConfig({
  base: '/crypto-monitor/',
  plugins: [react()],
  test: {
    environment: 'jsdom',
    setupFiles: ['./src/test/setup.js'],
  },
});
