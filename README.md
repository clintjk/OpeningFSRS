# OpeningFSRS

**OpeningFSRS** is a self-hosted spaced-repetition chess opening trainer built with React, TypeScript, Tailwind CSS, Express, `chess.js`, `ts-fsrs`, and built-in **Stockfish 19** running directly in your browser.

It combines interactive repertoire drilling, transposition-aware exploration, Lichess study importing (with chapter and move notes), and a unified course catalog where starter and imported openings are managed identically by an admin—while each user tracks their own separate FSRS review schedule and progress.

---

## Features

- **Learn (`Practise` / `Explore` toggle):**
  - **Practise (default):** Walks through new moves with arrows, then quizzes you from memory using FSRS scheduling. Supports hints, pawn promotion picking, sound cues, and keyboard navigation (`←` / `→` step moves, `↑` / `↓` jump to start/end).
  - **Explore:** Play freely on the board to see which prepared lines match (including transpositions), view coaching notes, check the live evaluation bar, and play Stockfish’s **`Best`** move in one click.
- **Train:** Mix multiple openings together into weighted practice sessions.
- **Review:** Dedicated FSRS due-card queue with configurable target retention (`85%`, `90%`, or `95%`).
- **Lichess Study & PGN Import:**
  - Import public or unlisted Lichess studies via URL or 8-character ID, or paste/upload exported `.pgn` files (including private studies).
  - Preserves chapter names, optional sidelines, intro notes, and per-move notes while stripping engine/arrow markup (`[%cal]`, `[%csl]`, `[%eval]`, `[%clk]`, etc.).
  - Automatically skips conflicting player moves and custom non-startpos FEN chapters with an import summary.
- **Unified Opening Catalog & Accounts:**
  - The 5 starter openings (*Caro-Kann*, *London System*, *Italian Game*, *Scandinavian*, and *Queen’s Gambit Declined*) and all imported/custom studies live in the same server catalog.
  - **Admins** can rename, edit lines and notes, change sides, import Lichess studies, delete any opening (including starters—they stay deleted across restarts), restore missing starters, and manage user accounts.
  - **Members** keep their own private FSRS progress, preferences, and Train/Review queue toggles synced across devices.
  - **Guests** can practise all shared openings locally in the browser and optionally import that progress into an account after signing in.
- **Appearance & Portability:** Light/Dark/System themes, three board palettes (Blue, Green, Brown), coordinate toggle, sound toggle, and manual JSON progress backup/restore.

---

## Quick Start (Local Development)

Requires **Node.js 22+**.

```bash
npm install
npm run dev
```

Open `http://localhost:3000`.

Other useful scripts:

```bash
npm run build   # Builds the Vite frontend into dist/
npm start       # Runs server.ts in production mode (serves dist/ + /api/*)
npm run lint    # Runs TypeScript type checking (tsc --noEmit)
```

---

## Self-Hosting with Docker Compose (Pangolin & Portainer)

The repository includes a production `Dockerfile`, a minimal `docker-compose.yml` wired to the external `pangolin` network, and a `stack.env.example` template so no host paths or secrets live in GitHub.

1. **Create the data folder** on your VPS (ensuring UID `1000` / your non-root user owns it so the container can write `store.json`):
   ```bash
   mkdir -p /path/to/openingfsrs/data
   chown 1000:1000 /path/to/openingfsrs/data
   ```
2. **Set your environment variables** using `stack.env.example`:
   - In **Portainer:** paste the values into the stack’s **Environment variables** section (or upload `stack.env`).
   - From the **VPS shell:** copy `stack.env.example` to `stack.env` (it is git-ignored) and edit it:
     ```bash
     cp stack.env.example stack.env
     nano stack.env
     ```
   - Set `DATA_PATH` to your VPS folder (e.g. `/path/to/openingfsrs/data`).
   - Leave `ADMIN_EMAIL` / `ADMIN_PASSWORD` blank to claim the admin account on first launch via **Settings → Create admin account**, or fill them in to pre-seed it.
   - Set `ALLOW_SIGNUP=false` once accounts are created if you want invite/admin-only access.
