# Falcon state (falcon-v2, tag v6-rc3)

This file is the current source of truth. History: `CHANGELOG.md`. Install and setup: `README.md`. Wing rules:
`docs/WING_RULES.md`. Older notes (`AUDIT.md`, `PROGRESS.md`, `REVIEW-SUMMARY.md`, `UNDERSTANDING.md`,
`COMBAT_DEFENSE.md`) moved to `docs/archive/` on 24 Nov 2026; they describe earlier rounds and are kept for reference;
where they disagree with this file, this file wins.

## Master round (started 1 Dec 2026, branch `improve/master`)

Plan: the "Falcon — Master Improvement Prompt" (Phases 0–6). Branch `improve/master` starts at `claude/v6`
(`19d4c0a`, tag `pre-master-v6-2026-12-01`) in the worktree `falcon-new\falcon-master`. The 1 Dec placer round
(`improve/placer-perf`, notes in `docs/archive/PROGRESS-placer-round-2026-12-01.md`) was copied on top: 10 of its 12
commits (4ddb11d..787a6fc, conflicts resolved by hand), 2 skipped because v6 already had them in its own form
(nearby-object sort: `ObjectPool.sortBySid`; tests in the vmThreads pool). The Boost Pad commit re-recorded one
replay `angles` hash, as in the original. Then `2944870` formatted the copied files with Prettier.

Checks used for every phase (the prompt's `node --test` / `packaging/*.mjs` commands don't exist in this repo):
`npm run typecheck`, `npm run lint`, `npm run format:check`, `npx vitest run`, `npm run build`, `npm run test:smoke`
(boot/build check), `npm run check:dead`. After the copy: all exit 0; vitest 199 files passed (1 skipped), 1656
tests passed, 4 expected fail (`replacer-reliability.test.ts`: known Replacer bugs, see Phase 1), 11 skipped.

### Phase 0 baseline (1 Dec 2026, `2944870`)

`node mod-source/bench/brain-bench.mjs 3` (summary over `npm run bench`'s replay benchmark: the five recordings in
`bench/recordings` through the real mod offline). Best of 3 rounds; avg and p95 are the median over 5 timed replays.
Packets/s = packets sent / (ticks × 111 ms). Times are noisy on this PC (sample-base best was 0.254 ms in one run and
0.386 ms in the next), so speed claims need old/new alternated, best of ≥ 3 each.

| Recording            | Ticks | Tick best (ms) | Tick avg | Tick p95 | KB alloc/tick | Packets/s | Fingerprint        |
| -------------------- | ----: | -------------: | -------: | -------: | ------------: | --------: | ------------------ |
| real-2p-attack-run3  |   137 |          0.058 |    0.066 |    0.241 |          27.4 |       0.3 | `4695bb3ce97ce830` |
| real-2p-defence-run3 |   134 |          0.041 |    0.043 |    0.118 |          24.4 |       6.1 | `efec7dca36add6e5` |
| sample-base          |   540 |          0.386 |    0.585 |    1.539 |          56.0 |      24.6 | `e52865097a34f1a5` |
| sample-busy          |  1081 |          0.422 |    0.446 |    0.973 |          44.3 |      21.3 | `85e9b85b2f411a2b` |
| sample-synthetic     |   135 |          0.396 |    0.466 |    1.159 |          71.1 |      21.8 | `9df180c491728231` |

### Phase 1 placement (done 1 Dec 2026, `c831821`..`5c5d4ac`)

- Fixed: the Replacer remembered each replacement with size -1000000, so for 3 ticks every spot on the map counted as
  overlapping it: a second building broken in the same tick wasn't refilled and Auto Place lost all spots
  (`c831821`). A replacement that couldn't be placed (building limit) was still remembered and could plan a spike
  tick (`2304162`). Tests in `replacer-reliability.test.ts` failed on the old code, pass now.
- Verified, no change: H-02 (v6 fixed it), H-03 (new test), M-01 (sandbox hosts only), M-06 (cap already counts
  the Replacer, new test), emergency placements.
- New option, off by default: Aim At Next Position (`placeAtNextPosition`): graders score spots against the enemy's
  next-tick position (a prediction). Only a live fight can show whether it lands more traps.
- Not done: `copyGradedAngles` (no caller yet; check:dead rejects unused exports); "escape line" preference (needs
  live data first); O-01 per-enemy finder skip moved to Phase 4 (performance).
- Checks after Phase 1: typecheck, lint, format, build, check:dead exit 0; vitest 200 files, 1674 passed, 1 skipped
  (one earlier run had the known flaky real-clock TaskScheduler test fail at 38.97 ms vs 39; it passed 3 of 3
  re-runs). Benchmark (best of 3): all five fingerprints identical to the Phase 0 baseline; tick best sample-busy
  0.382 ms (baseline 0.422), sample-base 0.510 (0.386), sample-synthetic 0.405 (0.396): within this PC's noise, no
  speed claim.
