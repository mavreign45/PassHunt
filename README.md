# Pass Hunt

An explorace-style booth hunt. Scan a booth QR, solve a fresh Wordle, Word Zip, or 9×9
Sudoku challenge, and collect one word of your Pass sentence. Play solo with a personal pass,
or form a turn-based party and find one shared pass together. A host dashboard tracks players,
checkpoint results, answers, parties, and collected Pass Words from one small Node server.

Pass Hunt uses vanilla JavaScript and CSS in the browser, plus a Node server backed by
**Supabase** for PostgreSQL storage and **Supabase Auth** for player accounts. There is no
build step and no MySQL database.

## Supabase setup

You need a free or paid Supabase project.

### 1. Create the tables

Open the Supabase Dashboard → **SQL Editor** → **New query**, paste the contents of
`db/supabase.sql`, and run it.

This creates:

- `profiles` — one row per player, linked to Supabase Auth.
- `app_state` — the shared event document (players, booths, attempts, guesses).

Both tables have RLS enabled with no public policies. The browser never talks to these
tables directly; the Node server uses the service-role key.

### 2. Configure player sign-in

In Supabase Dashboard → **Authentication**:

- **Email** provider: enabled by default.
- For a smooth event, open **Providers → Email** and turn off **Confirm email**. If you
  leave it on, players must click the confirmation link before they can log in. The app
  handles both states.
- If you leave confirmations on, configure custom SMTP under **Authentication → Emails**;
  the built-in sender has strict rate limits.
- **Google**: open **Providers → Google**, enable it, and paste the Google OAuth client ID
  and secret from Google Cloud. In Google Cloud, add this **Authorized redirect URI**:

```text
https://<your-project-ref>.supabase.co/auth/v1/callback
```

- Under **Authentication → URL Configuration**, set the **Site URL** to your app origin
  (for example `https://passhunt.example.com`) and add redirect URLs for every origin you
  use, including the cPanel domain and `http://localhost:8000/**` for local testing.

Supabase handles Google OAuth as a full-page redirect. It does not use popups, so popup
blockers are no longer a problem.

### 3. Get the keys

Supabase Dashboard → **Project Settings → API**:

- **Project URL** → `SUPABASE_URL`
- **anon / public / publishable key** → `SUPABASE_ANON_KEY` (safe for the browser)
- **service_role / secret key** → `SUPABASE_SERVICE_ROLE_KEY` (**server only — never expose it**)

The code also accepts `NEXT_PUBLIC_SUPABASE_URL`,
`NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`, and `SUPABASE_SECRET_KEY` as aliases.
The publishable/anon key cannot read `profiles` or `app_state` because RLS has no public
policies; the secret/service-role key is required on the server.

### 4. Configure `.env`

```bash
cp .env.example .env
```

```dotenv
NODE_ENV=production
PORT=8000
HOST=127.0.0.1

SUPABASE_URL=https://your-project.supabase.co
SUPABASE_ANON_KEY=your-anon-key
SUPABASE_SERVICE_ROLE_KEY=your-service-role-key

HOST_USER=admin
HOST_PASSWORD=a-strong-host-password
```

The server refuses to start without all three Supabase values. There is no hidden MySQL or
JSON fallback that can silently receive the data instead.

### 5. Install and run

```bash
npm install
npm run db:check
npm start
```

Then open:

- **Player app** — <http://localhost:8000/>
- **Host control** — <http://localhost:8000/host>

Host credentials still come from `HOST_USER` / `HOST_PASSWORD` in `.env`. They are separate
from player Supabase accounts.

## Environment variables

