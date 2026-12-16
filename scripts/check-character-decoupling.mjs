import fs from 'fs';
import path from 'path';

const REPO_ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const SRC_ROOT = path.join(REPO_ROOT, 'src');
const CHARS_DIR = path.join(SRC_ROOT, 'characters');
const LEGACY_CHARACTER_IDS = ['nekomimi', 'langcore', 'dafeiyu'];
const requirePacks = process.argv.includes('--require-packs');

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

const packDirs = fs.existsSync(CHARS_DIR)
  ? fs
      .readdirSync(CHARS_DIR, { withFileTypes: true })
      .filter((d) => d.isDirectory())
      .map((d) => d.name)
  : [];

if (packDirs.length === 0 && requirePacks) {
  console.error('FAIL: No character packs found in src/characters/ (--require-packs specified)');
  process.exit(1);
}

const forbiddenIds = Array.from(new Set([...LEGACY_CHARACTER_IDS, ...packDirs]));
const forbiddenRegex = new RegExp(
  `['"\`](${forbiddenIds.map(escapeRegExp).join('|')})['"\`]`,
  'g'
);
const violations = [];

function walk(dir) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    // Skip only installed character pack subdirectories (src/characters/<packId>/),
    // while still checking src/characters/registry.ts, parseRig.ts, types.ts, etc.
    if (entry.isDirectory() && path.dirname(full) === CHARS_DIR) continue;
    if (entry.isDirectory()) {
      walk(full);
    } else if (/\.(ts|tsx|js|mjs)$/.test(entry.name)) {
      const lines = fs.readFileSync(full, 'utf-8').split('\n');
      lines.forEach((line, idx) => {
        const matches = [...line.matchAll(forbiddenRegex)];
        if (matches.length > 0) {
          violations.push(`${path.relative(REPO_ROOT, full)}:${idx + 1}: ${line.trim()}`);
        }
      });
    }
  }
}

walk(SRC_ROOT);

// Also verify every installed pack.json resolves to a valid rig.json and all part PNGs exist under public/
for (const id of packDirs) {
  const packJsonPath = path.join(CHARS_DIR, id, 'pack.json');
  if (!fs.existsSync(packJsonPath)) {
    violations.push(`Missing ${path.relative(REPO_ROOT, packJsonPath)}`);
    continue;
  }
  const pack = JSON.parse(fs.readFileSync(packJsonPath, 'utf-8'));
  if (typeof pack.license !== 'string' || pack.license.trim().length === 0) {
    violations.push(`${path.relative(REPO_ROOT, packJsonPath)} must declare a non-empty license field`);
  }
  const assetBaseRel = String(pack.assetBase || `./characters/${id}`)
    .replace(/^\.\//, '')
    .replace(/\/+$/, '');
  const rigFile = typeof pack.rig === 'string' && pack.rig.length > 0 ? pack.rig : 'rig.json';
  const rigPath = path.join(REPO_ROOT, 'public', assetBaseRel, rigFile);
  if (!fs.existsSync(rigPath)) {
    violations.push(`Missing ${path.relative(REPO_ROOT, rigPath)}`);
    continue;
  }
  const rig = JSON.parse(fs.readFileSync(rigPath, 'utf-8'));
  if (assetBaseRel.startsWith('characters/') && rig.schema !== 2) {
    violations.push(`${path.relative(REPO_ROOT, rigPath)} must declare schema: 2`);
  }
  for (const p of rig.parts) {
    const assetPath = path.join(REPO_ROOT, 'public', p.src.replace(/^\.\//, ''));
    if (!fs.existsSync(assetPath)) {
      violations.push(`Missing part PNG: ${p.src}`);
    }
  }
}

if (violations.length > 0) {
  console.error(
    'Character decoupling check FAILED:\n' + violations.map((v) => `  - ${v}`).join('\n')
  );
  process.exit(1);
}

if (packDirs.length === 0) {
  console.log(
    'PASS: Character decoupling verified (0 character packs installed, 0 hardcoded literals in src/).'
  );
} else {
  console.log(
    `PASS: Character decoupling verified (${packDirs.length} standalone packs: ${packDirs.join(', ')}, 0 hardcoded literals in src/).`
  );
}
