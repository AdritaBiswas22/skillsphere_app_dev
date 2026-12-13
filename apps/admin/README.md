# SkillSphere admin dashboard

Next.js app for SkillSphere administrators (Phase 12.4F). It has its own
`package.json` and `package-lock.json`; it is not part of an npm workspace.

Status: finished and used on the demo database since 2026-12-12: sign-in, dispute
list, dispute detail and the resolution form.
Dispute data is loaded only in the browser with the in-memory access token; the
dashboard never calculates credits (see docs/phase-12/ADMIN_DASHBOARD.md).
Design, security rules and test results:
[`docs/phase-12/ADMIN_DASHBOARD.md`](../../docs/phase-12/ADMIN_DASHBOARD.md).

## Running it locally

1. Start the backend (port 3000). Its `CORS_ORIGINS` must contain
   `http://localhost:3001` (the backend's default).
2. In `apps/admin`: `npm run dev -- --hostname 127.0.0.1` (without the address,
   other devices on the network can reach it), then open http://localhost:3001 in
   **Chrome or Edge** (Safari refuses the `Secure` refresh cookie on plain
   `http://localhost`).
3. Sign in with an administrator account. Student accounts are refused.

Another API address: set `NEXT_PUBLIC_API_BASE_URL` (e.g.
`https://api.example.edu/api/v1`) **before** `npm run build` or `npm run dev`;
Next.js puts it into the page code and into the CSP.

## Commands (run in `apps/admin`)

| Command                | What it does                                      |
| ---------------------- | ------------------------------------------------- |
| `npm ci`               | Install the exact locked versions                 |
| `npm run dev`          | Development server on http://localhost:3001       |
| `npm run build`        | Production build                                  |
| `npm run typecheck`    | Generate Next.js route types, then run TypeScript |
| `npm run lint`         | Oxlint (type-aware)                               |
| `npm run format:check` | Prettier check                                    |
| `npm test`             | Vitest unit tests (jsdom)                         |

## Notes

- All versions are pinned exactly. Change them only with approval.
- UI components in `src/components/ui` come from the shadcn/ui CLI
  (style `radix-nova`). They import `cn` from `@/lib/utils`. If you add a
  component later with `npx shadcn@4.24.1 add <name>`, the CLI writes
  `import { cn } from "cn"` and adds `cn` and `shadcn` to `package.json`:
  change the import to `@/lib/utils` and remove both packages again.
- `src/app/shadcn-base.css` holds the part of shadcn's CSS the components
  need, so the shadcn CLI is not a runtime dependency.
- No Google Fonts: the system font stack is used, so the browser loads no
  third-party resources.
- Tokens: the refresh token stays in the API's HttpOnly cookie; the access
  token only in memory (`src/lib/auth/auth-client.ts`). Never put either in
  web storage, URLs or logs.
- Load data only in the browser through `apiFetch` (client components), never
  in server components: their output goes into the HTML for anyone.
- Security rules (Decision N): `docs/phase-12/ADMIN_WEB_AUTH.md` and
  `docs/phase-12/ADMIN_DASHBOARD.md`.
