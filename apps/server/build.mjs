// Bundles the server for production into dist/. Everything is bundled except packages with native code, WebAssembly
// or browser binaries, which the image installs separately (see Dockerfile).
import { build } from 'esbuild';

export const EXTERNAL = ['@node-rs/argon2', 'playwright', 'playwright-core', 'pg-native', '@electric-sql/pglite'];

await build({
  entryPoints: { main: 'src/main.ts', seed: 'src/seed/run.ts', 'admin-invite': 'src/cli/adminInvite.ts' },
  outdir: 'dist',
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node22',
  sourcemap: true,
  external: EXTERNAL,
  banner: { js: "import { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url);" },
  logLevel: 'warning',
});
