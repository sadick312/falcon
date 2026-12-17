# PERF_AUDIT.md — mod-source/src performance pass (2026-12-17)

Branch `perf/src-optimize`, tag `pre-optimize` = `c6b745e`. Audit and edits by Codex `gpt-6.3-astra`, reviewed and verified by Claude.
Earlier passes: `SRC_AUDIT.md` (correctness, 2026-12-17), `AUDIT_REPORT.md` (2026-12-09).
Every file in `mod-source/src` (201 `.ts` files) was reviewed: see the inventory in section 2 below.

## Before / after

All numbers offline (Node or headless Chrome), 3 runs each. Frame time, long tasks, GC and 10-minute heap can only be measured in game: see "How to measure in game".

| Metric | Before | After | Change | How |
|---|---|---|---|---|
| `npm run mod:build` | OK, 2.8 s | OK | - | PowerShell |
| `tsc --noEmit -p mod-source` | 0 errors | 0 errors | - | |
| `npm test` | exit 0, 139 PASS | exit 0, 139 PASS | - | |
| Bundle `mod-source/dist/bundle.js` | 637,008 B | 639,503 B | +2,495 B (+0.4%) | file size |
| Tick, trapped + enemy + AutoAttacker, p50 / p99 | 7.3–7.8 / 36.5–42.0 µs | 7.4–7.6 / 35.7–48.7 µs | same (noise) | `node tests/breakers.mjs --bench`, old/new interleaved |
| Heap per constructed player | 184,946 B | 57,251 B | -69% | Node `--expose-gc` |
| First chat with `:` (emoji table build) | 3.42 ms | 1.78 ms | -48% | Node |
| Hidden-animal interpolation, 512 registered / 32 visible | 9.44 µs/frame | 1.69 µs/frame | -82% | Node |
| Chat log refresh, 500 rows + 1 message | 6.86 ms | 0.21 ms | 32x | headless Chrome |
| Chat log, burst of 50 messages | 63.2 ms | 0.98 ms | 64x | headless Chrome |
| 300 ownership IDs + 50 names per frame (toggle on) | 2.90 ms | 2.30 ms | -18..24% | headless Chrome |

Tick logic uses ~7 µs of a 111 ms tick: it is not the stutter source, so timing-sensitive tick code was left alone.

### Proposed in-game targets (check with `!prof`)
- `frame interval` p99 at most 20 ms on a 60 Hz screen; `long task (>50 ms)` count 0 in steady play.
- Heap flat over 10 minutes after the first minute (growth under ~5 MB).
- `tick total` p99 under 1 ms; new `packet decode+translate` p99 under 0.5 ms.

## Accepted (one commit each)

| Commit | File:line | What | Gain |
|---|---|---|---|
| `6b9c2ce` | `core/mod/combat/placing/Angle.ts:11-22,70-72` | grading Sets allocated on first use | -125 KiB per player |
| `80bbf16` | `utils/utils/text/shortnameToUnicode.ts` | one-pass table build, code points converted on use | first emoji chat -48% |
| `a49cc2a` | `rendering/core/CameraManager.ts`, `constants/Ai.ts`, `LoadAiEvent.ts` | hidden animals keep summed delta, interpolated when they return | -82% at 512 animals |
| `7575586` | `core/socket/Socket.ts` | `!prof` row `packet decode+translate` | measurement; 1 boolean check when off |
| `c616218` | `core/menu/utils/drawChatLog.ts` | chat log updated incrementally, 1 scroll per frame | 32-64x per refresh |
| `0b76af9` | `rendering/utils/core/drawCachedLabel.ts` (new), `renderGameObjects.ts`, `renderNames.ts`, `menuContent.ts` | cached label images | -18..24% label cost, toggle |

Equality: each change compared old vs new on the same inputs (placement samples, AngleFinder, all 2,812 emoji names + random chats, visible animal states, packet events, chat log outerHTML, canvas pixels). Benchmarks and old-function copies were temporary and are not in the repo.

## Behind a toggle (default off = old behavior)

| Toggle | Where | Effect when on |
|---|---|---|
| `cacheTextLabels` | Menu > Visual > Cache Text Labels | names and ownership IDs drawn from cached images; labels snap to whole pixels (slight visual difference) |

## Rejected or not done (with reason)

| ID | Idea | Reason |
|---|---|---|
| P03, P05, P06, P08, P10, P11, P13 | faster grading, prediction, roster, sync, sort in the tick | tick is ~7 µs of 111 ms; gain not felt, and Placer/Preplacer/Replacer timing risk |
| P07 | projectile sim prefilter with `queryBox()` | same: tick CPU, timing-sensitive |
| P15 | adaptive scheduler polling | high timing risk (B1/B2 already tuned in FALCON_STATE) |
| P12 | recycle recorder snapshots | recording/replay correctness risk; needs in-game heap data first |
| Bundle | shrink `menuIcons.ts` (47 KB), `emojiShortnames.ts` (45 KB), `menuContent.ts` (41 KB) | data, already compact (emojione was replaced earlier); no safe size win |
| Notifications cap | `SocketListener.ts:274-276` pending array has no cap | capping would drop requests = behavior change |

## Bugs found (not fixed, from the audit; static, not reproduced)

| File:line | Finding |
|---|---|
| `renderProjectiles.ts:65-76` | visual projectile cleanup also clears simulation projectiles without checking they are still active |
| `SimulationProjectile.ts:159-160`, `ModManager.ts:598-606` | projectile damage can pile up on teammates; post-tick cleanup covers only us and enemies |
| `PlayerUpdateEvent.ts:116-118`, `ModManager.ts:506-507` | predicted state refreshes SID/position, equipment and team can stay stale |
| `SocketListener.ts:397-400`, `PlayerManager.ts:25-28` | re-adding a player with the same SID sets visible=false but leaves it in the visible registry |
| `PacketReplayer.ts:136-175,314-316` | truncated replay with earlier valid records is accepted as a successful partial replay |
| `PlayerPlacementManager.ts:27-33,57-60` | empty/skipped placement leaves old range and scale for later grading |
| `renderPlayers.ts:21-23`, `Player.ts:458-459` | building-mode check accepts a valid item while hand rendering reads an invalid weapon |
| `tests/spatial.mjs --compare` | still red against `a5ffc69` (`skinIndex`), so `npm run bench` exits 1; pre-existing |

