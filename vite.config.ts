import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  worker: { format: 'es' },
  // A planilha (exceljs) é carregada só quando o usuário pede o Excel.
  build: { chunkSizeWarningLimit: 1000 },
});
