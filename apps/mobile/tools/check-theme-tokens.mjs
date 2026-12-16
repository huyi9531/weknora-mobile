#!/usr/bin/env node
/**
 * Keeps the two dark-mode token sets in sync.
 *
 * Why this exists: class-based styles read the CSS variables in
 * `apps/mobile/global.css`, but anything that needs a real color string — the Tab
 * bar, `Icon color`, `placeholderTextColor`, native props — reads the mirror in
 * `libs/mobile/shared/ui/styles/src/lib/variables.ts`. When the two drift, the app
 * grows two different dark modes and the mismatch is invisible until someone
 * screenshots the wrong screen.
 *
 * Run: `npm run theme:check` from apps/mobile (or via node directly).
 */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const cssPath = join(here, '..', 'global.css');
const variablesPath = join(
  here,
  '..',
  '..',
  '..',
  'libs',
  'mobile',
  'shared',
  'ui',
  'styles',
  'src',
  'lib',
  'variables.ts',
);

/** color token → its JS mirror. Only tokens the `.dark` block actually overrides. */
const PAIRS = [
  ['--ink', 'darkInk'],
  ['--ink-body', 'darkInkBody'],
  ['--ink-muted', 'darkInkMuted'],
  ['--ink-faint', 'darkInkFaint'],
  ['--ink-faint-2', 'darkInkFaint2'],
  ['--line', 'darkLine'],
  ['--wash', 'darkWash'],
  ['--paper', 'darkPaper'],
  ['--kb-canvas', 'darkKbCanvas'],
  ['--text-primary', 'darkTextPrimary'],
  ['--text-secondary', 'darkTextSecondary'],
  ['--background-primary', 'darkBackgroundPrimary'],
  ['--status-warning-orange', 'darkStatusWarningOrange'],
  ['--status-warning-orange-light', 'darkStatusWarningOrangeLight'],
];

const readDarkBlock = (css) => {
  const start = css.indexOf('.dark:root');
  if (start === -1) {
    throw new Error('`.dark:root` not found in global.css');
  }
  const open = css.indexOf('{', start);
  const close = css.indexOf('}', open);
  const body = css.slice(open + 1, close);

  return new Map(
    [...body.matchAll(/(--[a-z0-9-]+)\s*:\s*([^;]+);/gu)].map(([, name, value]) => [name, value.trim().toLowerCase()]),
  );
};

const readColors = (source) => {
  const start = source.indexOf('export const colors = {');
  if (start === -1) {
    throw new Error('`export const colors` not found in variables.ts');
  }
  const open = source.indexOf('{', start);
  const close = source.indexOf('\n};', open);
  const body = source.slice(open + 1, close);

  return new Map(
    [...body.matchAll(/(\w+)\s*:\s*'([^']+)'/gu)].map(([, key, value]) => [key, value.trim().toLowerCase()]),
  );
};

const dark = readDarkBlock(readFileSync(cssPath, 'utf8'));
const colors = readColors(readFileSync(variablesPath, 'utf8'));

const problems = [];

for (const [token, mirror] of PAIRS) {
  const cssValue = dark.get(token);
  const jsValue = colors.get(mirror);

  if (cssValue === undefined) {
    problems.push(`global.css .dark is missing ${token}`);
  }
  if (jsValue === undefined) {
    problems.push(`variables.ts colors is missing ${mirror} (mirror of ${token})`);
  }
  if (cssValue !== undefined && jsValue !== undefined && cssValue !== jsValue) {
    problems.push(`${token} is ${cssValue} in .dark but ${mirror} is ${jsValue}`);
  }
}

if (problems.length > 0) {
  console.error('Dark tokens have drifted:');
  for (const problem of problems) {
    console.error(`  - ${problem}`);
  }
  process.exit(1);
}

console.log(`theme tokens in sync (${PAIRS.length} pairs)`);
