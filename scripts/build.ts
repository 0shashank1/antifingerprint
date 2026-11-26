/**
 * Build script for Farble (supports MV3 default and --mv2 fallback).
 * Bundles TypeScript entry points with Bun.build (esbuild-compatible),
 * copies manifests, HTML, and icons, and optionally creates a signed-ready .zip.
 */
import { mkdirSync, copyFileSync, rmSync, existsSync } from 'node:fs';
import { join, resolve } from 'node:path';

const root = resolve(import.meta.dir, '..');
const args = new Set(process.argv.slice(2));
const isMv2 = args.has('--mv2');
const shouldPackage = args.has('--package');

const outDir = join(root, isMv2 ? 'dist-mv2' : 'dist');
rmSync(outDir, { recursive: true, force: true });

for (const sub of ['background', 'content', 'popup', 'options', 'icons']) {
  mkdirSync(join(outDir, sub), { recursive: true });
}

const entrypoints = [
  { in: 'src/background/index.ts', out: 'background' },
  { in: 'src/content/main-world.ts', out: 'content' },
  { in: 'src/content/bridge.ts', out: 'content' },
  { in: 'src/popup/popup.ts', out: 'popup' },
  { in: 'src/options/options.ts', out: 'options' },
];

for (const entry of entrypoints) {
  const result = await Bun.build({
    entrypoints: [join(root, entry.in)],
    outdir: join(outDir, entry.out),
    target: 'browser',
    format: entry.in.includes('background') && !isMv2 ? 'esm' : 'iife',
    minify: false,
    sourcemap: 'none',
  });

  if (!result.success) {
    console.error(`Build failed for ${entry.in}:`, result.logs);
    process.exit(1);
  }
}

// Copy manifest
copyFileSync(
  join(root, isMv2 ? 'manifest.v2.json' : 'manifest.json'),
  join(outDir, 'manifest.json')
);

// Copy HTML assets
copyFileSync(join(root, 'src/popup/popup.html'), join(outDir, 'popup/popup.html'));
copyFileSync(join(root, 'src/options/options.html'), join(outDir, 'options/options.html'));

// Copy PNG icons
for (const size of [16, 48, 96, 128]) {
  const srcIcon = join(root, `icons/icon-${size}.png`);
  if (existsSync(srcIcon)) {
    copyFileSync(srcIcon, join(outDir, `icons/icon-${size}.png`));
  }
}

console.log(`Built Farble (${isMv2 ? 'MV2' : 'MV3'}) into ${outDir}`);

if (shouldPackage) {
  const artifactsDir = join(root, 'web-ext-artifacts');
  mkdirSync(artifactsDir, { recursive: true });
  const zipName = isMv2 ? 'farble-1.0.0-mv2.zip' : 'farble-1.0.0-mv3.zip';
  const zipPath = join(artifactsDir, zipName);
  rmSync(zipPath, { force: true });

  const proc = Bun.spawnSync(['zip', '-r', '-q', zipPath, '.'], { cwd: outDir });
  if (proc.exitCode !== 0) {
    console.error('Failed to package zip archive');
    process.exit(proc.exitCode || 1);
  }
  console.log(`Packaged signed-ready archive: ${zipPath}`);
}
