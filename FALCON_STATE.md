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

## Test status (at 8f740a0)
- 170 test files, 1386 passed, 1 skipped.
- Typecheck, lint and `inject:build` clean.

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

## Known open issues (need owner approval to change)
- (a) `DefenceController.update` runs before `AutoPlacer.preStart` (`ModManager.ts` ~482 vs ~488), so emergency
  placement never uses graded spots.
- (b) Auto Heal multi-food tick re-sends the same weapon select up to 3x (`PlacementSystem.place` via
  `AutoHealer.heal`).
- (c) Original Falcon Keybinds tab (16 actions) and settings/keybind import are not migrated (localStorage
  `falcon-keybinds`; ids classicHats, weaponBuild, pingCompensation*, showPingDisplay, debugMode, debugLogPackets).
  G key is not rebindable.
- (d) Suspected: Classic Upgrades on public servers is unverified; a rejected upgrade blocks manual retry
  (`upgradesObtained` is added before the server confirms).
- (e) Classic Hats spin and Megalodon wear were not checked live.

## Live check (17 Nov 2026)
Sandbox Frankfurt, Playwright inline inject: boots, 0 Falcon errors, no double boot, Classic Hats shown in Visual,
upgrade bar OK, `hat_59.png` exists.

## Next recommended tasks
1. Decide on (a): move `AutoPlacer.preStart` before `DefenceController.update`; re-record fingerprints if approved.
2. Fix (b) by sending the weapon select once per tick.
3. Fix (d): add `upgradesObtained` only after server confirmation.
4. Check (e) live, and Classic Upgrades on a public server.
5. Migrate the Keybinds tab and settings import (c); make G rebindable.
