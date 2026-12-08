# Progress

## 2026-12-07: Audit, TODO.md, and the Next.js security upgrade

**Audit.** I read the README, `docs/`, the workspace manifests, the server API routes, the auth code, the server actions, and the test setup, then ran the root scripts on a clean `npm ci`:

| Command | Before | After |
|---|---|---|
| `npm run typecheck` | pass | pass |
| `npm test` | pass: core 110 tests; server's 19 integration tests **skipped** (no `TEST_DATABASE_URL`) | pass: core 110, server 3 new tests (19 still skipped without a DB) |
| `npm run build` | **fail**: `next build` stops with `SecurityFatalError` on next@16.4.3 | pass |

The audit findings became the prioritized list in `TODO.md`.

**Done: TODO item 1, upgrade Next.js.**
- `apps/server/package.json`: `next` ^16.4.3 → ^16.4.6. It stays on the same minor version, which is the smallest patched release line. The 16.0.0–16.4.4 range has advisories for cache disclosure, HttpOnly cookie exposure, and response injection.
- `package-lock.json`: regenerated with the pinned `npx npm@11.21.1`. The npm 10.9.9 in this environment stripped the `libc` fields from `@next/swc-*`, which is why it's on TODO.
- New `apps/server/test/dependencies.test.ts`: fails if the installed or declared `next` version drops below 16.4.5.

**Verification.**
- `npm run typecheck`, `npm test`, and `npm run build` all exit 0.
- I also ran the server integration tests against a throwaway local PostgreSQL 16: `prisma migrate deploy`, then `TEST_DATABASE_URL=… npx vitest run` in `apps/server`. Result: 2 files, 22/22 tests pass.
- `prisma migrate diff` (migrations vs `schema.prisma`) found no drift.

**Still open.**
- `npm audit` still reports `cross-spawn` (critical, dev tooling) and `effect` (high, pulled in by the Prisma CLI). Both are on TODO.
- The server integration tests and the field e2e tests don't run in `npm test` without a database or a running server. CI is TODO item 2.

**Questions for the owner.**
- Admin lockout (TODO item 3): after too many failed passwords, should the dashboard lock per client IP only, or also have a global lock? A global lock stops distributed guessing, but anyone could use it to keep the supervisor locked out.
- Is the Vercel deployment already holding real patient data? If yes, deploy this upgrade promptly. No route here opts into the Edge runtime, and Proxy defaults to Node.js in Next 16, so the cookie-exposure advisory likely didn't apply, but the cache-disclosure ones might have.
