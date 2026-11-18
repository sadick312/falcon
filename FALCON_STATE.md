# Falcon state (falcon-v2, tag v5-p1)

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

192 files, 1611 passed, 1 skipped. typecheck, lint, format:check, inject:build, ext:build and test:smoke all exit 0.

## Performance

- Whole mod tick is about 300 us, against a 111 ms server tick.
- Micro-optimisations were inconclusive (fc2bc72: identical replays, no measurable gain).
- Rust/WASM rejected: no numeric hotspot to move.

## Completed this cycle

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
