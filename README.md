# Pass Hunt — The World Stage

An explorace-style booth hunt. Scan a booth QR, solve a fresh Wordle, Word Zip, or 3×3
Sudoku challenge, collect one word of your personal Pass sentence, and present the true pass
at the final gate. A host dashboard tracks players, checkpoint results, answers, and
collected Pass Words from one small Node server.

Pass Hunt uses vanilla JavaScript and CSS in the browser, plus a Node server backed by MySQL
for accounts and event data. There is no build step.

## Run it

Requires Node.js 18 or newer and a MySQL/MariaDB database (cPanel MySQL is supported).

1. Create a MySQL database and user in cPanel.
2. Install dependencies:

```bash
cd Pass_Hunt
npm install
```

3. Copy the environment template and fill in the real values:

```bash
cp .env.example .env
```

```dotenv
NODE_ENV=production
PORT=8000
HOST=0.0.0.0
DB_HOST=localhost
DB_PORT=3306
DB_NAME=cpaneluser_passhunt
DB_USER=cpaneluser_passhunt
DB_PASSWORD=the-database-password
DB_ALLOW_PUBLIC_KEY_RETRIEVAL=true
HOST_USER=admin
HOST_PASSWORD=a-strong-host-password
GOOGLE_CLIENT_ID=your-client-id.apps.googleusercontent.com
PLAYER_SESSION_DAYS=30
```

4. Start the app:

```bash
npm start
```

Or:

```bash
node server.js
```

The server creates its MySQL tables automatically on first start. If the database user does
not have `CREATE TABLE` permission, import `db/schema.sql` through phpMyAdmin first.

When the state table is empty and `data/passhunt.json` exists, the server imports the old
JSON event data once. After that, MySQL is the source of truth and the JSON file can be
removed.

Then open:

- **Player app** — <http://localhost:8000/>
- **Host control** — <http://localhost:8000/host>

Host credentials come from `.env`:

```text
HOST_USER / HOST_PASSWORD
```

The server loads `.env` from the project root. Values already present in the environment
take precedence, so cPanel/Passenger settings override `.env`. `.env` is gitignored and is
never served by the static file handler.

Environment variables:

| Variable | Default | Purpose |
| --- | --- | --- |
| `PORT` | `8000` | HTTP port |
| `HOST` | `0.0.0.0` | Network interface to bind |
| `NODE_ENV` | `production` in deployment | Use `production` on cPanel; `development` enables the local JSON fallback |
| `HOST_USER` | `admin` | Host dashboard username |
| `HOST_PASSWORD` | required in production | Host dashboard password |
| `DB_HOST` | required in production | MySQL host |
| `DB_PORT` | `3306` | MySQL port |
| `DB_NAME` | required in production | MySQL database |
| `DB_USER` | required in production | MySQL user |
| `DB_PASSWORD` | required in production | MySQL password |
| `DB_CONNECTION_LIMIT` | `5` | MySQL pool size |
| `DB_SSL` | `false` | Enable SSL for MySQL |
| `DB_ALLOW_PUBLIC_KEY_RETRIEVAL` | `true` | Allow MySQL 8 caching_sha2 authentication on localhost/private DBs |
| `GOOGLE_CLIENT_ID` | empty | Google OAuth web client ID |
| `PLAYER_SESSION_DAYS` | `30` | Player session lifetime |
| `COOKIE_SECURE` | auto on HTTPS | Force Secure cookies |

### cPanel deployment

0. Back up `data/passhunt.json` and stop the old Node app so it cannot write to the JSON
   file during the migration.
1. In cPanel, create a MySQL database and MySQL user, and give that user all privileges on
   the database.
2. Upload the project outside `public_html` if possible. Keep `.env`, `data/`, `lib/`, and
   `db/` out of any directly public directory.
3. In **Setup Node.js App**, set the application root to the project folder, the startup file
   to `server.js`, and run **Run NPM Install** (or `npm install` over SSH).
