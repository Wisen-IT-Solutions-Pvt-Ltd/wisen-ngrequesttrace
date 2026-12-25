// Angular compatibility matrix. For each Angular major it creates a clean
// project outside the workspace, installs the packed tarball, and then:
//   1. runs the integration/compatibility tests against the *installed package*
//      (unit tests run against the source, using that Angular version);
//   2. type-checks the library source against that version's typings;
//   3. AOT-builds a minimal consumer app with and without the library and
//      records the incremental gzip size.
//   Integration tests import 'wisen-ngrequesttrace', which resolves to the
//   installed tarball; unit tests import internals from the copied source.
// Usage: node scripts/compatibility.mjs [20 21 22]
import { execSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { gzipSync } from 'node:zlib';

const root = process.cwd();
const version = JSON.parse(readFileSync('projects/wisen-ngrequesttrace/package.json', 'utf8')).version;
const tarball = resolve(`release/wisen-ngrequesttrace-${version}.tgz`);
const matrix = {
  20: { angular: '~20.3.0', typescript: '~5.9.3', vitest: '^3.2.4', vite: '^6.3.0' },
  21: { angular: '~21.2.0', typescript: '~5.9.3', vitest: '^4.1.0', vite: '^7.1.0' },
  22: { angular: '~22.3.0', typescript: '~6.0.3', vitest: '^4.1.0', vite: '^7.1.0' },
};
const majors = process.argv.slice(2).length ? process.argv.slice(2) : Object.keys(matrix);
const base = process.env.REQUESTTRACE_COMPAT_DIR ?? join(tmpdir(), 'wisen-ngrequesttrace-compat');

const run = (cmd, cwd) => execSync(cmd, { cwd, stdio: 'pipe', encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });

if (!existsSync(tarball)) {
  console.log('Building and packing the library first...');
  execSync('npm run build && node scripts/pack.mjs', { stdio: 'inherit' });
}

function consumerMain(withLib) {
  const imp = withLib ? `import { provideRequestTrace, requestTraceInterceptor, traceContext } from 'wisen-ngrequesttrace';\n` : '';
  return `import { Component, inject, provideZonelessChangeDetection } from '@angular/core';
import { bootstrapApplication } from '@angular/platform-browser';
import { HttpClient, provideHttpClient, withFetch, withInterceptors } from '@angular/common/http';
${imp}
@Component({ selector: 'app-root', template: '<p>app</p>' })
class App {
  constructor() {
    inject(HttpClient).get('/api/customers'${withLib ? ", { context: traceContext({ component: 'App' }) }" : ''}).subscribe();
  }
}

bootstrapApplication(App, {
  providers: [
    provideZonelessChangeDetection(),
    provideHttpClient(withFetch(), withInterceptors([${withLib ? 'requestTraceInterceptor' : ''}])),
    ${withLib ? 'provideRequestTrace(),' : ''}
  ],
}).catch((e) => console.error(e));
`;
}

function gzipJs(dir) {
  let total = 0;
  for (const f of readdirSync(dir)) {
    const p = join(dir, f);
    if (statSync(p).isFile() && f.endsWith('.js')) total += gzipSync(readFileSync(p), { level: 9 }).byteLength;
  }
  return total;
}

const results = [];
for (const major of majors) {
  const m = matrix[major];
  if (!m) throw new Error(`No matrix entry for Angular ${major}`);
  const dir = join(base, `ng${major}`);
  console.log(`\n=== Angular ${major} (${dir}) ===`);
  // REQUESTTRACE_COMPAT_REUSE=1 keeps an existing install (faster when iterating).
  const reuse = process.env.REQUESTTRACE_COMPAT_REUSE === '1' && existsSync(join(dir, 'node_modules'));
  if (!reuse) {
    rmSync(dir, { recursive: true, force: true });
    mkdirSync(dir, { recursive: true });
  }
  const ng = (p) => [`@angular/${p}`, m.angular];
  writeFileSync(
    join(dir, 'package.json'),
    JSON.stringify(
      {
        name: `requesttrace-compat-ng${major}`,
        private: true,
        type: 'module',
        dependencies: {
          ...Object.fromEntries(['core', 'common', 'compiler', 'platform-browser', 'platform-server'].map(ng)),
          rxjs: '~7.8.0',
          tslib: '^2.8.0',
          'wisen-ngrequesttrace': `file:${tarball.replace(/\\/g, '/')}`,
        },
        devDependencies: {
          ...Object.fromEntries(['build', 'cli', 'compiler-cli'].map(ng)),
          typescript: m.typescript,
          vitest: m.vitest,
          vite: m.vite,
          jsdom: '^26.1.0',
          '@types/node': '^22.10.0',
        },
      },
      null,
      2,
    ),
  );
  const result = { angular: major, installed: {}, tests: null, typecheck: null, consumer: null };
  try {
    if (!reuse) run('npm install --no-audit --no-fund --loglevel=error', dir);
    for (const p of ['@angular/core', '@angular/common', 'typescript', 'vitest']) {
      result.installed[p] = JSON.parse(readFileSync(join(dir, 'node_modules', p, 'package.json'), 'utf8')).version;
    }

    // 1. Tests.
    rmSync(join(dir, 'tests'), { recursive: true, force: true });
    cpSync(join(root, 'tests'), join(dir, 'tests'), { recursive: true, filter: (s) => !s.includes('performance') });
    cpSync(join(root, 'projects/wisen-ngrequesttrace'), join(dir, 'projects/wisen-ngrequesttrace'), { recursive: true });
    cpSync(join(root, 'projects/playground/src'), join(dir, 'projects/playground/src'), { recursive: true });
    writeFileSync(
      join(dir, 'vitest.config.ts'),
      `import { defineConfig } from 'vitest/config';
export default defineConfig({ esbuild: { target: 'es2022' }, test: { environment: 'jsdom', setupFiles: ['./tests/setup.ts'], include: ['tests/**/*.test.ts'] } });
`,
    );
    writeFileSync(
      join(dir, 'tsconfig.json'),
      JSON.stringify({
        compilerOptions: {
          target: 'ES2022', module: 'ES2022', moduleResolution: 'bundler', lib: ['ES2022', 'DOM'], strict: true,
          noUncheckedIndexedAccess: true, exactOptionalPropertyTypes: true, noImplicitOverride: true, noPropertyAccessFromIndexSignature: true,
          noImplicitReturns: true, noUnusedLocals: true, noUnusedParameters: true, useUnknownInCatchVariables: true,
          isolatedModules: true, experimentalDecorators: true, skipLibCheck: true, types: [],
        },
        include: ['projects/wisen-ngrequesttrace/src/**/*.ts'],
      }),
    );
    try {
      const out = run('npx vitest run --reporter=json --outputFile=vitest-result.json', dir);
      void out;
    } catch {
      // Failures are read from the JSON report below.
    }
    const v = JSON.parse(readFileSync(join(dir, 'vitest-result.json'), 'utf8'));
    result.tests = { suites: v.numTotalTestSuites, passed: v.numPassedTests, failed: v.numFailedTests, total: v.numTotalTests, success: v.success };
    if (!v.success) {
      result.tests.failures = v.testResults.flatMap((f) => f.assertionResults.filter((a) => a.status === 'failed').map((a) => `${a.fullName}: ${(a.failureMessages[0] ?? '').split('\n')[0]}`));
    }

    // 2. Type-check the library source against this Angular version.
    try {
      run('npx tsc --noEmit -p tsconfig.json', dir);
      result.typecheck = 'pass';
    } catch (e) {
      result.typecheck = `fail: ${String(e.stdout).slice(0, 2000)}`;
    }

    // 3. Consumer app, AOT production build, with and without the library.
    const app = join(dir, 'consumer');
    for (const variant of ['with', 'without']) {
      mkdirSync(join(app, variant), { recursive: true });
      writeFileSync(join(app, variant, 'main.ts'), consumerMain(variant === 'with'));
      writeFileSync(join(app, variant, 'index.html'), '<!doctype html><html><head><title>c</title></head><body><app-root></app-root></body></html>');
      writeFileSync(join(app, `tsconfig.${variant}.json`), JSON.stringify({ compilerOptions: { target: 'ES2022', module: 'ES2022', moduleResolution: 'bundler', strict: true, lib: ['ES2022', 'DOM'], skipLibCheck: true }, files: [`${variant}/main.ts`] }));
    }
    const project = (variant) => ({
      projectType: 'application',
      root: '',
      sourceRoot: variant,
      architect: {
        build: {
          builder: '@angular/build:application',
          options: {
            outputPath: `dist/${variant}`,
            index: `${variant}/index.html`,
            browser: `${variant}/main.ts`,
            tsConfig: `tsconfig.${variant}.json`,
            optimization: true,
            outputHashing: 'none',
            extractLicenses: false,
            sourceMap: false,
          },
        },
      },
    });
    writeFileSync(join(app, 'angular.json'), JSON.stringify({ version: 1, cli: { analytics: false }, projects: { with: project('with'), without: project('without') } }));
    writeFileSync(join(app, 'package.json'), JSON.stringify({ name: 'consumer', private: true }));
    const ngBin = join(dir, 'node_modules', '@angular', 'cli', 'bin', 'ng.js');
    for (const variant of ['with', 'without']) run(`node "${ngBin}" build ${variant}`, app);
    const withSize = gzipJs(join(app, 'dist/with/browser'));
    const withoutSize = gzipJs(join(app, 'dist/without/browser'));
    result.consumer = { build: 'pass', gzipWithLibrary: withSize, gzipWithoutLibrary: withoutSize, incrementalGzip: withSize - withoutSize };
  } catch (e) {
    result.error = String(e.stderr || e.message).slice(0, 3000);
  }
  console.log(JSON.stringify(result, null, 2));
  results.push(result);
}

mkdirSync(join(root, 'reports'), { recursive: true });
const file = join(root, 'reports', 'compatibility.json');
const previous = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')).results ?? [] : [];
const merged = [...previous.filter((p) => !majors.includes(String(p.angular))), ...results].sort((a, b) => Number(a.angular) - Number(b.angular));
writeFileSync(file, JSON.stringify({ measuredAt: new Date().toISOString(), node: process.version, results: merged }, null, 2) + '\n');
const bad = results.filter((r) => r.error || !r.tests?.success || r.typecheck !== 'pass' || r.consumer?.build !== 'pass');
if (bad.length) {
  console.error(`\nCompatibility failures: Angular ${bad.map((r) => r.angular).join(', ')}`);
  process.exitCode = 1;
} else {
  console.log(`\nAll compatible: Angular ${majors.join(', ')}`);
}
