# Pass Hunt — The World Stage

An explorace-style booth hunt. Scan a booth QR, solve a fresh Wordle, Word Zip, or 3×3
Sudoku challenge, collect one word of your personal Pass sentence, and present the true pass
at the final gate. A host dashboard tracks players, checkpoint results, answers, and
collected Pass Words from one small Node server.

Pass Hunt uses vanilla JavaScript and CSS in the browser, plus a zero-dependency Node server
for shared event data. There is no build step.

## Run it

Requires Node.js 18 or newer.

```bash
cd Pass_Hunt
npm start
```

Or:

```bash
node server.js
```

Then open:

- **Player app** — <http://localhost:8000/>
- **Host control** — <http://localhost:8000/host>

The server prints the generated host password at startup. It is also stored in
`data/host-password.txt` and is not served by the web server.

Default login:

```text
Username: admin
Password: printed by the server
```

Choose your own password with:

```bash
HOST_PASSWORD=my-staff-password npm start
```

Useful environment variables:

| Variable | Default | Purpose |
| --- | --- | --- |
| `PORT` | `8000` | HTTP port |
| `HOST` | `0.0.0.0` | Network interface to bind |
| `HOST_PASSWORD` | generated | Override the saved host password |

The server also loads a local `.env` file from the project root at startup. Values already
present in the environment take precedence, so cPanel/Passenger settings override `.env`.
`.env` is gitignored; keep it out of any public web root.

### Camera notes

The in-app camera uses `getUserMedia`, which browsers only allow on `localhost` or over
HTTPS. On a LAN over plain HTTP, players can still upload a saved QR image or enter the
manual booth code.

For phone camera scanning at a real event, serve the app through HTTPS with a trusted
certificate or a trusted HTTPS tunnel/reverse proxy. Open the host page from the same
public/LAN URL that players will use so generated QR links point to the right origin.

### Google sign-in

On first load, players get a Google check-in modal with a draggable Google switch. A
successful sign-in uses their Google name; the email and profile picture are stored on the
device for future account UI. **Continue without Google** creates a guest profile instead.

Google sign-in needs an OAuth 2.0 **Web application** client ID:

1. Create the client in the Google Cloud Console.
2. Add your player origin under **Authorized JavaScript origins**, for example
   `http://localhost:8000` and your public HTTPS origin.
3. Configure the client ID with either:

```bash
GOOGLE_CLIENT_ID=your-client-id.apps.googleusercontent.com npm start
```

or write it to:

```text
data/google-client-id.txt
```

Reload the player app after configuring it. If no client ID is set, the switch is disabled
and players can still continue as guests. Existing local player profiles skip the modal; use
a private window or clear site data to test the first-load flow. If the Google OAuth app is
still in testing mode, add the Google accounts you want to allow as test users.

Google tokens are used only to fetch the player's name, email, and picture. The token is
revoked immediately and is not stored; the profile fields are saved on the device only.

Quick tunnels get a new origin each time they restart. Add the current tunnel origin to the
Google client before testing, or use a stable domain for the event.

## The player flow

1. **Check-in** — slide the Google switch to sign in, or continue as a guest. The display
   name stays on the device and appears on the host dashboard.
2. **Scan** — use the camera, upload a booth QR image, or enter a manual code.
3. **Welcome** — the app checks you in and explains the challenge.
4. **Stage** — solve the challenge. Every run gets a fresh random word or Sudoku grid.
5. **Pass Word** — the first time you clear a booth, one word of your personal five-word
   sentence is revealed. Replaying the booth gives a new challenge but does not replace that
   Pass Word.
6. **Pass** — after collecting all five Pass Words, write the sentence on the pass screen.
   Word order and punctuation do not matter; the app checks that the words are correct.

Each player gets a different Pass sentence. The sentence is generated once for that player
and stays on their device.

## Personal settings

The top bar of the home screen has a language placeholder (`EN`, read-only for now), a
settings gear, a light/dark switch, and the music toggle.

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

All hunt data is stored in:

```text
data/passhunt.json
```

The generated host password is stored separately in:

```text
data/host-password.txt
```

Both files are excluded from the static file allowlist and from Git through `.gitignore`.
Back up `data/` to preserve an event.

To start fresh:

```bash
# Stop the server, then:
rm data/passhunt.json
npm start
```

The host password stays unless you delete `data/host-password.txt` or set
`HOST_PASSWORD`.

## Features

- Responsive home, scanner, stage, true-pass, and host dashboard screens.
- Endless Wordle with random answers, duplicate-letter scoring, and green/yellow/grey/white
  feedback.
- Word Zip with 5–7 checkpoint letters, random words, full-grid path tracing, and progressive
  hints.
- 3×3 Sudoku with a fresh easy 9×9 grid, unique solution, wrong-placement feedback, and an
  on-screen number pad.
- Per-player five-word Pass sentences and a final order-insensitive sentence check.
- Google sign-in check-in with a draggable switch, plus a guest fallback.
- Player profiles, shared server data, and host analytics.
- Monochrome light and dark themes.
- Looping soundtrack from the project MP3, with a persisted sound toggle.
- Camera scanning, image-upload decoding, manual check-in, and graceful camera errors.
- Persisted display name, Pass Words, sentence state, theme, and sound.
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
├── server.js                Static server, API, host auth, JSON persistence
├── package.json
├── css/
│   ├── styles.css           Player app tokens, layout, components, themes, print
│   └── host.css             Host dashboard layout and tables
├── js/
│   ├── main.js              Player app orchestration
│   ├── host.js              Host login, dashboard, QR studio
│   ├── api.js               Player event queue
│   ├── google-auth.js       Google Identity Services sign-in
│   ├── profile.js           Local player identity and Pass sentence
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
│   ├── storage.js           Local progress, sentence, theme, sound, appearance, track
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
├── data/                    Runtime JSON data and host password (not committed)
└── README.md
```

## Notes

- The server is intended for a trusted event network. Use HTTPS, a strong host password, and
  network access controls before exposing it publicly.
- Host data includes player display names, attempts, guesses, Pass Words, and challenge
  results. Treat `data/passhunt.json` accordingly.
- Booth QRs and manual codes no longer contain a fixed challenge word for new booths. The
  player app generates the Wordle/Zip word and Sudoku grid on each run; the server records
  the word used for word games. Legacy fixed QR codes still contain their word.
- Saved Pass Words and sentence verification live in the browser. The host dashboard’s copy
  of the awarded words is the server-side event record; the pass QR is generated from the
  browser’s saved words.
- If the API server is unreachable, the player app can still run a challenge locally, but
  that attempt will not appear on the host dashboard.
- The soundtrack file is supplied separately from the code. You are responsible for making
  sure you have the rights to use it.
- The guess list comes from [tabatkins/wordle-list](https://github.com/tabatkins/wordle-list)
  under the MIT License in `assets/word-list-LICENSE`.
- Clear Sans is bundled under the Apache 2.0 License in `assets/fonts/LICENSE`.
- QR decoding uses [jsQR](https://github.com/cozmo/jsQR) under the Apache 2.0 License in
  `js/vendor/LICENSE-jsQR`.
- QR generation uses [qrcode-generator](https://github.com/kazuhikoarase/qrcode-generator)
  under the MIT License in `js/vendor/LICENSE-qrcode-generator`.
- Camera frames are processed on the device and are never uploaded. Guesses and progress are
  sent to the local host server; there are no third-party requests.
