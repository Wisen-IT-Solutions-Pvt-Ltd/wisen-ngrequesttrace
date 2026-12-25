# Security policy

## Supported versions

| Version | Supported |
|---|---|
| 0.1.x | Yes |

## Reporting a vulnerability

Please report security issues privately to [info@wisenitsolutions.com](mailto:info@wisenitsolutions.com), not in a public issue. Include the version, a description and, if possible, a minimal reproduction. We aim to acknowledge reports within five working days.

## Scope and design

wisen-ngrequesttrace is a development diagnostics library. It:

- sends no data anywhere and contains no network code of its own;
- never captures request or response headers, cookies, bodies or raw error payloads;
- sanitizes URLs and labels before storing them (query values, fragments, credentials, ids and tokens are removed by default);
- fails closed: when sanitization fails, the URL is stored as `[unavailable]`;
- is disabled in production builds unless `productionEnabled: true` is set;
- keeps all state per application, bounded in size.

URL and label redaction is heuristic; see [docs/privacy.md](docs/privacy.md). Treat exported traces as potentially sensitive.
