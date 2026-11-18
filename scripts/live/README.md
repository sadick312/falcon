# Live gameplay test (sandbox.moomodding.io)

A repeatable way to check Falcon in the real game, not in unit tests. You build the **development** bundle
(it has `window.__falconDebug`), inject it into a sandbox page, join a server and run the scenarios below.
`scenarios.js` reads the debug hook and the page's WebSocket and prints one JSON result per scenario.

Files here:

| File                    | What it is                                                                        |
| ----------------------- | --------------------------------------------------------------------------------- |
| `scenarios.js`          | Paste-into-console helper (`window.falconLive`). No dependencies.                 |
| `join.playwright.js`    | Playwright snippet: fresh page, socket tap, inject the dev bundle, join a server. |
| `upgrade.playwright.js` | Playwright snippet: spends the free upgrade points (polearm + musket by default). |
| `results/<date>/`       | Screenshots and `results.md` of one run.                                          |

## 1. Build the development bundle

```bash
npm run mod:build:dev
npm run build:inject --workspace=mod-source
```

This writes `mod-source/dist/falcon-quick-inject.js` with the debug hook. Check:
`grep -c __falconDebug mod-source/dist/falcon-quick-inject.js` prints 1 or more.

**When you are done, rebuild production** (`npm run inject:build`) and check that the same grep prints `0`.
Never share the development bundle.

## 2. Inject and join

Use **one** game tab only: the server allows few connections per IP (close code 4001).

By hand (Chrome):

1. Open `https://sandbox.moomodding.io/`, press F12, Console (type `allow pasting` if Chrome asks).
2. Paste all of `scripts/live/scenarios.js`, Enter. Then run `falconLive.tap()` (counts weapon packets from now on).
3. Paste all of `mod-source/dist/falcon-quick-inject.js`, Enter. Falcon replaces the page.
4. Multiplayer, pick a server with few players (Frankfurt `s1` was used), Join Server, type a name, Join.

With the Playwright MCP: `browser_run_code_unsafe` with `filename` = a copy of `join.playwright.js`
(Playwright only reads files under its own workspace folder, so copy the snippet there and fix the two paths
inside). If a Falcon page is already open, first `browser_navigate` to `about:blank` and accept the
"leave page?" dialog (`browser_handle_dialog`). Then run `upgrade.playwright.js` the same way.

The sandbox gives 9 free upgrade points on join (age 10). Clicking Falcon's upgrade bar: polearm (5) at the first
offer, hunting bow (9) at the second, then musket (15) or repeater crossbow (13) are offered together. The crossbow
(12) was **not** offered on this path.

## 3. Sandbox chat commands (checked live 2026-11-18)

Press Enter, type the command, Enter. `\help` prints:

```
Commands: \f (fight), \a (arena), \b (bot), \c (clear), \v (variant). Admin: \kick, \ban, \unban, \ipban, \unipban, \god
```

- `\b` spawns a bot next to you ("[Bot] Bot spawned next to you!"). The bot stands still and does not attack.
- `\f` alone prints the arena help: `\fight <name|sid> [-r|-u] [rounds] [size]`, `\fight accept|decline|cancel|leave`,
  `\arena status`. It is a duel with **another player**, not with the bot. Don't challenge real players.
- Gold is admin-only, so hats can't be bought (Bull Helmet, Turret Gear, ...).

## 4. Settings for a scenario

The Falcon menu works, but the quickest repeatable way is the test helper:

```js
falconLive.seedSettings({ defenceSystem: true, defenceThreatDetection: true }); // example
```

It merges the values into `localStorage["falcon-settings"]` and turns on Auto Save Configs so they load. It also
merges them into `localStorage["falcon-settings-always"]`, which keeps the Advanced Defence ids and keybinds and wins
on load, so an old value there can't override the seed. It only takes effect after you reload and inject again (step
2). Setting ids are the `id` fields in `mod-source/src/core/menu/content/*.ts`.

## 5. Running a scenario

`falconLive.run(name, { ms })` samples `__falconDebug` every 50 ms for `ms` ms while you (or Playwright) do the
inputs, then prints `[falconLive] {name, setup, expected, actual, pass, evidence}`. `pass` is `true`, `false`, or
`null` (could not decide from the data: look at `evidence`, never count it as PASS). Any console error in the
window makes it `false`. `evidence.weaponTimeline` rows are `[ms, weapon, serverWeapon, lastSwitchReason,
manualOverrideActive]`. `falconLive.stats.perTick` maps a server tick to the weapon ids sent in it, and
`falconLive.stats.callers` counts which Falcon functions sent them. `copy(falconLive.results)` copies all results.

Weapon ids: 0 tool hammer, 5 polearm, 9 hunting bow, 12 crossbow, 13 repeater crossbow, 15 musket.
Default keys: digits pick weapons (and start a manual override), left mouse = Toggle Attacking (Tank Gear),
Space = Bull Spam (hold), Left Shift = Override Automation (hold), E = auto gather.

| Scenario                     | Settings                                                                                                                                                                                 | Do during the window                                                              | Record                                                                                                                                        |
| ---------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| a `a_manualOverride`         | defaults (Always Pick Best on, Resume = reenable)                                                                                                                                        | press `2`, wait 3 s, press `1`                                                    | weapon stays the secondary while active; override clears on `1`. Don't click the mouse: Tank attacking is a documented exemption and switches |
| b hats                       | Classic Hats on (default)                                                                                                                                                                | `falconLive.setSkin(59)` / `setSkin(53)` every frame (see results.md), screenshot | Megalodon drawn; Turret Gear top turns between frames                                                                                         |
| c `c_defenceFight`           | `seedSettings({defenceSystem:true, defenceThreatDetection:true, defencePrediction:true, defenceAttackPrediction:true, defenceTrapEscape:true, defenceMovement:true, defenceDebug:true})` | `\b`, fight it 15 s                                                               | console errors, tick time                                                                                                                     |
| d `d_switchBack`             | `seedSettings({musketInsta:true, selectBestWeapon:false})`, polearm + musket                                                                                                             | `\b`; the insta fires by itself next to the bot                                   | `stats.perTick`: polearm, musket, then back to polearm                                                                                        |
| e (custom `observe`)         | as d plus `"musketInsta:anyRanged": true`, polearm + repeater (`upgrade.playwright.js` with 13)                                                                                          | `\b`                                                                              | a tick with 13 sent by `attack`                                                                                                               |
| f `f_duplicateWeaponPackets` | any                                                                                                                                                                                      | fight / Bull Spam / heal                                                          | ticks with more than one weapon packet, and `stats.callers`                                                                                   |
| g `g_bullSpamOverride`       | defaults                                                                                                                                                                                 | press `2`, hold Space 1.5 s, release, wait 2 s                                    | weapon held after release vs the manual pick                                                                                                  |

Take a screenshot for every scenario and save it under `results/<date>/` (keep each file under 300 KB: JPEG, or
crop). Write the JSON lines and a PASS / FAIL / BLOCKED verdict per scenario into `results/<date>/results.md`.