| Variable | Default | Purpose |
| --- | --- | --- |
| `PORT` | `8000` | HTTP port |
| `HOST` | `127.0.0.1` | Network interface; use `0.0.0.0` only for a trusted LAN |
| `NODE_ENV` | `production` in deployment | Set `production` on cPanel |
| `SUPABASE_URL` | required | Supabase project URL |
| `SUPABASE_ANON_KEY` | required | Public/publishable key used by Supabase Auth in the browser |
| `SUPABASE_SERVICE_ROLE_KEY` | required | Server-only service_role/secret key for profiles and event data |
| `HOST_USER` | `admin` | Host dashboard username |
| `HOST_PASSWORD` | required | Host dashboard password; at least 10 characters in production |
| `COOKIE_SECURE` | auto | Override host-cookie Secure mode; use `false` only on plain HTTP |
| `HOST_COOKIE_SECRET` | Worker, optional Node | Random secret used to sign Cloudflare host cookies and certificate download links; Node falls back to `HOST_PASSWORD` |
| `PERSIST_DEBOUNCE_MS` | `200` | Coalesce in-memory mutations into one Supabase write per window |
| `PLAYER_AUTH_CACHE_MS` | `300000` | Cache validated player tokens for five minutes |

The server loads `.env` from the project root. Non-empty values already present in the
environment take precedence, so cPanel/Passenger settings override `.env`; empty environment
variables do not hide values from `.env`.

## cPanel deployment

1. Upload the project outside `public_html` if possible. Keep `.env` out of any directly
   public directory.
2. In **Setup Node.js App**, set the application root to the project folder, the startup file
   to `server.js`, and run **Run NPM Install** (or `npm install` over SSH).
3. Create `.env` with the Supabase keys and host login.
4. Restart the application.
5. Open `/health` and `/api/config` to verify the server and Supabase connection.

A correct startup banner includes:

```text
Storage       Supabase (profiles + app_state @ your-project.supabase.co)
Auth          Supabase Auth
```

