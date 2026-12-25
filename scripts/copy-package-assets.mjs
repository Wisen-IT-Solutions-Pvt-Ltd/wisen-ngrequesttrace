// Copies the README, licence and docs into the built package.
import { cpSync, copyFileSync, existsSync } from 'node:fs';

const out = 'dist/wisen-ngrequesttrace';
for (const file of ['README.md', 'LICENSE', 'CHANGELOG.md', 'SECURITY.md']) {
  if (existsSync(file)) copyFileSync(file, `${out}/${file}`);
}
// Markdown pages only; the GitHub Pages files (index.html, _config.yml, sitemap) stay out of the package.
if (existsSync('docs')) cpSync('docs', `${out}/docs`, { recursive: true, filter: (s) => !/\.(html|yml|xml|txt)$/.test(s) });
