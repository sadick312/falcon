# FALCON_STATE

## Setup (2026-12-05)
- Clone of fork `sadick312/falcon` at `project mod/falcon`, branch `main`, HEAD `d707b75`.
- Same commit as `project mod/falcon-main.zip`.
- `npm install` OK. `npm run mod:build` OK -> `mod-source/dist/bundle.js` (~1.1 MB). `tsc --noEmit -p mod-source`: 0 errors.

## Architecture (short)
- TypeScript mod in `mod-source/`, bundled by esbuild (`mod-source/packaging/build.mjs`).
- Chrome extension `falcon-launcher/` (Quick Inject), local backend `backend/index.ts`.
- Center: `core/ModManager.ts` tick loop. Map of modules: see CLAUDE.md.

## Feature priority (approved)
Same as CLAUDE.md list 1-10 (infra > placing > defense > attack core > combat modules > prediction > automation > packet tools > rendering > UI).

## Known facts / risks
- `ModManager.ts` has no module-level try/catch: one module error can stop the tick.
- `IS_DEVELOPMENT_MODE: true` in `scriptConfiguration.json`. Verified effect (`SocketListener.ts:102-116`): packet logs (.fpl) download locally and are NOT sent to WebhookSender. Setting it false enables webhook upload when "improvementLogging" is on.
- `DefenseSystem.ts` 809 lines, `Menu.ts` 1495 lines.
- `npm audit` reports issues in dependencies (not reviewed).

## Completed changes (open PRs in sadick312/falcon, none merged, none sandbox-tested)
- PR 5 fix/modmanager-isolation: each ModManager.main step in try/catch.
- PR 6 docs/testing-checklist: TESTING.md + this file.
- PR 7 fix/deps-audit: npm audit fix (2 low left in esbuild, no fix).
- PR 8 feat/config-version: settings __version, corrupt-JSON fallback, value validation.
- PR 9 feat/safe-mode (stacked on PR 5): optional step failing 50 ticks in a row is skipped until reload.
- PR 10 fix/placement-dead-check: PlacementSystem stops at health <= 0.
- PR 11 fix/food-packet-budget: inverted check in adjustFoodAllocation; apple now reserves 5 heals (was 3). Changes packet budget.
- PR 12 fix/socket-robustness: stale send args, reload prompt after disconnect, watchdog after disconnect, join error handling.
- PR 13 fix/menu-ui-small: config name innerText, activity list single DOM write.
- PR 17 fix/combat-modules: hat ownership guards (insta, one tick, turret assist), SpikeTicker flag reset.
- PR 18 fix/autopush-pathfinding: single in-flight pathfinding request.
- Per-feature status: FEATURES.md.
- PR 15 fix/services-robustness: TaskScheduler catch, PacketRecorder continue.
- PR 16 fix/attack-queue-grade (HIGH RISK): attack queue chosen by grade, not module order.
- PR 14 fix/defense-review: AutoBreaker target dmg (autobreakspike mode), isGhost finally, projectile damage break, Set reuse.

## Known bugs / open questions
- Game version check skipped: code exposes no game version; README says v1.9.0, target is 1.8.2. Needs a known source for the version before adding.
- Placement review (PlacementSystem, AutoPlacer, AutoReplacer, Placer, Angle): only the dead check was a provable bug. AngleFinder/graders not reviewed.
- Reviewed so far: socket/packet pipeline, PacketTracker, CaptchaManager, Client, Menu settings, placement modules, AutoHealer. DefenseSystem, HatSystem, AutoBreaker. CombatController, AttackManager, AutoBuyer, TaskScheduler, PacketRecorder, render loop. Not reviewed in depth: each combat module body, MovementPhysicsSimulator, Pathfinder, individual render functions.
  - Render loop: try/finally without catch, so a throw mid-frame can leave ctx.save/restore unbalanced (low risk).
  - AutoBuyer: an id missing from the store list blocks the queue forever (ids look valid).
- Open questions (need game knowledge, not changed):
  - HatSystem.canTick: at offset 0 with execute it sets bullTick = tick+1, so offset is 0 again next tick if called every tick.
  - DefenseSystem.resolve frees MOVE reservation when a move WAS sent; HAT is freed when NOT sent. One of them is inverted (both are conservative).
  - processEnemy monkey-tail + turret: when primary.dmg <= 31.25 turret 25 is not added.
  - checkLateHit calls processEnemy a second time; if the enemy was not ignored first, its damage counts twice (overestimate).
  - HatSystem returns unowned hats; storeEquip then removes the current hat (probably deliberate).
- macro(): one PLACE budget request covers several keys (H/Q/F/V) pressed together; possible budget overrun, not verified.

## Test status
- No automated tests. Manual checklist in `TESTING.md`.
- No sandbox test done.

## Next suggested work
1. Sandbox-test PRs 5, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18; merge 7 and 6.
2. Review AngleFinder / SpikeGrader / TrapGrader.
3. Decide game version source, then add version check.