If the domain shows an Apache **Index of /** page, the domain is serving `public_html`
directly and is not connected to the Node app. Fix the application root/Passenger mapping:

1. In cPanel, open **Setup Node.js App** and edit the application for the domain.
2. Set **Application root** to the folder containing `server.js` and **Application URL** to
   the domain.
3. Set **Application startup file** to `server.js`, save, run **Run NPM Install**, and
   restart.
4. Open `/health`. It must return JSON, not an Apache listing or 404.

Run exactly **one Node process** for the event. Event data is loaded into memory and written
back as one JSON document in `app_state`, and host sessions are kept in memory. Multiple
Passenger workers would overwrite each other’s snapshots, so keep the cPanel process/pool
size at one.

### Cloudflare Workers deployment

The repository includes a Worker port of the Node API in `worker.js` and
`worker/`. It uses Supabase REST directly, signed host cookies, and optimistic
`app_state` updates, so it does not need the Node server.

```bash
npm run worker:assets
npx wrangler login
npx wrangler deploy
```

`worker:assets` builds `public/` from the static frontend and `assets/`. Do not
serve the project root as assets; it contains `.env`, `server.js`, and `data/`.

If Cloudflare says **“Bindings cannot be added to a Worker that only has static
assets”**, the deployment is static-only. It has no Worker script. Deploy with
Wrangler (or configure Workers Builds to run `npm run worker:assets` and
`npx wrangler deploy`) so `worker.js` is the entrypoint and `public/` is the
assets directory. Then environment variables/secrets can be bound.

Set the Worker secrets in the Cloudflare dashboard (Workers & Pages →
pass-hunt → Settings → Variables and Secrets) or with Wrangler:

```bash
npx wrangler secret put SUPABASE_URL
npx wrangler secret put SUPABASE_ANON_KEY
npx wrangler secret put SUPABASE_SERVICE_ROLE_KEY
npx wrangler secret put HOST_PASSWORD
npx wrangler secret put HOST_COOKIE_SECRET
```

Generate the cookie secret with:

```bash
node -e "console.log(require('crypto').randomBytes(32).toString('base64url'))"
```

`HOST_USER` and `BUILD_ID` are plain vars in `wrangler.toml`. `HOST_PASSWORD`
must be at least 10 characters. The Worker login is separate from Supabase
player accounts.

After the first deploy, open:

```text
https://pass-hunt.<your-subdomain>.workers.dev/health
```

It must return `{"ok":true,"storage":"supabase",...}`.

To use the custom domain, add `passhunt.mavsolutions.com.my` as a Custom Domain
on the Worker. The zone must be on Cloudflare DNS. Then add the Worker origin to
Supabase **Authentication → URL Configuration**:

```text
https://pass-hunt.<your-subdomain>.workers.dev/**
https://passhunt.mavsolutions.com.my/**
```

For Google, the Google Cloud redirect URI remains the Supabase callback:

```text
https://<your-project-ref>.supabase.co/auth/v1/callback
```

Do not run the Node server and the Worker against the same Supabase project at
the same time. The Node server keeps `app_state` in memory and can overwrite
Worker writes; the Worker uses optimistic concurrency.

The Worker’s host-login rate limit is per isolate. For a public event, also add a
Cloudflare WAF rate-limiting rule on `/api/host/login`.

`wrangler.toml` sets `run_worker_first = true` so security headers are applied to
HTML and assets too. On the Workers Free plan, requests that invoke the Worker
count toward 100,000 per day; a small event is well within that. If you prefer
free unlimited static requests, change it to a route list such as
`["/api/*", "/health", "/host", "/host/*"]`, accepting that static assets will be
served without the Node/Worker security headers.

## Capacity and performance

The Node server is designed for an intermediate event of **100+ simultaneous players** on a
single process.

- **One process, asynchronous I/O.** The event store is held in memory and is authoritative
  while the server runs. Do not use Node cluster workers or multiple Passenger processes for
  the same event: each process would have its own copy of the state and overwrite the others
  in Supabase.
- **Coalesced persistence.** Stage guesses and other mutations do not wait for Supabase.
  Writes are merged into one snapshot every `PERSIST_DEBOUNCE_MS` (200 ms by default), with a
  serialized retry loop if Supabase is temporarily unavailable. The graceful shutdown path
  flushes the latest snapshot.
- **Bounded auth work.** Valid player tokens are cached for five minutes. Cache misses pass
  through a concurrency limiter, so a burst of 100 players at the start of an event does not
  open 100 simultaneous Supabase auth requests.
- **Efficient party sync.** Lobby polls are jittered, back off on failures, pause while the
  page is hidden, and use `204 Not Modified` responses when nothing changed. A player who is
  playing a stage does not poll the lobby.
- **HTTP tuning.** The server reuses keep-alive sockets, limits idle/slow requests, caps
  connections, and serves static ETag revalidation with a one-day cache for `assets/`.

For monitoring, `/health` reports database reachability and the last persistence state.
`/api/host/diagnostics` adds the save mode, debounce window, whether a save is pending or in
flight, the last save time, and the app-state size.

The Cloudflare Worker backend uses a half-second isolate-level read cache with concurrent
miss deduplication. In local Worker tests with a one-second cache, state-reading requests
improved from roughly 7 req/s without the cache to roughly 180–230 req/s, including repeated
cache expiries. The Worker is stateless across isolates, so a write on another isolate can be
up to half a second stale; party polling already operates on a 1.2-second cadence.

For a 100-player event, the Node server is still the simplest capacity guarantee. A Worker
deployment is viable for party polling with the read cache on a paid Workers plan, but budget
the request volume: 100 players polling every 2.5 seconds is about 40 requests per second,
or 144,000 requests per hour. The Workers Free 100k/day allowance will not cover that. If
Cloudflare is required at larger scale, move party state to a Durable Object or separate
indexed tables instead of the single `app_state` document.

## Check what storage the running app is using

1. Open `/health`. A healthy Supabase deployment returns:

```json
{ "ok": true, "storage": "supabase", "database": "connected", "save": "ok" }
```

2. Open `/api/config`. It returns the Supabase URL, the public anon key, `"storage":
   "supabase"`, and `storageHealthy`.
3. Open `/host`. The login page and dashboard header show a `SUPABASE` badge, or a red
   `SAVE ERROR` / `NO STORAGE` badge.
4. On the server, run:

```bash
npm run db:check
```

The check prints the loaded `.env`, Supabase project host, connection status, profile count,
`app_state` size, event player/booth/attempt counts, and a safe write test when the state
row already exists. It never prints keys or account data.

Logging in creates a `profiles` row only when the server first sees the Supabase user.
Starting a booth adds event data to `app_state`. Logging in alone does not add an event
player.

## Camera notes

The in-app camera uses `getUserMedia`, which browsers only allow on `localhost` or over
HTTPS. On a LAN over plain HTTP, players can still upload a saved QR image or enter the
manual booth code.

For phone camera scanning at a real event, serve the app through HTTPS with a trusted
certificate or a trusted HTTPS tunnel/reverse proxy. Open the host page from the same
public/LAN URL that players will use so generated QR links point to the right origin.

The scan screen shows a visible notice that starting the camera also takes a check-in photo
for event security. The first time a player starts the QR camera, the app briefly uses the
front camera with an inline 2-second countdown, stores the photo, then switches to the rear
camera for QR scanning. No extra modal is used. Uploading a QR image or entering a manual
code does not take a photo. Photos are visible to the authenticated host and are stored in
the event state.

## The player flow

Players can choose either mode from the home screen. **Play solo** keeps the original
personal five-word pass. **Party mode** builds one shared pass for a group. Solo progress and
party progress are separate, and a signed-in player can use both modes during the event.

1. **Check-in** — sign in with Google, or create/log in with email and password. Players can
   add their real full name, Gmail address, Gmail display name, phone number, and optional
   browser location from **Event check-in**. The account name, contact details, IP address,
   approximate location, last login, and check-in photo appear on the host dashboard.
2. **Scan** — use the camera, upload a booth QR image, or enter a manual code. Using the
   camera also takes the disclosed check-in photo described above.
3. **Welcome** — the app checks you in and explains the challenge.
4. **Stage** — solve the challenge. Every run gets a fresh random word or Sudoku grid.
5. **Pass Word** — the first time you clear a booth, one word of your personal five-word
   sentence is revealed. Replaying the booth gives a new challenge but does not replace that
   Pass Word.
6. **Pass** — after collecting all five Pass Words, write the sentence on the pass screen.
   Word order and punctuation do not matter; the app checks that the words are correct.
   Solo certificates are labelled `SOLO PASS`, use a `PH-S-` serial, and download as
   `Pass-Hunt-Solo-Certificate-…png`. Party certificates are separate and are shown in the
   party lobby.

Each player account gets a five-word Pass sentence stored in `profiles.pass_phrase` so it
follows the player to another signed-in device. Local progress is merged with the account’s
server-recorded clears after sign-in.

## Party mode

Party mode lets a group play one hunt together instead of collecting separate personal pass
sentences.

1. **Create or join** — the leader creates a party and shares its six-character code. Up to
   three signed-in players can join. A player can be in one party at a time.
2. **Choose a booth** — the leader or the player whose turn it is scans the booth QR, uploads a
   QR image, or enters the booth code. The server resolves the registered booth and selects
   its game for the party.
3. **Play the same board together** — the turn player opens the booth, which creates one shared
   game state for the party. Every device shows the same Wordle board, ZIP path, Lingo question,
   Clownfish question, or crossword grid. A move passes the turn to the next member:
   one Wordle guess, one ZIP segment to the next checkpoint, one Lingo or Clownfish answer, or
   one crossword letter. On Word Zip, a turn continues from the path end until the next
   checkpoint letter is reached; releasing the pointer passes the turn, and the next player
   can undo and reroute. When the party clears the booth, it earns one shared Pass Word and
   the turn rotates to the next member. The leader or the current turn player can pass a turn
   if a player is stuck. When a shared game starts, every member sees a three-second
   `GET READY` card showing who started the game, the booth, the game name, and who moves
   first before the shared board opens.
4. **One party pass** — the lobby gets its own five-word sentence when it is created. The five
   words are awarded in order as the group clears five distinct booths. Pass words are never
   credited to an individual player’s personal pass.
5. **Certificates together** — when the fifth word is earned, the lobby completes. Every
   member’s device renders its own **party certificate** with that member’s name, the party
   name and code, the same five party words, the same `PH-P-` serial, and the same completion
   date. Party certificates are visually labelled `PARTY PASS` and download as
   `Pass-Hunt-Party-Certificate-…png`.

Sudoku remains a solo-only game for now. If a party selects a Sudoku booth, the app returns
to the lobby so the turn player can pass the turn or choose another booth.

The leader can close the party; the next member is promoted automatically if the leader
leaves. Lobby state is polled every 2.5 seconds while the party screen is open, and every
1.2 seconds while a shared game is in progress, so all devices follow moves and collected
words without a persistent socket. Party data lives in the same `app_state` document as solo
attempts.

## Personal settings

The top bar of the home screen has a language placeholder (`EN`, read-only for now), a
settings gear, the player avatar/profile, a light/dark switch, and the music toggle.
The profile opens a read-only name/email card and a crop tool for replacing the avatar.

Settings can change the text colour, bold text, typeface, and text size. They apply to every
player screen and dialog and persist on the device. The music panel has a spinning vinyl
player, a play/pause control, and a dropdown of every audio file found under `assets/`.
The chosen track is remembered per device.

A short branded loading screen covers the app while its fonts and local state load. It uses
the current theme and appearance settings.

## Challenges

### Wordle booth

- Every attempt gets a fresh random five-letter word from the game’s common answer list.
- There is **no six-guess limit**. Keep guessing until you find the word.
- **Green** — correct letter, correct position.
- **Yellow** — correct letter, wrong position.
- **Grey** — letter not in the word.
- **White** — default tile before feedback is revealed.

### Word Zip booth

- A 5×5 path grid with a random target word.
- The host chooses whether the booth uses **5, 6, or 7 checkpoint letters**; more letters make
  the path and unscramble harder.
- Start at the green checkpoint.
- Fill every cell exactly once with one continuous path.
- The checkpoint letters, in path order, must form the accepted English word.
- A **Hint** button gives progressive help: category, word beginning, then the full word.
- Every run gets a fresh random Zip word for that booth and player.
- The target word can be any valid word from the game’s Zip vocabulary, and a valid anagram
  using the checkpoint letters is also accepted when recognized.
- Dragging is sampled along the pointer path, so a fast swipe cannot skip cells. Highlights
  apply immediately and the rounded Zip line follows the finger with a live leading segment.

### Sudoku booth

- A fresh 9×9 Sudoku grid with 3×3 boxes on every run.
- Fill every row, column, and 3×3 box with the digits 1–9 exactly once.
- The difficulty stays fixed and easy: every puzzle has **38 givens** and one unique solution.
- Select a cell, then use the number pad or press 1–9. Arrow keys move, Backspace clears.
- Wrong placements are marked in red with a message explaining the conflict. There is no
  fail state, so players can keep correcting until the grid is complete.
- Mistakes are recorded, but do not affect the Pass Word.

## Pass Words and the final sentence

Each player receives a unique five-word grammatical sentence generated at check-in. Its
words are the Pass Words awarded for cleared booths. Party lobbies use a separate sentence
generated for the lobby, so every party has one shared password to find together.

- The first five **distinct** booths cleared award the five words.
- Clearing a sixth or later booth counts on the leaderboard but does not add a sixth Pass
  Word.
- The pass screen shows the collected words, and after all five are collected it unlocks a
  sentence field.
- Write the five words in any order. The app validates the word set and ignores order and
  punctuation.
- A verified sentence marks the pass ready for the final gate.
- Create **five checkpoints** in the host studio for the full five-word experience.

The challenge words (Wordle answers and Zip targets) are independent of the Pass Words. A
booth’s challenge changes every run; its Pass Word is fixed once earned.

## Host control

Open <http://localhost:8000/host> and sign in.

The host QR studio lets you:

- Choose **Wordle**, **Word Zip**, or **Sudoku 9×9**.
- Set the booth ID and optional stage name.
- Choose **5, 6, or 7 Zip checkpoint letters** for Word Zip.
- Register the booth and generate/download its QR.
- Copy the manual fallback code.

Registration is required. A player cannot start an unregistered booth, and only registered
booths count toward the total number of checkpoints. The QR is shown only after registration
succeeds, so staff cannot print a QR that the server will reject.

Re-registering an existing booth with a different game or Zip letter count is refused. Use a
new booth ID instead; this keeps previously printed QR codes valid.

There is no fixed “secret word” field anymore. Challenge words and Sudoku grids are generated
fresh by the player app on every run. The host dashboard records the actual word used for
each word attempt, plus Sudoku clears, mistakes, and completion time.

The dashboard includes:

- Overall pass progress (out of five words), collected Pass Words, and booth clears.
- **Everyone / Solo / Party** filters for leaderboard and player views.
- **Players & check-ins** cards with display name, real full name, Gmail address, Gmail
  display name, phone, IP address, approximate location with a Google Maps link, last login,
  login count, check-in photo, solo/party badges, and risk flags.
- **Parties & certificates** cards for live parties and completed party passes.
- Certificate download for completed solo passes and for each member of a completed party.
- A **Generate download QR** action that creates a signed `/certificate.html#…` link;
  scanning it on another device opens and downloads the certificate there. Certificate links
  are signed by the server and rejected if modified.
- Customizable widget layout: **Customize** enables drag-to-reorder plus width and height
  controls, saved per host browser.
- A standalone <http://localhost:8000/leaderboard> page with the same host session, live
  refresh, and Solo/Party views.
- Checkpoint results and leaderboards.
- Latest answers, Zip completions, and Sudoku grid clears.
- Pass-ready status.
- Two-second live refresh and a manual refresh button.
- A storage badge showing `SUPABASE`, `SAVE ERROR`, or `NO STORAGE`.
- Risk scoring from recent stage starts, recent guesses, instant clears, and total volume.
  Hosts can **Block / log out** a player; blocked accounts receive `403` responses and are
  shown as blocked in the dashboard. The **Auto-block risk ≥ 8** setting acts while the host
  dashboard is open.

## QR and manual code formats

New random-challenge booths use:

```text
http://localhost:8000/?booth=W1&game=wordle&title=Pass%20Hunt%2001
http://localhost:8000/?booth=W2&game=zip&letters=6&title=Zip%20Stage%2002
http://localhost:8000/?booth=W3&game=sudoku&title=Sudoku%20Stage%2003

W1-W
W2-Z6
W3-S
```

Legacy fixed-word links and codes are still accepted:

```text
http://localhost:8000/?booth=W1&word=CRANE&title=Pass%20Hunt%2001
PASSHUNT:v1:W1:CRANE:Pass%20Hunt%2001
W1-CRANE
W2-Z-SLATE
```

The pass encodes the collected Pass Words:

```text
PASSHUNT:PASS:PH-S-XXXXXX:W1-word.W2-word...
```

## Data and reset

Supabase stores player accounts in `auth.users` (managed by Supabase Auth) and application
data in two tables:

- `profiles` — player ID, display name, email, provider, avatar, Pass phrase, timestamps.
- `app_state` — event players, booths, attempts, guesses, codes, lobbies, player check-in
  details, IP/presence metadata, and check-in photos as one JSONB document.

Check-in details are stored on the event player record. IP addresses and approximate
IP-based location are recorded automatically from the request. Precise browser location is
only recorded after the player uses **Use my current location**. Check-in photos are only
captured after the player starts the camera, which follows the notice on the scan screen.


On first start, if `app_state` is empty and `data/passhunt.json` exists, the server imports
that JSON once. After that, Supabase is the source of truth.

To start a fresh event:

1. Archive or remove `data/passhunt.json` first. Otherwise it is imported again when
   `app_state` is empty.
2. In the Supabase SQL Editor:

```sql
truncate table public.app_state;
truncate table public.profiles cascade;
```

3. Delete the player accounts under **Authentication → Users** if you want a clean account
   list.
4. Register the new booths from the host dashboard.

Deleting a Supabase Auth user cascades to their `profiles` row. Event attempts are stored
inside `app_state`; removing a profile does not remove those attempts automatically.

There is no automatic MySQL-to-Supabase account migration. Old MySQL `users` and `sessions`
rows are not imported. The old event data can still be imported once from
`data/passhunt.json`; players will create new Supabase accounts.

## Supabase schema

`db/supabase.sql` contains the full schema. The important fields are:

### `profiles`

```sql
id              uuid primary key references auth.users(id) on delete cascade
player_id       text unique              -- P-<uuid>, used by event records
name            text
email           text
provider        text                     -- manual / google
picture         text                     -- data URL or Google avatar URL
pass_phrase     jsonb                    -- five words
created_at      timestamptz
last_login      timestamptz
```

### `app_state`

```sql
id          smallint primary key default 1 check (id = 1)
state       jsonb not null default '{}'::jsonb
updated_at  timestamptz
```

The `state` document has this shape:

```json
{
  "version": 1,
  "createdAt": "…",
  "players": { "P-…": { "id": "P-…", "name": "…", "createdAt": "…", "lastSeen": "…" } },
  "booths": { "W1": { "id": "W1", "game": "wordle", "title": "…" } },
  "attempts": [
    {
      "id": "A1",
      "playerId": "P-…",
      "booth": "W1",
      "game": "wordle",
      "word": "CRANE",
      "status": "won",
      "code": "ember",
      "startedAt": "…",
      "endedAt": "…",
      "guesses": []
    }
  ],
  "nextAttempt": 2,
  "lobbies": {
    "ABC123": {
      "id": "L1",
      "code": "ABC123",
      "name": "Night Owls",
      "leaderId": "P-…",
      "status": "active",
      "version": 1,
      "members": [],
      "turnIndex": 0,
      "stage": null,
      "passPhrase": ["…"],
      "collected": [],
      "completedAt": null
    }
  },
  "nextLobby": 2
}
```

There is deliberately no separate `leaderboard` table; the host dashboard derives rankings
from attempts. If you want per-attempt SQL reports later, the JSON document can be normalized
into `attempts` and `guesses` tables without changing the browser API.

Useful queries:

```sql
select id, player_id, name, email, provider, last_login from public.profiles;
select id, jsonb_array_length(state->'attempts') as attempts,
       pg_size_pretty(length(state::text)::bigint) as size,
       updated_at
from public.app_state;
```

## Security notes

- `SUPABASE_SERVICE_ROLE_KEY` stays on the server. It is never included in `/api/config`,
  HTML, or browser JavaScript.
- The browser receives only `SUPABASE_URL` and the anon key. RLS is enabled with no public
  policies, so the anon key cannot read `profiles` or `app_state` directly.
- The server verifies each player request’s Supabase access token with Supabase Auth before
  touching event data. Tokens are sent in the `Authorization: Bearer` header, not cookies.
- Player identity comes from the verified Supabase user, not from a client-supplied player
  ID.
- Host login remains a separate env-password session. Host cookies are HttpOnly,
  `SameSite=Lax`, and Secure on HTTPS. Host login is rate-limited.
- State-changing API requests also check their `Origin` and `Sec-Fetch-Site`.
- Security headers include CSP, HSTS, frame protection, referrer policy, permissions policy,
  and MIME sniffing protection. The CSP allows Cloudflare Web Analytics when it is enabled on
  a proxied domain.
- Profile photos are validated as small JPEG/PNG/WebP data URLs before being stored.
- The event game is client-played: the server records the result the browser reports. A
  determined player can forge a win or a pass QR. For a high-stakes event, add server-side
  challenge validation or signed pass tokens.
- Supabase free projects can pause after inactivity. Open the dashboard or upgrade before
  the event so the project is awake.

## Features

- Wordle with colour feedback, an unlimited guess count, and a fresh random answer per run.
- Word Zip with 5–7 checkpoint letters, random words, full-grid path tracing, and progressive
  hints.
- 9×9 Sudoku with a fresh easy grid, unique solution, wrong-placement feedback, and an
  on-screen number pad.
- Solo and party modes selectable from the home screen, with separate personal and shared passes.
- Turn-based party lobbies for up to three players, with one synchronized board, rotating moves,
  shared five-word passes, and per-member certificates.
- Per-player five-word Pass sentences and a final order-insensitive sentence check.
- Google sign-in through Supabase OAuth, plus manual email/password registration and login.
- Supabase PostgreSQL profiles, Pass phrases, avatars, event data, and host analytics.
- Read-only player profile with name, email, and a crop/zoom/rotate avatar editor.
- Monochrome light and dark themes.
- Looping soundtrack from the project MP3, with a persisted sound toggle.
- Camera scanning, image-upload decoding, manual check-in, and graceful camera errors.
- Coalesced persistence, bounded auth concurrency, jittered party polling, and HTTP tuning for
  a 100-player event.
- Print styles for the true pass.

## Music

The soundtrack loops the selected track. Audio starts after a player interaction, as
required by browser autoplay policies.

The player scans `assets/` for audio files and lists them in the Music dropdown. Drop extra
`.mp3`, `.ogg`, `.wav`, `.m4a`, `.aac`, `.flac`, or `.webm` files into `assets/music/` and
reload the app to see them. The project-supplied default is `assets/Megalovania.mp3`.

Pass Hunt does not claim any rights to the bundled track. Confirm that you have permission to
use it for your event, or replace it with a licensed track.

## Project structure

```text
.
├── index.html               Player app screens, dialogs, and icon sprite
├── host.html                Host login and dashboard
├── leaderboard.html         Standalone host-authenticated live leaderboard
├── certificate.html         Signed certificate download page
├── server.js                Static server, API, host auth, Supabase persistence
├── package.json
├── package-lock.json
├── .env.example             Environment template (copy to .env)
├── db/
│   └── supabase.sql         Supabase tables, RLS, and indexes
├── scripts/
│   ├── check-db.js          Safe Supabase connection and row-count diagnostic
│   └── build-worker-assets.js  Builds public/ for Cloudflare Workers
├── worker.js                Cloudflare Worker API and asset router
├── worker/
│   ├── engine.js            Shared game/event engine for the Worker
│   └── http.js              Worker auth, cookies, validation, and responses
├── wrangler.toml            Cloudflare Worker + assets configuration
├── lib/
│   ├── database.js          Supabase profiles + app_state adapter
│   ├── env.js               .env loader shared by the server and diagnostics
│   └── validation.js        Name/email validation helpers
├── css/
│   ├── styles.css           Player app tokens, layout, components, themes, print
│   └── host.css             Host dashboard layout and tables
├── js/
│   ├── main.js              Player app orchestration
│   ├── host.js              Host login, live dashboard, risk controls, certificates, QR studio
│   ├── leaderboard.js       Standalone live leaderboard page
│   ├── certificate-page.js  Certificate download page renderer
│   ├── api.js               Bearer-authenticated event queue and party calls
│   ├── lobby.js             Party lobby UI, polling, turn state, and certificates
│   ├── supabase-client.js   Browser Supabase Auth client
│   ├── avatar-crop.js       Local profile photo crop/zoom/rotate editor
│   ├── profile.js           Local player cache, pass phrase, and account hydration
│   ├── passphrase.js        Five-word sentence generation and validation
│   ├── challenges.js        Random Wordle/Zip challenge selection
│   ├── zip-words.js         Curated Zip words, categories, and accepted sets
│   ├── stage.js             Wordle stage controller
│   ├── zip.js               Word Zip puzzle generation and path game
│   ├── sudoku-core.js       Sudoku generation and uniqueness solver
│   ├── sudoku.js            Sudoku board controller and input
│   ├── game.js              Pure game state and guess evaluation
│   ├── ui.js                Board, keyboard, tile animations, toast
│   ├── qr.js                QR payload parsing, links, serials, PNG generation
│   ├── scanner.js           Camera scanner and image-file decoding
│   ├── storage.js           Local progress, theme, sound, appearance, and track
│   ├── loader.js            Branded loading screen and readiness timing
│   ├── music.js             Looping soundtrack player
│   ├── words.js             Valid guesses, common answers, random answers
│   └── vendor/              Supabase JS, jsQR, qrcode-generator, and licenses
├── assets/
│   ├── fonts/               Bundled Clear Sans weights and license
│   ├── music/               Additional event soundtracks
│   └── *.mp3                Bundled soundtrack files
└── data/
    └── passhunt.json        Optional first-run event seed
```

## Notes

- The custom domain must be handled by Passenger/Node, not served as static files. If `/js/`
  returns Apache 404 or `/` shows a directory listing, the app is not running.
- Quick tunnels get a new origin each time they restart. Update the Supabase **Site URL** and
  **Redirect URLs** when the origin changes.
- The old MySQL tables, `lib/auth.js`, `js/google-auth.js`, and `db/schema.sql` are no longer
  used.
