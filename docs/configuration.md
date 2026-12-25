# Configuration

`provideRequestTrace(config)` is optional. Every value is validated: an invalid number (negative, `NaN`, wrong type) falls back to its default and a configuration warning is printed once. Values above a hard cap are capped. There is no unlimited storage option.

| Option | Default | Notes |
|---|---|---|
| `enabled` | `true` (in dev mode) | Initial state; `enable()`/`disable()` change it at runtime. |
| `productionEnabled` | `false` | Required to trace when `isDevMode()` is false. |
| `historyLimit` | 100 | Finished traces kept (1–10,000). Oldest evicted first. |
| `diagnosticLimit` | 200 | Diagnostics kept (1–5,000). |
| `maxActiveTraces` | 500 | Concurrent traced executions (1–10,000). Further ones run untraced and raise NRT015. |
| `slowRequestThreshold` | 1000 ms | NRT003 warning. |
| `verySlowRequestThreshold` | max(5000, slow) | NRT003 error. Never below the slow threshold. |
| `pendingThreshold` | 10,000 ms | NRT007. |
| `endpointThresholds` | `[]` | `{ pattern, slowThreshold?, verySlowThreshold?, pendingThreshold? }`; first match wins. |
| `longRunningUrls` | `[]` | No slow or pending warnings for these. |
| `detectDuplicates` | `true` | NRT001. |
| `duplicateWindowMs` | 500 | |
| `duplicateThreshold` | 2 | Matching executions within the window (minimum 2). |
| `analyzeMutations` | `false` | Also POST/PUT/PATCH/DELETE (NRT012). |
| `fingerprint` | built-in | `(req) => string \| null`; null skips analysis. |
| `detectRetries` | `true` | NRT005. |
| `maxRetryAttempts` | 3 | Beyond this, retries are reported as excessive. |
| `retryWindowMs` | 5000 | How long after a failure a retry can be recognised. |
| `detectCancellation` | `true` | NRT004. |
| `captureProgress` | `true` | Upload/download byte counts. |
| `maxConcurrencyThreshold` | 10 | NRT008 above this. |
| `repeatedFailureThreshold` | 3 | NRT009 after this many consecutive failures of one endpoint. |
| `reportUnattributed` | `false` | NRT010 once per endpoint. |
| `diagnosticCooldownMs` | 5000 | Identical diagnostics stored/reported at most once per cooldown; 0 disables. |
| `stormDetection` | `true` | `boolean` or `{ enabled, threshold: 20, windowMs: 1000, exclude, endpoints }`. |
| `includeUrls`, `excludeUrls`, `excludeMethods`, `filter` | none | See [filtering](#filtering). |
| `privacy` | private | See [privacy](privacy.md). |
| `console` | `true` | `boolean` or [console options](#console). |
| `server` | `{ enabled: true, console: false }` | Server-side rendering. |

Patterns (`UrlPattern`) are strings (substring match, preferred) or regular expressions. They are matched against the request URL including the query string, which is used only for matching and never stored.

## Precedence

1. Production mode without `productionEnabled`: nothing is traced; `enable()` returns false.
2. On the server: `server.enabled: false` disables tracing; console output needs `server.console: true`.
3. `enabled` and `enable()`/`disable()`.
4. Per request: the filters below.
5. Per endpoint: `endpointThresholds` override the global thresholds; `longRunningUrls` and `expect: ['long-running']` switch slow and pending analysis off.

## Filtering

First match wins: `skipRequestTrace()` > disabled > `excludeMethods` > `includeUrls` (when non-empty, the URL must match) > `excludeUrls` > `filter(req, source)`. A throwing `filter`, fingerprint or sanitizer is isolated: the request is not traced (or not analysed) and runs normally.

## Console

| Option | Default | |
|---|---|---|
| `enabled` | `true` | |
| `collapsed` | `true` | `console.groupCollapsed` instead of `console.group`. |
| `format` | `'grouped'` | `'plain'` single entries, `'json'` one JSON line each. |
| `level` | `'warning'` | Minimum diagnostic severity. |
| `errorsOnly` | `false` | Only error diagnostics and failed traces. |
| `codes` | all | Only these codes, e.g. `['NRT001']` (duplicates only) or `['NRT003']` (slow only). |
| `logCancelled` | `false` | Print NRT004 and cancelled traces. |
| `logTraces` | `false` | Print every finished trace. |
