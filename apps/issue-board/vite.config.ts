import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { fyExtensionHost } from '@gallery/extension-host/vite';

export default defineConfig({
  // Resolves react / @fastyoke/sdk inside uploaded extension bundles to this
  // app's own instances, as the FastYoke shell's import map does.
  plugins: [react(), fyExtensionHost()],
  envDir: '../../',
  server: { port: 5202 },
});
