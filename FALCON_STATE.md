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

## Completed changes
- fix/modmanager-isolation: each ModManager.main step wrapped in try/catch (log first + every 100th error, tick continues). Not sandbox-tested.

## Test status
- No automated tests. Manual checklist in `TESTING.md`.
- No sandbox test done.

## Next suggested work
1. Sandbox-test fix/modmanager-isolation, then merge.
2. Config versioning.
