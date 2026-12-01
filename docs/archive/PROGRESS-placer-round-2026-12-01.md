# Falcon progress

Short log of improvement rounds: what changed, test results, and what is next. Older work is in `AUDIT.md`
(P1–P29) and `CHANGELOG.md`.

## 2026-12-01: placer and per-tick cleanup (branch `improve/placer-perf`)

Review of `mod-source/src` found no crashes (P0). Fixed:

| #      | What was wrong                                                                                                                                               | Fix                                                                                                                                                                                                           | Commit    |
| ------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------- |
| 1 (P1) | Holding H, F and V together asked the packet budget for one placement, then placed up to three. Near the limit this could send too many packets (kick risk). | Each hotkey (H, Q, F, V) asks for its own placement. One key held, or budget to spare: same as before. New test in `test/features/placement-system.test.ts` (fails on the old code: 2 placed, passes now: 1). | `a8e2570` |
| 4 (P2) | The nearby-object list was sorted with a new compare function every tick.                                                                                    | One shared compare function (`ObjectPool.ts`).                                                                                                                                                                | `d9daf8b` |
| 6 (P2) | Small new objects every tick: 2 closures in the trap check, a new hat list in Safe Walk, a new point in the placement spot check.                            | Methods and reused values instead (`PlayerStateManager.ts`, `MovementManager.ts`, `ObjectManager.ts`). Same results: replay fingerprints unchanged.                                                           | `baaa14f` |

Left as is on purpose: `PacketTracker.request` reading the "Packet Budget Strictness" setting with `parseInt` on
each call. It costs almost nothing, and caching it would need care to notice menu and config changes.

Checks run after the changes: typecheck clean; `npx vitest run` 137 files, 1115 passed, 1 skipped; `inject:build`,
`ext:build` and `check:dead` OK. `npm run lint` reports 3 errors, all in `.playwright-mcp/cu-setup.js` (a browser-tool
file ignored by git, not Falcon code).

Not yet tested in game.

## 2026-12-01 (round 2, same branch)

| #   | Change                                                                                                                                                                                                                                                                                              | Commit    |
| --- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------- |
| 10  | Lint ignores `.playwright-mcp/` (browser-tool scratch files). `npm run lint` passes.                                                                                                                                                                                                                | `d8999de` |
| 5   | Activity list copied into the brain state with a loop instead of `push(...spread)`.                                                                                                                                                                                                                 | `996d020` |
| 6   | Apple Insta: one `onSelect` handler made at setup; the trap is kept in a field. New test (fails on old code).                                                                                                                                                                                       | `5a354e5` |
| 7   | Auto Place/Replace run times stored as numbers, `toFixed(2)` only when drawn. The display shows `0.00` instead of `0` before the first run. New test.                                                                                                                                               | `86660d3` |
| 1   | Auto Place and Replacer keep placing spikes when the trap slot holds a Boost Pad (spike-only mode); with a Pit Trap nothing changes. Tests for both cases (Boost Pad ones fail on old code). Replay fingerprints re-recorded: only the `angles` hash changed (packets, state and counts identical). | `30e9d83` |
| 8   | Tests run in the `vmThreads` pool. Best of 3 alternating runs: 67.4 s before, 26.4 s after; same number of tests passed in each pair.                                                                                                                                                               | `c93a085` |

Not done:

- **4 (brain state only when recording): stopped.** The packet recorder is switched on for every live connection
  (`Socket.ts`, `PacketRecorder.init()`): it always keeps the last ~15 s so a log can be saved at any time. So
  "only when the recorder is on" means every live tick and saves nothing. A real saving would need changes inside
  the recorder; not started.
- **9 (old worktrees): nothing deleted.** p2, p3 and p4 each have 75–84 commits not in `review/stability`. Their
  commits are all on other branches too (p2 on `hat-system`; p3 and p4 on `falcon-v2`, `claude/v6` and others), so
  removing the folders would lose no commits. Waiting for your OK.

Checks (end of round 2): typecheck clean; `npm run lint` passes; `inject:build`, `ext:build`, `check:dead` OK;
`npx vitest run` 1121 passed, 1 skipped, 4 failed in 27 s. All 4 failures are in
`test/features/replacer-reliability.test.ts`, a new file not written in this round and not committed (probably
another session's work in progress). It tests Replacer behaviour that doesn't exist yet in `review/stability`.

Not yet tested in game.

## Next tasks

- Test in game (you): hold H + F + V near an enemy (no kick, placements still go out); play with a Boost Pad in
  the trap slot (spikes still auto-placed and replaced, no traps).
- (P1, new feature) Rebindable hotkeys: K, H, Q, F, V and G are fixed in code. Menu option, default off.
- (P2) Brain state per tick: only worth doing together with a recorder change (see item 4 above).
- (P3) Remove `.claude/worktrees/` p2, p3, p4 once you OK it.

## How to test in game (Quick Inject)

1. `npm run inject:build` (from the `falcon-main` folder). It writes `mod-source\dist\falcon-quick-inject.js`.
2. Open that file in Notepad, Ctrl+A, Ctrl+C.
3. On moomodding.io open **Quick Inject**, choose **Bundle Replacement**, Ctrl+V, start the game.