## How to measure in game (`!prof`)
1. Terminal 1: `npm run dev:start`. Terminal 2: `npm run mod:watch`.
2. Reload the extension in Chrome, open sandbox.moomodding.io (or Quick Inject).
3. Type `!prof` in chat, play 60 s (fight, base, chat), type `!prof` again. Read the report in DevTools > Console.
4. Rows: `frame interval` (avg/p95/p99), `long task (>50 ms)`, heap, `tick total`, `packet decode+translate`.
5. Heap: DevTools > Memory > heap snapshot at 0, 5 and 10 minutes; the size should stay about the same.

---

# Codex audit report (verbatim)

## 1. Startup and data flow

### Startup

1. `index.ts:9–10` exposes `window.initFalconClient()` and caches its startup promise.
2. Module initialization registers input listeners and starts asynchronous WASM compilation (`ui/Hook.ts:67`, `wasm/falconWasmCore.ts:255`).
3. `ui/Loader.ts:295–297` imports a random temporary world and constructs the action bar.
4. `core/menu/Menu.ts:225–333` creates the settings interface, loads preferences and renders tabs.
5. `rendering/RendererSystem.ts:240–249` initializes resizing, caches volcano graphics, loads icons and starts rendering.
6. `ui/Loader.ts:301–312` displays the disclaimer, installs remaining controls and restores skin preferences.
7. Server selection invokes `Client.connect()`, resets world state, initializes scheduling and registers socket handlers.
8. `core/socket/Socket.ts:207–208` initializes recording and packet batching when the connection opens.

### Runtime pipeline

```text
WebSocket ArrayBuffer
  └─ Socket.onMessage                         Socket.ts:291
      ├─ MessagePack Decoder.decode           Socket.ts:294
      ├─ MooModdingTranslator.translate       Socket.ts:306
      ├─ UI packets → direct dispatch
      └─ Gameplay packets → PacketBatcher
          └─ Socket.dispatch                  Socket.ts:340
              └─ SocketListener
                  ├─ Players, objects, projectiles, health
                  ├─ Object removal → AutoReplacer
                  └─ PlayerUpdateEvent.run    PlayerUpdateEvent.ts:251
                      ├─ Update positions and attributes
                      ├─ Reloads, visibility and enemy classification
                      └─ ModManager.main      ModManager.ts:736
                          ├─ ObjectPool and prediction
                          ├─ DefenseSystem and survival decisions
                          ├─ Object damage and placement planning
                          ├─ AutoPusher and combat modules
                          ├─ Healing, equipment and movement
                          ├─ PlacementSystem and timed preplacements
                          └─ Attack, UI, packet budget and cleanup

Independent requestAnimationFrame loop
  └─ Camera interpolation → world layers → entities → overlays → minimap
```

`PacketBatcher.ts:19–20` uses a 0.05 ms collection window and 0.5 ms maximum batch age. Its watchdog generates synthetic updates during lag. Synthetic updates follow a reduced defensive execution path (`ModManager.ts:829–843`).

Outgoing actions pass through `PacketManager`, `CustomEncoder`, `WebSocket.send()` and `PacketTracker`.

### Workers and scheduling

| Component | Source | Receives | Execution |
|---|---|---|---|
| `Pathfinder.worker.js` | `AutoPusher.ts:476–498` → `Pathfinder.ts:116–180,213–284` | Compiled WASM module, request ID, occupancy grid, dimensions, start and goal | Dedicated worker, returns flat coordinates and reusable grid |
| Packet batching | `PacketBatcher.ts:15,184–203` | Generation number through `MessageChannel` | Main thread |
| Timed actions | `TaskScheduler.ts:17–26,105–144` | Generation number and internally queued callbacks | Main thread |
| Simulation WASM | `falconWasmCore.ts:222–255` | Simulation states, obstacles and action buffers | Main thread |

One dedicated worker is referenced by the audited TypeScript. Its grid uses transferable ownership through `[grid.buffer]`, avoiding a large structured clone. MessagePack decoding, combat, placement, defense and canvas rendering remain on the main thread.

---

## 2. Complete file inventory

Heat indicates the primary execution frequency. `rare` also covers startup, configuration, declarations and exceptional paths. Paths are relative to `mod-source/src`.

