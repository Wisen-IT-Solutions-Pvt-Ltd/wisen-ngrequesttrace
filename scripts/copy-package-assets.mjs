// Copies the README, licence and docs into the built package.
import { cpSync, copyFileSync, existsSync } from 'node:fs';

const out = 'dist/wisen-ngrequesttrace';
for (const file of ['README.md', 'LICENSE', 'CHANGELOG.md', 'SECURITY.md']) {
  if (existsSync(file)) copyFileSync(file, `${out}/${file}`);
}
if (existsSync('docs')) cpSync('docs', `${out}/docs`, { recursive: true });
