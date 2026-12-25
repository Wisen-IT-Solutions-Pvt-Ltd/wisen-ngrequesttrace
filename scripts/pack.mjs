// Packs the built library into release/wisen-ngrequesttrace-<version>.tgz (never publishes).
import { execSync } from 'node:child_process';
import { existsSync, mkdirSync } from 'node:fs';

if (!existsSync('dist/wisen-ngrequesttrace/package.json')) {
  console.error('Run `npm run build` first.');
  process.exit(1);
}
mkdirSync('release', { recursive: true });
execSync('npm pack ./dist/wisen-ngrequesttrace --pack-destination release', { stdio: 'inherit' });
