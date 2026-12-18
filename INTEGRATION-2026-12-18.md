# Falcon integration: Dec 17-18 Codex + Opus 5.5 work (P1-P13)

Branch `integrate/p1-p13-2026-12-18`, changes not committed yet.
Backups: git tag `backup/pre-integration-2026-12-18` (= 04b28c3) and folder `C:\Users\sarip\Downloads\mod\falcon-yedek-2026-12-18` (no node_modules).

## Sources used

- Codex final tree: `Documents\Codex\2026-12-18\p-9-10-11-12-2\outputs\Falcon-P12-Opus.zip` (P1-P4, P7-P12, with Opus combo/placement merged in).
- Opus 5.5 work (P5, P6, BreakPlanner): already in main as commits f8d6b54 and 04b28c3. The `falcon-combo` and `falcon-placement` folders in Downloads\mod are empty; their 18:08 snapshots in the Codex work folder match main HEAD.
- The Codex update package `Falcon-Guncelle.zip` was never applied to main. It was not used: it overwrites whole files.

## Method

Three-way compare per file, base `2a0fc53`, ours = main HEAD, theirs = Falcon-P12-Opus.

- 232 files identical, left alone.
- 42 files changed only by Codex: taken from P12.
- 19 files changed on both sides: merged with `git merge-file`, conflicts resolved by hand.
- Codex built its breaker work on an earlier Opus snapshot. Where P12 only held older Opus text, the newer Opus text was kept (ObjectBreaker comments, AutoPusher comment, PacketReplayer breaker line, Opus tests in breakers.mjs).

## Conflicts resolved

| File | Resolution |
|---|---|
| BreakPlanner.ts, AutoBreaker.ts, DefenseSystem.ts | P12 (Opus planner + Codex P2/P3 changes: chip finish rule, reservePrimaryForEscape, forcedHat reason, Late Tank Veto, isTankSafe(risk)) |
| ObjectBreaker.ts | P12 code (fast primary finisher), Opus comments restored |
| AutoPusher.ts | P12 (late path results checked against trap id, enemy id and goal), Opus comment restored |
| PacketReplayer.ts | Opus version kept (same breaker fields; also handles old logs) |
| tests/breakers.mjs | P12 tests + Opus tests re-added (GH + Daggers chip, Polearm never chips, trap broken by someone else, no tankHoldOff, wasted-tick checks for Dagger and Tank-risk cases) |
| tests/break-planner.mjs, plog-breaker.mjs, verify.mjs, package.json | P12 (Opus content + Codex P2/P11/P12 changes) |

## P13 menu

Compared menu with commit 2bb9fe6 (Dec 16 23:47). Tabs, layout, colors, fonts, icons, CSS, keybinds and defaults are unchanged.

Removed from the menu UI (added Dec 17 04:08, commit c6b745e, "Experimental ... Off = old behavior"):
- Count Sent Fakes Only (CB2), Lean Apple Insta Check (CB1), Lag-Safe Hit Counters (DF1), Skip Zero Knockback Sims (DF3).
- Manual Gather Mouse Aim (`manualGatherAim`, user request). ModManager reads it as off, the old default.
- Performance Mode (`performanceMode`, user request). Rendering now always uses the screen's native pixel density.
- The code paths stay. With no menu item they read as off, which is the old behavior. A saved "on" value for these 4 ids is dropped at the next save.

Kept, because the requested P-stages need them:
- Track Placement Results (P5, default off, `!place`).
- Cache Text Labels (P9 LRU label cache, default off).
- All Age 8/9 Items, refresh of the open menu on change (P8).

Kept, flagged for the user: the Development Analytics description changed on Dec 17 00:14 (b747fd4). The old text said data is sent to a webhook; this build has no upload address. Revert only if wanted.

Renderer and chat log changes from these days are internal (profiling, error isolation, incremental chat updates); no visual change.

## Tests (Node 24.22.3, Rust 1.100, wasm32-unknown-unknown)

- `npm ci`: OK. `npm run wasm:build`: OK; embedded WASM bytes identical to P12.
- `npm run check` (typecheck, build:all, all tests incl. test:wasm): pass.
- `npm run test:stress`, `node tests/sim-wired.mjs --full`, `node tests/release-regression.mjs`: pass.
- 110,000 breaker ticks; 80,000 simulate and 100,000 simTick WASM vs TS comparisons; 4,000 world-churn rounds: pass.
- `plog-breaker.mjs` on two real .fpl logs: runs, separates exits and the death (DIED).
- Built-in browser, local backend: 9 tabs open, toggle saves and restores in localStorage, Escape and close button work, removed toggles absent.
- Bench (offline, one run): breaker tick p50/p95 14.6/47.3 µs (enemy, spike, AutoAttacker), 12.1/40.6 µs (no enemy). AngleFinder 552 objects 1 enemy p50/p95 38.6/52.7 µs.

## Not verified

- tests/browser-smoke.mjs and browser-profile.mjs need the `playwright` package, which is not installed. The menu was checked by hand in the built-in browser instead.
- Live server, real ping, FPS and long-run memory. No performance gain is claimed.
- Adjacent-spike trap case still breaks in 22 ticks with 2 wasted swings (same as the Codex report).

## Outputs

- Userscript: `deployment\falcon.user.js`
- Extension: `deployment\extension\` (manifest.json + falcon.inject.js)
