# SRC_AUDIT.md — mod-source/src overhaul (2026-12-17)

Branch `improve/src-overhaul`, base tag `pre-overhaul` (`239e469`). Target: moomodding.io, MooMoo v1.8.2.
Earlier audit: `AUDIT_REPORT.md` (2026-12-09). Items fixed there are not repeated here.

## Method
- 5 read-only audits, one per folder group: combat (CB), defense/simulation (DF), socket/core/services/wasm (SK),
  rendering/menu/ui (RD), utils/constants/types (UT). Every file in `mod-source/src` was read (table at the end).
- A finding is fixed only when it is clearly a bug and the fix cannot change in-game decisions,
  or when it is a geometry bug proven by a test that fails on the old code.
- Anything that changes combat/placing/defense timing or decisions is listed under "Needs your decision".

## Before / after

| Metric | Before (`pre-overhaul`) | After | How measured |
|---|---|---|---|
| `npm run mod:build` | OK, 875 ms | OK, 906 ms | PowerShell `Measure-Command` |
| Bundle `mod-source/dist/bundle.js` | 633,385 B | 635,058 B (+1.7 KB: profiler + guards) | file size |
| `npx tsc --noEmit -p mod-source` | 0 errors | 0 errors | |
| `npm test` | 115 PASS, exit 0 | 138 PASS, exit 0 | breaker harness now in `npm test` |
| Real `ModManager.main` tick, trapped + enemy + AutoAttacker | p50 8–13 µs, p99 53–102 µs | p50 7.2–7.5 µs, p99 29–37 µs | `node tests/breakers.mjs --bench`, 3 runs × 3000 ticks |
| Same, no enemy | p50 7.3–11.3 µs, p99 37–42 µs | p50 6.8–6.9 µs, p99 20–21 µs | same |
| GC over 6600 ticks | 13 scavenge, 0 full | 12 scavenge, 0 full | `node --trace-gc tests/breakers.mjs --bench` |

The tick code on the bench path did not change. The "before" runs happened while 5 audit agents
loaded the machine, so the tick difference is **noise, not a gain**. What the bench does show: one full tick costs
~10 µs of a 111 ms budget offline, so tick logic is not the stutter source. Frame time, long tasks and heap growth
can only be measured in the game: use `!prof` (below).

Bundle: biggest parts are `menuIcons.ts` 47 KB, `emojiShortnames.ts` 45 KB, `menuContent.ts` 40 KB, wasm bytes 38 KB,
`@msgpack/msgpack` 22 KB. emojione is not bundled. The mod ships as one injected file, so lazy-loading would only save
parse time, not download; not done.

## In-game measurement (`!prof`)
Type `!prof` in chat to start, play, type `!prof` again. The report goes to the Console tab. It is never sent as chat.
Off by default; while off every caller pays one boolean check.
- `frame interval` avg / p50 / p95 / p99 ms: 16.7 = smooth 60 FPS. Higher p99 means stutter.
- `long task (>50 ms)`: count and length of main-thread freezes (Chrome).
- `render frame`, `tick total`, every tick step: time spent.
- `packet <type>`: handler time per server packet type.
- `heap MB start / end / peak, growth, GC drops seen`: memory over the run (Chrome). For a leak check run 10+ minutes:
  growth should stay small and GC drops should keep happening.
DevTools cross-check: F12 → Performance → Record 30 s → look at Frames and Long tasks; Memory → Heap snapshot at 0 and 10 min.

## Fixed (each its own commit, each with a test unless trivial)

