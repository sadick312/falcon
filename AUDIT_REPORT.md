# Falcon audit report (Step 3, read-only)

- Date: 2026-12-09.
- Code read: branch `chore/moomodding-only` (top of the PR #32–#36 stack).
- Companion doc: [FEATURE_INVENTORY.md](FEATURE_INVENTORY.md) (Step 2).
- Nothing was changed or run in the game. Every item needs approval before Step 4.

Each item lists: **where** (file:line), **evidence**, **minimal fix**, **risk**, **verify**.

## Summary
| # | P | item | effort |
|---|---|---|---|
| A1 | P1 | Lag (watchdog) ticks wipe the gold index for that tick | S |
| A2 | P1 | Knockback simulator checks player collisions against the wrong players | S–M |
| A3 | P1 | One combat module's error turns off all combat; one hat error skips movement | S |
| A4 | P1 | 7 toggles have no default; Auto Place starts OFF on a fresh install | S (needs your decision) |
| A5 | P1 | Local backend listens on all network interfaces and has vulnerable dependencies | S |
| A6 | P2 | Placing never checks wood/stone, so it can burn packet budget for nothing | S |
| A7 | P2 | Each place or heal re-selects the weapon, even mid-tick | M (measure first) |
| A8 | P2 | Small leaks: texts in a hidden tab, pathfinder requests without timeout | S |
| A9–A16 | P3 | Cleanup: dead toggle, duplicate formulas, logs, types, small edge cases | S each |

**P0: none found.**
- No crash path was found that the existing isolation doesn't catch: ModManager `safe()` per step, per-packet try/catch in `PacketBatcher`, the render loop try/catch.
- No settings data loss: saves are versioned and validated, and corrupt storage falls back to defaults.
- No committed secrets: `WEBHOOK_URL = ""`, and no tokens in the repo.

---

## P1 — broken or degraded core behavior

### A1. Lag ticks wipe the gold index
- **Where:** `core/utils/PacketBatcher.ts:29`, `:117-133`; `core/socket/events/core/PlayerUpdateEvent.ts:40`, `:245-252`.
- **Evidence:**
  - When the server is late, the watchdog processes a fake `UPDATE_PLAYERS` with `emptyPacketData = [[], [], []]`.
  - `onTick` then runs `PlayerStateManager.placementMap.clear()` and adds nothing, because there are no positions. After that, `ModManager.main()` still runs a full tick.
  - All 13 gold-index reads get `undefined`: `ModManager.ts:299/312/331`, AutoAttacker, AutoInstakiller, AutoMeleeSyncer, OneTicker, VelocityAttacker, SpikeGrader, DefenseSystem, AutoBreaker, DefensiveKnockbacker, simulator.
  - Each "who updates first" comparison then comes out false, and the simulator's collision loop starts at `NaN` and runs zero times.
  - So exactly on laggy ticks, every gold-order decision takes its "else" branch.
- **Minimal fix:** in `onTick`, clear and refill `placementMap` only when `positions.length > 0`. A fake tick then keeps the last known order. One-line guard.
- **Risk:** low. A real empty update only happens when nobody is visible, and then a stale map is harmless.
- **Verify:**
  - A verify.mjs test that mirrors `onTick` with an empty packet: the map is kept.
  - Then sandbox with **Artificial Ping** on (80 ms) and check that the activity list still shows the knockback/insta choices on lag ticks. NEEDS MANUAL TEST.

### A2. Simulator player collisions use the gold index on a list that is not in gold order
- **Where:** `core/mod/simulation/MovementPhysicsSimulator.ts:406-410`, `:437`; `utils/constants/EntityHandler.ts:9-10`, `:30-46`; `PlayerUpdateEvent.ts:77`, `:107`, `:146`.
- **Evidence:**
  - Collisions are checked for `players.visible.all[i]`, with `i` starting at `placementMap.get(sid) + 1`, which is meant to be "players updated after the victim".
  - But `visible` is never rebuilt. `add` skips players already present, and `remove` swaps in the last entry. So `visible.all` is in first-seen order and the slice picks the wrong players whenever the two orders differ. They differ whenever someone gains gold, joins or leaves.
  - This feeds spike-hit and pit-trap predictions, which are used by AutoAttacker, OneTicker, SpikeGrader and AutoPusher.
- **Minimal fix:**
  - Loop over all of `visible.all`, and skip a player unless `placementMap.get(other.sid) > victimPlacement`. Skip everyone if the victim's placement is unknown.
  - The cost stays O(players) with no allocation, and the algorithm is otherwise unchanged.
- **Risk:** medium. This is simulation code (`GOLD_TECH.md`), so behavior changes when 2+ players are near.
- **Verify:**
  - A deterministic test: 3 players whose first-seen order is not the gold order, and the expected collision set.
  - Benchmark `simulate()` before and after (same cost expected).
  - Then a sandbox 2v1 fight. NEEDS MANUAL TEST.

### A3. Error isolation is too coarse in two places
- **Where:**
  - `core/mod/combat/core/AttackManager.ts:180-187` (14 modules looped with no try/catch) and `core/ModManager.ts:536`, `:487-505`;
  - `core/mod/defense/DefenseSystem.ts:823-825` (`resolve` = `HatSystem.main(); MovementManager.main();`).
- **Evidence:**
  - All of `AttackManager.main` is a single `safe()` step. If one module throws every tick, the rest of the combat modules are skipped each tick, and after 50 ticks safe mode turns off **all** combat until reload.
  - `DefenseSystem.resolve` is a core step, so it is never turned off. But a `HatSystem` error skips `MovementManager` (Safe Walk) every tick.
- **Minimal fix:**
  - Give each combat module its own try/catch inside the `AttackManager.main` loops. After 50 errors in a row, turn off only that module and write it to the chat log, using the same rule as `ModManager.safe`.
  - In `resolve`, wrap `HatSystem.main` and `MovementManager.main` separately.
  - No closures per tick (allocation rule).
- **Risk:** low. Normal behavior is unchanged; only the failure path changes.
- **Verify:** a verify.mjs mirror test where a throwing module is disabled alone, the others still run, and the log is written once. Plus `tsc` and build.

### A4. Seven toggles have no default (they start as `undefined`, which means off)
- **Where:**
  - `core/menu/Menu.ts:481` `autoPlacing` (missing since the first commit, `ca93095`);
  - `:612` `autoGrind`, `:741` `autoRespawn`, `:908` `buildingHealthAlwaysShow`, `:1010` `renderTurretReload`, `:1026` `stackedText`, `:1051` `improvementLoggingLCopy`.
- **Evidence:**
  - These items have no `status`, so `Menu.getValue` returns `undefined`.
  - Saved settings still load, because `isValidSetting` accepts booleans for toggles (`Menu.ts:1158-1175`). Only fresh installs and resets are affected.
  - Auto Place is your #2 priority area, and it is off for a new user.
- **Minimal fix:**
  - Add an explicit `status`. Safe choice: `status: false` for all 7, which keeps today's behavior exactly but makes it visible and typed.
  - **Your decision:** should `autoPlacing` (and maybe `autoRespawn` and `autoGrind`) default to `true`? The rules say to keep current defaults, so I will only change them if you say so.
- **Risk:** none with `false`. With `true`, users who never touched the toggle now get the feature on.
- **Verify:** a verify.mjs check that every toggle has a boolean `status`. Then clear `falcon-settings` in the sandbox and look at the menu.

### A5. Local backend: listens on every network interface, and its dependencies have known holes
- **Where:** `backend/index.ts:29` (`app.listen(8080)` with no host), plus `npm audit`.
- **Evidence:**
  - With no host, Node listens on all interfaces, so anyone on the same network (for example café Wi-Fi) can reach the dev server.
  - `npm audit`: 9 issues (critical: `proxy-addr`, high: `body-parser`, `follow-redirects`, `axios`, `source-map-js`, `vite`). 7 of the 9 have a non-breaking fix (`fixAvailable: true`).
  - `axios` is only used by `packaging/deploy.ts` (deploy, never run). `vite` and `source-map-js` are build-time only.
- **Minimal fix:**
  - `app.listen(8080, "127.0.0.1", …)` (one line).
  - Then `npm audit fix`, without `--force`: it updates versions inside the existing ranges, in a separate commit.
- **Risk:**
  - The listen change: none for Quick Inject, because the launcher uses `http://localhost:8080`.
  - `npm audit fix` changes `package-lock.json`, so a rebuild and a launcher test are needed.
- **Verify:**
  - `npm run dev:start`, and the extension still loads the mod.
  - `npm audit` shows only the 2 low esbuild items.
  - Run all builds and `tsc`.

---

## P2 — performance and robustness

### A6. Placing does not check resource cost
- **Where:** `core/mod/combat/core/PlacementSystem.ts:113-154` (`checkPlace`, `place`). Compare `AutoHealer.ts:35`, which does check food.
- **Evidence:**
  - `place` checks only `player.items` and the group limit.
  - Item costs exist in `items.ts` (`req: ["wood", 4]`), and the server keeps `player.wood`/`stone` up to date (`SocketListener.ts:395-407`).
  - When out of materials, every AutoPlacer, Replacer, Miller or Grinder attempt still sends 3 packets (select, hit, re-select) that the server ignores. That eats the budget left for placement.
- **Minimal fix:** in `place`, return early if any `req` pair is not affordable, mirroring the food check in AutoHealer.
- **Risk:** low–medium. If the client's resource value lags one tick behind, a valid place could wait one tick.
- **Verify:** a unit test of the cost check. Then on a non-sandbox server, spend all your wood and watch the packet counter. NEEDS MANUAL TEST.

### A7. Each item use re-selects the weapon
- **Where:** `PlacementSystem.ts:150-152`; `AutoHealer.ts:40` (`for (i < times) place(foodId)`).
- **Evidence:**
  - Each `place` sends `SELECT_TO_BUILD(item)`, `SEND_HIT` and `SELECT_TO_BUILD(weapon)`.
  - 3 heals plus 2 placements in one tick = 15 packets, 4 of them weapon re-selects that the next item use immediately replaces.
- **Minimal fix (needs evidence first):** defer one weapon re-select to the end of the tick. Packet order and timing are deliberate here, so **measure first**: count packets per tick with the recorder in a real fight, and only change it if budget starvation shows up.
- **Risk:** medium. The server-side effect of skipping the select between uses is not verified.
- **Verify:** packet-recorder counts before and after, then a sandbox heal + place fight.

### A8. Small unbounded growth
- **Where:**
  - `core/logic/TextManager.ts:100-104` with cleanup only in `rendering/utils/core/renderText.ts:15`;
  - `services/pathfinding/Pathfinder.ts:182` (no timeout on pending requests).
- **Evidence:**
  - Damage texts are deleted only while frames render. A hidden tab keeps receiving packets, so the map grows until you come back.
  - A worker reply that never arrives leaves its promise and map entry forever. The worker `error` handler clears everything (`:95-99`), but a lost message does not.
- **Minimal fix:**
  - Drop expired texts in `TextManager.add` when the map is larger than ~200 entries.
  - Add a 2 s timeout that resolves `[]` and deletes the entry.
- **Risk:** low.
- **Verify:** unit tests. Then leave the tab hidden for 5 minutes in a fight and check the heap. NEEDS MANUAL TEST.

---

## P3 — cleanup (each item is small)
- **A9. Dead toggle `shameGrind`** (`Menu.ts:445`): no reader, and `ShameGrinder.ts` is missing. A version exists as `fe8cbb7` on remote branches. **Your decision:** restore it, or hide the toggle.
- **A10. Duplicate formulas:**
  - The placement offset `35 + scale + placeOffset` appears 4 times, mixing `||` and `??`: `PlacementSystem.ts:121`, `AngleFinder.ts:403`, `AutoBreaker.ts:129`, `ObjectUtils.ts:22`.
  - The player radius `35` is written as a bare literal about 10 times.
  - Fix: one helper (`PlacerUtils.placeDistance(item)`) and one constant. Same results, so no behavior change.
- **A11. Error logs without context:**
  - `PacketBatcher.ts:89`, `:131` log `console.error(e)` with no packet type.
  - The UI-packet path `Socket.ts:113-116` is not wrapped.
  - Fix: log `[Falcon] packet "<type>" handler threw` plus a short data preview, and wrap the UI path.
- **A12. Type safety:**
  - `strict: true` is already on (root `tsconfig.json`).
  - About 50 `any` (mostly socket packet data, which is expected) and 52 non-null `)!`, of which 24 are `placementMap.get(...)!`.
  - Fix: one typed helper `PlayerStateManager.placementOf(sid): number | undefined`, used by A1/A2 callers, so a missing player is handled explicitly. No new compiler flags; `noUncheckedIndexedAccess` would cause a lot of churn.
- **A13. Silent drop of a partial updatePlayers record** (`MooModdingTranslator.ts:47`, `:55`): warn once when `length % 13 !== 0`.
- **A14. Recent-server key** `key:region:name` is split on `:` (`Client.ts:115`, `ui/Loader.ts:84`, `:103`), so a server name containing `:` is cut. Fix: split with a limit, or store JSON.
- **A15. Auto Save off deletes saved settings** (`Menu.ts:1246-1250`). **Your decision:** is that intended? The alternative is to just stop writing.
- **A16. Development Analytics defaults to `true`** (`SocketListener.ts:138`) while sending nothing (`WEBHOOK_URL = ""`). Suggest default `false` so that setting a URL later never starts sending data without opt-in. Changing a default needs your decision.
- Also noted, no action proposed: AutoPlacer only runs when inventory slot 4 is a **Pit Trap** (`PlacementSystem.ts:212`). With Boost Pad chosen, there is no auto placing at all. Confirm this is intended.

---

## Same-tick arbitration: current state and a proposed design

**Today the arbitration is implicit.** It works mostly through ordering:
1. **Fixed tick order** (`ModManager.ts:511-558`): attack decision, then combat mode, then defense respond (heal), then defense resolve (hat, move), then placement, then attack on/off at the end.
2. **Packet budget** (`PacketTracker.ts:6-15`, `:111-149`): attack, aim, hat, food ×N, move and weapon are reserved every tick. Placement and grinding only get what's left. Defense frees what it doesn't use (`DefenseSystem.ts:816-820`, `:827-828`).
3. **Combat grading** (`AttackManager.ts:189-197`): the highest-graded attack queue wins, and module order breaks ties.
4. **Scattered ad-hoc flags:**
   - `HatSystem.allowHatSwitch` / `forcedDefenseHat`, `sentHatPacket`;
   - `CombatController.currentMode` (which blocks auto-place during autogrind, `PlacementSystem.ts:210`);
   - `PlacementSystem.blockTrapPlacement`.

**Gaps:**
- There is no single owner for the held item. Heal, place and weapon select all switch it inside one tick, and the order is set only by call order.
- Hat ownership is decided inside HatSystem with special-case checks.
- Nothing records "who wanted what and lost". Conflicts are invisible, which is why bugs like the hat attack lock (PR #33) were hard to see.

**Proposed design: a small `TickArbiter`, built in two phases.**
- **Slots:**
  - `HELD_ITEM`: food, building or weapon;
  - `HAT`, `ACCESSORY`, `MOVE`, `ATTACK` (auto-gather on/off).
- **Priorities (fixed, highest first):**
  1. `SURVIVE`: heal, anti-insta hat;
  2. `ESCAPE`: AutoBreaker, Safe Walk;
  3. `KILL`: insta, one-tick, spike-tick;
  4. `TRAP`: placement against an enemy;
  5. `PRESSURE`: push, normal hits, preplace;
  6. `UTILITY`: mill, grind, buy, auto-play.
- **API:**
  - `TickArbiter.claim(slot, priority, owner): boolean`, which fails if a higher-priority owner already holds the slot this tick.
  - Claims reset in `preTick`.
  - The winner and loser go to `activityList` / a debug counter.
  - The existing `PacketTracker` stays as the budget layer underneath.
- **Phase 1, instrument only (no behavior change):** the call sites that already send packets (`PlacementSystem.place`, `HatSystem.storeEquip`, `CombatController.selectWeapon`, `MovementManager` move, `resolveAttackState`) call `claim` and just **log** conflicts. Play a few sandbox fights and count which conflicts really happen.
- **Phase 2, enforce where the data says it matters:** first `HELD_ITEM` (heal over place over weapon), then `HAT`, replacing `allowHatSwitch` / `sentHatPacket` with claims.
- Each phase is its own branch, built, tested and checked in the sandbox.
- Why phased: tick and packet order are timing-sensitive (CLAUDE.md rule). Measuring first avoids "fixing" an order that is deliberate.

---

## Suggested Step 4 order (one branch per item)
1. A5 backend localhost and `npm audit fix` (security, tiny).
2. A1 lag-tick gold index (one-line guard).
3. A3 per-module error isolation.
4. A4 explicit defaults (after your decision on `autoPlacing`).
5. A2 simulator collision order (with benchmark and replay).
6. A6 resource check.
7. A8 small leaks, then the P3 items as you choose.
8. Arbitration phase 1 (instrument), when you want it.

Not covered: in-game confirmation of any item (all NEEDS MANUAL TEST), rendering internals, backend/packaging beyond A5, and performance profiling (Step 5).
