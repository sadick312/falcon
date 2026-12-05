# Falcon feature status

Status after the 2026-12-05 review. PR numbers are in sadick312/falcon. Nothing is sandbox-tested yet.

Legend: **Fixed** = bug fixed in a PR · **OK** = code read, no provable bug · **Partly** = read, open question noted in FALCON_STATE.md · **Not reviewed** = code not read in detail.

## Core (infrastructure)
| Feature | Status | PR |
|---|---|---|
| Tick loop (ModManager) | Fixed: per-step error isolation, safe mode | 5, 9 |
| Socket / packet send | Fixed: stale send args, reload prompt after disconnect | 12 |
| Packet batching / fake ticks | Fixed: watchdog stops after disconnect | 12 |
| Server join (captcha flow unchanged) | Fixed: error handling on join | 12 |
| Packet Budget (Strictness, Limit) | Fixed: food reservation per food type | 11 |
| Settings save/load, configs | Fixed: versioning, validation, corrupt-data fallback | 8 |
| Dependencies | Fixed: npm audit | 7 |

## Placement
| Feature | Status | PR |
|---|---|---|
| Auto Place, Range | Fixed: no placing at 0 HP | 10 |
| Preplacements, Two Tick Placements, preplacer dont round | OK | |
| Replacements | OK | |
| Angle Finder Level, AngleFinder / graders | Not reviewed | |
| Auto Grinding, Secondary Limit | Not reviewed | |
| Auto Miller | Not reviewed | |
| Macro keys (K, H, Q, F, V) | Partly: one budget request for several keys | |

## Defense
| Feature | Status | PR |
|---|---|---|
| Auto Healing | Fixed: projectile damage undercount | 14 (+11) |
| Hat Switching (HatSystem) | Partly: bull-tick timing, unowned-hat behavior | |
| Auto Break | Fixed: spike-target mode, ghost reset | 14 |
| Pattern Recognition | Partly: checkLateHit double count | |
| Auto Object Breaker | Not reviewed | |
| Defensive Knockbacks, Require Turret Bullet | Not reviewed | |
| Safe Walk, Blood Wings Optimizations | Not reviewed | |
| Always Pick Best Weapon | OK | |

## Attack core
| Feature | Status | PR |
|---|---|---|
| Attack selection (AttackManager) | Fixed: choose by grade (HIGH RISK) | 16 |
| CombatController | OK | |

## Combat modules
| Feature | Status | PR |
|---|---|---|
| Knockback Instakills (AutoInstakiller) | Fixed: needs turret gear + bull | 17 |
| Dynamic One Tick (OneTicker) | Fixed: needs turret gear + bull | 17 |
| Turret Bullet Assist | Fixed: needs turret gear | 17 |
| Spike Tick | Fixed: stale flag | 17 |
| Velocity Hits | OK | |
| Apple Insta (+ options) | Partly: tank gear not checked | |
| Anti Bull, Force Spike Gear | Not reviewed in detail | |
| Knockback Hits (AutoAttacker) | Not reviewed in detail | |
| Auto Push Strikes (+ methods) | Not reviewed in detail | |
| Projectile Sync | Not reviewed in detail | |
| Turret Gear Knockback, Barbarian Knockback | OK (check hat ownership) | |
| Shame Grind | Not reviewed in detail | |
| Melee Sync, Sync With | Not reviewed in detail | |

## Automation
| Feature | Status | PR |
|---|---|---|
| Auto Push, pathfinding line | Fixed: one pathfinding request at a time | 18 |
| Auto Buy | OK | |
| Auto Upgrade, Auto Respawn, Kill Chat | Not reviewed | |
| Auto Play, Follow | Not reviewed | |
| Artificial Ping | Fixed: scheduler survives a throwing task | 15 |

## Debug tools
| Feature | Status | PR |
|---|---|---|
| Packet Recorder / Replayer | Fixed: recorder slot processing | 15 |
| Development Analytics (webhook) | OK: webhook URL empty, nothing sent | |

## Visuals
| Feature | Status | PR |
|---|---|---|
| Render loop | OK (keeps running after errors) | |
| Show Activity | Fixed: one DOM write per tick | 13 |
| All other visuals | Not reviewed | |

## Menu / UI
| Feature | Status | PR |
|---|---|---|
| Saved configs | Fixed: name shown as text | 13 |
| Chat log | OK (player names as text) | |
| Game version check | Skipped: no version source in code | |
