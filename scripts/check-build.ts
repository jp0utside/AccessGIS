// Proves that no ArcGIS key ships (docs/DESIGN.md section 13.1). It reads every text file of
// the build output and fails when it finds a key-shaped string, the name of the old build-time
// key variable, or the value of any variable in a local .env file. Run by `npm run build`,
// after the build, so a build that carries a key cannot succeed.
//
// It never prints what it found: only the file and the kind of match.

import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * ArcGIS API keys start with "AAPK" (older keys) or "AAPT" (API key credentials) and go on
 * for a hundred characters or more of letters, digits, "-", "_" and ".".
 */
export const KEY_SHAPED = /AAP[KT][A-Za-z0-9_.-]{28,}/;
/** The build-time variable the site used before Milestone 4. It must be gone. */
export const OLD_VARIABLE = 'VITE_ARCGIS_API_KEY';

const TEXT_FILE = /\.(js|mjs|css|html|json|geojson|map|txt|svg|xml|webmanifest)$/i;

export interface Finding {
  file: string;
  kind: 'key-shaped string' | 'old key variable' | 'value from a local .env file';
}

export function scanText(file: string, text: string, secrets: readonly string[] = []): Finding[] {
  const found: Finding[] = [];
  if (KEY_SHAPED.test(text)) found.push({ file, kind: 'key-shaped string' });
  if (text.includes(OLD_VARIABLE)) found.push({ file, kind: 'old key variable' });
  if (secrets.some((secret) => text.includes(secret))) {
    found.push({ file, kind: 'value from a local .env file' });
  }
  return found;
}

function filesUnder(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = path.join(dir, name);
    return statSync(full).isDirectory() ? filesUnder(full) : [full];
  });
}

/** Values from local .env files, so that the real key of this machine is searched for too. */
export function localSecrets(root: string): string[] {
  const secrets: string[] = [];
  for (const name of readdirSync(root)) {
    if (!/^\.env(\..+)?$/.test(name) || name.endsWith('.example')) continue;
    for (const line of readFileSync(path.join(root, name), 'utf8').split(/\r?\n/)) {
      const value = /^\s*[A-Za-z_][A-Za-z0-9_]*\s*=\s*(.*)$/.exec(line)?.[1]?.trim() ?? '';
      const bare = value.replace(/^(['"])(.*)\1$/, '$2');
      // Short values (a port, "true") would match by chance.
      if (bare.length >= 16) secrets.push(bare);
    }
  }
  return secrets;
}

export function scanBuild(dir: string, secrets: readonly string[] = []): Finding[] {
  return filesUnder(dir)
    .filter((file) => TEXT_FILE.test(file))
    .flatMap((file) => scanText(path.relative(dir, file), readFileSync(file, 'utf8'), secrets));
}

function main(): void {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const dist = path.join(root, 'dist');
  if (!existsSync(dist)) {
    console.error('No build output to check. Run the build first.');
    process.exit(1);
  }
  const findings = scanBuild(dist, localSecrets(root));
  if (findings.length) {
    console.error('The build output must not contain a key. Found:');
    for (const f of findings) console.error('  ' + f.file + ': ' + f.kind);
    process.exit(1);
  }
  console.log('Build check: no key-shaped string in the build output.');
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
