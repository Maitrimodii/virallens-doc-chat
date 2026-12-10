# Doc Chat: chat with your documents

Sign up, upload your documents (PDF, DOCX, TXT, MD) and ask questions in plain language. Each answer cites the document, version and page it came from. If the documents don't contain the answer, the app says so.

> 🚧 Work in progress. Sections marked _TBD_ are filled in as milestones land.

## Run it

**One command** (needs Docker):

```bash
cp .env.example .env      # then set GEMINI_API_KEY (free key: https://aistudio.google.com/apikey)
docker compose up --build
```

Open http://localhost:3000.

**Development** (hot reload; Node 22 required):

```bash
npm install
npm run dev               # starts Postgres in Docker, and the API and web app on the host
```

**Checks:** `npm run typecheck && npm run lint && npm test`

## How it works

_TBD_

## Decisions & trade-offs

_TBD_

## What I chose not to build, and why

_TBD_

## Biggest risks

_TBD_

## AI setup

See [`CLAUDE.md`](CLAUDE.md) and [`docs/ai-notes.md`](docs/ai-notes.md).
