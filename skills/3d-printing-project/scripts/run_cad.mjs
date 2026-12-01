#!/usr/bin/env node
/**
 * Zero-Install Portable CAD Runner (`run_cad.mjs`)
 *
 * Executes any portable parametric CAD script (`<project-root>/model.mjs`) with the
 * plugin's built-in `manifold-3d` WASM kernel and FDM helpers (`fdm_cad.mjs`) injected
 * automatically — so project scripts stay 100% clean, portable, and free of hardcoded
 * plugin paths or `node_modules`.
 *
 * Supported model script shapes:
 *   1. `export default async function build(cad) { cad.exportStl(part, '01_part.stl'); }`
 *   2. `export default function build(cad) { return { '01_part.stl': partA, '02_part.stl': partB }; }`
 *
 * Usage:
 *   node <skill-dir>/scripts/run_cad.mjs <project-root>/model.mjs [--out <dir>] [--material PLA]
 */
import { existsSync, mkdirSync } from 'node:fs';
import { basename, dirname, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { initCad } from '../lib/fdm_cad.mjs';

function parseArgs(argv) {
  const opts = { script: '', outDir: '', material: 'PLA' };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if ((a === '--out' || a === '-o') && argv[i + 1]) opts.outDir = argv[++i];
    else if ((a === '--material' || a === '-m') && argv[i + 1]) opts.material = argv[++i];
    else if (!a.startsWith('-') && !opts.script) opts.script = a;
  }
  return opts;
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (!opts.script) {
    console.error('Usage: node run_cad.mjs <path/to/model.mjs> [--out <3d-output/stl>] [--material PLA]');
    process.exit(1);
  }

  const scriptPath = resolve(opts.script);
  if (!existsSync(scriptPath)) {
    console.error(`CAD script not found: ${scriptPath}`);
    process.exit(1);
  }

  // Default output directory: `<project-root>/3d-output/stl`
  // If script is inside `<project-root>/cad/model.mjs`, resolve parent as `<project-root>`
  const scriptDir = dirname(scriptPath);
  const projectRoot = basename(scriptDir).toLowerCase() === 'cad' ? dirname(scriptDir) : scriptDir;
  const outDir = opts.outDir ? resolve(opts.outDir) : resolve(projectRoot, '3d-output', 'stl');
  mkdirSync(outDir, { recursive: true });

  const t0 = performance.now();
  const cad = await initCad({ outDir, material: opts.material });
  const mod = await import(`${pathToFileURL(scriptPath).href}?t=${Date.now()}`);
  const buildFn = mod.default || mod.build;

  if (typeof buildFn !== 'function') {
    console.error(`CAD script ${scriptPath} must export a default function \`export default function build(cad) { ... }\``);
    process.exit(1);
  }

  const returned = await buildFn(cad);

  // If the script returned `{ '01_part.stl': manifold, ... }`, export each returned Manifold
  if (returned && typeof returned === 'object' && !Array.isArray(returned)) {
    for (const [name, value] of Object.entries(returned)) {
      if (value && typeof value.getMesh === 'function') {
        const fileName = name.toLowerCase().endsWith('.stl') ? name : `${name}.stl`;
        cad.exportStl(value, fileName);
      }
    }
  }

  const elapsedMs = (performance.now() - t0).toFixed(0);
  console.log(`=== Antigravity FDM CAD (manifold-3d): ${cad.exported.length} STL(s) built in ${elapsedMs} ms ===`);
  console.log(`  Source:   ${scriptPath}`);
  console.log(`  Output:   ${outDir}`);
  console.log(`  Material: ${cad.clearances.material} (press ${cad.clearances.press} | snug ${cad.clearances.snug} | slide ${cad.clearances.slide} | PiP ${cad.clearances.pip} mm/side)`);
  for (const item of cad.exported) {
    const [sx, sy, sz] = item.size;
    console.log(`  - ${basename(item.path)}: ${sx.toFixed(2)} × ${sy.toFixed(2)} × ${sz.toFixed(2)} mm | ${item.volumeCm3.toFixed(2)} cm³ | ${item.numTri} tris | watertight`);
  }
}

main().catch((err) => {
  console.error(`CAD build failed: ${err?.stack || err}`);
  process.exit(1);
});
