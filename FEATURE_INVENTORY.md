# Falcon feature inventory (Step 2, read-only)

Date: 2026-12-09. Branch read: `chore/moomodding-only` (PR #36 stack). Static analysis only: nothing here was run in the game.

**Update 2026-12-16** (static, against `mod-source/src/core/menu/menuContent.ts` at commit `2bb9fe6`):
- 12 new settings added (marked *new*): 6 Combat, 3 Utility, 2 Visual, 1 Configs. Total is now 94.
- New modules: `MultiTrapRingPlacer` (placing) and `ShameGrinder` (combat).
- Fixed findings: F2 (Shame Grind now wired), F4 (all 7 toggles now have a default), F7 (per-module error isolation).
- Not rechecked: the line numbers of the older rows, the file counts in "How this was built", and sections 3 and 4.

**Status legend**
- **wired**: the setting or module is read or called from live code (evidence given). This does not prove it works in game (NEEDS MANUAL TEST).
- **dead**: nothing reads or calls it.
- **suspect**: wired, but the code shows a concrete problem. See "Findings" below.

How this was built:
- 82 settings were parsed from `menuContent` in `mod-source/src/core/menu/Menu.ts:295-1096`. Each id was searched across `src/`. (`menuContent` now lives in `core/menu/menuContent.ts`.)
- Imports were followed from `src/index.ts`, using the tsconfig path aliases: all 179 `.ts`/`.js` files are reachable. The 5 that are not are `.d.ts` type files. **No dead source files.**

---

## 1. Settings and toggles (94)

Columns:
- **read in**: the first code locations that read the setting (`+n` = more).
- **default**: the menu's `status` value. `undefined` = no default, so the setting starts off.

### Combat (41)
| id | label | type | default | read in | status |
|---|---|---|---|---|---|
| `velocityHits` | Velocity Hits | toggle | true | VelocityAttacker.ts:33 | wired |
| `attackFactoringKB:hits` | Knockback Hits | toggle | true | AutoAttacker.ts:34 | wired |
| `attackFactoringKB:insta` | Knockback Instakills | toggle | true | AutoInstakiller.ts:60 | wired |
| `attackFactoringKB:insta:allowInTrap` | Allow While Trapped | toggle | false | AutoInstakiller.ts:61 | wired |
| `attackInPush` | Auto Push Strikes | toggle | true | AutoPushStriker.ts:44 | wired |
| `daggerShameStrikeThres` | Dagger Shame Strike Threshold | slider 2..7 | 4 | ShameStrikeMethod.ts:30 | wired |
| `attackInPush:dagger_method` | Dagger Attack Method | select | 0 (0 Shame Strike, 1 Bullspam, 2 Disabled) | AutoPushStriker.ts:54, HatSystem.ts:315 | wired |
| `attackInPush:polearm_katana_method` | High Damage Attack Method | select | 0 (0 Predictive, 1 Bullspam, 2 Disabled) | AutoPushStriker.ts:57 | wired |
| `attackInPush:generic_method` | Generic Attack Method | select | 0 (0 Bullspam, 1 Disabled) | AutoPushStriker.ts:60 | wired |
| `turretBulletAssistOnAP` | Turret Bullet Assist | toggle | true | TurretAPAssister.ts:39 | wired |
| `objectBreaker:pit_spike` | Pit-Spike Breaker | toggle | false | ObjectBreaker.ts:51 | wired |
| `projectileSync` | Projectile Sync | toggle | true | ProjectileSyncer.ts:29 | wired |
| `turretGearKB` | Turret Gear Knockback | toggle | true | TurretGearKnockbacker.ts:56 | wired |
| `barbKnockback` | Barbarian Knockback | toggle | true | BarbarianKnockbacker.ts:52 | wired |
| `shameGrind` | Shame Grind | toggle | false | ShameGrinder.ts:60, AutoPlacer.ts:46, Placer.ts:35, Angle.ts:67 +5 | wired (F2 fixed) |
| `appleInsta` | Apple Insta | toggle | true | AppleInstakiller.ts:30 | wired |
| `appleInstaWhileTrapped` | Allow While Trapped | toggle | true | AppleInstakiller.ts:51 | wired |
| `appleAllowsLowDamagePri` | Allow Low Damage Primaries | toggle | true | AppleInstakiller.ts:78, SpikeTicker.ts:53 | wired |
| `spikeTick` | Spike Tick | toggle | true | SpikeTicker.ts:43 | wired |
| `autoPlacing` | Auto Place | toggle | false | ObjectManager.ts:193, PlacementSystem.ts:212, AppleInstakiller.ts:48 +2 | wired (F4 fixed) |
| `autoPlaceRange` | Range | slider 100..1200 | 400 | ObjectManager.ts:194, PlacementSystem.ts:213, AutoPlacer.ts:126 | wired |
| `angleFinderLevel` | Angle Finder Level | slider 1..10 | 7 | AngleFinder.ts:545 | wired |
| `prioritizeCombatPlacements` | Prioritize Combat Placements *(new)* | toggle | false | PlacementSystem.ts:398, AutoPlacer.ts:280, Placer.ts:65 | wired |
| `twoTickPlacements` | Two Tick Placements | toggle | false | AutoPlacer.ts:149 | wired |
| `preplacer` | Preplacements | toggle | true | AutoPlacer.ts:141 | wired |
| `replacer` | Replacements | toggle | true | ObjectManager.ts:193, AppleInstakiller.ts:49, SpikeTicker.ts:42 | wired |
| `meleeSync` | Melee Sync | toggle | false | AutoMeleeSyncer.ts:32 | wired |
| `meleeSyncTarget` | Sync With | number -1..50 | -1 | AutoMeleeSyncer.ts:39 | wired |
| `dynamicOneTick` | Dynamic One Tick | toggle | true | OneTicker.ts:67, renderOneTickLine.ts:14, Hook.ts:169 | wired |
| `oneTickIgnoreHats` | Ignore Hats | toggle | false | OneTicker.ts:222 | wired |
| `autoPush` | Auto Push | toggle | true | AutoPusher.ts:64 | wired |
| `autoPushRange` | Range | slider 100..300 | 250 | AutoPusher.ts:70 | wired |
| `renderAutoPushingPathfindingLine` | Render Pathfinding Line | toggle | true | renderPathfindPath.ts:10 | wired |
| `multiTrapRingPush` | Multi-Trap Ring Push *(new)* | toggle | false | AutoPusher.ts:102, MultiTrapRingPlacer.ts:103, renderPathfindPath.ts:14 +2 | wired |
| `multiTrapRingCount` | Ring Trap Count *(new)* | slider 2..6 | 4 | MultiTrapRingPlacer.ts:125 | wired |
| `multiTrapRingHold` | Ring Hold & Seal *(new)* | toggle | true | AutoPusher.ts:589, :605 | wired |
| `multiTrapRingChain` | Chain-Trap on Break *(new)* | toggle | true | AutoPusher.ts:554, :578 | wired |
| `multiTrapRingMultiTarget` | Multi-Target Fallback *(new)* | toggle | true | AutoPusher.ts:102 | wired |
| `speedNearEnemy` | Speed Near Enemy | toggle | true | HatSystem.ts:363 | wired |
| `antiBull` | Anti Bull | toggle | false | AntiBuller.ts:71, HatSystem.ts:347 | wired |
| `forceAntiBull` | Force Spike Gear | toggle | true | AntiBuller.ts:108 | wired |

### Utility (18)
| id | label | type | default | read in | status |
|---|---|---|---|---|---|
| `autoGrind` | Auto Grinding | toggle | false | CombatController.ts:207, AutoGrinder.ts:25 +2 | wired (F4 fixed) |
| `grindPrimaryLimit` | Primary Limit | slider 0..3 | 2 | AutoGrinder.ts:34 | wired |
| `grindSecondaryLimit` | Secondary Limit | slider 0..3 | 1 | AutoGrinder.ts:35 | wired |
| `manualGatherAim` | Manual Gather Mouse Aim *(new)* | toggle | false | ModManager.ts:250 | wired |
| `autoBuy` | Auto Buy | toggle | true | AutoBuyer.ts:58 | wired |
| `autoUpgrade` | Auto Upgrade | toggle | true | updateUpgrades.ts:50 | wired |
| `7thSlot` | 7th Slot | select | 38 (38 Teleport, 33 Turret, 35 Healing Pad, 37 Blocker, 34 Platform) | updateUpgrades.ts:55 | wired |
| `allLateWeapons` | All Age 8/9 Items *(new)* | toggle | true | upgradeChoices.ts:16 | wired |
| `packetBudgetStrictness` | Packet Budget Strictness | slider 2..4 | 2 | PacketTracker.ts:124 | wired |
| `packetBudgetLimit` | Packet Budget Limit | slider 40..110 | 80 | PacketTracker.ts:38 | wired |
| `artificialPing` | Artificial Ping | toggle | false | Socket.ts:82, Socket.ts:172 | wired |
| `artificialPingAmt` | Artificial Amount | slider 10..80 | 35 | Socket.ts:87 | wired |
| `autoBreak` | Auto Break | toggle | true | CombatController.ts:183, AutoBreaker.ts:363 | wired |
| `trapBreakFirst` | Break Trap First *(new)* | toggle | false | AutoBreaker.ts:393 | wired |
| `autoRespawn` | Auto Respawn | toggle | false | SocketListener.ts:521 | wired (F4 fixed) |
| `killChat` | Kill Chat | toggle | false | SocketListener.ts:399 | wired |
| `autoPlay` | Auto Play | toggle | false | MovementManager.ts:159, ModManager.ts:419 | wired |
| `followTo` | Follow | number -1..500 | -1 | ModManager.ts:421 | wired |

### Defense (11)
| id | label | type | default | read in | status |
|---|---|---|---|---|---|
| `usePatternRec` | Pattern Recognition | toggle | true | DefenseSystem.ts:139, :625, :680 | wired |
| `autoHeal` | Auto Healing | toggle | true | AutoHealer.ts:21 | wired |
| `defensiveHatSwitching` | Hat Switching | toggle | true | AutoHealer.ts:61, HatSystem.ts:44, :165 +1 | wired |
| `bloodWingsOptimizations` | Blood Wings Optimizations | toggle | true | HatSystem.ts:330 | wired |
| `safeWalk` | Safe Walk | toggle | true | MovementManager.ts:165 | wired |
| `safeWalkIgnoreMyTps` | Ignore My Teleports | toggle | true | MovementManager.ts:117 | wired |
| `safeWalkIgnoreAllyBoostPads` | Ignore Allied Boost Pads | toggle | true | MovementManager.ts:118 | wired |
| `selectBestWeapon` | Always Pick Best Weapon | toggle | true | CombatController.ts:237 | wired |
| `walkBreaker` | Auto Object Breaker | toggle | true | ObjectBreaker.ts:92 | wired |
| `defensiveKB` | Defensive Knockbacks | toggle | true | DefensiveKnockbacker.ts:32 | wired |
| `defKBRequireTurret` | Require Turret Bullet | toggle | true | DefensiveKnockbacker.ts:33 | wired |

### Visual (19)
| id | label | type | default | read in | status |
|---|---|---|---|---|---|
| `buildingHealthBar` | Building Health Bars | toggle | true | renderBuildingHealth.ts:13 | wired |
| `buildingHealthAlwaysShow` | Always Show | toggle | false | renderBuildingHealth.ts:21 | wired (F4 fixed) |
| `buildingOverlay` | Draw Building Overlay | toggle | true | SpriteCache.ts:49 | wired |
| `renderPlacements` | Render Placement | toggle | true | renderPlacements.ts:15 | wired |
| `renderPacketCounter` | Render Packet Count | toggle | true | renderNames.ts:22 | wired |
| `showActivity` | Show Activity | toggle | true | ModManager.ts:375 | wired |
| `renderOwnership` | Render Ownership | toggle | true | renderGameObjects.ts:135, renderNames.ts:23 | wired |
| `renderPlacementTime` | Render Placement Times | toggle | true | renderNames.ts:25 | wired |
| `renderRealDir` | Render Real Direction | toggle | true | renderPlayers.ts:23 | wired |
| `renderGrid` | Render Grid | toggle | true | renderGrid.ts:7 | wired |
| `staticGrid` | Static Grid | toggle | false | renderGrid.ts:16 | wired |
| `nightMode` | Night Mode | toggle | false | RendererSystem.ts:153 | wired |
| `clampRemoteMotion` | Clamp Remote Motion *(new)* | toggle | false | CameraManager.ts:30 | wired |
| `performanceMode` | Performance Mode *(new)* | toggle | false | WindowResizer.ts:17, RendererSystem.ts:115 | wired |
| `reloadBars` | Reload Bars | toggle | true | renderNames.ts:19 | wired |
| `renderTurretReload` | Render Turret Gear Reload | toggle | false | renderNames.ts:21 | wired (F4 fixed) |
| `renderShameCounter` | Shame Counter | toggle | true | renderNames.ts:20 | wired |
| `stackedText` | Stacked Text | toggle | false | PlayerUpdateEvent.ts:138, SocketListener.ts:277 | wired (F4 fixed) |
| `renderNames` | Render Names | toggle | true | renderNames.ts:24 | wired |

### Configs (4) and Experimentals (1)
| id | label | type | default | read in | status |
|---|---|---|---|---|---|
| `improvementLogging` | Development Analytics | toggle | true | SocketListener.ts:138 | wired, but sends nothing (F8) |
| `improvementLoggingLCopy` | Download Local Copy | toggle | false | SocketListener.ts:123 | wired (F4 fixed) |
| `recordLocalReplay` | Local Replay *(new)* | toggle | true | PacketRecorder.ts:38 | wired; applies on reconnect |
| `autoSaveSettings` | Auto Save Configs | toggle | true | Menu.ts:1247, Menu.ts:1386 | suspect (F5) |
| `prenorounding` | preplacer dont round | toggle | false | AutoPlacer.ts:103 | wired |

---

## 2. Modules

### Tick order (`ModManager.main`, `core/ModManager.ts:511-558`)
Each step runs inside `safe(name, ...)` (`ModManager.ts:468-483`). An error is logged and the rest of the tick still runs. Six optional steps are turned off until reload if they fail 50 ticks in a row: `autoPlayMovement`, `AutoPusher.main`, `AttackManager.main`, `CombatController.main`, `AutoPlacer.preStart` and `PlacementSystem.main` (`ModManager.ts:487-505`).

Order: `preTick`, `resolveQueuedActions`, `updateStates`, `GameEventTracker.prepare`, `autoPlayMovement`, `AutoBreaker.preTick`, `DefenseSystem.start`, `updateObjects`, `AutoPlacer.preStart`, `AutoPusher.main`, `AttackManager.main`, `CombatController.main`, `DefenseSystem.respond` (ends with `AutoHealer`, `DefenseSystem.ts:814`), `DefenseSystem.resolve` (runs `HatSystem` and `MovementManager`, `:824-825`), `PlacementSystem.main`, `DefenseSystem.conclude`, `CombatController.postTick`, `updateDirection`, `resolveAttackState`, `postTick`, `PacketTracker.allocate`, `GameEventTracker.clean`.

### Placing (priority 2)
| module | file (lines) | what it does | called from | toggles | status |
|---|---|---|---|---|---|
| PlacementSystem | combat/core/PlacementSystem.ts (222) | runs AutoPlacer / AutoReplacer / AutoMiller each tick | ModManager.ts:532, :547 | autoPlacing, autoPlaceRange | wired |
| AutoPlacer | placing/modules/AutoPlacer.ts (234) | places spikes and traps around enemies; preplacements, two-tick | PlacementSystem | autoPlacing, autoPlaceRange, twoTickPlacements, preplacer, prenorounding | wired |
| AutoReplacer | placing/modules/AutoReplacer.ts (85) | re-places on a destroyed building's spot | ObjectManager.ts:202 | replacer (read in ObjectManager.ts:193) | wired |
| AutoMiller | placing/modules/AutoMiller.ts (54) | places windmills | PlacementSystem.ts:209 | — | wired |
| AutoGrinder | placing/modules/AutoGrinder.ts (122) | grinds (damages own buildings for gold/XP) | CombatController.ts:205 | autoGrind, grindPrimaryLimit, grindSecondaryLimit | wired |
| MultiTrapRingPlacer *(new)* | placing/modules/MultiTrapRingPlacer.ts (327) | rings a trapped enemy with pit traps for Auto Push | PlacementSystem.ts:404 | multiTrapRingPush, multiTrapRingCount | wired |
| AngleFinder | placing/AngleFinder.ts (654) | searches free placement angles | Placer, AutoPlacer (8 importers) | angleFinderLevel | wired |
| AngleGrader + Grader | placing/AngleGrader.ts (23), grader-modules/Grader.ts (240) | scores candidate angles | AngleFinder | — | wired |
| SpikeGrader / TrapGrader | grader-modules (261 / 47) | spike and trap scoring | Grader | — | wired; uses gold index (SpikeGrader.ts:85) |
| Placer / PlacerUtils | placing/utils (137 / 99) | sends place packets | placing modules | — | wired |

### Combat core and modules (priorities 4-5)
All 15 combat modules are in `AttackManager.modules` (`AttackManager.ts:51-68`). Each tick every module runs `init()` and `update()`, then `run()`. Each can add a graded attack queue. **The highest grade wins, and module order breaks ties** (`AttackManager.ts:173-197`). The modules run in this order (the number is their slot in that list, which is the tie-break order):

| # | module | file (lines) | toggles | status |
|---|---|---|---|---|
| 1 | AntiBuller | combat/modules/AntiBuller.ts (130) | antiBull, forceAntiBull | wired |
| 2 | AutoInstakiller | AutoInstakiller.ts (300) | attackFactoringKB:insta, …:allowInTrap | wired; gold index :132 |
| 3 | AutoAttacker | AutoAttacker.ts (108) | attackFactoringKB:hits | wired; gold index :57 |
| 4 | ProjectileSyncer | ProjectileSyncer.ts (57) | projectileSync | wired |
| 5 | AutoPusherStriker (+ Bullspam / Predictive / ShameStrike methods) | AutoPushStriker.ts (98), push-strikes/* | attackInPush, 3 method selects, daggerShameStrikeThres | wired |
| 6 | TurretAPAssister | TurretAPAssister.ts (87) | turretBulletAssistOnAP | wired |
| 7 | VelocityAttacker | VelocityAttacker.ts (76) | velocityHits | wired; gold index :45 |
| 8 | DefensiveKnockbacker | defense/modules/DefensiveKnockbacker.ts (90) | defensiveKB, defKBRequireTurret | wired; gold index :52 |
| 9 | AutoMeleeSyncer | AutoMeleeSyncer.ts (86) | meleeSync, meleeSyncTarget | wired; gold index :51 |
| 10 | TurretGearKnockbacker | TurretGearKnockbacker.ts (87) | turretGearKB | wired |
| 11 | BarbarianKnockbacker | BarbarianKnockbacker.ts (87) | barbKnockback | wired |
| 12 | ShameGrinder *(new)* | ShameGrinder.ts (137) | shameGrind | wired (F2 fixed); Apple Insta waits while it grinds |
| 13 | AppleInstakiller | AppleInstakiller.ts (108) | appleInsta, appleInstaWhileTrapped, appleAllowsLowDamagePri | wired |
| 14 | SpikeTicker | SpikeTicker.ts (73) | spikeTick | wired |
| 15 | OneTicker | OneTicker.ts (299) | dynamicOneTick, oneTickIgnoreHats | wired; gold index :272 |

| core | file (lines) | what it does | called from | status |
|---|---|---|---|---|
| AttackManager | combat/core/AttackManager.ts (373) | runs combat modules and picks the attack sequence | ModManager.ts:536 | wired (F7 fixed: per-module try/catch) |
| AttackQueuePool | combat/core/AttackQueuePool.ts (66) | pooled attack queues (no per-tick allocation) | AttackManager + modules | wired |
| CombatController | combat/core/CombatController.ts (248) | picks mode: autobreak / tankspam / bullspam / autogrind / object breaking / none; best weapon | ModManager.ts:537, :551 | wired |
| AutoPusher | combat/core/AutoPusher.ts (335) | pushes enemies into spikes, pathfinding line | ModManager.ts:535 | wired |

### Defense (priority 3)
| module | file (lines) | what it does | called from | toggles | status |
|---|---|---|---|---|---|
| DefenseSystem | defense/DefenseSystem.ts (848) | threat prediction (enemy weapons, turret, pattern recognition), decides hat and heal needs | ModManager.ts:528, :543, :546, :550 | usePatternRec, defensiveHatSwitching | wired; gold index :361, :405 |
| AutoHealer | defense-modules/AutoHealer.ts (105) | eats food when the predicted damage needs it | DefenseSystem.ts:814 | autoHeal, defensiveHatSwitching | wired (skips while clowned, AutoHealer.ts:56) |
| HatSystem | defense-modules/HatSystem.ts (473) | hat + accessory choice, bull tick | DefenseSystem.ts:824 | defensiveHatSwitching, speedNearEnemy, antiBull, bloodWingsOptimizations, dagger method | wired (PRs #33-#35) |
| MovementManager | defense-modules/MovementManager.ts (199) | Safe Walk, auto-play movement | DefenseSystem.ts:825 | safeWalk + 2 sub, autoPlay | wired |
| AutoBreaker | defense/modules/AutoBreaker.ts (403) | breaks the trap we are in | ModManager.ts:527, CombatController.ts:182 | autoBreak | wired; gold index :127 |
| ObjectBreaker | defense/modules/ObjectBreaker.ts (167) | breaks objects in the way / pit spikes | CombatController.ts:229 | walkBreaker, objectBreaker:pit_spike | wired |
| TurretManager | defense/modules/TurretManager.ts (93) | enemy turret reloads and threats | ModManager.ts:345 | — | wired |

### Simulation (priority 6)
| module | file (lines) | what it does | status |
|---|---|---|---|
| MovementPhysicsSimulator | simulation/MovementPhysicsSimulator.ts (497) | predicts movement and knockback over N ticks (spike hits, pit traps, one-ticks) | **suspect** (F1: player-collision loop uses the gold index on a list that is not in gold order) |
| SimulationStates | simulation/SimulationStates.ts (36) | pooled sim state types | wired |

### Core, socket, services, UI
| module | file (lines) | notes | status |
|---|---|---|---|
| Client | core/Client.ts (149) | connection, player, sandbox `unlimitedBuilds` | wired |
| ModManager | core/ModManager.ts (575) | tick loop, safe mode | wired |
| Socket / SocketListener | core/socket (191 / 543) | WebSocket + packet dispatch; autoRespawn, killChat, analytics | wired |
| MooModdingTranslator | core/socket/MooModdingTranslator.ts (118) | v1.8.2 packets into Falcon's shapes (updatePlayers stride 13, AI stride 7) | wired (see section 4) |
| PacketBatcher / PacketTracker / PacketManager | core/utils (166 / 179 / 88) | batching, packet budget | wired |
| PacketReplayer | core/PacketReplayer.ts (335) | replays recorded packets | wired |
| ObjectManager / ObjectPool / PotentialObjectManager / ProjectileManager / TextManager | core/logic | world state | wired |
| PlayerManager / PlayerEntityHandler / Player*Manager | core/logic/players | player lists, combat data, placement map | wired |
| TaskScheduler | services/event-timer (120) | timed tasks | wired |
| PacketRecorder | services/packet-recorder (254) | records sessions | wired |
| Pathfinder (+ worker) | services/pathfinding (199 + 145) | Auto Play / Auto Push paths | wired |
| WebhookSender | services/webhook-sender (44) | Discord-style upload; `WEBHOOK_URL = ""` | wired but inert (F8) |
| Menu | core/menu/Menu.ts (1572) | 94 settings (defined in menuContent.ts), save/load | wired |
| ServerBrowser / Loader / Hook / DisclaimerDisplay | ui/ | server list, start UI, input | wired |
| RendererSystem + 26 render utils | rendering/ | all visual toggles | wired |

---

## 3. Settings save and load
- Storage keys: `falcon-settings`, `falcon-configs`, `falcon-favorites`, `falcon-recent-server`, `falcon-is-first-join`, plus the game's own `moo_name` and `moo_skin`.
- `loadSettings` (`Menu.ts:1177-1211`):
  - Has a version field and migrations (`SETTINGS_VERSION = 1`, `:1135-1143`).
  - Corrupt JSON falls back to defaults with a console error (`readStorageJSON`, `:1145-1156`).
  - Unknown (stale) keys are skipped (`:1194`).
  - Each value is checked against its type, min/max and select options; bad values keep the default and are logged (`:1158-1175`, `:1196-1200`).
- Saved configs use the same safe reader (`drawSavedConfigs.ts:11`, `drawConfigUI.ts:24`). Favorites use try/catch plus an array check (`Menu.ts:1213-1232`).
- Saves happen on every change, and on `pagehide` if auto-save is on (`Menu.ts:1384-1387`).

## 4. Gold index and updatePlayers (GOLD_TECH.md)
- GOLD_TECH: the server sorts players by gold for the leaderboard, so the updatePlayers order equals the server update order. A lower index updates first, and the doc says this matters for knockback timing.
- **Stride 13:**
  - `MooModdingTranslator.players` reads v1.8.2 `[sid,x,y,dir,build,weapon,variant,team,isLeader,skin,tail,icon,zIndex]` (`MooModdingTranslator.ts:42-73`).
  - A non-array becomes `[]` (`:46`). The count is floored and the loop needs a full record (`i + 12 < list.length`, `:47`, `:55`), so a short or partial record is dropped. That drop is silent: there is no warning.
  - Values are not type-checked.
- **Leaving:** v1.8.2 has no "hidden" list. Hidden players are those visible last update but missing now (`MooModdingTranslator.ts:75-81`). They are removed from `visible` (`PlayerUpdateEvent.ts:142-147`). The translator state resets on reconnect (`Socket.ts:43`).
- **Joining:** a player unknown to `PlayerManager` (no ADD_PLAYER yet) is skipped in both loops (`PlayerUpdateEvent.ts:45-46`, `:84-85`). The placement counter is not advanced for them, so relative order is kept.
- **The gold index is named `placement`, not `updatePositionIndex`:** `PlayerStateManager.placementMap` is cleared and refilled every update (`PlayerUpdateEvent.ts:40-49`, `PlayerStateManager.ts:10-14`). It is read in 13 places, all with a non-null assertion `!`:
  - ModManager.ts:299/312/331
  - AutoAttacker, AutoInstakiller, AutoMeleeSyncer, OneTicker, VelocityAttacker
  - SpikeGrader, DefenseSystem, AutoBreaker, DefensiveKnockbacker
  - MovementPhysicsSimulator.ts:406/437
- A missing player gives `undefined`: the comparisons come out false, and the simulator loop starts at `NaN` and runs zero times. No crash, but the logic skips silently.
- **F1 (suspect):** see Findings.

---

## 5. Findings (evidence only; ranking and fixes are Step 3)
- **F1 — Simulator player collisions use the gold index on a list in a different order.**
  - `MovementPhysicsSimulator.ts:406-410` and `:437` loop `players.visible.all` starting at `placementMap.get(sid) + 1`, meaning "players updated after this one".
  - `visible.all` is not rebuilt each tick. `EntityHandler.add` skips players already present (`utils/constants/EntityHandler.ts:9-10`), and `remove` swaps in the last entry (`:30-46`). So the list is in first-seen order, not gold order (`PlayerUpdateEvent.ts:77`, `:107`, `:146`).
  - Effect: when more than one other player is near, knockback and position predictions can push against the wrong players. Needs manual or replay confirmation.
- **F2 — fixed (2026-12-16).** `ShameGrinder.ts` now exists and is slot 12 in `AttackManager.modules`. `shameGrind` is read there and in AutoPlacer, Placer and Angle. Was: the toggle had no reader and the file was missing.
- **F3 — Gold index reads assume presence.** 13 sites use `placementMap.get(...)!`; see section 4. No crash, but a silent skip when a player is missing.
- **F4 — fixed (2026-12-16).** All 7 toggles now have `status: false` in `menuContent.ts`: `autoPlacing`, `autoGrind`, `autoRespawn`, `buildingHealthAlwaysShow`, `renderTurretReload`, `stackedText`, `improvementLoggingLCopy`. Was: no default, so they started as `undefined`.
- **F5 — Turning off "Auto Save Configs" deletes `falcon-settings`** (`Menu.ts:1246-1250`). The next reload uses defaults. This may be on purpose; confirm.
- **F6 — The recent-server key is `key:region:name` split on `:`** (`Client.ts:115`, `ui/Loader.ts:84`, `:103`). A server name containing `:` gets cut. Minor.
- **F7 — fixed (2026-12-16).** Each module's `update()` and `run()` now has its own try/catch (`AttackManager.ts:300-325`). A module that throws 50 ticks in a row turns off only itself, until respawn, with a chat log message (`AttackManager.ts:262-275`). A module whose `update()` threw skips `run()` that tick. Was: one module's error could turn off all combat.
- **F8 — Development Analytics is on by default but sends nothing.**
  - `improvementLogging` defaults to `true` (`SocketListener.ts:138`) and calls `WebhookSender.send` (`:139`). `WEBHOOK_URL` is `""`, so `send` returns at once (`WebhookSender.ts:4`, `:27`).
  - No URL or token is committed, and there is no rate limit.
  - If a URL is ever set, data would be sent by default.
- **F9 — Outbound requests are limited to:**
  - launcher → `http://localhost:8080` (`background.ts:44`, `:50`, `dashboard.ts:48`);
  - mod → the page's own `/serverData` (`ServerBrowser.ts:57`);
  - inert WebhookSender.
  - Nothing else.
- **F10 — No dead source files.** All 179 files are reachable from `src/index.ts`.

## 6. Not checked here
- In-game behavior of any feature: NEEDS MANUAL TEST.
- Rendering internals beyond which toggle each file reads.
- `backend/` and `packaging/` beyond the moomodding work in PR #36.
- Performance: no profiling yet (Step 5).