| Path | Lines | Role | Heat | Perf notes |
|---|---:|---|---|---|
| constants/Ai.ts | 107 | Animal state and animation | frame | Retained animal registry |
| constants/Player.ts | 598 | Player state, simulation and rendering | frame | 280 eager Angle instances per player |
| constants/Projectile.ts | 76 | Visual projectile movement | frame | Recomputes direction trigonometry |
| constants/SimulationProjectile.ts | 179 | Projectile collision prediction | tick | Scans visible players and entire nearby object list |
| core/Client.ts | 176 | Session and shared game state | tick | Alliance map lookups |
| core/ModManager.ts | 844 | Main automation tick coordinator | tick | Nested object-player scans, recording allocations |
| core/PacketReplayer.ts | 347 | Replay decoding and playback | frame | JSON formatting and DOM updates |
| core/events/updateClanMenu.ts | 92 | Alliance interface refresh | packet | Rebuilds DOM rows |
| core/events/updateItems.ts | 60 | Inventory and action bar updates | packet | Repeated inventory membership checks |
| core/events/updateNotifications.ts | 47 | Alliance request notifications | packet | Recreates notification controls |
| core/events/updatePlayerValue.ts | 41 | Resource and score display | packet | Skips unchanged values |
| core/events/updateUpgrades.ts | 81 | Upgrade interface and selection | packet | Eligibility scans and DOM rebuilding |
| core/events/upgradeChoices.ts | 35 | Upgrade eligibility validation | packet | - |
| core/logic/ObjectManager.ts | 337 | World objects and spatial chunks | packet | Cached render queries, removal triggers replacement |
| core/logic/ObjectPool.ts | 606 | Spatial indexing and collision candidates | tick | Full simulation synchronization each tick |
| core/logic/PotentialObjectManager.ts | 138 | Predicted enemy building tracking | tick | Linear duplicate checks per insertion |
| core/logic/ProjectileManager.ts | 207 | Projectile lifecycle and ownership | tick | Player scans, separate simulation and visual registries |
| core/logic/TextManager.ts | 166 | Floating combat text management | frame | Cached fonts, bounded 200 entries |
| core/logic/players/PlayerEntityHandler.ts | 47 | Player ID and SID indexing | packet | Maps and constant-time removal |
| core/logic/players/PlayerManager.ts | 34 | Player registry and visibility | tick | Separate visible collection |
| core/logic/players/core/PlayerCombatManager.ts | 170 | Weapon inference and reload tracking | tick | Reuses 20 weapon records |
| core/logic/players/core/PlayerPlacementManager.ts | 87 | Enemy placement prediction | tick | Potential second angle calculation per enemy |
| core/logic/players/core/PlayerStateManager.ts | 81 | Trap detection and update ordering | tick | Scans traps per enemy |
| core/menu/ChatLog.ts | 22 | Chat entry and timestamp formatting | packet | Date and string allocations |
| core/menu/Menu.ts | 557 | Settings and menu management | tick | Fast indexed settings reads, bounded chat history |
| core/menu/index.d.ts | 1 | CSS module declaration | rare | No runtime cost |
| core/menu/menuContent.ts | 911 | Settings definitions and descriptions | rare | 53,753 source bytes |
| core/menu/menuIcons.ts | 158 | Embedded SVG icon definitions | rare | 47,952 source bytes |
| core/menu/menuTabs.ts | 57 | Menu tab definitions and icons | rare | 13,617 source bytes |
| core/menu/menuTypes.ts | 41 | Settings interface definitions | rare | No runtime cost |
| core/menu/misc/Stack.ts | 20 | Menu navigation history | rare | Array-backed stack |
| core/menu/utils/drawChatLog.ts | 35 | Chat history rendering | packet | Rebuilds up to 500 rows |
| core/menu/utils/drawConfigUI.ts | 32 | Configuration save controls | rare | JSON serialization |
| core/menu/utils/drawItemBody.ts | 5 | Menu row creation | rare | DOM allocation |
| core/menu/utils/drawItemLabel.ts | 46 | Setting labels and descriptions | rare | Multiple DOM elements |
| core/menu/utils/drawMenuGroup.ts | 45 | Settings group rendering | rare | SVG markup insertion |
| core/menu/utils/drawMenuParagraph.ts | 11 | Static menu paragraphs | rare | HTML insertion |
| core/menu/utils/drawMenuSelect.ts | 55 | Selection control rendering | rare | Option and listener creation |
| core/menu/utils/drawMenuSlider.ts | 57 | Slider control rendering | rare | Saves on change |
| core/menu/utils/drawMenuToggle.ts | 170 | Toggle and nested settings rendering | rare | Rebuilds dropdown content |
| core/menu/utils/drawNumberInput.ts | 51 | Numeric setting controls | rare | DOM and listener creation |
| core/menu/utils/drawSavedConfigs.ts | 76 | Saved configuration management | rare | JSON writes and DOM construction |
| core/mod/combat/core/AttackManager.ts | 378 | Combat module sequencing and selection | tick | Additional replacement preview and module passes |
| core/mod/combat/core/AttackQueuePool.ts | 64 | Reusable attack sequence records | tick | Copies two reusable actions |
| core/mod/combat/core/AutoPusher.ts | 640 | Push prediction and path following | tick | Spatial scans, vector calculations, worker requests |
| core/mod/combat/core/CombatController.ts | 375 | Attack and weapon coordination | tick | Conditional target scans |
| core/mod/combat/core/PlacementSystem.ts | 408 | Placement execution and reservations | tick | Bounded placement history and marker reuse |
| core/mod/combat/modules/AntiBuller.ts | 109 | Counterattack against Bull users | tick | Enemy and spike scans |
| core/mod/combat/modules/AppleInstakiller.ts | 106 | Trap-breaking spike attack decisions | tick | Called during spike grading |
| core/mod/combat/modules/AutoAttacker.ts | 96 | Automated melee attack decisions | tick | Conditional physics simulation |
| core/mod/combat/modules/AutoInstakiller.ts | 287 | Automated lethal attack planning | tick | Multistep simulation and collision checks |
| core/mod/combat/modules/AutoMeleeSyncer.ts | 91 | Synchronizes nearby melee attacks | tick | Iterates enemy list |
| core/mod/combat/modules/AutoPushStriker.ts | 79 | Selects push attack strategy | tick | Reuses strategy context |
| core/mod/combat/modules/BarbarianKnockbacker.ts | 87 | Barbarian knockback attack planning | tick | Two-tick simulation |
| core/mod/combat/modules/OneTicker.ts | 297 | Two-stage movement attack prediction | tick | Repeated movement simulations |
| core/mod/combat/modules/ProjectileSyncer.ts | 55 | Projectile and melee damage synchronization | tick | Sums predicted projectile damage |
| core/mod/combat/modules/ShameGrinder.ts | 152 | Enemy healing penalty exploitation | tick | Tracks target-specific state |
| core/mod/combat/modules/SpikeTicker.ts | 70 | Spike-assisted attack timing | tick | Evaluates qualifying spike candidates |
| core/mod/combat/modules/TurretAPAssister.ts | 82 | Turret-assisted push attacks | tick | Scans spike collection |
| core/mod/combat/modules/TurretGearKnockbacker.ts | 85 | Turret gear knockback planning | tick | Two-tick simulation |
| core/mod/combat/modules/VelocityAttacker.ts | 74 | Velocity-based spike attacks | tick | Scans spike collection |
| core/mod/combat/modules/push-strikes/modules/BullspamMethod.ts | 41 | Repeated Bull strike strategy | tick | Reusable attack queue |
| core/mod/combat/modules/push-strikes/modules/PredictiveMethod.ts | 130 | Predictive push strike timing | tick | Scans bounded hit history |
| core/mod/combat/modules/push-strikes/modules/ShameStrikeMethod.ts | 45 | Shame-based push strike strategy | tick | - |
| core/mod/combat/modules/push-strikes/utils/PushStrikeMethod.ts | 23 | Shared push strike interface | tick | Shared aiming calculation |
| core/mod/combat/placing/Angle.ts | 70 | Placement candidate state | tick | Three Sets per instance |
| core/mod/combat/placing/AngleFinder.ts | 786 | Placement interval and angle generation | tick | WASM, typed buffers, trigonometry caching |
| core/mod/combat/placing/AngleGrader.ts | 40 | Routes candidate scoring | tick | Batched spike evaluation |
| core/mod/combat/placing/grader-modules/Grader.ts | 263 | Shared placement scoring | tick | Repeated candidate-by-object scans |
| core/mod/combat/placing/grader-modules/SpikeGrader.ts | 507 | Spike scoring and bounce prediction | tick | Batched simulation and repeated environmental scans |
| core/mod/combat/placing/grader-modules/TrapGrader.ts | 36 | Trap placement scoring | tick | Squared distance checks |
| core/mod/combat/placing/modules/AutoGrinder.ts | 119 | Automated weapon resource grinding | tick | Nearby object scan |
| core/mod/combat/placing/modules/AutoMiller.ts | 71 | Automated windmill placement | tick | Up to three placement checks |
| core/mod/combat/placing/modules/AutoPlacer.ts | 352 | Placement planning and timed preplacements | tick | Reusable plans, deadlines, timing strings |
| core/mod/combat/placing/modules/AutoReplacer.ts | 141 | Destroyed building replacement | packet | Repeats angle generation and grading |
| core/mod/combat/placing/modules/MultiTrapRingPlacer.ts | 327 | Surrounds targets with traps | tick | Candidate scoring against traps and spikes |
| core/mod/combat/placing/utils/Placer.ts | 169 | Candidate ordering and final placement | tick | Conditional full sort for four selections |
| core/mod/combat/placing/utils/PlacerUtils.ts | 97 | Placement overlap and exclusion checks | tick | Short bounded queue scans |
| core/mod/combat/utils/CombatModule.ts | 3 | Combat module base class | rare | Minimal runtime wrapper |
| core/mod/combat/utils/CombatUtils.ts | 91 | Attack distance and sight calculations | tick | Caches turret sight per tick |
| core/mod/defense/DefenseSystem.ts | 844 | Threat assessment and survival coordination | tick | Multiple enemy passes and knockback simulations |
| core/mod/defense/defense-modules/AutoHealer.ts | 169 | Healing decisions and food usage | tick | Packet-limited healing loop |
| core/mod/defense/defense-modules/HatSystem.ts | 585 | Equipment selection and defensive switching | tick | Extensive conditional evaluation |
| core/mod/defense/defense-modules/MovementManager.ts | 258 | Movement prediction and collision avoidance | tick | Cached trigonometry, optional output allocations |
| core/mod/defense/modules/AutoBreaker.ts | 608 | Trap escape and spike destruction | tick | Sorting, arc sampling, additional angle calculations |
| core/mod/defense/modules/DefensiveKnockbacker.ts | 87 | Defensive enemy knockback | tick | Scans nearby spikes |
| core/mod/defense/modules/ObjectBreaker.ts | 201 | Building destruction target selection | tick | Repeated object filtering and ranking |
| core/mod/defense/modules/TurretManager.ts | 87 | Turret reload and threat tracking | tick | Target scans when turret becomes ready |
| core/mod/defense/utils/BreakerUtils.ts | 74 | Building damage and hit calculations | tick | Cached damage by weapon and variant |
| core/mod/defense/utils/DefenseModule.ts | 3 | Defensive module base class | rare | Minimal runtime wrapper |
| core/mod/defense/utils/DefenseUtils.ts | 190 | Threat range and projectile visibility | tick | Spatial queries and entity scans |
| core/mod/defense/utils/HealerUtils.ts | 31 | Food values and reload thresholds | tick | Constant-time calculations |
| core/mod/defense/utils/KnockbackVector.ts | 58 | Knockback vector storage and projection | tick | Pooled records and cached endpoints |
| core/mod/defense/utils/MovementUtils.ts | 35 | Movement friction calculations | tick | Caches previous magnitude and multiplier |
| core/mod/defense/utils/ObjectUtils.ts | 86 | Spike collision arc calculation | tick | Repeated interval subtraction and copying |
| core/mod/defense/utils/SpikeTickPatternRec.ts | 79 | Detects recurring spike attack patterns | tick | Reuses tracking state |
| core/mod/simulation/MovementPhysicsSimulator.ts | 922 | Movement, collision and damage simulation | tick | Repeated team and player scans |
| core/mod/simulation/SimulationStates.ts | 36 | Simulation state interfaces | rare | No runtime cost |
| core/mod/utils/AutoBuyer.ts | 114 | Automated equipment purchasing | tick | Conditional shop scan |
| core/mod/utils/GameEventTracker.ts | 36 | Correlates events between ticks | tick | Reusable Sets |
| core/mod/utils/ModModule.ts | 24 | Shared module execution lifecycle | tick | Initialization guard |
| core/mod/utils/PingTracker.ts | 66 | Ping smoothing and history | packet | Five-sample typed buffers |
| core/socket/CustomEncoder.ts | 109 | Outgoing MessagePack encoding | packet | Shared encoder and reusable byte views |
| core/socket/FakeSocket.ts | 19 | Replay socket substitute | packet | Handler lookup, suppressed sends |
| core/socket/MooModdingTranslator.ts | 163 | Converts v1.8.2 packet layouts | packet | Allocates translated player and AI arrays |
| core/socket/Socket.ts | 416 | WebSocket transport and dispatch | packet | Persistent decoder, delayed-send closures |
| core/socket/SocketListener.ts | 645 | Registers gameplay packet handlers | packet | Recording wrappers and event-driven DOM updates |
| core/socket/events/core/AnimateAiEvent.ts | 39 | Animal attack animation and damage | packet | Queued callback allocation |
| core/socket/events/core/GatherAnimationEvent.ts | 74 | Attack animation and building damage | packet | Captures hit arrays in delayed callbacks |
| core/socket/events/core/HealthUpdateEvent.ts | 59 | Health, damage and healing updates | packet | Death log string formatting |
| core/socket/events/core/LoadAiEvent.ts | 64 | Animal position and visibility updates | packet | Hidden animals remain registered |
| core/socket/events/core/PlayerUpdateEvent.ts | 270 | Player synchronization and tick entry | tick | Repeated full-player cleanup passes |
| core/socket/events/core/StoreItemsUpdateEvent.ts | 33 | Equipment ownership and state updates | packet | - |
| core/socket/events/utils/MessageHandler.ts | 12 | Shared socket handler interface | rare | Minimal runtime wrapper |
| core/utils/PacketBatcher.ts | 206 | Incoming packet ordering and watchdog | packet | MessageChannel polling and reusable buffers |
| core/utils/PacketManager.ts | 93 | Outgoing packet filtering | packet | Deduplicates movement, aim and weapon selection |
| core/utils/PacketTracker.ts | 236 | Packet capacity and future reservations | packet | Bounded history and cached search boundaries |
| core/utils/TickArbiter.ts | 177 | Action priority and conflict tracking | tick | Typed state, bounded diagnostic map |
| core/utils/TickProfiler.ts | 97 | Runtime performance measurement | tick | Optional 1,024-sample rings |
| index.ts | 10 | Client initialization entry point | rare | Promise prevents duplicate startup |
| rendering/RendererSystem.ts | 255 | Main animation and rendering pipeline | frame | Multiple layers and fullscreen compositing |
| rendering/RendererUtils.ts | 446 | Canvas primitives and equipment sprites | frame | Cached images, repeated drawing calls |
| rendering/RenderingConfig.ts | 17 | Viewport and rendering constants | frame | Shared mutable configuration |
| rendering/core/CameraManager.ts | 67 | Camera and entity interpolation | frame | Interpolates hidden animals |
| rendering/core/SpriteCache.ts | 117 | Item and resource sprite caching | frame | Canvas allocation on cache misses |
| rendering/core/WindowResizer.ts | 62 | Canvas sizing and transform management | frame | Cached transform, conditional resizing |
| rendering/utils/core/renderAI.ts | 21 | Draws individual animal sprites | frame | Lazy image cache |
| rendering/utils/core/renderAis.ts | 35 | Animal animation and drawing | frame | Traverses entire animal registry |
| rendering/utils/core/renderBackground.ts | 49 | Biome background rendering | frame | Cached regions, fullscreen fills |
| rendering/utils/core/renderGameObjects.ts | 297 | World object preparation and drawing | frame | Layer buckets, transforms and ownership text |
| rendering/utils/core/renderMapBorders.ts | 49 | Outside-map shading | frame | Early return inside map |
| rendering/utils/core/renderNames.ts | 412 | Names, counters and health bars | frame | Cached labels, repeated text rasterization |
| rendering/utils/core/renderPlayerChats.ts | 49 | Player chat bubbles | frame | In-place expiration and cached widths |
| rendering/utils/core/renderPlayers.ts | 82 | Player animation and drawing | frame | Two layer passes, failure cache |
| rendering/utils/core/renderProjectiles.ts | 78 | Projectile animation and drawing | frame | Two layer passes, periodic cleanup |
| rendering/utils/core/renderText.ts | 55 | Floating text drawing | frame | Deletes expired entries while iterating |
| rendering/utils/core/renderWaterBodies.ts | 12 | River and shoreline drawing | frame | Visibility check before fill |
| rendering/utils/items/renderDottedCircle.ts | 29 | Dotted resource sprite generation | rare | Randomized geometry on sprite creation |
| rendering/utils/items/renderSpike.ts | 17 | Spike sprite generation | rare | Cached after creation |
| rendering/utils/items/renderStone.ts | 11 | Stone sprite generation | rare | Cached after creation |
| rendering/utils/items/renderWall.ts | 12 | Wall sprite generation | rare | Cached after creation |
| rendering/utils/items/renderWindmill.ts | 15 | Windmill sprite generation | rare | Cached after creation |
| rendering/utils/mod/renderAutoPlayMovementLine.ts | 33 | Automated movement direction overlay | frame | Conditional canvas save and restore |
| rendering/utils/mod/renderAutoPushVisuals.ts | 18 | Push target indicator | frame | Early exit when inactive |
| rendering/utils/mod/renderBuildingHealth.ts | 115 | Building health bar overlay | frame | Separate spatial traversal, batched fills |
| rendering/utils/mod/renderGrid.ts | 50 | Static or moving grid overlay | frame | Single batched stroke |
| rendering/utils/mod/renderMinimap.ts | 96 | Player and teammate minimap | frame | Skips unchanged minimap redraws |
| rendering/utils/mod/renderObjectBreakerVisuals.ts | 41 | Building attack indicator | frame | Conditional canvas state changes |
| rendering/utils/mod/renderOneTickLine.ts | 41 | One-tick attack range indicator | frame | Gated direction calculation |
| rendering/utils/mod/renderPathfindPath.ts | 92 | Pathfinding and trap ring visualization | frame | Path and ring traversal |
| rendering/utils/mod/renderPlacements.ts | 83 | Placement marker drawing and expiration | frame | Reuses markers and batches canvas state |
| rendering/utils/mod/renderWillBreakVisuals.ts | 64 | Predicted destruction indicator | frame | Precomputed arcs and cached colors |
| services/event-timer/TaskScheduler.ts | 146 | Precision scheduling for delayed actions | tick | MessageChannel spins near deadlines |
| services/packet-recorder/PacketRecorder.ts | 337 | Rolling packet recording and export | packet | Fifteen-second retention, synchronous export |
| services/pathfinding/Pathfinder.ts | 296 | Grid preparation and worker communication | tick | Transferable grids, reconstructs Point objects |
| services/pathfinding/findPath.ts | 203 | JavaScript A-star pathfinding | tick | Recycled heap nodes and typed buffers |
| services/webhook-sender/WebhookSender.ts | 44 | Optional replay upload | rare | Empty endpoint disables sending |
| types/index.d.ts | 14 | Global and worker declarations | rare | No runtime cost |
| ui/DisclaimerDisplay.ts | 23 | First-join disclaimer | rare | Storage lookup |
| ui/Hook.ts | 254 | Keyboard, mouse and interface controls | frame | Input direction calculation, deferred zoom resizing |
| ui/Loader.ts | 314 | Startup and action bar setup | rare | Per-item canvases and data URL generation |
| ui/ServerBrowser.ts | 338 | Server discovery and latency measurement | rare | Concurrent socket probes and sorting |
| ui/data/AllTemporaryObjects.ts | 32 | Temporary menu world definitions | rare | Expands every packed scene eagerly |
| utils/constants/Entity.ts | 5 | Shared entity interface | rare | No runtime cost |
| utils/constants/EntityHandler.ts | 51 | Generic indexed entity registry | frame | Map lookup and swap removal |
| utils/constants/GameObject.ts | 191 | Building physics and visual state | frame | Cached scales, conditional wiggle decay |
| utils/constants/PlayerInitType.ts | 9 | Player initialization tuple | rare | No runtime cost |
| utils/constants/aiTypes.ts | 237 | Animal definitions | rare | Static data |
| utils/constants/items.ts | 894 | Item, weapon and projectile definitions | tick | Static indexed data |
| utils/constants/store.ts | 624 | Equipment definitions and lookup maps | tick | Prebuilt maps |
| utils/socket/PacketLogging.d.ts | 14 | Replay packet record types | rare | No runtime cost |
| utils/socket/PacketMap.ts | 143 | Protocol identifiers and packet types | packet | Static lookup constants |
| utils/types/geometry/Vec2.ts | 44 | Two-dimensional vector operations | tick | Supports reusable output vectors |
| utils/types/index.d.ts | 14 | Alliance and geometry declarations | rare | No runtime cost |
| utils/utils/angle/getAngleDist.ts | 7 | Shortest angular separation | tick | Conditional modulo |
| utils/utils/angle/getDir.ts | 5 | Direction between coordinates | tick | Math.atan2 |
| utils/utils/angle/getDirComp.ts | 19 | Normalized direction components | tick | Shared output, required square root |
| utils/utils/angle/lerpAngle.ts | 9 | Angular interpolation | frame | Fast path avoids modulo |
| utils/utils/angle/normalizeAngle.ts | 13 | Angle normalization | tick | Fast paths for common ranges |
| utils/utils/config/ClientStorage.ts | 33 | Persistent settings storage | rare | Fallback Map for failed writes |
| utils/utils/config/ScriptConfig.ts | 6 | Shared game configuration | tick | Static configuration reference |
| utils/utils/config/scriptConfigTypes.d.ts | 22 | Configuration type declarations | rare | No runtime cost |
| utils/utils/dom/getElem.ts | 7 | Typed DOM element lookup | rare | Mostly used during initialization |
| utils/utils/geometry/IntervalHelper.ts | 124 | Angular interval calculation and subtraction | tick | Reusable scratch buffers |
| utils/utils/geometry/getDist.ts | 7 | Euclidean distance | tick | Square root used for actual distance |
| utils/utils/geometry/getDistSq.ts | 7 | Squared coordinate distance | tick | Avoids square root |
| utils/utils/geometry/getMagSq.ts | 3 | Squared vector magnitude | tick | Constant-time arithmetic |
| utils/utils/geometry/lineInCircle.ts | 29 | Segment-circle collision testing | tick | Reuses temporary vectors |
| utils/utils/geometry/lineInRect.ts | 29 | Segment-rectangle collision testing | tick | Frequent projectile collision primitive |
| utils/utils/geometry/placeDistance.ts | 9 | Item placement radius | tick | Constant-time arithmetic |
| utils/utils/geometry/withinDist.ts | 7 | Strict distance threshold test | tick | Squared comparison |
| utils/utils/math/inRange.ts | 3 | Inclusive range comparison | tick | Constant-time arithmetic |
| utils/utils/math/kFormat.ts | 3 | Compact resource number formatting | packet | Conditional string formatting |
| utils/utils/math/lerp.ts | 3 | Scalar interpolation | frame | Constant-time arithmetic |
| utils/utils/random/randFloat.ts | 3 | Random floating-point generation | rare | Sprite creation |
| utils/utils/random/randInt.ts | 5 | Random integer generation | rare | Sprite creation |
| utils/utils/random/randString.ts | 10 | Random identifier generation | rare | Optional upload path |
| utils/utils/text/emojiShortnames.ts | 6 | Compressed emoji lookup data | rare | 48,176 source bytes |
| utils/utils/text/shortnameToUnicode.ts | 58 | Chat emoji expansion | packet | Expensive first-use decompression |
| wasm/falconWasmBytes.ts | 39 | Embedded compressed WASM module | rare | 38,767 source bytes, cached compilation |
| wasm/falconWasmCore.ts | 1,027 | WASM simulation and placement bridge | tick | Cached memory views, repeated synchronization scans |

