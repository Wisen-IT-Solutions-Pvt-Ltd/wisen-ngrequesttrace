# Privacy

Privacy is on by default and applied **before** data is stored, so exports, reporters, signals and the console only ever see sanitized data. Nothing is transmitted anywhere by the library.

## Never captured

Request headers (including `Authorization`), cookies, `Set-Cookie`, request bodies, response bodies, raw error payloads, raw error objects, `HttpRequest`/`HttpResponse` instances, component and service instances. Error messages and stacks only with explicit opt-in. Request objects are used only as keys of a `WeakMap` (for retry recognition), which does not keep them alive.

## URLs

| Input | Stored (defaults) |
|---|---|
| `/api/customers?page=2&token=abc` | `/api/customers?page=*&token=*` |
| `https://user:pw@api.example.com/x` | `https://api.example.com/x` |
| `/cb#access_token=abc` | `/cb` |
| `/api/customers/42/orders/550e8400-e29b-41d4-a716-446655440000` | `/api/customers/:id/orders/:uuid` |
| `/api/files/9f86d081884c7d659a2feaa0c55ad015` | `/api/files/:hash` |
| `/api/users/john%40example.com` | `/api/users/:email` |
| `/api/reset-password/abc` | `/api/reset-password/:redacted` |

- `includeQueryParams: true` keeps values, but values of sensitive keys and secret-looking values become `[redacted]`.
- `includeFragments: true` keeps fragments, sanitized the same way.
- `redactPathParameters: false` keeps ids, but e-mails, JWTs and segments after sensitive keys are still redacted.
- Sensitive keys (built in): password, passwd, pwd, token, secret, apikey, authorization, auth, session, sid, signature, sig, credential, jwt, otp, code, key, cookie, pin. Short keys match exactly, longer ones as a substring of the normalized key (case and `-`/`_` ignored), so `access_token`, `X-Api-Key` and `refreshToken` match. `redactKeys` adds more.
- `urlSanitizer(raw, sanitized)` runs after the built-in sanitizer. If it throws or returns a non-string, the URL becomes `[unavailable]` (fail closed).
- Use `endpoint` templates (`GET /api/customers/:id`) for aggregation when your URLs carry ids the heuristics do not recognise.

## Labels

Attribution labels are sanitized: control characters removed, length capped (`maxLabelLength`, 100), and e-mail addresses, JWTs and long opaque tokens replaced by `[redacted]`.

## Errors

Kept: kind, confidence, status, status text, error name. `includeErrorMessages: true` adds the message with query strings removed; `includeErrorStack: true` adds the stack (capped). Server error bodies are never kept.

## Limitations

Redaction is heuristic. A path such as `/api/patients/john-smith/records` contains a name that no heuristic can recognise. Developer-supplied labels can contain anything. Review what your application puts into URLs and labels, use `urlSanitizer` and `endpoint` templates for known patterns, and treat exports as potentially sensitive.
