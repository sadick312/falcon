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

## Known bugs / open questions
- Game version check skipped: code exposes no game version; README says v1.9.0, target is 1.8.2. Needs a known source for the version before adding.
- Placement review (PlacementSystem, AutoPlacer, AutoReplacer, Placer, Angle): only the dead check was a provable bug. AngleFinder/graders not reviewed.
- Reviewed so far: socket/packet pipeline, PacketTracker, CaptchaManager, Client, Menu settings, placement modules, AutoHealer. Not reviewed: DefenseSystem, HatSystem, AutoBreaker, combat modules, simulation, rendering.
- macro(): one PLACE budget request covers several keys (H/Q/F/V) pressed together; possible budget overrun, not verified.

## Test status
- No automated tests. Manual checklist in `TESTING.md`.
- No sandbox test done.

## Next suggested work
1. Sandbox-test PRs 5, 8, 9, 10, 11, 12, 13; merge 7 and 6.
2. Review AngleFinder / SpikeGrader / TrapGrader.
3. Decide game version source, then add version check.
