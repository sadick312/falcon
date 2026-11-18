# Live test 2026-11-18

- Where: `sandbox.moomodding.io`, Frankfurt `s1` (`wss://s1.moomodding.io`), one Playwright (Chromium) tab, guest
  name `livetest`. 2 to 4 real players were on the server; none came near us.
- Build: development bundle (`npm run mod:build:dev` + `build:inject`, 760 KB, `__falconDebug` present), built from
  the `claude/v4` worktree at `f1c22bc` while another agent was editing files there (its later commits, up to
  `84d03d1`, are **not** in the tested bundle).
- Injection: `scenarios.js` then `falconLive.tap()`, then the bundle, through Playwright `addScriptTag` (same as a
  console paste). `join.playwright.js` / `upgrade.playwright.js` did the rest.
- Weapons: the 9 free points, polearm (5) + hunting bow (9) + musket (15); for scenario e polearm + repeater (13).

## Results

| #   | Scenario                                               | Verdict                                    | Evidence                                                  |
| --- | ------------------------------------------------------ | ------------------------------------------ | --------------------------------------------------------- |
| a   | Manual override (digit key)                            | **PASS**                                   | `a-override-on.jpg`, `a-override-off.jpg`, JSON a.2       |
| b   | Classic Hats spin, Megalodon (59)                      | **PASS**                                   | `b-hat0.png`, `b-megalodon59.png`, `b-turret53-0/1/2.png` |
| c   | Advanced Defence in a bot fight                        | **PASS** (no errors) / escape **BLOCKED**  | `c-*.jpg`, JSON c                                         |
| d   | Switch back after a musket shot (Always Pick Best off) | **PASS**; switchBack options **BLOCKED**   | `d-musket-insta.jpg`, packets d                           |
| e   | Musket Insta "Any Ranged Weapon"                       | repeater **PASS**, crossbow **BLOCKED**    | `e-repeater.jpg`, JSON e                                  |
| f   | Duplicate weapon packets per tick                      | **FAIL** (2 to 4 per tick seen)            | JSON f, a.1, g; `f-bullspam.jpg`                          |
| g   | Bull Spam during manual override                       | **FAIL** (bug confirmed: stays on primary) | `g-bull-held.jpg`, `g-after-release.jpg`, JSON g          |

Console errors: none from Falcon in any window. The only page error was
`Failed to load resource: 404 ... /img/animals/pig_1.png` (the site's own asset).

### a. Manual override

- a.1 (first try, invalid): I also clicked the left mouse button. That is Toggle Attacking (Tank Gear), a
  documented exemption, and it switched to the polearm with reason `tank` while the override stayed active.
  Timeline `[0,5,"best",off] [809,15,"best",on] [3625,5,"tank",on] [4474,5,"tank",off]`. Not a bug.
  The helper's check now ignores the documented exemptions (tank, bull, grind, autoBreak).
- a.2 (clean): press `2`, wait 3 s, press `1`:
  `"actual":"override weapon 15, 58 samples active, 0 samples with another weapon by automation, cleared afterwards: true","pass":true`,
  timeline `[0,5,5,"reload",false] [745,15,5,"reload",true] [861,15,15,"reload",true] [3860,5,15,"reload",false] [3961,5,5,"reload",false]`.
- Limit: nothing in the 3 s competed for the weapon (idle, no enemy), so "automation stops switching" is shown
  only as "nothing switched". The Shift key (Override Automation, hold) is a different feature and was not tested.

### b. Hats

`setSkin` only draws locally and the next server update resets it, so the test called
`falconLive.setSkin(id)` on every animation frame and copied the game canvas 3.6x into an overlay for the
screenshot.

- `b-hat0.png`: no hat. `b-megalodon59.png`: the Megalodon Hat is drawn on the player. PASS.
- `b-turret53-0/1/2.png`, 700 ms apart: the Turret Gear barrel points left, then up-left, then up-right. It turns
  (Classic Hats on, the default). PASS. Classic Hats off was not compared.

### c. Advanced Defence

`seedSettings` turned on defenceSystem, ThreatDetection, Prediction, AttackPrediction, TrapEscape, Movement, Debug
(checked in `localStorage` after reload). `\b` bot, Tank attacking on it for 3 s, 15 s window:
`"actual":"0 console errors, max tick 1.00 ms over 284 samples","pass":true`.
BLOCKED part: the sandbox bot never attacks, so no threat, escape or trap escape could be triggered. A real
attacker is needed (`\fight` duels need a second player).

### d. Switch back after a musket shot

Settings: Musket Insta on, Always Pick Best off. Right after `\b` the insta fired by itself on the low-health
bot. Weapon packets per server tick: `[[110,[5]],[111,[15]],[126,[5]]]`, sent by `manageHitAction` (5, 15) and
`checkReload` (5). So: polearm hit, musket shot next tick, back on the polearm 15 ticks later (activity HUD showed
`reloadingSecondary`). PASS for "Always Pick Best off returns to the weapon held before the shot". It went back
through `checkReload` (reason `reload`), not `restoreShot`.
BLOCKED: switchBack options (primary / secondary / last, which need Always Pick Best on) were not run.

### e. Any Ranged Weapon

Polearm + repeater crossbow, Musket Insta + Any Ranged Weapon on:
`"actual":"weapon packets per tick: [[113,[5]],[114,[13]],[118,[5]]]","pass":true`, timeline
`[567,13,5,"attack"] [673,13,13,"attack"] [996,5,13,"reload"]`. The repeater was used for the second hit. PASS.
Crossbow BLOCKED: this upgrade path offers only repeater or musket at that tier.

### f. Duplicate weapon packets per tick

Counted from the page WebSocket (client packets whose data is `[id, true]`), bucketed by the server's `a` packet.

- Bull Spam starting on another weapon (g): tick 1129 sent `[5, 5]`. `CombatController.main` selects the primary
  with reason `bull` (requiredSwitchCheck), then `manageHitAction` runs the bull hit and calls
  `selectWeapon(wpnId, false, "attack")`, which re-sends the same weapon in the same tick.
- Auto heal while idle (wolf/bull damage, first session): ticks with `[0,0]`, `[0,0,0]`, `[0,0,0,0]`; 50 packets
  from `PlacementSystem.place < AutoHealer.heal` (each food placement re-selects the weapon).
- Bull Spam with the polearm already held, 8 s: 5 packets in 73 ticks, 0 duplicate ticks; `blockedSwitches` and
  `priorityInversions` stayed 0 in every window.
  FAIL against "at most 1 per tick". They are re-sends of the weapon already held (no wrong weapon was seen).

### g. Bull Spam during a manual override

Press `2` (musket), hold Space 1.5 s, release, wait 2 s:
`"actual":"override weapon 15; held at end 5 (server 5); override active at end true"`, timeline
`[538,15,"best",on] [1771,5,"bull",on] [1873,5,5,"bull",on]`. After release the override is still active but the
polearm stays held. The expected bug is confirmed. Cause (read, not fixed): during an override `main()` only
calls `restoreWeaponAfterBreak(true)`, which returns early when `weaponBeforeBreak` is null; nothing restores
`manualOverride.weapon` after Bull Spam (CombatController.ts, the `manualOverride` branch after the bull block).
