import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  build: {
    // Increase warning limit slightly to reduce noise, but reliance on manualChunks is better
    chunkSizeWarningLimit: 1000,
    rollupOptions: {
      output: {
        manualChunks: {
          // Split huge libraries into their own chunks
          'xlsx': ['xlsx'],
          'leaflet': ['leaflet'],
          'html2canvas': ['html2canvas'],
          // Group React ecosystem into a vendor chunk
          'vendor': [
            'react', 
            'react-dom', 
            'lucide-react', 
            'react-window', 
            'react-virtualized-auto-sizer'
          ],
        },
      },
    },
  },
});