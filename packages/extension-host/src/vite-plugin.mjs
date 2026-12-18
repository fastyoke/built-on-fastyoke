// Vite plugin: serve the FastYoke shell's shared-module contract to a gallery app.
//
// An extension bundle is built with react, react-dom and @fastyoke/sdk left as
// bare imports. Inside FastYoke an import map resolves them to the shell's own
// instances (frontend/index.html → /shared/*.mjs). A gallery app is a separate
// Vite app with no such map, so the SDK's blob-import of the bundle fails with
// `Failed to resolve module specifier "react"`.
//
// This plugin injects the same kind of import map, pointing each specifier at a
// tiny shim under /fy-shared/ that re-exports the *app's own* instance (which
// `exposeSharedModules()` from ../runtime.ts parks on globalThis at startup).
// Sharing the instance is the point: a second React copy breaks hooks, and a
// second SDK copy would not see the app's <FastYokeProvider> context.
//
// It also proxies /api (HTTP + WebSocket) to the backend. The published SDK
// 0.3.0 wraps every extension in a scoped provider that drops `baseUrl` and
// opens its own realtime socket with no token, so extension calls go to the
// page's own origin — fine inside FastYoke (same origin, session cookie),
// broken in a cross-origin gallery app. The proxy restores that same-origin
// shape and attaches the dev session as the `fy_session` cookie the backend
// already accepts on the WebSocket handshake. Dev-server only.
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { loadEnv } from 'vite';

export const SHARED = {
  react: 'react.js',
  'react/jsx-runtime': 'react-jsx-runtime.js',
  'react-dom': 'react-dom.js',
  'react-dom/client': 'react-dom-client.js',
  '@fastyoke/sdk': 'fastyoke-sdk.js',
};
const BASE = '/fy-shared/';
const IDENT = /^[A-Za-z_$][\w$]*$/;

/** Export names of the published SDK, read from its ESM build's single
 *  trailing `export { … }` (the SDK imports CSS, so it can't load in Node). */
function sdkExportNames(require) {
  const cjs = require.resolve('@fastyoke/sdk');
  const src = readFileSync(join(dirname(cjs), 'index.js'), 'utf8');
  const stmt = src.slice(src.lastIndexOf('export {'));
  const body = stmt.slice('export {'.length, stmt.indexOf('}'));
  return body.split(',').map((s) => s.trim().split(/\s+as\s+/).pop()).filter(Boolean);
}

async function exportNames(require, spec) {
  if (spec === '@fastyoke/sdk') return sdkExportNames(require);
  return Object.keys(await import(require.resolve(spec)));
}

function shim(spec, names) {
  const named = [...new Set(names)].filter((n) => n !== 'default' && IDENT.test(n));
  return [
    `const m = globalThis.__FY_SHARED__?.[${JSON.stringify(spec)}];`,
    `if (!m) throw new Error(${JSON.stringify(`[extension-host] "${spec}" not exposed — call exposeSharedModules() before rendering`)});`,
    'export default m.default ?? m;',
    named.length ? `export const { ${named.join(', ')} } = m;` : '',
    '',
  ].join('\n');
}

export function fyExtensionHost() {
  let root = process.cwd();
  let shims = null;
  const load = async () => {
    if (shims) return shims;
    const require = createRequire(join(root, 'package.json'));
    shims = {};
    for (const [spec, file] of Object.entries(SHARED)) shims[file] = shim(spec, await exportNames(require, spec));
    return shims;
  };
  return {
    name: 'fy-extension-host',
    config(cfg, { mode }) {
      const envDir = resolve(cfg.root ?? process.cwd(), cfg.envDir ?? '.');
      const env = loadEnv(mode, envDir, 'VITE_FASTYOKE_');
      const target = env.VITE_FASTYOKE_API_URL;
      if (!target) return;
      const headers = env.VITE_FASTYOKE_TOKEN ? { cookie: `fy_session=${env.VITE_FASTYOKE_TOKEN}` } : undefined;
      return { server: { proxy: { '/api': { target, changeOrigin: true, ws: true, headers } } } };
    },
    configResolved(cfg) { root = cfg.root; },
    transformIndexHtml() {
      const imports = Object.fromEntries(Object.entries(SHARED).map(([s, f]) => [s, BASE + f]));
      // Must precede every module script, so prepend to <head>.
      return [{ tag: 'script', attrs: { type: 'importmap' }, children: JSON.stringify({ imports }, null, 2), injectTo: 'head-prepend' }];
    },
    configureServer(server) {
      server.middlewares.use(async (req, res, next) => {
        const file = req.url?.startsWith(BASE) ? req.url.slice(BASE.length).split('?')[0] : null;
        const all = file ? await load() : null;
        if (!file || !all[file]) return next();
        res.setHeader('content-type', 'text/javascript');
        res.end(all[file]);
      });
    },
    async generateBundle() {
      for (const [file, source] of Object.entries(await load())) {
        this.emitFile({ type: 'asset', fileName: `fy-shared/${file}`, source });
      }
    },
  };
}
