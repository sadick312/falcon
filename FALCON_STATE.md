# Falcon state (branch claude/combat-defense-perf)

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
- Replay fingerprints must stay identical unless a behaviour change is approved. Current six:
  - sample-base: off 23a154a24573, on c130152f7138
  - sample-busy: off c0427ed3be99, on 7d7dafc11a30
  - sample-synthetic: off f815fbedf675, on cec8acb34bc0

## Test status
173 files, 1404 passed, 1 skipped at b6be077; typecheck/lint/inject:build clean; fingerprints unchanged.

## Performance
- Whole mod tick is about 300 us, against a 111 ms server tick.
- Micro-optimisations were inconclusive (fc2bc72: identical replays, no measurable gain).
- Rust/WASM rejected: no numeric hotspot to move.

## Completed this cycle
- fc2bc72 perf: exact speed wins in hot combat/defense tick paths
- b090f1b feat: ping-aware send delay for led ranged shots; weapon-switch-per-tick test
- 17de457 boot guards: retry after failed Quick Inject boot, skip double boot
- 7813f67 Classic Hats toggle, Megalodon hat, unknown hat id guard, upgrade bar hidden after auto-pick
- 536f6d9 clear message for close code 4001 (IP connection limit)
- 6d8be26 pass player to renderTail so spin accessories rotate
- 7e994dc fix: count each placement once; Auto Grind cap, Auto Mill packet budget
- 8f740a0 chore: gate AngleFinder overflow log; tighten weapon-sending test
- 8dc70fc Socket: pick 4001 screen by connection stage; restore spinHats in afterEach
- bd58542 fix: emergency spikes use this tick's graded spot (was open issue a)
- fe49b14, 88ecd15, b6be077 Keybinds tab, original-Falcon keybind import, fixed keys (was open issue c)

## Known open issues
- (b) WON'T FIX: Auto Heal multi-food weapon re-send. d0ed492 was reverted in e73a2e6: a server-refused middle food
  would make the next use swing the weapon. Unsafe under server refusal.
- Rejected upgrade blocks retry until next level-up: investigated 17 Nov, left as is — the server only rejects wrong-age/no-point upgrades, so a retry would fail anyway; a fix (0563dfd, 535f08f) added race handling for no real gain and was reverted.
- (e) Classic Hats spin and Megalodon wear were not checked live.

## Remaining
- Shift (override) and Mouse0 (tank spam) are not rebindable, by design.

## Live check (17 Nov 2026)
Done: boot, double boot, Classic Hats setting, upgrade bar, Keybinds tab. `hat_59.png` exists.
Not done: hat spin, Megalodon wear, fights.

## Next recommended tasks
1. Fix (d): add `upgradesObtained` only after server confirmation.
2. Check (e) live, plus fights and Classic Upgrades on a public server.