| ID | File:line | Bug | Commit |
|---|---|---|---|
| RD2 | `rendering/RendererSystem.ts` finally | next `requestAnimationFrame` was the last statement; a throw before it froze the screen for good | `b6736ba` |
| RD1 | `rendering/RendererSystem.ts` | one try around ~25 renderers: one broken overlay hid names, text, minimap every frame. Each overlay now has its own guard | `b6736ba` |
| DF2 | `core/mod/defense/utils/ObjectUtils.ts:36` | spike bounce arc in [-π, π], blockers in [0, 2π]: at negative angles no blocker was subtracted (Katana spike choice) | `3e6ea3b` |
| SK1 | `ui/ServerBrowser.ts:74` | cached PING packet was a view of the encoder's shared buffer, overwritten by every game packet: broken server-list pings after playing | `0ac5c59` |
| SK4 | `services/packet-recorder/PacketRecorder.ts:166` | late REMOVE_PLAYER unmapped a sid already reused by a new player (stale replay position) | `964e263` |
| RD7 | `ui/Hook.ts:132` | focused menu dropdown / textarea still passed digits and WASD to the game | `73253bd` |
| SK8 | `core/ModManager.ts:731` | safe-mode message said "reload the page"; the step really comes back after death | `55b5488` |
| — | `core/utils/TickProfiler.ts`, `Socket.ts` | `!prof` now also measures frame interval, long tasks, heap, packet handlers | `5a74a65` |
| — | `defense/modules/AutoBreaker.ts` | (other session, user-approved) kill modules yield to Auto Break when Katana is the only break weapon | `77d7c48` |

## Behind a toggle (added 2026-12-17, all off by default = old behavior)

| ID | Toggle (menu) | id | What it changes |
|---|---|---|---|
| DF1 | Defense System → Lag-Safe Hit Counters | `lagSafeDefenseCounters` | on watchdog fake ticks, pattern-recognition hit counters (trapHitState, preHitChances, pre/random/late hit counts) stay as they are; reload tracking continues. Hit ageing by tick is not changed |
| DF3 | Defense System → Skip Zero Knockback Sims | `skipZeroKnockbackSims` | no knockback sim for a vector with kb 0. Risk: such a sim can still find a spike from our own velocity |
| CB2 | Spike modules → Count Sent Fakes Only | `shameGrindCountOnSelect` | Shame Grind counts a fake in `onSelect` (queue won), not at submit; a lost queue retries next tick |
| CB1 | Spike modules → Lean Apple Insta Check | `leanAppleInstaPeek` | skips the AutoReplacer peek in `AttackManager.probePlacements` unless Apple Insta is on with a Great Hammer (`retrap` is only read by AutoInstakiller, which already stops while the enemy is trapped) |

Test each in game, compare with `!prof` (`tick total`, `DefenseSystem.start`, `AttackManager` steps), then decide to keep or remove.

## Needs your decision (changes in-game behavior; not done)

| ID | File:line | Finding | Proposed |
|---|---|---|---|
| CB3 (P2) | `placing/grader-modules/SpikeGrader.ts:157-188` | trapped-bonus loop over all objects repeated per spike angle; same result per batch | cache per batch (same result); needs a bench first |
| SK2 | `core/utils/PacketBatcher.ts:140-151` | first spawn can run one fake tick before the first real position | refresh `lastReceive` on own ADD_PLAYER |
| SK3 | `GatherAnimationEvent.ts:34,45`, `ModManager.ts:738` | hit lists grow while dead, applied on first live tick | clear on spawn |
| DF10 | `defense-modules/MovementManager.ts:62-68` | `project()` ignores snow/river/slow factors used by the simulator | reuse simulator factors |
| CB4 | `combat/core/AttackManager.ts:83-92` | multi-target ring mode checks the nearest enemy, not the push target | use `AutoPusher.targetEnemy` |
| RD6 | `ui/Hook.ts:83-96` | Enter twice sends an empty chat packet | skip empty text (check what the original client does first) |
| SK5 | `socket/events/core/PlayerUpdateEvent.ts:262` | `console.log(brainState)` every replay tick (comment says intended for replay debugging) | keep, or put behind a debug flag |

## Rejected or deferred (with reason)
- DF4 cache team SIDs per tick: no allocation, ≤ ~50 players per call; no measurable gain.
- UT2 unknown animal id throws in `constants/Ai.ts:60`: the handler is already isolated by `Socket.dispatch`; a fallback
  entry could draw a wrong animal. Needs a decision on what to show.
- RD3 chat log rebuilt on each event (Console tab open only), RD4 menu recenters on resize, RD5 mouse at 0,0 before first move,
  RD8 refresh click during ping, RD9 delta cap: small or visual; left as is.
- P3 cleanups (CB5–CB13, DF5–DF9, SK6, SK9–SK12, UT1, UT3–UT11): dead code, duplicate helpers, small per-tick strings.
  Not worth the regression risk in timing code without in-game testing; candidates for a later cleanup branch.

