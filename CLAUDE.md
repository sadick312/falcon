# Falcon - MooMoo.io mod (TypeScript)

## Orchestration rules
- Main session (Opus) plans, splits work, checks results. It does not read big files itself.
- Small job (1 file, <30 lines) -> no agent, do it directly.
- Search -> `kasif` (haiku). Writing code -> `uygulayici` (sonnet). After a big change -> review (Opus, or `/codex-review:code` for a second opinion).
- Orchestrate only for 3+ file or parallel work; otherwise it costs more than it saves.
- Brief every agent with file paths and the expected output. Keep agent output short.
- Independent jobs -> parallel agents.
- Max 4 agents per task (running at once or in total). More pieces -> group them into 4 briefs, or do the rest directly.
- Plan first, get the user's OK, then implement.
- Never read a whole big JS/TS file: grep first, then read only the lines you need.

## Project map
- `mod-source/src/index.ts` - mod entry point.
- `mod-source/src/core/` - Client, Connection, GameSession, ModManager, TickState (per-tick state).
- `mod-source/src/core/mod/combat/` - attack modules (insta-kills, AntiBuller, SpikeTicker, push strikes), PlacementSystem.
- `mod-source/src/core/mod/defense/` - defence logic. `core/mod/simulation/` - prediction.
- `mod-source/src/core/logic/` - object/player/projectile managers.
- `mod-source/src/core/menu/` - settings menu; `menu/content/*Settings.ts` define each tab.
- `mod-source/src/core/socket/` - packet hooks and encoding. `core/events/` - server packet handlers.
- `mod-source/src/rendering/` - drawing. `mod-source/src/services/` - pathfinding, profiler, packet recorder.
- `mod-source/test/` - vitest tests. `falcon-launcher/` - browser extension. `userscripts/` - sandbox HUD.

## Commands
- Build: `npm run build`  - Tests: `npm test`  - Types: `npm run typecheck`  - Smoke: `npm run test:smoke`
