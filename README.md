# MultiSession Browser

A Next.js app that opens a single URL across any number of fully isolated sessions simultaneously.

## Quick Start

```bash
npm install
npm run dev
```

Open http://localhost:3000

## Storage Isolation

Each session isolates the following via a script injected into every proxied page:

| Storage | Isolation method |
|---------|-----------------|
| `localStorage` | Namespace-prefixed wrapper (`ms_<sessionId>_<key>`) |
| `sessionStorage` | Same namespace-prefix approach |
| `IndexedDB` | DB name is prefixed with `ms_<sessionId>_` |
| Cookies | Server-side per-session cookie jar in proxy memory |

## Features

- **Dynamic sessions** — spawn 1–20+ sessions, add/remove at any time
- **Rename sessions** — double-click any tab or session header to rename
- **Drag to reorder** — drag tabs to reorder in the tab strip
- **Pin sessions** — pin a session to prevent accidental closure
- **Duplicate** — duplicate any session to a new isolated context
- **3 layouts** — Tabs, Grid (auto-fit), Side-by-side
- **Per-session navigation** — links inside iframes stay within the same session
- **Context menu** — right-click any tab for full session actions
- **Proxy** — strips X-Frame-Options, CSP, and other embedding-blocking headers

## Project Structure

```
pages/
  index.tsx           — Main browser UI (useReducer-based state machine)
  index.module.css    — All styles
  api/
    proxy.ts          — Node.js HTTP proxy with session cookie jars + HTML rewriter
styles/
  globals.css         — Font imports + CSS reset
```

## Limitations

- True cookie isolation requires the cookie jar (server memory) — it resets on server restart
- Sites that detect iframe embedding via JS (not just headers) may still block
- For production-grade isolation, consider Playwright browser contexts or separate subdomains per session