3. **Deploy the stack:**
   ```bash
   docker compose --env-file stack.env up -d --build
   ```
   *(In Portainer, deploy the Git stack directly with the env vars configured.)*
4. **Point Pangolin** at `openingfsrs:3000` on the `pangolin` Docker network.

### Built-in Stockfish 19 Engine

Stockfish 19 runs 100% client-side in a Web Worker using:

- `public/stockfish-19-lite-single.js`
- `public/stockfish-19-lite-single.wasm`

Both files are served automatically with `Content-Type: application/wasm` in production so browsers compile the engine smoothly with no external server calls or uploads needed.

---

## Environment Variables

| Variable | Default | Purpose |
| --- | --- | --- |
| `PORT` | `3000` | HTTP port the Express server listens on |
| `DATA_DIR` | `./data` | Directory where `store.json` is persisted (`/app/data` in Docker) |
| `ALLOW_SIGNUP` | `true` | Set to `false` to disable new member registrations |
| `ADMIN_EMAIL` | *(unset)* | Optional pre-configured admin email |
| `ADMIN_PASSWORD` | *(unset)* | Optional pre-configured admin password (locks first-run setup UI when set with `ADMIN_EMAIL`) |

---

## Storage & Security

- **Server persistence:** Openings, accounts, hashed sessions, and per-user FSRS progress are written atomically to `${DATA_DIR}/store.json` (mount `./data:/app/data` in Docker so data survives rebuilds and restarts).
- **Guest storage:** When not signed in, progress and preferences are saved locally in browser `localStorage` under key `caro1`.
- **Authentication:** Passwords are stored as salted `scrypt` hashes and verified with timing-safe comparisons. Session tokens are random 32-byte Bearer tokens stored only as SHA-256 hashes on the server and held only in React memory on the client.
- **Access control:** All opening catalog mutations and user management routes verify both authentication (`401`) and admin role (`403`) on the server.
- **Backups:** Back up your entire server state by copying `data/store.json`, or export personal progress via **Settings → Progress backup**.

---

## Project Structure

```text
server.ts                  # Express server, API routes, Vite dev middleware, static/WASM serving
server/store.ts            # Persistent JSON store, auth hashing, unified catalog, per-user progress
public/                    # Stockfish 19 JS worker and WASM binary
src/
  App.tsx                  # Main workspace (Learn, Train, Review, Settings)
  components/
    AccountPanel.tsx       # First-run admin setup, sign-in/register, guest import, admin user list
    Board.tsx              # Interactive chess board with arrows, highlights, and promotion picker
    EvalBar.tsx            # White-perspective Stockfish evaluation bar
    SettingsView.tsx       # Preferences, Lichess importer, unified opening manager, backups
  data/
    openings.ts            # Default starter openings (seeded once into the server catalog)
    pieces.ts              # Embedded SVG piece assets
  lib/
    api.ts                 # Typed API client with in-memory Bearer auth
    engine.ts              # Stockfish 19 Web Worker controller
    fsrs.ts                # ts-fsrs scheduling helpers and legacy card migration
    lichess.ts             # Lichess study fetcher and multi-chapter PGN parser
    repertoire.ts          # Move cleaning, SAN validation, transposition index, explore matching
    storage.ts             # Browser localStorage persistence and backup validation
    audio.ts               # Lightweight move/feedback sound synthesis
Dockerfile                 # Production Node 22 Alpine image
docker-compose.yml         # Self-hosted stack with persistent volume and healthcheck
```

---

## Credits

- **Chess Engine:** Stockfish 19 (GPL-3.0)
- **Chess Pieces:** Colin M.L. Burnett (CC BY-SA 3.0)
- **Libraries:** `chess.js`, `ts-fsrs`, React, Vite, Tailwind CSS, Express, Lucide Icons