- Live checks for you: with Auto Place + Replacements on, let an enemy break two of your spikes at once (both should
  be refilled); hold H/F/V near an enemy (no kick).

### Phase 2 insta aim (done 1 Dec 2026, `6012c99`..)

- Damage known cases now tested against the code's own helpers (`insta-damage-cases.test.ts`, `6012c99`): Katana +
  Hunting Bow vs Soldier Helmet 82.5 (no kill), Polearm + Musket 106.875 (kill), One Tick 92.5 / 99.25 refused and
  104.65 allowed. One Tick's damage formula is written once (`OneTicker.oneTickDamage`). The rest of the insta math
  stays in MovementPhysicsSimulator (no rewrite).
- New option, off by default and hidden like the other expert toggles: Insta Shot Lead (`instaShotLead`). Attack
  shots with a ranged weapon at the nearest enemy aim where it will be when the shot lands (its last step
  continued, `getLeadDir`, 5 tests). No lead for a step over 200 px (spawn, stale data). Only a live fight shows
  whether it hits more.
- Not done (deferred, needs live data first): `instaTargetMode` / target selection, Phase 2b hat hold time.
- Checks: typecheck, lint, format, build, test:smoke, check:dead exit 0; vitest 202 files, 1682 passed, 1 skipped.
  Benchmark (best of 3): all five fingerprints identical to the Phase 0 baseline (option off); tick best sample-busy
  0.383 ms, sample-base 0.248, sample-synthetic 0.403: within noise, no speed claim.
- Live check for you: turn on Insta Shot Lead (Configs import, or the settings file), Musket Insta on, fight an
  enemy walking sideways; compare hits with it off.

### Phase 3 defence & combat (done 1 Dec 2026, `386f8e0`..`bedd9be`)