## Files (every file in mod-source/src)

| File | Lines | Role | Status |
|---|---|---|---|
| `constants/Ai.ts` | 107 | animal entity, animation | reviewed |
| `constants/Player.ts` | 598 | player entity, chat, sim-state pool | reviewed |
| `constants/Projectile.ts` | 76 | projectile entity | reviewed |
| `constants/SimulationProjectile.ts` | 179 | simulated projectile, collision | reviewed |
| `core/Client.ts` | 177 | connect/reset session, alliance helpers | reviewed |
| `core/ModManager.ts` | 845 | per-tick brain, safe steps, safe mode | fixed + tested |
| `core/PacketReplayer.ts` | 347 | .fpl decode, replay playback UI | reviewed |
| `core/events/updateClanMenu.ts` | 93 | UI update from server events | reviewed |
| `core/events/updateItems.ts` | 61 | UI update from server events | reviewed |
| `core/events/updateNotifications.ts` | 47 | UI update from server events | reviewed |
| `core/events/updatePlayerValue.ts` | 41 | UI update from server events | reviewed |
| `core/events/updateUpgrades.ts` | 82 | UI update from server events | reviewed |
| `core/events/upgradeChoices.ts` | 36 | UI update from server events | reviewed |
| `core/logic/ObjectManager.ts` | 338 | game objects, chunk grid | reviewed |
| `core/logic/ObjectPool.ts` | 607 | near objects, spatial index, sim states | reviewed |
| `core/logic/PotentialObjectManager.ts` | 138 | predicted enemy traps | reviewed |
| `core/logic/ProjectileManager.ts` | 207 | projectiles, shooter attribution | reviewed |
| `core/logic/TextManager.ts` | 166 | damage text, 200 cap | reviewed |
| `core/logic/players/PlayerEntityHandler.ts` | 47 | player registry, gold order, reloads, placement angles | reviewed |
| `core/logic/players/PlayerManager.ts` | 34 | player registry, gold order, reloads, placement angles | reviewed |
| `core/logic/players/core/PlayerCombatManager.ts` | 170 | player registry, gold order, reloads, placement angles | reviewed |
| `core/logic/players/core/PlayerPlacementManager.ts` | 87 | player registry, gold order, reloads, placement angles | reviewed |
| `core/logic/players/core/PlayerStateManager.ts` | 81 | player registry, gold order, reloads, placement angles | reviewed |
| `core/menu/ChatLog.ts` | 23 | menu support | reviewed |
| `core/menu/Menu.ts` | 558 | menu core, settings load/save | reviewed |
| `core/menu/index.d.ts` | 1 | menu support | reviewed |
| `core/menu/menu.css` | 496 | menu support | reviewed |
| `core/menu/menuContent.ts` | 884 | setting definitions | reviewed |
| `core/menu/menuIcons.ts` | 159 | SVG icon strings | reviewed |
| `core/menu/menuTabs.ts` | 58 | menu support | reviewed |
| `core/menu/menuTypes.ts` | 42 | menu support | reviewed |
| `core/menu/misc/Stack.ts` | 20 | menu support | reviewed |
| `core/menu/utils/drawChatLog.ts` | 35 | menu row/widget builder | reviewed |
| `core/menu/utils/drawConfigUI.ts` | 32 | menu row/widget builder | reviewed |
| `core/menu/utils/drawItemBody.ts` | 5 | menu row/widget builder | reviewed |
| `core/menu/utils/drawItemLabel.ts` | 46 | menu row/widget builder | reviewed |
| `core/menu/utils/drawMenuGroup.ts` | 45 | menu row/widget builder | reviewed |
| `core/menu/utils/drawMenuParagraph.ts` | 11 | menu row/widget builder | reviewed |
| `core/menu/utils/drawMenuSelect.ts` | 56 | menu row/widget builder | reviewed |
| `core/menu/utils/drawMenuSlider.ts` | 58 | menu row/widget builder | reviewed |
| `core/menu/utils/drawMenuToggle.ts` | 171 | menu row/widget builder | reviewed |
| `core/menu/utils/drawNumberInput.ts` | 51 | menu row/widget builder | reviewed |
| `core/menu/utils/drawSavedConfigs.ts` | 76 | menu row/widget builder | reviewed |
| `core/mod/combat/core/AttackManager.ts` | 374 | runs combat modules, best attack | reviewed |
| `core/mod/combat/core/AttackQueuePool.ts` | 64 | pooled attack objects | reviewed |
| `core/mod/combat/core/AutoPusher.ts` | 641 | push enemy into spikes, pathfinding | reviewed |
| `core/mod/combat/core/CombatController.ts` | 376 | weapon select, hit modes, breaker | reviewed |
| `core/mod/combat/core/PlacementSystem.ts` | 408 | place packets, cost/cap checks | reviewed |
| `core/mod/combat/modules/AntiBuller.ts` | 109 | combat module | reviewed |
| `core/mod/combat/modules/AppleInstakiller.ts` | 106 | combat module | reviewed |
| `core/mod/combat/modules/AutoAttacker.ts` | 95 | combat module | reviewed |
| `core/mod/combat/modules/AutoInstakiller.ts` | 287 | combat module | reviewed |
| `core/mod/combat/modules/AutoMeleeSyncer.ts` | 91 | combat module | reviewed |
| `core/mod/combat/modules/AutoPushStriker.ts` | 78 | combat module | reviewed |
| `core/mod/combat/modules/BarbarianKnockbacker.ts` | 86 | combat module | reviewed |
| `core/mod/combat/modules/OneTicker.ts` | 298 | combat module | reviewed |
| `core/mod/combat/modules/ProjectileSyncer.ts` | 55 | combat module | reviewed |
| `core/mod/combat/modules/ShameGrinder.ts` | 138 | combat module | reviewed |
| `core/mod/combat/modules/SpikeTicker.ts` | 70 | combat module | reviewed |
| `core/mod/combat/modules/TurretAPAssister.ts` | 82 | combat module | reviewed |
| `core/mod/combat/modules/TurretGearKnockbacker.ts` | 85 | combat module | reviewed |
| `core/mod/combat/modules/VelocityAttacker.ts` | 74 | combat module | reviewed |
| `core/mod/combat/modules/push-strikes/modules/BullspamMethod.ts` | 41 | push-strike method | reviewed |
| `core/mod/combat/modules/push-strikes/modules/PredictiveMethod.ts` | 130 | push-strike method | reviewed |
| `core/mod/combat/modules/push-strikes/modules/ShameStrikeMethod.ts` | 45 | push-strike method | reviewed |
| `core/mod/combat/modules/push-strikes/utils/PushStrikeMethod.ts` | 23 | push-strike method | reviewed |
| `core/mod/combat/placing/Angle.ts` | 71 | pooled placement candidate | reviewed |
| `core/mod/combat/placing/AngleFinder.ts` | 787 | free placement angles (WASM/JS) | reviewed |
| `core/mod/combat/placing/AngleGrader.ts` | 40 | sends angles to graders | reviewed |
| `core/mod/combat/placing/grader-modules/Grader.ts` | 264 | placement grading | reviewed |
| `core/mod/combat/placing/grader-modules/SpikeGrader.ts` | 508 | placement grading | reviewed |
| `core/mod/combat/placing/grader-modules/TrapGrader.ts` | 37 | placement grading | reviewed |
| `core/mod/combat/placing/modules/AutoGrinder.ts` | 119 | placement module | reviewed |
| `core/mod/combat/placing/modules/AutoMiller.ts` | 71 | placement module | reviewed |
| `core/mod/combat/placing/modules/AutoPlacer.ts` | 353 | plans/places combat items, preplace | reviewed |
| `core/mod/combat/placing/modules/AutoReplacer.ts` | 141 | places on destroyed object spots | reviewed |
| `core/mod/combat/placing/modules/MultiTrapRingPlacer.ts` | 328 | placement module | reviewed |
| `core/mod/combat/placing/utils/Placer.ts` | 169 | placer sort/filter/send | reviewed |
| `core/mod/combat/placing/utils/PlacerUtils.ts` | 97 | placer sort/filter/send | reviewed |
| `core/mod/combat/utils/CombatModule.ts` | 3 | combat helpers | reviewed |
| `core/mod/combat/utils/CombatUtils.ts` | 91 | combat helpers | reviewed |
| `core/mod/defense/DefenseSystem.ts` | 831 | per-tick damage estimate, threats | reviewed |
| `core/mod/defense/defense-modules/AutoHealer.ts` | 170 | healing, survival hat | reviewed |
| `core/mod/defense/defense-modules/HatSystem.ts` | 586 | hat/accessory choice | reviewed |
| `core/mod/defense/defense-modules/MovementManager.ts` | 258 | move packets, Safe Walk | reviewed |
| `core/mod/defense/modules/AutoBreaker.ts` | 604 | trap/spike breaking | fixed + tested |
| `core/mod/defense/modules/DefensiveKnockbacker.ts` | 87 | defense module | reviewed |
| `core/mod/defense/modules/ObjectBreaker.ts` | 202 | defense module | reviewed |
| `core/mod/defense/modules/TurretManager.ts` | 87 | defense module | reviewed |
| `core/mod/defense/utils/BreakerUtils.ts` | 75 | defense helpers | reviewed |
| `core/mod/defense/utils/DefenseModule.ts` | 3 | defense helpers | reviewed |
| `core/mod/defense/utils/DefenseUtils.ts` | 190 | defense helpers | reviewed |
| `core/mod/defense/utils/HealerUtils.ts` | 31 | defense helpers | reviewed |
| `core/mod/defense/utils/KnockbackVector.ts` | 59 | defense helpers | reviewed |
| `core/mod/defense/utils/MovementUtils.ts` | 35 | defense helpers | reviewed |
| `core/mod/defense/utils/ObjectUtils.ts` | 86 | free spike arcs around a victim | fixed + tested |
| `core/mod/defense/utils/SpikeTickPatternRec.ts` | 80 | defense helpers | reviewed |
| `core/mod/simulation/MovementPhysicsSimulator.ts` | 923 | JS/WASM movement and collision sim | reviewed |
| `core/mod/simulation/SimulationStates.ts` | 36 | sim state types | reviewed |
| `core/mod/utils/AutoBuyer.ts` | 114 | auto-buys hats/accessories | reviewed |
| `core/mod/utils/GameEventTracker.ts` | 36 | per-tick hit confirmations | reviewed |
| `core/mod/utils/ModModule.ts` | 24 | base module lifecycle | reviewed |
| `core/mod/utils/PingTracker.ts` | 67 | ping ring buffer, median | reviewed |
| `core/socket/CustomEncoder.ts` | 110 | fast msgpack encoder | reviewed |
| `core/socket/FakeSocket.ts` | 19 | replay socket stub | reviewed |
| `core/socket/MooModdingTranslator.ts` | 164 | v1.8.2 to Falcon packet layout | reviewed |
| `core/socket/Socket.ts` | 417 | WebSocket, auth ticket, dispatch, send | fixed + tested |
| `core/socket/SocketListener.ts` | 646 | packet handlers, world reset | reviewed |
| `core/socket/events/core/AnimateAiEvent.ts` | 39 | server packet event handler | reviewed |
| `core/socket/events/core/GatherAnimationEvent.ts` | 74 | server packet event handler | reviewed |
| `core/socket/events/core/HealthUpdateEvent.ts` | 59 | server packet event handler | reviewed |
| `core/socket/events/core/LoadAiEvent.ts` | 64 | server packet event handler | reviewed |
| `core/socket/events/core/PlayerUpdateEvent.ts` | 271 | server packet event handler | reviewed |
| `core/socket/events/core/StoreItemsUpdateEvent.ts` | 33 | server packet event handler | reviewed |
| `core/socket/events/utils/MessageHandler.ts` | 12 | server packet event handler | reviewed |
| `core/utils/PacketBatcher.ts` | 207 | batch, reorder, lag watchdog | reviewed |
| `core/utils/PacketManager.ts` | 94 | outgoing dedupe, chat commands | reviewed |
| `core/utils/PacketTracker.ts` | 237 | outgoing packet budget | reviewed |
| `core/utils/TickArbiter.ts` | 178 | slot conflict instrumentation | reviewed |
| `core/utils/TickProfiler.ts` | 98 | !prof timing (tick, frame, heap, packets) | fixed + tested |
| `index.ts` | 11 | sets window.initFalconClient, starts Loader once | reviewed |
| `rendering/RendererSystem.ts` | 255 | rAF frame loop, layer order, overlay guards | fixed + tested |
| `rendering/RendererUtils.ts` | 446 | draw helpers, sprite loaders | reviewed |
| `rendering/RenderingConfig.ts` | 17 | screen size, skin colors | reviewed |
| `rendering/core/CameraManager.ts` | 67 | camera, sprite cache, resize | reviewed |
| `rendering/core/SpriteCache.ts` | 117 | camera, sprite cache, resize | reviewed |
| `rendering/core/WindowResizer.ts` | 62 | camera, sprite cache, resize | reviewed |
| `rendering/utils/core/renderAI.ts` | 22 | world renderer | reviewed |
| `rendering/utils/core/renderAis.ts` | 35 | world renderer | reviewed |
| `rendering/utils/core/renderBackground.ts` | 50 | world renderer | reviewed |
| `rendering/utils/core/renderGameObjects.ts` | 297 | world renderer | reviewed |
| `rendering/utils/core/renderMapBorders.ts` | 49 | world renderer | reviewed |
| `rendering/utils/core/renderNames.ts` | 412 | world renderer | reviewed |
| `rendering/utils/core/renderPlayerChats.ts` | 49 | world renderer | reviewed |
| `rendering/utils/core/renderPlayers.ts` | 82 | world renderer | reviewed |
| `rendering/utils/core/renderProjectiles.ts` | 78 | world renderer | reviewed |
| `rendering/utils/core/renderText.ts` | 55 | world renderer | reviewed |
| `rendering/utils/core/renderWaterBodies.ts` | 12 | world renderer | reviewed |
| `rendering/utils/items/renderDottedCircle.ts` | 29 | item sprite | reviewed |
| `rendering/utils/items/renderSpike.ts` | 17 | item sprite | reviewed |
| `rendering/utils/items/renderStone.ts` | 11 | item sprite | reviewed |
| `rendering/utils/items/renderWall.ts` | 12 | item sprite | reviewed |
| `rendering/utils/items/renderWindmill.ts` | 15 | item sprite | reviewed |
| `rendering/utils/mod/renderAutoPlayMovementLine.ts` | 33 | mod overlay renderer | reviewed |
| `rendering/utils/mod/renderAutoPushVisuals.ts` | 18 | mod overlay renderer | reviewed |
| `rendering/utils/mod/renderBuildingHealth.ts` | 116 | mod overlay renderer | reviewed |
| `rendering/utils/mod/renderGrid.ts` | 50 | mod overlay renderer | reviewed |
| `rendering/utils/mod/renderMinimap.ts` | 97 | mod overlay renderer | reviewed |
| `rendering/utils/mod/renderObjectBreakerVisuals.ts` | 42 | mod overlay renderer | reviewed |
| `rendering/utils/mod/renderOneTickLine.ts` | 41 | mod overlay renderer | reviewed |
| `rendering/utils/mod/renderPathfindPath.ts` | 92 | mod overlay renderer | reviewed |
| `rendering/utils/mod/renderPlacements.ts` | 84 | mod overlay renderer | reviewed |
| `rendering/utils/mod/renderWillBreakVisuals.ts` | 64 | mod overlay renderer | reviewed |
| `services/event-timer/TaskScheduler.ts` | 147 | precise timer queue | reviewed |
| `services/packet-recorder/PacketRecorder.ts` | 337 | 15 s replay ring, .fpl export | fixed + tested |
| `services/pathfinding/Pathfinder.ts` | 296 | A* pathfinding (worker, WASM/JS) | reviewed |
| `services/pathfinding/Pathfinder.worker.js` | 261 | A* pathfinding (worker, WASM/JS) | reviewed |
| `services/pathfinding/findPath.ts` | 204 | A* pathfinding (worker, WASM/JS) | reviewed |
| `services/webhook-sender/WebhookSender.ts` | 44 | disabled upload (URL empty) | reviewed |
| `types/index.d.ts` | 14 | shared types (Point, alliance) | reviewed |
| `ui/DisclaimerDisplay.ts` | 23 | first-join disclaimer | reviewed |
| `ui/Hook.ts` | 255 | keyboard, mouse, buttons | fixed + tested |
| `ui/Loader.ts` | 314 | startup, main menu | reviewed |
| `ui/ServerBrowser.ts` | 338 | server list, ping probe, recents | fixed + tested |
| `ui/data/AllTemporaryObjects.ts` | 33 | fake lobby scene data | reviewed |
| `utils/constants/Entity.ts` | 5 | entity interface | reviewed |
| `utils/constants/EntityHandler.ts` | 51 | swap-remove entity list + map | reviewed |
| `utils/constants/GameObject.ts` | 191 | placed/natural object, scale, sim state | reviewed |
| `utils/constants/PlayerInitType.ts` | 9 | init packet tuple type | reviewed |
| `utils/constants/aiTypes.ts` | 237 | animal data table | reviewed |
| `utils/constants/items.ts` | 895 | item/weapon/projectile tables, ID maps | reviewed |
| `utils/constants/store.ts` | 624 | hat/accessory tables | reviewed |
| `utils/socket/PacketLogging.d.ts` | 14 | packet payload typings | reviewed |
| `utils/socket/PacketMap.ts` | 143 | packet opcode map | reviewed |
| `utils/types/geometry/Vec2.ts` | 44 | shared types, Vec2 | reviewed |
| `utils/types/index.d.ts` | 14 | shared types, Vec2 | reviewed |
| `utils/utils/angle/getAngleDist.ts` | 7 | angle helper | reviewed |
| `utils/utils/angle/getDir.ts` | 5 | angle helper | reviewed |
| `utils/utils/angle/getDirComp.ts` | 19 | angle helper | reviewed |
| `utils/utils/angle/lerpAngle.ts` | 9 | angle helper | reviewed |
| `utils/utils/angle/normalizeAngle.ts` | 13 | angle helper | reviewed |
| `utils/utils/config/ClientStorage.ts` | 34 | localStorage wrapper with memory fallback | reviewed |
| `utils/utils/config/ScriptConfig.ts` | 6 | static script config | reviewed |
| `utils/utils/config/scriptConfigTypes.d.ts` | 22 | static script config | reviewed |
| `utils/utils/config/scriptConfiguration.json` | 40 | static script config | reviewed |
| `utils/utils/dom/getElem.ts` | 7 | getElementById that throws | reviewed |
| `utils/utils/geometry/IntervalHelper.ts` | 124 | blocked-angle intervals for placing | reviewed |
| `utils/utils/geometry/getDist.ts` | 7 | geometry helper | reviewed |
| `utils/utils/geometry/getDistSq.ts` | 7 | geometry helper | reviewed |
| `utils/utils/geometry/getMagSq.ts` | 3 | geometry helper | reviewed |
| `utils/utils/geometry/lineInCircle.ts` | 29 | geometry helper | reviewed |
| `utils/utils/geometry/lineInRect.ts` | 29 | geometry helper | reviewed |
| `utils/utils/geometry/placeDistance.ts` | 10 | geometry helper | reviewed |
| `utils/utils/geometry/withinDist.ts` | 7 | geometry helper | reviewed |
| `utils/utils/math/inRange.ts` | 3 | math/format helper | reviewed |
| `utils/utils/math/kFormat.ts` | 3 | math/format helper | reviewed |
| `utils/utils/math/lerp.ts` | 3 | math/format helper | reviewed |
| `utils/utils/random/randFloat.ts` | 3 | random helper | reviewed |
| `utils/utils/random/randInt.ts` | 5 | random helper | reviewed |
| `utils/utils/random/randString.ts` | 10 | random helper | reviewed |
| `utils/utils/text/emojiShortnames.ts` | 7 | packed emoji table | reviewed |
| `utils/utils/text/shortnameToUnicode.ts` | 59 | :shortname: to emoji | reviewed |
| `wasm/falconWasmBytes.ts` | 40 | embedded WASM and JS glue | reviewed |
| `wasm/falconWasmCore.ts` | 1028 | embedded WASM and JS glue | reviewed |