**Coverage verified — 201/201 files, 29,607 physical lines.**

---

## 3. Top 15 hot-spot candidates

Ranked by expected improvement relative to implementation risk. Gain describes potential savings in the affected workload. Timing-sensitive means an implementation change could affect gameplay decisions, packet order or action deadlines.

Filenames below are unique within the inventory unless otherwise qualified.

| ID | File:line | Evidence | Hypothesis | Fix idea | Expected gain | Risk | Timing-sensitive |
|---|---|---|---|---|---|---|---|
| **P01** | `Player.ts:203–205`, `Angle.ts:11–13`, `AngleFinder.ts:110` | Every new player allocates 280 Angles and 840 Sets. | Join bursts increase heap pressure and garbage collection. | Use lightweight prediction records, allocate grading Sets lazily, replace `onMe` storage with a counter where sufficient. | High memory, medium startup | Low–medium | Yes |
| **P02** | `renderGameObjects.ts:227–249`, `renderNames.ts:190–194,400–409` | Every frame strokes and fills unchanged ownership IDs and names. Both settings default enabled. | Text rasterization becomes expensive in dense bases and crowds. | Cache outlined labels as bounded sprites keyed by text, font, color and density. | High FPS in dense scenes | Low–medium | No |
| **P03** | `AttackManager.ts:199–240`, `AutoReplacer.ts:101–119`, `menuContent.ts:200–205` | Trapped-target ticks can perform another full replacement grading pass. Existing lean toggle defaults off. | Redundant angle generation and simulations consume combat time. | Validate existing `leanAppleInstaPeek` behavior and skip previews whose results cannot affect decisions. | High during trap fights | Medium | Yes |
| **P04** | `CameraManager.ts:25–48`, `LoadAiEvent.ts:14–17,58`, `renderAis.ts:11–22`, `renderNames.ts:133–165` | Hidden animals stay registered. Camera interpolation processes all animals every frame. | Frame cost grows with animals encountered during a session. | Maintain a visible-animal collection and interpolate only visible entities. | Medium–high in long sessions | Low | No |
| **P05** | `PlayerPlacementManager.ts:39–47`, `PotentialObjectManager.ts:77–104` | Each qualifying enemy angle inserts through a linear search of all potential objects. | Dense enemy prediction approaches quadratic duplicate-checking cost. | Index active predictions spatially and maintain reusable inactive slots separately. | High in crowded fights | Medium | Yes |
| **P06** | `Grader.ts:160–224`, `SpikeGrader.ts:474–481` | Each eligible candidate scans spike and trap collections, then evaluates nearby enemies. | Common placement neighborhoods are repeatedly rediscovered. | Prefilter relevant spikes and traps once per grading operation, preserving ordering and exact checks. | High with many buildings | Medium | Yes |
| **P07** | `SimulationProjectile.ts:82–137`, `ObjectPool.ts:325–369` | Every simulated projectile scans all close objects for segment collisions. | Projectile-heavy fights spend unnecessary time testing distant objects. | Use existing `queryBox()` around the swept segment before exact collision tests. | Medium–high under sustained fire | Low–medium | Yes |
| **P08** | `MovementPhysicsSimulator.ts:466–490,620–639,768–770`, `DefenseSystem.ts:429–435` | Repeated simulations rebuild team SID lists and later-player lists by scanning players. | Identical roster work multiplies across defense and combat simulations. | Cache team and update-order results within each stable world snapshot. | Medium–high in team fights | Medium | Yes |
| **P09** | `drawChatLog.ts:5–34`, `Menu.ts:27–29`, `SocketListener.ts:429,454` | Each visible log refresh reconstructs up to 500 rows and 1,500 elements. | Chat and encounter bursts cause avoidable DOM and layout stalls. | Append new rows incrementally, remove expired rows and coalesce scrolling into one frame. | High with log open | Low | No |
| **P10** | `ObjectPool.ts:543–566`, `falconWasmCore.ts:284–305` | Stationary ticks still synchronize every object, increment world version and trigger WASM comparison passes. | Unchanged environments consume repeated linear CPU time. | Track membership and mutable simulation fields separately, skipping unchanged synchronization safely. | Medium–high in dense static bases | Medium–high | Yes |
| **P11** | `PlayerUpdateEvent.ts:238–246,264–267`, `Player.ts:509–520` | Every update traverses all players twice. Hidden players receive 17 reload writes each time. | Hidden player history adds recurring work unrelated to visible combat. | Reset reloads when visibility changes, track subsequent hidden-state mutations and combine cleanup passes. | Medium in populated sessions | Medium | Yes |
| **P12** | `ModManager.ts:179–208,381`, `SocketListener.ts:91–100`, `PacketRecorder.ts:208–223`, `menuContent.ts:865–870` | Default recording creates nested tick snapshots and packet wrappers, retaining them across 15 seconds. | Continuous allocation increases garbage collection frequency and retained memory. | Recycle expired recording slots and snapshot records while preserving immutable historical data. | Medium memory and frame stability | Medium | Yes |
| **P13** | `Placer.ts:60–77,89–116`, `AngleFinder.ts:110` | Unordered candidates are fully sorted, although at most four placements can succeed. | Full ordering performs unnecessary comparisons on large candidate sets. | Benchmark stable partial selection with fallback for rejected candidates and overlap retries. | Medium during placement | Medium–high | Yes |
| **P14** | `shortnameToUnicode.ts:9–37`, `emojiShortnames.ts:3–4`, `SocketListener.ts:441` | First colon-containing chat triggers 43 full-string expansion passes and builds 2,812 emoji entries. | First-use initialization causes a noticeable main-thread stall. | Initialize during idle time or generate an efficiently decoded lookup representation. | High first-use improvement | Low | No |
| **P15** | `TaskScheduler.ts:21,105–144`, `PacketBatcher.ts:19–20,188–203`, `AutoPlacer.ts:171–199` | Scheduler repeatedly posts messages during the final 4 ms. Batch collection also polls through MessageChannel. | Frequent wakeups compete with rendering and packet handling. | Measure polling counts and deadline error, then evaluate adaptive polling thresholds. | Medium CPU, workload-dependent | High | Yes |