4. Create the production `.env` with the database, host login, and Google values.
5. Restart the Node application, then open `/health` and `/api/config` to verify it.
6. The first start imports an existing `data/passhunt.json` into MySQL. After confirming the
   host dashboard has the old data, delete the JSON file.
7. Use HTTPS on the custom domain. Cookies are automatically marked `Secure` in production.

If MySQL reports that the application user cannot create tables, import `db/schema.sql`
through phpMyAdmin and restart.

If Apache serves the application folder directly, disable directory listings and deny
dotfiles, `data/`, `lib/`, and `db/`. The safest option is to keep `.env` outside
`public_html` entirely.

A correct production startup banner includes **Storage MySQL**. If it says
`development JSON + in-memory accounts`, the production `.env` is not being loaded or the
`DB_*` variables are incomplete. If the app cannot start at all in production, it is
intentionally refusing to fall back to local storage.

### Camera notes

The in-app camera uses `getUserMedia`, which browsers only allow on `localhost` or over
HTTPS. On a LAN over plain HTTP, players can still upload a saved QR image or enter the
manual booth code.

For phone camera scanning at a real event, serve the app through HTTPS with a trusted
certificate or a trusted HTTPS tunnel/reverse proxy. Open the host page from the same
public/LAN URL that players will use so generated QR links point to the right origin.

### Google sign-in and manual accounts

On first load, players must authenticate. They can either:

- Drag the Google switch to sign in with Google, or
- Use **email & password** to create an account or log in.

There is no guest bypass. A successful account gets a server-stored profile (name, email,
avatar, and Pass phrase) and an HttpOnly session cookie. Event attempts are linked to the
server-side account, not to a client-supplied player ID.

Older browser-only profiles are not accounts. After this deployment, players register or
log in once; when they do so in the same browser, their existing local Pass phrase and
cleared-booth progress are merged into the account.

Manual passwords use Node's **scrypt** with a random per-user salt and are never stored in
plain text. Login and registration are rate-limited, login errors are generic, sessions are
hashed in the `sessions` table, and cookies are `HttpOnly`, `SameSite=Lax`, and `Secure` on
HTTPS.

Google sign-in needs an OAuth 2.0 **Web application** client ID:

1. Create the client in the Google Cloud Console.
2. Add your player origin under **Authorized JavaScript origins**, for example
   `http://localhost:8000` and your public HTTPS origin.
3. Put the client ID in `.env`:

```dotenv
GOOGLE_CLIENT_ID=your-client-id.apps.googleusercontent.com
```

The client obtains a Google access token; the server verifies it against Google's tokeninfo
and userinfo endpoints before creating the account. The access token is revoked after use
and is not stored. If no client ID is set, Google sign-in is disabled but manual email/password
accounts still work.

If the Google OAuth app is still in testing mode, add the Google accounts you want to allow
as test users. Quick tunnels get a new origin each time they restart, so update the Google
authorized origin or use a stable domain for the event.

The avatar beside the settings gear opens a read-only profile showing the account name and
email. Profile photos can be cropped, zoomed, rotated, and saved to the account. They are
stored in MySQL as a small JPEG data URL and also cached locally.

## The player flow

1. **Check-in** — slide the Google switch to sign in, or create/log in with email and
   password. The account name appears on the host dashboard.
2. **Scan** — use the camera, upload a booth QR image, or enter a manual code.
3. **Welcome** — the app checks you in and explains the challenge.
4. **Stage** — solve the challenge. Every run gets a fresh random word or Sudoku grid.
5. **Pass Word** — the first time you clear a booth, one word of your personal five-word
   sentence is revealed. Replaying the booth gives a new challenge but does not replace that
   Pass Word.
6. **Pass** — after collecting all five Pass Words, write the sentence on the pass screen.
   Word order and punctuation do not matter; the app checks that the words are correct.

Each player account gets a five-word Pass sentence. The phrase is stored with the account
so it can follow the player to another signed-in device, while local progress is merged with
the account's server-recorded clears.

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

