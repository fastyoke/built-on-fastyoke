import { build } from 'esbuild';

// three is bundled IN (the host does not ship it); react + the SDK stay
// external so the block renders against the host's shared instances —
// a second React copy would break hooks.
await build({
  entryPoints: ['src/index.tsx'],
  bundle: true,
  format: 'esm',
  outfile: 'dist/bundle.mjs',
  jsx: 'automatic',
  minify: true,
  external: ['react', 'react-dom', 'react/jsx-runtime', 'react-dom/client', '@fastyoke/sdk'],
  logLevel: 'info',
});
console.log('built dist/bundle.mjs');
