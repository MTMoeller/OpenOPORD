// Bundles the server for production. Workspace packages are TypeScript source, so they are bundled in;
// npm dependencies stay external and are installed in the image.
import { readFileSync } from 'node:fs';
import { build } from 'esbuild';

const pkg = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8'));
const external = Object.keys(pkg.dependencies).filter((d) => !d.startsWith('@openopord/'));

await build({
  entryPoints: { main: 'src/main.ts', seed: 'src/seed/run.ts', 'admin-invite': 'src/cli/adminInvite.ts' },
  outdir: 'dist',
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node22',
  sourcemap: true,
  external: [...external, '@electric-sql/pglite', 'pg', 'drizzle-orm', 'yjs', 'zod', 'yaml', 'mgrs', '@tiptap/*'],
  banner: { js: "import { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url);" },
});