### 3×3 Sudoku booth

- A fresh 9×9 Sudoku grid with 3×3 boxes on every run.
- Fill every row, column, and 3×3 box with the digits 1–9 exactly once.
- The difficulty stays fixed and easy: every puzzle has **38 givens** and one unique solution.
- Select a cell, then use the number pad or press 1–9. Arrow keys move, Backspace clears.
- Wrong placements are marked in red with a message explaining the conflict. There is no
  fail state, so players can keep correcting until the grid is complete.
- Mistakes are recorded, but do not affect the Pass Word.

## Pass Words and the final sentence

Each player receives a unique five-word grammatical sentence generated at check-in. Its
words are the Pass Words awarded for cleared booths.

- The first five **distinct** booths cleared award the five words.
- Clearing the same booth again does not generate a second Pass Word.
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

- Choose **Wordle**, **Word Zip**, or **Sudoku 3×3**.
- Set the booth ID and optional stage name.
- Choose **5, 6, or 7 Zip checkpoint letters** for Word Zip.
- Generate and download a booth QR.
- Copy the manual fallback code.
- Register the booth so it counts toward pass progress.

There is no fixed “secret word” field anymore. Challenge words and Sudoku grids are generated
fresh by the player app on every run. The host dashboard records the actual word used for
each word attempt, plus Sudoku clears, mistakes, and completion time.

The dashboard includes:

- Overall player progress and collected Pass Words.
- Checkpoint results and leaderboards.
- Latest answers, Zip completions, and Sudoku grid clears.
- Pass-ready status.
- Auto-refresh and a manual refresh button.

A dedicated completion-time leaderboard is a future module. Attempt start/finish times are
already stored in the server data for that future work.

## QR and manual code formats

New random-challenge booths use:

```text
http://localhost:8000/?booth=W1&game=wordle&title=World%20Stage%2001
http://localhost:8000/?booth=W2&game=zip&letters=6&title=Zip%20Stage%2002
http://localhost:8000/?booth=W3&game=sudoku&title=Sudoku%20Stage%2003

W1-W
W2-Z6
W3-S
```

Legacy fixed-word links and codes are still accepted:

```text
http://localhost:8000/?booth=W1&word=CRANE&title=World%20Stage%2001
PASSHUNT:v1:W1:CRANE:World%20Stage%2001
W1-CRANE
W2-Z-SLATE
```

The pass encodes the collected Pass Words:

```text
PASSHUNT:PASS:PH-XXXXXX:W1-word.W2-word...
```

## Data and reset

In production, all data lives in MySQL:

- `users` — manual and Google accounts, scrypt password hashes, profile data, Pass phrases.
- `sessions` — SHA-256 hashed session tokens and expiry times.
- `app_state` — event state document containing players, booths, attempts, and guesses.

`.env` holds the database credentials, host credentials, and Google client ID. It is
gitignored and never served by the static handler.

For local development with no `DB_*` values, the server falls back to
`data/passhunt.json` for event state and keeps development accounts/sessions in memory. Do
not use that fallback in production.

To start a fresh event, empty the three tables (or drop and recreate them). To reset only
the host password or Google login, edit `.env`.

The old JSON file can be kept as a backup. It is imported into `app_state` automatically
only when that table is empty. After migrating, remove the obsolete
`data/host-password.txt` and `data/google-client-id.txt` files if they exist; credentials and
the Google client ID now live in `.env`.

## Database schema

The server uses three MySQL tables. `db/schema.sql` contains the same schema for phpMyAdmin.

### `users`

One row per manual or Google account:

```sql
id              BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY
player_id       VARCHAR(40) UNIQUE       -- P-… or G-… used by event records
name            VARCHAR(64)
email           VARCHAR(190)
email_normalized VARCHAR(190)
password_hash   VARCHAR(255) NULL        -- scrypt hash for manual accounts
google_sub      VARCHAR(64) NULL UNIQUE  -- Google subject for Google accounts
picture         MEDIUMTEXT NULL          -- cropped data URL or Google image URL
google_picture  MEDIUMTEXT NULL
provider        VARCHAR(16)              -- manual / google
pass_phrase     LONGTEXT NULL            -- JSON array of five words
created_at      VARCHAR(24)
last_login      VARCHAR(24)
```

