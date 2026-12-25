# Server-side rendering and hydration

- **Isolation**: the engine is `providedIn: 'root'`, so every application (every server render) gets its own instance. There is no module-level request history. A test renders two applications concurrently and checks that each sees only its own traces.
- **No browser globals**: no `window`, `document`, storage or DOM observers. Timing uses `performance.now()` when available and falls back to `Date.now()`.
- **Defaults on the server**: tracing on, console output off. Use `server: { console: true }` to print, or `server: { enabled: false }` to disable server-side tracing.
- **Hydration**: traces are never written to `TransferState` or the hydration script (verified with `withHttpTransferCacheOptions`), and are never transferred to the browser.
- **Transfer cache**: Angular registers its transfer-cache interceptor as a root interceptor, which runs after (inside) your interceptors. On the client, responses served from the transfer cache are therefore traced as executions without a `Sent` event.
- **Cleanup**: when the application is destroyed (end of a render), pending executions are finalized as `incomplete` (NRT013, info), and `traces$` and `diagnostics$` complete.