### Allocation evidence

P01 provides the clearest directly quantifiable memory opportunity.

| Registered players | Eager Angle objects | Eager Sets |
|---:|---:|---:|
| 1 | 280 | 840 |
| 10 | 2,800 | 8,400 |
| 25 | 7,000 | 21,000 |
| 50 | 14,000 | 42,000 |
| 100 | 28,000 | 84,000 |

These are construction counts. Actual heap consumption depends on the JavaScript engine.

Enemy prediction primarily consumes coordinates and counters (`PlayerPlacementManager.ts:44–47,71–75`, `Grader.ts:31–49`, `DefenseSystem.ts:198,376`). The full grading structure carries considerably more state than those consumers require.

### Additional performance findings

| Area | Finding |
|---|---|
| MessagePack | `Socket.ts:109,294` reuses a Decoder. `CustomEncoder.ts:5–12,97–104` reuses its encoder and fast-path buffers. |
| Packet translation | `MooModdingTranslator.ts:113–138,146–161` allocates replacement arrays for every player and animal update. Buffer reuse requires respecting delayed dispatch and recording ownership. |
| Projectile trigonometry | `Projectile.ts:62–68` recalculates sine and cosine during movement. `SimulationProjectile.ts:34–35,51–52` already demonstrates direction caching. |
| Defense simulations | `DefenseSystem.ts:426–435` contains an experimental zero-knockback skip. It defaults off at `menuContent.ts:597–602`. Enabling it can change detection of existing velocity-driven spike collisions. |
| Rendering | `renderBuildingHealth.ts:44–62` performs a separate cached spatial traversal every enabled frame. Sharing suitable candidates may reduce work. |
| Startup | `Loader.ts:221–280` creates individual canvases and serializes icons using `toDataURL()`. |
| Replay | `PacketReplayer.ts:245–307` updates progress controls, spreads state, formats strings and serializes diagnostic arrays during playback. |
| Worker results | `Pathfinder.ts:129–143` reconstructs one Point object per returned path node. The grid transfer itself is efficient. |
| Notifications | `SocketListener.ts:274–276`, `updateNotifications.ts:16–24` maintain an uncapped pending request array until responses or reconnect. |
| Timer cleanup | `SocketListener.ts:181–201`, `PacketRecorder.ts:60–73` and `TaskScheduler.ts:36–59` explicitly clean up timers and queued work. |
| Canvas shadows | No `shadowBlur` usage found in the audited TypeScript. |
| Distance calculations | Squared-distance comparisons are already widespread. Most remaining square roots support normalization, geometry or continuous scoring. |