- Already in v6, verified: Advanced Defence (ThreatTracker, ThreatClassifier, DefenceController state machine; menu
  ids are `defence*`, not the prompt's `adv*`; ±10 px jitter test in `p2-defence-controller.test.ts`), M-04
  (`PacketTracker.free` for FOOD / HAT_SWITCH / MOVE every tick, sent or not), L-05 (`isHolding`), L-06 (file gone),
  L-08 `Math.random` (now even/odd tick).
- Done: O-02 `DefenseSystem.start` reuses one object-sid Set and one empty simulate list per tick (were new each
  tick). O-08 `isInSnow(y)` in `world.ts` for the 4 logic checks (the sprite biome pick keeps its own 3-way test).
- Spike Tick / Auto Push / Melee Sync / Projectile Sync: 44 tests with synthetic positions already
  (`spike-tick`, `auto-push`, `auto-push-paths`, `melee-sync`, `projectile-sync`, `push-strikes`). Not tested:
  Projectile Sync's primary-reload gate and its turret bullet (+25) — a turret fires every 20 ticks, costly to stage.
- Perf (`npm run bench:defence`): DefenseSystem 21 µs + DefenceController 5 µs median per tick: under the 0.1 ms
  budget. Benchmark: all five fingerprints identical to Phase 0; times within noise, no speed claim.
- New options (user OK 1 Dec), off by default and hidden (`bedd9be`): No New Combos In Emergency
  (`defenceBlockCombos`: `DefenceController.blockNewCombos` while EMERGENCY/ESCAPING, AttackManager picks no new
  attack; a running combo finishes) and Pattern Recognition Timer In Ticks (`patternRecTickTimer`, L-08: forget after
  46 quiet ticks instead of 5 s of `Date.now()`). Tests: `phase3-defence-options.test.ts`.
- Checks: typecheck, lint, format, build, test:smoke, check:dead exit 0; vitest 203 files, 1686 passed, 1 skipped.
  Fingerprints identical to Phase 0 (options off).
- Live checks for you: with Advanced Defence + No New Combos In Emergency on, drop to low health near an enemy: no
  bull/insta swap should start until you leave EMERGENCY.

### Phase 4 performance (1 Dec 2026, `b1d4da3`..)

- Done, O-02: `clearKeep(list)` (pop until empty) for 53 per-tick `list.length = 0` in 22 files. `length = 0` makes V8
  drop the list's storage, so the next tick's refill allocates it again (Node test: 160 items, 4.1 KB per refill vs
  0 B, and slower). Sampled allocations per tick, old/new alternated twice: sample-base 55.6 → 45.9 KB, sample-busy
  44.3 → 35.7, sample-synthetic 71.4 → 69.9, real-2p-* unchanged (27 / 24). Fingerprints identical. Tick times: within
  this PC's noise (sample-busy best 0.370 / 0.373 old, 0.315 / 0.159 new; earlier runs of the old code also gave
  0.16), so no speed claim. Remaining top allocators: AngleFinder `grade` / `computeAngles` / `computeInterval`
  (already on typed arrays; what's left is number boxing).
- Verified, no change: O-05 (activity list is one string, the DOM is written only when it changed); O-06
  (`TaskScheduler` sleeps with a timer and spins only the last `SPIN_MS`; `PacketBatcher` spins at most 0.5 ms per
  packet burst, which a timer can't do: setTimeout waits ≥ 1-4 ms, so changing it would delay every tick); memory
  (`BENCH_SOAK=1 npm run bench -- soak`: 10 min each, heap -0.12 MB steady and +0.37 MB churn from minute 2, flat);
  item 7 (`p3-packet-tracker` bench: request() 0.18 µs for 25 and 110 in the window, tight spread).
- Not done: O-03 (`Menu.getValue` is one property read; a cache would need invalidation for little gain), O-04
  (`getAttackDir(true)` is a few branches; called 4 times a tick, and the attack action can change between calls, so
  a cache could send a stale aim), rendering (needs profiling in a live browser game).
- Fixed: `brain-bench.mjs` crashed when the soak or packet-tracker results were in `bench/results` (`7304890`).
- Checks: typecheck, lint, format, build, test:smoke, check:dead exit 0; vitest 204 files, 1688 passed, 1 skipped.

### Phase 5 connection (done 1 Dec 2026, `275603c`..`14392bd`)

- Already in v6, verified: one packet budget (`PacketTracker`; kept across reconnects on purpose, see
  `GameSession.ts`); the only lasting reservation (Auto Place's waiting batch) is given back on every path, also when
  we die or reconnect during the wait (plain `setTimeout`, always fires). `Socket.sendMsg` returns when the socket
  isn't OPEN. Duplicate aim and move packets are already skipped (`PacketManager.manage`: same value, not sent).
  Ping: median of 5, min, jitter (`PingTracker`). Reconnect resets players, buildings, projectiles, animals,
  alliances, the batcher, ping, hats, attack state and the push route (`GameSession.resetGameState`); the defence
  controller resets itself after a skipped tick. Packets/s already shown under our name (`renderNames.ts`) and by a
  chat command. Single instance: `window.__falconLoaded` and the menu check (`Environment.ts`).
- New tests (`275603c`): `packet-budget-random.test.ts` (seeded 1000 ticks with deaths and reconnects: reservation 0
  at every tick end); `reconnect.test.ts` 10 reconnects in a row (no errors, same handler and listener counts).
- New options (user OK 1 Dec), off by default and hidden (`14392bd`): Packet Rate Guard (`packetRateGuard`: aim and
  move held back when the last second holds the Packet Budget Limit's worth), Drop On Backlog (`dropOnBacklog`: same
  while over 512 bytes wait in the browser), Lag Blocks Combos (`lagBlocksCombos`: no new combo while
  `PingTracker.getQuality()` is "lagging", stable ping ≥ 250 ms; "unstable" is jitter ≥ 55 ms). A held-back aim is
  sent again next time (checked before the duplicate filter). Tests: `socket/low-priority-drop.test.ts`, Lag Blocks
  Combos in `phase3-defence-options.test.ts`. Not done: aim with a change threshold (exact duplicates are already
  skipped; a threshold sends a less exact aim).
- Checks: typecheck, lint, format, build, test:smoke, check:dead exit 0; vitest 206 files, 1701 passed, 1 skipped.
  Fingerprints identical (options off).
- Live checks for you: Lag Blocks Combos on, play with high ping (a far server): no insta should start while the
  ping shows 250+. Packet Rate Guard on in a busy fight: no kick for too many packets.

### Phase 6 UI, settings, packaging (done 1 Dec 2026, `292e465`..`26ca7ce`)

- Fixed, L-01: `Loader.main` now awaits `Menu.init`. Its second settings load (the always-saved Advanced Defence
  settings and keybinds) came after an await, so the renderer, keys and the rest started with those at their
  defaults. Loader test fails on the old code, passes now.
- Done, L-03: `utils/storage/Storage.ts` (`safeStorage`) for the 18 `localStorage` calls in 11 files, same key names;
  blocked or full browser storage no longer throws during startup. `safe-storage.test.ts`.
- New: `docs/TEST_CHECKLIST.md`, the round's live checks and how to turn on the hidden options (Configs export,
  edit, import; an option that is on shows in the menu).
- Already in v6, verified: M-02 (`Hook.ts` skips `event.repeat` for press actions; movement keys are tracked
  separately), L-02 (`Menu.loadSettings`: `isValidSettingValue` and `clampSettingValue`, misfits keep the default
  and are reported), `core/platform/Environment.ts` with the boot guards (`boot-guards.test.ts`), `mod.json`.
- Not done: showing the new options in the menu (the menu look is frozen; they stay hidden like the other expert
  toggles, see the checklist); a README rewrite (the README still describes the mod correctly; the new options are
  in this file and the checklist). Note: `defenceBlockCombos` is not in the always-saved list (`persistentSettings.ts`),
  so with Auto Save Configs off it is saved only through Configs.
- Checks: typecheck, lint, format, build, test:smoke, check:dead exit 0; vitest 207 files, 1704 passed, 1 skipped.
  Fingerprints identical.

### Bug review of the round (1-2 Dec 2026, `a4bc542`..`4ee4103`)

Every change of the round re-read; 4 bugs found, all in this round's own code, each with a test that failed first:

- `a4bc542` Packet Rate Guard / Drop On Backlog held back move packets, but MovementManager sends a direction once
  and only again when it changes: we kept walking the old way. Now only aim is held back (re-sent every tick).
- `fd97326` Insta Shot Lead: `getWeapon` threw for an unknown weapon id (a bull hit can carry `NaN`), inside the
  tick. Unknown ids now aim straight.
- `4ee4103` L-01 regression: with `Menu.init` awaited, an error in it stopped the whole start-up. Now logged, and the
  game starts as before.
- `7b09051` the storage swap had rewritten the Profiler's console command in a comment.
- Checked, fine: Drop On Backlog reads the real socket's `bufferedAmount` (Socket extends the browser WebSocket);
  clearKeep sites empty the same lists as before; blockNewCombos resets with the defence; the Phase 1 placement code.
- Checks: typecheck, lint, format, build, test:smoke, check:dead exit 0; vitest 208 files, 1708 passed, 1 skipped.
  Fingerprints identical.

### Master prompt items: what the code already has (search on 1 Dec; each phase verifies before marking done)

| Item                                                         | Found in code      | Notes                                                                                                                                                            |
| ------------------------------------------------------------ | ------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| H-03 AngleFinder overflow                                    | done (Phase 1)     | verified; new test for the preplace shrink step (`269a52d`)                                                                                                      |
| H-02 Auto Grind twice per tick                               | done (v6)          | `AutoGrinder.main` runs once per tick (`lastTick` guard), asks the budget, keeps the 4-per-tick cap; tests in `auto-grind.test.ts`, `placement-counting.test.ts` |
| H-01 AutoPlacer reservation leak                             | done (v6)          | `PacketTracker.freeAfterUse` on every delayed-batch path                                                                                                         |
| M-01 building limits                                         | no change needed   | Falcon only connects to the two sandbox hosts (`Endpoints.ts` `HostMode`), so sandbox limits are the real ones                                                   |
| M-06 Auto Replace next tick                                  | no change needed   | its placements already count toward the next tick's cap (count reset at tick end); test `9dd7bae`; null guard exists                                             |
| L-04 hotkey budget                                           | done               | one request per placement (`4ddb11d`)                                                                                                                            |
| M-05 shared buffers                                          | done (comments)    | "valid until next compute" (`abd0b87`); `copyGradedAngles` left out until a caller needs it (check:dead)                                                         |
| Emergency placements                                         | done (v6)          | `PlacementSystem` priority placement before hotkeys and Auto Place; `p1-priority-placement.test.ts`                                                              |
| Replacer bugs (1 Dec review)                                 | fixed (Phase 1)    | size now copied (`c831821`); a failed replace is forgotten (`2304162`)                                                                                           |
| Phase 2 insta aim / `instaTargetMode` / pure damage function | part (Phase 2)     | damage cases tested, shot lead option (off); target mode deferred                                                                                                |
| Phase 2b hat hold time / hysteresis                          | no                 | hats: Remember Sent Equips already cuts duplicate equips                                                                                                         |
| Phase 3 Advanced Defence                                     | yes (verified)     | ThreatTracker, ThreatClassifier, DefenceController state machine; `blockNewCombos` added (option, `bedd9be`)                                                     |
| O-06 busy `postMessage` loop                                 | kept (Phase 4)     | TaskScheduler sleeps; PacketBatcher spins ≤ 0.5 ms (a timer would add 1-4 ms per tick)                                                                           |
| `Menu.getNumber/getBool` (O-03)                              | not needed         | `getValue` is one property read                                                                                                                                  |
| Packet budget reset, `GameSession` reset                     | verified (Phase 5) | budget kept on purpose, reservation always freed; reconnect tests (`275603c`)                                                                                    |
| `bufferedAmount` send safety, ping quality                   | no                 |                                                                                                                                                                  |
| `window.__falcon` single-instance guard                      | no                 | (an earlier draft had it; not in this code)                                                                                                                      |
| M-02 `event.repeat`                                          | yes                | `ui/Hook.ts`                                                                                                                                                     |
| L-03 storage wrapper                                         | done (Phase 6)     | `safeStorage` (`292e465`)                                                                                                                                        |
| `platform/Environment.ts`                                    | yes                | `core/platform/Environment.ts`                                                                                                                                   |
| `mod.json` package                                           | yes                |                                                                                                                                                                  |
| L-06 `CounterShameGrinder.ts`                                | gone               |                                                                                                                                                                  |
| L-05 `needsWeaponSwitch`                                     | renamed            | `CombatController.isHolding`                                                                                                                                     |
| O-08 `SNOW_BIOME_TOP` helper                                 | done (Phase 3)     | `isInSnow(y)` in `world.ts` (`587bce6`)                                                                                                                          |
| `docs/TEST_CHECKLIST.md`                                     | done (Phase 6)     | `26ca7ce`                                                                                                                                                        |

## 24 Nov 2026 cycle

- Plays on sandbox.moomodding.io: live check joined a server and spawned, game v1.8.2 detected, no Falcon errors. Pigs
  are invisible there because the site has no `img/animals/pig_1.png` (its own game too); not fixable from Falcon.
- Ping: Falcon adds about 1 ms (incoming batching ≤ 0.5 ms, Artificial Ping off by default); the rest is distance.
  The server browser now preselects the lowest-ping server when nothing is picked (a966406).
- Wings: near an enemy and not attacking, Monkey Tail, or Angel Wings while hurt (6b3ce8c). Table: `docs/WING_RULES.md`.
- Tests added: store items packet (7560bf3), bull tick + Blood Wings pair, lowest-ping preselect.
- Checked, not a bug: `GatherAnimationEvent` damages predicted objects (team only) and server-reported hits separately.
- Not done on purpose: splitting `DefenseSystem.scanEnvironment` (hot per-tick code, no gameplay gain, real risk).
- Backup: full git bundle in `OneDrive\falcon-backup\` (GitHub fork `sadick312/falcon` is public, so nothing pushed).
- Menu look and display are frozen by the user's request.
- Peaceful Until Attacked (Combat Modules, default OFF): attack picks, `setAttackAction` and Auto Push are held until
  we take damage with an enemy nearby (bull drain and enemy-less damage don't count); reset each life
  (`PeacefulMode.ts`, 5 tests). Not tried in a live fight yet.
- Fight report: `npm run fight:report` replays `.fpl` files from `mod-source/bench/fight-logs/` (git-ignored) and lists
  each kill attempt today's code picks, with the target's real health before and after.
- Skipped: an on-screen "ms saved" notice for the server pick (would change the display).
- Remember Sent Equips now ON by default. Hat report at ~300 ms ping (HAT_CONFIRM_DELAY=3), sample-busy: duplicate
  equips 250 -> 2, equips sent 558 -> 330, flicker 261 -> 158, wrong-hat damage 225 -> 180; same at normal ping.
  Replay fingerprints re-recorded: only `c` (equip) packets changed, 19-33% fewer. Settings v4 migration drops the
  old saved value from this browser's own settings only (saved configs and imports keep theirs).
- Still open for hats: wrong-hat damage at high ping (sending the hat earlier by ping) needs live data first.
- Menu back to the classic Falcon look (12 Nov build `Falcon-3830743`), checked with side-by-side screenshots: 950px
  wide, full descriptions (no 2-line cut), hover zoom, "v1.1.0" label (no "-pub", also on the title screen), and
  Combat Profile moved to the end of the Combat tab. Replay state fingerprints re-recorded (they include the version
  label); packets and angles unchanged. The user's rule: the menu should look like classic Falcon.
- Removed by request: Aim Assist (with its L/J keys and markers) and Aim With Mouse While Gathering. Both were off by
  default; replay fingerprints unchanged. Settings v5 forgets their saved values quietly. Restore from git if wanted
  (the commit after 8448282).
- Removed by request: Combat Profile (the Classic / Balanced / Aggressive picker). The settings it set stay as each
  player has them; settings v6 forgets the saved picker value quietly.

## Release readiness (19 Nov 2026): ready for extended testing, not for release

| #   | Task                             | Status                     | Evidence / what is left                                                                                                                                                               |
| --- | -------------------------------- | -------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | Two-player fight                 | Partly done                | Run 3 (18 Nov): Advanced Defence PASS, single escape PASS, trap escape and multi-enemy escape BLOCKED. One Tick, Musket Insta, Apple Insta not yet live. Needs you + a second player. |
| 2   | Real fight recordings            | Partly done                | 2 anonymized run-3 recordings in `bench/recordings` (about 135 ticks each, little combat). A longer fight is still wanted.                                                            |
| 3   | Real Tampermonkey install        | Blocked (needs you)        | Boot checked with Playwright at document-start only.                                                                                                                                  |
| 4   | Extension on public MooMoo.io    | Blocked (needs your OK)    | —                                                                                                                                                                                     |
| 5   | Heal and packet budget           | Done                       | The heal's full-heal share is reserved every tick; test proves placements + full heal + per-tick actions stay within 110.                                                             |
| 6   | Artificial Ping accounting       | Done                       | Delayed packets counted when queued (8105378), with a test.                                                                                                                           |
| 7   | Debug log and diagnostics        | Done                       | 128 entries, per-owner counters, skip reasons, dev builds only (f60273e).                                                                                                             |
| 8   | False version warning            | Done                       | Checked live: "Game version v1.8.2 (supported)" (83d19cc).                                                                                                                            |
| 9   | Bundle size                      | Explained                  | 706 KB raw / 215 KB gzip; +14% since 30 Oct is a month of features. `npm run size:report`.                                                                                            |
| 10  | Peaceful Until Attacked          | Built (24 Nov)             | Default OFF, 5 tests; needs a live fight to confirm.                                                                                                                                  |
| 11  | Universal One Tick / Apple Insta | Waiting                    | Needs the live test (task 1) first.                                                                                                                                                   |
| 12  | Per-combo settings               | Deferred                   | Only on user demand.                                                                                                                                                                  |
| 13  | On-screen explanation            | Existing                   | The HUD activity list already shows what modules do; skip reasons are in `__falconDebug.recentSkips`.                                                                                 |
| 14  | Faster tests                     | Done                       | vmThreads: about 31 s instead of about 237 s, same results in two runs.                                                                                                               |
| 15  | GitHub push and CI               | Blocked (needs your login) | `gh` not logged in. CI workflow ready (lint, format, typecheck, smoke builds, tests, stats, size report).                                                                             |
| 16  | Old copies cleanup               | Report only                | `Downloads\opmod\FALCON_CLEANUP_REPORT.md`; nothing deleted. Never delete `falcon-main` (it holds the git database).                                                                  |
| 17  | Docs consolidation               | Done                       | This file is the single current state; the older notes are in `docs/archive/` (24 Nov).                                                                                               |

Advanced Defence stays **OFF** by default: run 3 passed its single-threat scenarios, but trap escape and multi-enemy
escape are still unproven.

## Rebuild plan progress (19 Nov 2026)

Plan: `Downloads\opmod\FALCON_REBUILD_AUDIT.md` (approach A, evolve falcon-v2). Package 1 done:

- `core/actions/Actions.ts`: every gameplay packet (weapon, item, hit, gather, aim, move, hat, accessory) goes through
  `Actions.send(owner, priority, reason, ...)`. Exclusive kinds keep one value per tick by priority; nothing is
  reordered or delayed. `test/actions` fails if any other file calls `sendMsg` for a gameplay packet.
- `__falconDebug` adds `actions`, `recentActions`, `duplicatesSuppressed`.
- `dist/falcon.user.js` Tampermonkey build (sandbox.moomodding.io only), **not verified live**.
- Verified: typecheck, lint, format, check:dead, build, smoke, 194 files 1623 passed 1 skipped, six fingerprints identical.

Package 2 (tag v5-p2): the audit's "combo engine" turned out unnecessary. Musket Insta already picks its pair from the
weapon table (`meleeAllowed`/`secondaryAllowed` + `weaponCaps`), so no rewrite; instead `test/features/combo-pairs.test.ts`
checks every planned pair queues the combo when it kills and not when the enemy survives (Katana + Musket/Crossbow/Bow, Sword + Musket, Axe + Bow, Great Axe + Musket,
Dagger + Bow, Polearm + Repeater) and checks age 8/9 weapons from the table. Hammer + Musket cannot exist (same slot).
One Tick (polearm/katana tap mode) and Apple Insta (great hammer building damage) stay weapon-specific on purpose:
changing them changes gameplay and needs a live 2-player test. `__falconDebug.musketInstaPair` added.

Package 3 (tag v5-p3): no priority gap found. Survival already runs first (DefenseSystem.respond heals before
PlacementSystem.main; the budget reserves food; emergency placements go before Auto Place). New
`test/features/survival-priority.test.ts` proves it in a real tick: a full heal goes out before any pit trap, Auto Place
still places afterwards, and a spent budget stops Auto Place but not the heal (the heal never asks the budget; it has
its own food reservation). Hat and movement conflicts were already covered (hat-contract, hat-callers-branches,
p2-defence-scenarios-v2).

Known limits found in review (not changed):

- The non-lethal heal waits a tick after being hit (shame avoidance, `AutoHealer.healIfNoShame`); lethal damage is
  handled by the separate lethal path, so "survival first" holds for lethal ticks.
- With Artificial Ping on (a testing toggle, off by default, never saved), sends are delayed, so the heal's packets
  reach the packet history after Auto Place has asked for budget; Auto Place can then place a little more than the
  budget would allow. The test harness stubs `sendMsg`, so this is not covered by tests.
- The heal does not check the budget; a full heal on top of a nearly full second can pass the 110 soft cap (the
  server's limit is 120/s).

Package 4 (tag v5-p4): no new settings were added in packages 1-3, so no combo menu or settings migration was needed.
Live check on sandbox s1 (`scripts/live/results/2026-11-19`): Actions gateway live (0 blocked), at most 1 weapon
packet per tick without placements, tick 1-4 ms, `musketInstaPair` readout, and the userscript booting at
document-start (emulated with Playwright, not Tampermonkey itself). Stopped early: another player stood next to the
spawn.

Still open: real Tampermonkey install, a planned two-player fight (escape, instas, Advanced Defence), the digit key
showing as `manual` in `recentActions` (log too short during placements), public MooMoo.io. Per-combo priorities and
switch-back stay in the plan's "later optional" list.

Earlier history: branch `claude/v4` based on falcon-v2 @066f169 (tag v3-rc4).

## Architecture

- Source lives in `mod-source/src`: `constants`, `core`, `rendering`, `services`, `types`, `ui`, `utils`.
- Tick loop: `core/ModManager.ts` runs every system once per game tick.
- Combat, defense and placing: `core/mod/combat` (incl. `placing/`), `core/mod/defense`.
- Menu: `core/menu` (content files such as `visual.ts`); settings in `utils/constants/store.ts`.
- Rendering: `rendering/RendererSystem.ts`, `RendererUtils.ts`.
- Socket and events: `core/socket`, `core/events`.
- Platform boot: `ui/Loader.ts`, `falcon-launcher/src/gameLoader.ts`, `mod-source/packaging/build-inject.mjs`.

## Key invariants

- One weapon selector: `CombatController.selectWeapon`.
- One hat sender: `HatSystem`.
- Hat priority: defence > attack combo > breaker > everyday.
- At most 4 placements per tick.
- Duplicate weapon packets: at most one per tick, except a re-select after an item select.
- Replay fingerprints unchanged and must stay identical unless a behaviour change is approved. Current six:
    - sample-base: off 23a154a24573, on c130152f7138
    - sample-busy: off c0427ed3be99, on 7d7dafc11a30
    - sample-synthetic: off f815fbedf675, on cec8acb34bc0

## Test status

200 files, 1684 passed, 1 skipped (19 Nov 2026, f7ac602). typecheck, lint, format:check, check:dead, build and
test:smoke exit 0; bench 34 passed, 3 skipped, then the defence bench alone 2 passed (3.9 us median, budget 20 us);
replay fingerprints unchanged (real-2p-attack-run3 3d71b8d19d07d330, real-2p-defence-run3 ef6cafb5170787bd,
sample-base 23a154a24573ed6c, sample-busy c0427ed3be9988ca, sample-synthetic f815fbedf6756a5e). `npm run bench` runs
the defence bench after the others (`scripts/bench.mjs`); `npm run bench -- <filter>` runs only the filter.

## Group 2 quick wins (19 Nov 2026, ab211d8..f7ac602)

One implementer, one independent review (CHANGES REQUESTED, all fixed). Not verified live: see
`Downloads\opmod\FALCON_LIVE_TEST_CHECKLIST.md` (T19-T21).

- Render: on the death, menu and disconnected screens the last frame is kept instead of redrawing the world; redrawn
  after any resize (zoom, View Distance) or player change; FPS/ping display keeps updating; old damage texts cleared
  on resume. Replay always draws.
- Minimap: redrawn at most 20 times a second, at once for a new player or death mark.
- Leaderboard: rows updated in place (text via innerText, `is-owner` class), added/removed when the count changes.
- Pathfinder: after a worker failure, requests get an empty path for 1 s, doubling to 30 s; reset on any reply.
- Bundle-size warning: new baseline 726,054 B (709.0 KB raw, 221,491 B gzip) recorded with `npm run stats`; the 5%
  growth warning and 1.2 MB limit are unchanged.
- Skipped on purpose: Auto Break preTick when Auto Break is off. Its outputs (`allSpikesBuffer`, `currentBestGroup`,
  ...) are read by DefenseSystem, HatSystem and the combo modules, so skipping them changes behaviour; that is a
  gameplay decision, not a quick win.

## Performance

- Whole mod tick is about 200-350 us, against a 111 ms server tick.
- Micro-optimisations were inconclusive (fc2bc72: identical replays, no measurable gain).
- Rust/WASM rejected again (19 Nov): no numeric hotspot to move.
- Rendering (headless Chromium, synthetic page, median ms per frame): whole-pixel font for damage texts 5-9 -> 1-2
  (kept); native roundRect vs polyfill no difference (rejected); pre-rendered ownership labels much slower there
  (rejected, would need a real-GPU measurement).
- Artificial Ping no longer keeps a CPU core busy: TaskScheduler sleeps with setTimeout until 4 ms before the next
  held packet, spins only for the last few ms, and keeps spinning in hidden tabs (setTimeout is throttled there).

## Performance and lifecycle cycle (19 Nov 2026, a18b8ad..c319200)

Audit by three read-only specialists (render/hot path, scheduler/memory, integration/build), one implementer, two
independent review rounds (both found real bugs, all fixed). Not verified live.

- Session and life: a respawn resets weapon index, switch guard, manual override, tank spam (`CombatController.resetLife`);
  death and kill timers never fire into a new connection (the death log export runs at session end instead);
  overlapping connects (official servers) keep only the newest socket; AutoPusher and failed-step logging reset per
  session; pathfinder worker always answers and is rebuilt after a failure.
- Input: while dead only move, weapon, spam and gather keys (and mouse spam binds) are ignored.
- Combat: hand-picked weapon restored after a defensive attack under manual override; Auto Grind stands down during
  attacks and Auto Break (also spike break); Auto Heal logs only real heals.
- Packet budget: held (Artificial Ping) packets counted at send time; history kept in time order.
- Build: production builds have no source map (2.4 MB map was shipped and exposed the source).
- Deferred: Apple Insta trap block when its attack is dropped (needs a live test), automation re-selecting the weapon
  over a hand-picked building (may be intended), brain-state pooling and GC-spike work (needs a GC trace, risks
  fingerprints), projectile purge, Auto Break preTick when off, packet recorder growth across respawns (unconfirmed),
  pre-rendered name/ownership labels (needs a real-GPU measurement).

## Completed earlier cycle

- Defence: escape directions scored against all ranked threats; hysteresis only when a non-top threat adds a penalty; defence bench budget lowered to 20 us and made robust on a busy PC.
- Combat: Dynamic One Tick works with any melee primary behind "Any Melee Primary".
- Combat: repeated weapon packet in the same tick dropped; guard reset on every item select, digit keys too.
- Combat: manual override restored after Bull Spam, including by slot when the weapon id was upgraded.
- Visual: optional MANUAL label while Manual Override is active; HUD reads the override without side effects.
- Menu: hidden toggle stays visible while off its default; throwing `visibleIf` treated as visible; Manual Override Seconds slider shown only for the seconds mode; changelog note for profile-enabled hidden settings.
- Settings import: reports renamed/dropped/defaulted keys, chat log notice shown once at startup, not on every page load.
- Live: gameplay test helper, procedure, and 2026-11-18 results plus run 2 re-test.
- Repo: `.gitattributes` (LF) and line-ending renormalize; 9 prettier commits over src, test, bench, scripts, launcher, docs; CI runs on pull requests with a format check.
- Chore: `ImportReport` un-exported so `check:dead` passes.

## Known open issues

- Advanced Defence stays OFF by default: not validated in a real fight.
- Auto Heal multi-food weapon re-select is intentional: a server-refused middle food would make the next use swing the weapon.
- Real-fight recordings (C3) not added: needs a real PvP fight to record.
- `duplicatesSuppressed` is not shown in `__falconDebug`.
- AutoInstakiller and Apple Insta are still weapon-specific (Apple Insta needs the great hammer building multiplier).

## Remaining

- Shift (override) and Mouse0 (tank spam) are not rebindable, by design.

## Live check (sandbox s1, 2026-11-18)

Results in `scripts/live/results/2026-11-18` and `2026-11-18-run2`.

- PASS: hats spin + Megalodon, manual override (digit keys), musket switch-back, Any Ranged (repeater), at most 1 weapon packet per tick, Bull Spam override restore, MANUAL label, smoke.
- BLOCKED: Advanced Defence escape and One Tick Any Melee behaviour (sandbox bot `\b` is passive; `\f` is a player-vs-player duel only), crossbow, switchBack options live, Shift hold-override.
- NOT TESTED: public server Classic Upgrades, Chrome extension load, Quick Inject paste by a human.

## Next recommended tasks

1. Record 2-3 real fights with Packet Recorder and add them to `bench/recordings`.
2. Live-test Advanced Defence and escape in a real fight (a friend or second account via `\f` duel).
3. Public-server Classic Upgrades and Chrome extension check.
4. Then decide on the Advanced Defence default.
5. Merge `claude/v4` into falcon-v2 (owner's call).