Unique constraints:

```sql
UNIQUE (player_id)
UNIQUE (google_sub)
UNIQUE (provider, email_normalized)
```

### `sessions`

One row per login session:

```sql
token_hash  CHAR(64) PRIMARY KEY          -- SHA-256 of the HttpOnly cookie token
user_id     BIGINT UNSIGNED NOT NULL      -- FK -> users.id, ON DELETE CASCADE
created_at  VARCHAR(24)
expires_at  VARCHAR(24)
INDEX (user_id)
INDEX (expires_at)
```

### `app_state`

One event-state document:

```sql
id          TINYINT UNSIGNED PRIMARY KEY  -- always 1
state       LONGTEXT NOT NULL             -- JSON document
updated_at  VARCHAR(24)
```

The `state` JSON has this shape:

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
  "nextAttempt": 2
}
```

Accounts and sessions are normalized; event data is kept as a JSON document so the
existing host dashboard and migration behavior stay compatible. If you later need SQL
reporting per attempt or per guess, the event document can be normalized into dedicated
tables without changing the browser API.

Useful inspection queries:

```sql
SELECT id, player_id, name, email, provider, last_login FROM users;
SELECT user_id, created_at, expires_at FROM sessions;
SELECT state FROM app_state WHERE id = 1;
```

## Security notes

- Manual passwords are hashed with scrypt and a unique 16-byte salt.
- Player sessions use random 256-bit tokens; only SHA-256 token hashes are stored in MySQL.
- Player cookies are HttpOnly, SameSite=Lax, and Secure on HTTPS; host cookies use the same
  policy. State-changing API requests also check their `Origin`.
- Login and registration failures are rate-limited, and login responses are generic.
- Player event writes use the authenticated account identity; client-supplied player IDs
  are ignored.
- Google access tokens are verified by the server with Google tokeninfo/userinfo before an
  account is created. The audience must match `GOOGLE_CLIENT_ID`.
- All SQL uses parameterized queries, and profile photo uploads are type/size validated.
- Responses include CSP, frame, referrer, permissions, and MIME-sniffing protections.
- `.env` is gitignored and is not in the Node static allowlist.

Not included yet: email verification for manual accounts, password reset, 2FA, and account
linking between a manual account and a Google account with the same email. Add those before
treating this as a high-risk public identity system.

## Features

- Responsive home, scanner, stage, true-pass, and host dashboard screens.
- Endless Wordle with random answers, duplicate-letter scoring, and green/yellow/grey/white
  feedback.
- Word Zip with 5–7 checkpoint letters, random words, full-grid path tracing, and progressive
  hints.
- 3×3 Sudoku with a fresh easy 9×9 grid, unique solution, wrong-placement feedback, and an
  on-screen number pad.
- Per-player five-word Pass sentences and a final order-insensitive sentence check.
- Google sign-in with a draggable switch, plus manual email/password registration and login.
- Server-side accounts with scrypt password hashes, hashed sessions, rate limits, and
  HttpOnly/SameSite cookies.
- Read-only player profile with name, email, and a crop/zoom/rotate avatar editor saved to
  the account.
- Player accounts, shared MySQL event data, and host analytics.
- Monochrome light and dark themes.
- Looping soundtrack from the project MP3, with a persisted sound toggle.
- Camera scanning, image-upload decoding, manual check-in, and graceful camera errors.
- Server-persisted account profiles and Pass phrase, plus local theme, sound, and
  appearance preferences.
- Native accessible dialogs, live status messages, keyboard support, and reduced-motion
  handling.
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
├── server.js                Static server, API, player/host auth, MySQL persistence
├── package.json
├── package-lock.json
├── .env.example             Environment template (copy to .env)
├── db/
│   └── schema.sql           MySQL schema for phpMyAdmin import
├── lib/
│   ├── auth.js              scrypt hashing, sessions, Google verification
│   └── database.js          MySQL and development storage backends
├── css/
│   ├── styles.css           Player app tokens, layout, components, themes, print
│   └── host.css             Host dashboard layout and tables
├── js/
│   ├── main.js              Player app orchestration
│   ├── host.js              Host login, dashboard, QR studio
│   ├── api.js               Player event queue
│   ├── google-auth.js       Google Identity Services sign-in
│   ├── avatar-crop.js       Local profile photo crop/zoom/rotate editor
│   ├── profile.js           Local player cache, pass phrase, and account hydration
│   ├── passphrase.js        Five-word sentence generation and validation
│   ├── challenges.js        Random Wordle/Zip challenge selection
│   ├── zip-words.js         Curated Zip words, categories, and accepted sets
│   ├── stage.js             Wordle stage controller
│   ├── zip.js               Word Zip puzzle generation and path game
│   ├── sudoku-core.js       3×3 Sudoku generation and uniqueness solver
│   ├── sudoku.js            3×3 Sudoku board controller and input
│   ├── game.js              Pure game state and guess evaluation
│   ├── ui.js                Board, keyboard, tile animations, toast
│   ├── qr.js                QR payload parsing, links, serials, PNG generation
│   ├── scanner.js           Camera scanner and image-file decoding
│   ├── storage.js           Local progress, theme, sound, appearance, and track
│   ├── loader.js            Branded loading screen and readiness timing
│   ├── music.js             Looping soundtrack player
│   ├── words.js             Valid guesses, common answers, random answers
│   └── vendor/              jsQR and qrcode-generator plus licenses
├── assets/
│   ├── fonts/               Bundled Clear Sans weights and license
│   ├── music/               Additional event soundtracks
│   ├── Megalovania.mp3      Default looping soundtrack
│   ├── favicon.svg
│   └── word-list-LICENSE
├── data/                    Development JSON state and optional first-run MySQL seed
└── README.md
```

