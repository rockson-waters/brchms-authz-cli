#!/usr/bin/env node
/**
 * Copies any `scenarios/*.yaml` files under src/modules/** to the matching
 * path under dist/modules/** so that BrchmsModule#scenariosDir resolves
 * correctly when run from the compiled output.
 */

const fs = require('fs');
const path = require('path');

const SRC_ROOT = path.resolve(__dirname, '..', 'src', 'modules');
const DIST_ROOT = path.resolve(__dirname, '..', 'dist', 'modules');

function copyYamlRecursive(src, dest) {
  if (!fs.existsSync(src)) return;
  const entries = fs.readdirSync(src, { withFileTypes: true });
  for (const entry of entries) {
    const s = path.join(src, entry.name);
    const d = path.join(dest, entry.name);
    if (entry.isDirectory()) {
      if (!fs.existsSync(d)) fs.mkdirSync(d, { recursive: true });
      copyYamlRecursive(s, d);
    } else if (entry.name.endsWith('.yaml') || entry.name.endsWith('.yml')) {
      if (!fs.existsSync(path.dirname(d))) fs.mkdirSync(path.dirname(d), { recursive: true });
      fs.copyFileSync(s, d);
    }
  }
}

copyYamlRecursive(SRC_ROOT, DIST_ROOT);
console.log('[copy-scenarios] copied yaml fixtures into dist/');

// Ensure the CLI entry point is executable.
const entry = path.resolve(__dirname, '..', 'dist', 'index.js');
if (fs.existsSync(entry)) {
  try { fs.chmodSync(entry, 0o755); } catch {}
}
