# BlackBoxImpact

Unified developer-infrastructure workspace combining an **Agent Black Box** flight recorder with **CodeImpact AI** static blast-radius analysis.

**DEMO:** [https://ais-pre-eluod2tipnjzy4jnneteim-675859322485.asia-southeast1.run.app](https://ais-pre-eluod2tipnjzy4jnneteim-675859322485.asia-southeast1.run.app) *(Sign in with Google to try the starter workspace or import a public GitHub repo.)*

## Features

- **Flight Recorder** — Inspect multi-step AI agent execution traces, step latencies, tokens, tool calls, and automated root-cause failure classification.
- **CodeImpact AI** — Import any public GitHub repository URL, build a static dependency graph (JS/TS/TSX/JSX, Python, Go), explore BFS blast-radius graphs, and generate impact reports with breaking-change notes and suggested tests.
- **Live Impact-Aware Agent** — Run a real multi-step review agent against any indexed repository symbol and record every span directly into PostgreSQL.
- **Replay Lab** — Edit prompts, swap between Gemini models (`gemini-helium` / `gemini-3.5-flash-lite`), adjust thinking depth, and inspect side-by-side outputs, line diffs, token/latency deltas, and linked code context.
- **Light & Dark Mode** — Full theme toggle persisted in `localStorage`.

## Tech Stack

- **Frontend:** React 19, Vite, Tailwind CSS v4, TypeScript
- **Backend:** Express (`server.ts`), Drizzle ORM, PostgreSQL (`pg`), Zod
- **Auth:** Firebase Authentication (Google Sign-In) with server-side token verification
- **AI:** `@google/genai` Interactions API (server-side only, `gemini-helium` and `gemini-3.5-flash-lite`)

## Environment Variables

Copy `.env.example` to `.env` and fill in your values:

| Variable | Description |
| --- | --- |
| `GEMINI_API_KEY` | Gemini API key used by the Express backend |
| `APP_URL` | Hosted app URL |
| `SQL_HOST` | PostgreSQL host |
| `SQL_DB_NAME` | PostgreSQL database name |
| `SQL_USER` | PostgreSQL runtime user |
| `SQL_PASSWORD` | PostgreSQL runtime password |
| `SQL_ADMIN_USER` | Admin user for Drizzle schema pushes |
| `SQL_ADMIN_PASSWORD` | Admin password for Drizzle schema pushes |

Firebase web client settings live in `firebase-applet-config.json`.

## Local Development

```bash
npm install
npx drizzle-kit push --config=src/db/drizzle.config.ts
npm run dev
```

Build, type-check, and test:

```bash
npm run lint
npm test
npm run build
```

Production start:

```bash
npm start
```

## Notes

- GitHub ingestion fetches up to 40 files per repository (prioritizing source files over tests) from public `github.com` repos without requiring a token.
- Static analysis covers common JS/TS, Python, and Go imports and symbol calls; dynamic invocations (such as HTTP test clients or `require('..')` through `package.json` `main`) are not resolved statically.