### Bundle contributors

Largest relevant embedded data and interface sources, measured before minification.

| File | Source bytes | Assessment |
|---|---:|---|
| `core/menu/menuContent.ts` | 53,753 | Large settings and description catalog |
| `utils/utils/text/emojiShortnames.ts` | 48,176 | Compressed emoji dictionary |
| `core/menu/menuIcons.ts` | 47,952 | Embedded SVG paths |
| `wasm/falconWasmBytes.ts` | 38,767 | Base64-encoded compressed WASM |
| `utils/constants/items.ts` | 17,186 | Core gameplay definitions |
| `core/menu/menuTabs.ts` | 13,617 | Embedded tab graphics and definitions |
| `utils/constants/store.ts` | 12,390 | Equipment definitions |
| `ui/data/AllTemporaryObjects.ts` | 9,842 | Startup worlds |

The full EmojiOne library has already been replaced with a compact generated dictionary (`shortnameToUnicode.ts:3–5`). Menu SVG consolidation and deferred emoji initialization are the clearest remaining data-related opportunities. Exact minified contributions require an esbuild metafile.

### Recommended verification order

| Priority | Candidates | Measurement |
|---|---|---|
| 1 | P01, P04, P09, P14 | Heap growth, join stalls, long tasks |
| 2 | P02 | Render frame p95/p99 in crowded bases |
| 3 | P03, P05, P06, P13 | Placement duration, angle benchmarks, identical selected placements |
| 4 | P07, P08, P10, P11 | Spatial and simulation benchmarks, tick p95/p99 |
| 5 | P12 | Recording-enabled heap growth and replay correctness |
| 6 | P15 | CPU usage, batch windows, preplacement deadline error and drops |

