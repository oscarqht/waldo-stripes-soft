# Waldo Stripes Soft

A fully code-created 3D find-the-things-in-the-crowd game that runs on your own machine: a miniature
seaside festival town with twelve connected districts, about 10,700 animated people, 161 authored
little stories and thousands of procedural props, in a six-colour soft palette. There are no image
assets and no downloaded models. Every mesh, pattern and animation is generated from source.

![The festival town at the start of a game](docs/screenshot.jpg)

You look down on the town at a fixed scale and pan around to find five small things, such as a teddy
bear, a red balloon, a lost boot, a watering can or a kite. They are listed along the bottom of the
screen with their names and little 3D pictures. Every visit picks five of thirteen code-built things
and hides them in five different districts, never on the opening screen. If you get stuck, the Hint
button finds one for you.

## Run it

You need [Node.js](https://nodejs.org) 22 (22.12 or newer), 24, or 26 and later.

```bash
npm install
npm run dev
```

Then open <http://127.0.0.1:5180>. To play the optimised build instead:

```bash
npm run build
npm run preview
```

and open <http://127.0.0.1:5181>.

Nothing is sent anywhere. The game makes no request to any other machine, and it has no accounts,
analytics or advertising.

## Play

- **Start:** a small how-to-play card opens every visit. The clock starts when you press Start.
  Until then the town cannot be moved or clicked (the crowd keeps moving behind the card).
- **Look around:** drag, two-finger touchpad scroll, or arrow keys / WASD.
- **Zoom:** mouse wheel, touchpad pinch, or two-finger pinch on a touchscreen, from 0.35x to 4x the
  normal scale, about the cursor or fingers. Browser page zoom gestures are taken over by the game on
  its canvas.
- **Find:** click or tap one of the listed things when you spot it. Its entry in the list lights up
  with a tick, and the thing itself glows in the town with a tick over it. Clicking anything else,
  Waldo included, counts as a wrong click; clicking something you already found does nothing.
- **Hint:** the Hint button next to the counter ticks off the not-yet-found thing closest to the
  middle of your view, exactly as if you had clicked it, and glides the view onto it (zooming back in
  to at least the normal scale). It never counts as a wrong click, but the win card shows how many
  hints you used. It is greyed out once everything is found.
- **Win:** when all five are found the clock stops and a card shows your time and wrong clicks (and
  hints used, if any).
- **New scene:** refresh the page. Every visit gets a fresh random seed, a varied arrangement and
  five new things in new places.

## Leaderboard

The game no longer shows a leaderboard: there is no top ten on screen and no form to save a time.
The local leaderboard server (`server/leaderboard/*`, `shared/leaderboard.ts`) and its browser
client (`src/ui/leaderboard/*`) are still in the repository and still tested, but nothing in the
game uses them. The server still answers on `/api/leaderboard` and keeps any times in
`data/leaderboard.json` (or wherever `WALDO_LEADERBOARD_FILE` points).

## Security

The game is built to be run on the machine you play it on, and the defaults reflect that:

- **This machine only.** Both servers listen on `127.0.0.1`. Other devices on your network cannot
  reach them.
- **Other websites cannot use your board.** A page from another site, open in the same browser,
  could try to call a server on your machine. The leaderboard refuses every request that a browser
  marks as coming from another site's page (`server/leaderboard/origin.ts`), the server gives no
  other origin permission to read its answers, and it does not answer under any other host name.
- **Everything received is treated as untrusted.** Submissions are validated with zod, limited to
  1 KB and rate-limited. Usernames are cleaned of control characters, invisible characters and
  angle brackets, and are only ever put on the page as text. The saved-times file is checked the
  same way every time it is read.
- **The page loads only its own files.** A content security policy forbids outside scripts, frames
  and requests (`vite.config.ts`).
- **No secrets.** The project has no API keys, tokens or accounts, and needs none.

If you change `HOST` in `vite.config.ts` or put the game on a public server, you are outside what
this setup was designed for. The rate limits assume one trusted machine, the leaderboard has no
moderation tools, and you would need to serve the page over HTTPS and decide who may save times.
The developer switches turn themselves off on any host that is not local.

Found a security problem? Please open an issue, or contact the maintainer privately if it should
not be public yet.

## Develop

```bash
npm test                          # unit tests: generation, placement, clips, props, leaderboard
npx playwright install chromium   # once
npm run test:e2e                  # gameplay tests against the production build, headless
npm run typecheck
```

The gameplay tests start their own server on port 5182 with an in-memory leaderboard, so they never
add test names to your saved times.

Developer switches in the address work on localhost only: `?dev` installs inspection hooks on
`window.__waldo`, `?seed=anything` reproduces a scene and its five things,
`?quality=low|medium|high` pins the render quality, and `?noStatics=1`,
`?noCrowd=1` and similar isolate parts of the render (`src/dev/debugParams.ts`, `src/main.ts`).

```bash
node scripts/bench.mjs http://127.0.0.1:5181 60 bench-2 desktop   # frame pacing (needs `npm run preview`)
npm run zfight -- seed-a seed-b                                   # coincident surfaces that would flicker
```

The benchmark opens a browser window and writes its results to `bench-results/`. Measured numbers,
method and caveats are in [PERFORMANCE.md](PERFORMANCE.md).

## How it is built

TypeScript (strict), [Three.js](https://threejs.org) and [Vite](https://vite.dev). No framework.

| Area | Where | Notes |
| --- | --- | --- |
| Geometry kit | `src/core/geo.ts` | Immutable vertex-coloured meshes; `detail()` / `farOnly()` tag level of detail |
| Palette | `src/core/palette.ts` | The six colour tokens plus controlled light/shade derivations |
| Prop libraries | `src/props/*` | About 730 registered props and parametric builders (houses, stalls, bridges, rides, boats, trees…) |
| Things to find | `src/props/finds/index.ts`, `src/world/findItems.ts` | The thirteen findable things; their meshes, pick ids, glow and thumbnails |
| Crowd | `src/crowd/*` | One GPU-posed rig, 291 baked clips, about 280 wearable/holdable options, analytic motion |
| World | `src/world/*` | Town plan, district authoring kit, static batching, moving props, density pass, depth separation |
| Districts | `src/world/districts/*` | One authored module per district (stories, routes, staging) |
| Game | `src/game/*` | Seeded composition, item placement verified against the render, GPU picking |
| Rendering | `src/render/*` | Engine loop, orthographic pan camera, shared world material |
| HUD | `src/ui/*` | Clock, list of things to find, tick markers, how-to-play card, win card |
| Leaderboard contract | `shared/leaderboard.ts` | Types, limits, name cleaning and ordering used by browser and server |
| Leaderboard server | `server/leaderboard/*` | Request handling, validation, rate limits, the saved-times file, the Vite plugin that mounts it |
| Dev tools | `src/dev/devTools.ts` | Only with `?dev` on localhost: counts, picking probes, benchmark (`?dev=free` adds a free camera) |

### Tuning notes

- Game scale: `basePpm()` in `src/game/composition.ts` (34 px per metre on desktop, less on phones).
- Crowd density top-up: `FILL_DENSITY` in `src/world/town.ts`.
- Quality is locked to medium (`Engine` in `src/render/engine.ts`); `?quality=low|high` overrides it
  for measurements.
- Item fairness thresholds (`MIN_ITEM_VISIBLE`, `MIN_ITEM_PIXELS`, `ITEM_CLEARANCE`) are in
  `src/game/game.ts`: a spot is only accepted if the thing is measurably visible in the id buffer at
  several crowd moments, rests on supported ground clear of buildings and people, and sits in the
  clear part of the screen when the view is centred on it.
- With `?dev`, `window.__waldo.items()` lists the five things (spoilers), `focusItem(i)` pans to one
  and `itemHitPoint(i)` gives a screen point that clicks it.

## Known limitations

- Browsers do not say whether a wheel event came from a mouse or a touchpad, so the game guesses
  from the event (notch-sized steps zoom, small or sideways steps pan; `wheelSource()` in
  `src/render/cameraRig.ts`). Unusual mice or touchpad drivers may get the other behaviour.
- The HUD is intentionally minimal: there are no on-screen pause, reduced-motion or quality
  controls. Pause and reduced motion are implemented and tested through the game API. The game
  always starts fully animated: it does not switch to reduced motion from the OS setting, because
  the overlay offers no way to switch it back.
- Performance was measured on one machine (Apple M3, Chromium). See PERFORMANCE.md for what was and
  was not verified. A GPU is expected; software rendering will be slow.
- A few authored details may show small placement flaws (props slightly floating or intersecting).
  The districts were spot-checked, not exhaustively inspected.

## License

[MIT](LICENSE).

This is an independent fan project. It is not affiliated with, endorsed by or connected to the
owners or publishers of *Where's Wally?* / *Where's Waldo?*.
