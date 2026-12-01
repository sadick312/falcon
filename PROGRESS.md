# Falcon progress

Short log of improvement rounds: what changed, test results, and what is next. Older work is in `AUDIT.md`
(P1–P29) and `CHANGELOG.md`.

## 2026-12-01: placer and per-tick cleanup (branch `improve/placer-perf`)

Review of `mod-source/src` found no crashes (P0). Fixed:

| # | What was wrong | Fix | Commit |
|---|----------------|-----|--------|
| 1 (P1) | Holding H, F and V together asked the packet budget for one placement, then placed up to three. Near the limit this could send too many packets (kick risk). | Each hotkey (H, Q, F, V) asks for its own placement. One key held, or budget to spare: same as before. New test in `test/features/placement-system.test.ts` (fails on the old code: 2 placed, passes now: 1). | `a8e2570` |
| 4 (P2) | The nearby-object list was sorted with a new compare function every tick. | One shared compare function (`ObjectPool.ts`). | `d9daf8b` |
| 6 (P2) | Small new objects every tick: 2 closures in the trap check, a new hat list in Safe Walk, a new point in the placement spot check. | Methods and reused values instead (`PlayerStateManager.ts`, `MovementManager.ts`, `ObjectManager.ts`). Same results: replay fingerprints unchanged. | `baaa14f` |

Left as is on purpose: `PacketTracker.request` reading the "Packet Budget Strictness" setting with `parseInt` on
each call. It costs almost nothing, and caching it would need care to notice menu and config changes.

Checks run after the changes: typecheck clean; `npx vitest run` 137 files, 1115 passed, 1 skipped; `inject:build`,
`ext:build` and `check:dead` OK. `npm run lint` reports 3 errors, all in `.playwright-mcp/cu-setup.js` (a browser-tool
file ignored by git, not Falcon code).

Not yet tested in game.

## Next

- Test in game: hold H + F + V near an enemy and check you are not kicked and placements still go out.
- (P1, needs your decision) Auto Place and Replacer only run with a Pit Trap in the trap slot; with a Boost Pad
  they are off, spikes included. Intended or not?
- (P1, new feature) Rebindable hotkeys (K, H, Q, F, V, G are fixed in code).
- (P2, needs OK) A new debug "brain state" object is made every tick (`ModManager.preTick`); only the packet
  recorder needs a fresh one.
- (P3) Faster tests: vitest builds the jsdom page 137 times (`pool: "vmThreads"` or a shared environment).
- (P3) Three old Claude worktrees in `.claude/worktrees/` (p2, p3, p4) can be removed after a check.

## How to test in game (Quick Inject)

1. `npm run inject:build` (from the `falcon-main` folder). It writes `mod-source\dist\falcon-quick-inject.js`.
2. Open that file in Notepad, Ctrl+A, Ctrl+C.
3. On moomodding.io open **Quick Inject**, choose **Bundle Replacement**, Ctrl+V, start the game.