Use existing `!prof` instrumentation and the supplied runtime/spatial benchmarks for before-and-after comparisons. Preserve packet order, selected angles, damage predictions and preplacement timing across identical scenarios.

`TickProfiler.ts:12,41–51,82–86` already supports bounded samples and p50/p95/p99 reporting. Its packet timing begins inside dispatch (`Socket.ts:347–351`), leaving decoding, translation and batching outside that measurement.

---

## 4. Bugs noticed in passing

Static findings, without runtime reproduction or fixes.

| File:line | Finding |
|---|---|
| `renderProjectiles.ts:65–76` | Visual projectile cleanup also clears simulation projectiles without checking whether those simulations remain active. |
| `SimulationProjectile.ts:159–160`, `ModManager.ts:598–606` | Projectile damage can accumulate on teammates because post-tick cleanup covers only the local player and enemies. |
| `PlayerUpdateEvent.ts:116–118`, `ModManager.ts:506–507` | Predicted player state refreshes SID and coordinates while equipment, team and other simulation fields can remain stale. |
| `SocketListener.ts:397–400`, `PlayerManager.ts:25–28` | Re-adding an existing player with unchanged SID sets visibility false without removing its existing visible-registry entry. |
| `PacketReplayer.ts:136–175,314–316` | A truncated replay containing earlier valid records can be accepted as a successful partial replay. |
| `PlayerPlacementManager.ts:27–33,57–60` | Empty or skipped placement calculations leave previous range and scale values available to later grading. |
| `renderPlayers.ts:21–23`, `Player.ts:458–459` | Building-mode validation accepts a valid item even when hand rendering subsequently accesses an invalid weapon. |