## Notes

- The server is intended for a trusted event network. Use HTTPS, a strong host password, and
  network access controls before exposing it publicly.
- MySQL contains account emails, scrypt password hashes, session hashes, profile photos,
  player names, attempts, guesses, Pass Words, and challenge results. Protect the database
  and `.env`; restrict remote MySQL access.
- Use HTTPS for account login. Player cookies are HttpOnly, SameSite=Lax, and Secure when
  HTTPS is detected or `NODE_ENV=production`.
- Booth QRs and manual codes no longer contain a fixed challenge word for new booths. The
  player app generates the Wordle/Zip word and Sudoku grid on each run; the server records
  the word used for word games. Legacy fixed QR codes still contain their word.
- Pass phrases and server-recorded clears are restored from the account at login. Sentence
  verification remains a local UI state. The pass QR is generated from the restored words.
- If the API server is unreachable, account login and score recording are unavailable.
- The soundtrack file is supplied separately from the code. You are responsible for making
  sure you have the rights to use it.
- The guess list comes from [tabatkins/wordle-list](https://github.com/tabatkins/wordle-list)
  under the MIT License in `assets/word-list-LICENSE`.
- The hamster wheel loading animation is from
  [Uiverse.io by Nawsome](https://uiverse.io/Nawsome/wet-mayfly-23) under the MIT License.
- Clear Sans is bundled under the Apache 2.0 License in `assets/fonts/LICENSE`.
- QR decoding uses [jsQR](https://github.com/cozmo/jsQR) under the Apache 2.0 License in
  `js/vendor/LICENSE-jsQR`.
- QR generation uses [qrcode-generator](https://github.com/kazuhikoarase/qrcode-generator)
  under the MIT License in `js/vendor/LICENSE-qrcode-generator`.
- Camera frames are processed on the device and are never uploaded. Guesses and progress are
  sent to the local host server; there are no third-party requests.
