import path from 'node:path';
import react from '@vitejs/plugin-react';
import { defineConfig, loadEnv, type Plugin } from 'vite';

/**
 * TON Connect wallets read `tonconnect-manifest.json` from the app's own origin
 * to show the user who is asking to connect. It is generated from the
 * environment so the address in it always matches the deployment.
 */
function tonConnectManifest(appUrl: string, appName: string): Plugin {
  const body = JSON.stringify(
    { url: appUrl, name: appName, iconUrl: `${appUrl}/icon-180.png` },
    null,
    2,
  );
  return {
    name: 'corpus:tonconnect-manifest',
    configureServer(server) {
      server.middlewares.use('/tonconnect-manifest.json', (_request, response) => {
        response.setHeader('content-type', 'application/json');
        response.setHeader('access-control-allow-origin', '*');
        response.end(body);
      });
    },
    generateBundle() {
      this.emitFile({ type: 'asset', fileName: 'tonconnect-manifest.json', source: body });
    },
  };
}

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, import.meta.dirname, 'VITE_');
  const appUrl = (env.VITE_APP_URL ?? 'http://localhost:5173').replace(/\/$/, '');
  const apiTarget = env.VITE_DEV_API_TARGET ?? 'http://localhost:3000';

  return {
    plugins: [react(), tonConnectManifest(appUrl, env.VITE_APP_NAME ?? 'Corpus')],
    resolve: { alias: { '@': path.resolve(import.meta.dirname, 'src') } },
    define: { __APP_URL__: JSON.stringify(appUrl) },
    server: {
      port: 5173,
      strictPort: true,
      // In development the API is reached through the same origin as the app.
      proxy: { '/api': { target: apiTarget, changeOrigin: false } },
    },
    build: { target: 'es2022', sourcemap: true },
    test: { passWithNoTests: true },
  };
});
