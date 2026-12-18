# Falcon birleşik sürüm

Kurulum için deployment/falcon.user.js dosyasını kullan. Alternatif olarak deployment/extension klasörünü yükleyebilirsin. Aynı anda yalnızca bir Falcon sürümünü etkinleştir. Mevcut P8 kullanıcı betiğiyle birebir aynı olduğundan P8 kuruluysa yeniden kurulum gerekmez.

P1–P3 temelinde P4 saldırı yönetimi ve combo takibi, P7 nesne havuzu ve simülasyon eşitlemesi, P8 WASM ve Age 8/9 arayüz güncellemeleri birleştirildi. Ayrı P5 ve P6 sürümleri bulunmadı. Numaralı raporlar tarihsel kayıttır.

Kaynak dosyaları P3 ile karşılaştırılarak değişenler kendi yollarında uygulandı. Derleme çıktıları yeniden üretildi. P8 arşivindeki tüm dosyalarla bayt eşitliği doğrulandı.

npm ci sonrasında npm run check ve npm run test:stress ile test edilebilir. Node 24 ve wasm32-unknown-unknown hedefli Rust gerekir. Yerel Chrome testinde ağ trafiği taklit edildi. Canlı sunucu testi yapılmadı.

## Kullanıcı betiği SHA-256

9e74f2237079e37f0aaf8f58f4c59b6a6815dca8450ed3a5002cfc9b06b19e74

## Doğrulama sonuçları


### integrated-check

~~~
PASS backend concurrent gzip, ETag list, no-cache and 406
PASS: Pathfinder MinHeap (1000 items sorted) + requestId
PASS: getDirComp zero-distance guard & unit vector
PASS: BreakerUtils.hitsUntilBreak
PASS: AngleFinder budget clamping & tight-gap midpoint sampling
PASS: Build artifacts valid (bundle.js 645.3 KB, manifest v3)
PASS: CustomEncoder writeSmallInt msgpack encoding
PASS: PingTracker.getSmoothedPing() median spike rejection
PASS: DefenseSystem checkLateHit guard & AutoGrinder budget cap
PASS: HatSystem clown-guard, defensiveHatSwitching toggle, ownership fallback, & Hat+Wing synergy
PASS: CustomEncoder AUTO_GATHER fast-path & TaskScheduler hybrid sleep threshold
PASS: AutoHealer affordability/defensiveHat guard & OneTicker.getMoveHat ownership fallback
PASS: AngleFinder item cap & Placer totalPlacements accounting
PASS: Clan Set O(1), spikeId/deactivate guards, GameEventTracker bit-key, Grader pre-filter, & A* pathfinding
PASS: HatSystem pending equip (no duplicate swaps, no skipped swap-back at 2-tick echo)
PASS: hits land at 100% (wing swap off Monkey Tail goes first); enemy threat ignores our tail
PASS: tick queue survives a throwing action and keeps late-queued actions
PASS: placement decay reads newest angles from the ring-buffer head
PASS: chat log capped at the newest 500 entries
PASS: bull hit damage counts x1.5 only when Bull is owned and worn
PASS: reload threat is per weapon (ready by next tick, never later than 0.9)
PASS: turret threat on us dropped only when another valid player is clearly closer
PASS: movement interpolation clamps still at 1, postTick preserves lerp, watchdog margin >= 30ms
PASS: immediate MOVE on input, camera sync order, and MovementManager death reset
PASS: tankSpam standing = Tank on hit + combat wing; walking skips empty air; resets on death
PASS: sandbox spawn detection unlocks trap/spike caps while preserving normal server limits
PASS: unwearable defense hat no longer locks attacks; dead hasDoneHatResponse removed
PASS: clowned hat probe (~1/s) so a stale hat 45 after respawn clears
PASS: moomodding.io-only targets (CORS, launcher gate, manifest, server list)
PASS: backend listens on 127.0.0.1 only
PASS: watchdog empty update keeps the gold index; real updates rebuild it
PASS: combat modules are isolated per module; hat, movement and resolve are separate tick steps
PASS: all 83 menu toggles have a boolean default
PASS: simulator player collisions follow gold order, not visible.all order
PASS: unaffordable places send nothing; exact cost, caps and sandbox behave as before
PASS: damage texts capped at 200; pathfinder requests time out after 2 s and clear on answer/error
PASS: packet handler/translate errors are contained, throttled and name the packet
PASS: recent server saved as JSON (':' in names ok); old saves still load
PASS: partial updatePlayers/loadAI records warn once and parsing is unchanged
PASS: placeDistance()/PLAYER_RADIUS give the same values; no copied formula or bare 35 + scale left
PASS: updatesBefore matches the old comparisons; no placementMap.get(...)! left; VelocityAttacker skips unknown order
PASS: auth_challenge answered with the page's game ticket; auth_success/auth_failed handled & join gated
PASS: bull tick with any accessory regen, damages cleared for all players, bTick threat uses wornHat()
PASS: server list pings each server; quick join picks lowest ping, fullest as fallback
PASS: breaker spike lists unchanged, trap replace check only with a spike, aim read once per tick
PASS: server kick reason ('B') is kept and shown; close code 4001 reads 'Invalid Connection'
PASS: Auto Save off keeps saved settings; Development Analytics off by default (old saves migrated)
PASS: weapon re-select skipped only before a different item (5000 runs, 9011 packets saved, 0 swings)
PASS: Shame Grind fakes on trapped enemies and releases Apple Insta (shamed / stopped healing / 12 fakes)
PASS: death logs need Development Analytics; IS_DEVELOPMENT_MODE keeps webhook sending blocked
PASS: chat shortnames identical to emojione on 17802 inputs; emojione not bundled
PASS: Performance Mode switches canvas density 1.25x -> 1x (2400x1350 -> 1920x1080) and back
PASS: breaker uses Tank only when it saves a hit and is safe; no tank hold-off; anti pre-hit kept
PASS: TickProfiler toggles with !prof, sorts by total time, and costs one boolean check while off
PASS: reload time uses the hat at the hit (Samurai ├ù0.78); other hats and unseen weapons keep weapon speed
PASS: feature arbitration (AutoGrinder, AutoMiller, AutoPlacer, AutoPlay, AutoBreaker, weapon reselect)
PASS: spike bounce arc uses the blocker angle range (negative and wrapping arcs lose their blocked parts)
PASS: a throwing overlay renderer loses only itself; the frame loop is rescheduled before anything can throw
PASS: Age 8/9 prerequisites, item offsets, both toggle states, one choice per age
PASS: server confirmation, reordered inventory, stale clicks, death and replay
PASS: classic Auto Upgrade and 7th Slot preferences
PASS: allLateWeapons toggle shows all Age 8/9 weapons and items with one choice per age
PASS: live toggle, all nine late choices, no optimistic inventory or repeat
PASS: actual HatSystem priorities, parity, ownership, budget, delayed echoes and death
PASS: packet budget, 6,000 checks, 0ΓÇô400ms ping, ring wrap and expiry
PASS: ordered overdue tasks, stable ties, nested timers and session cleanup
PASS: queued packet reservations, ping reset and reconnect while closing
PASS: first aim, deadband filtering, weapon deduplication, reset and respawn
PASS: all five decision slots, ties, priority, null stop, commit, expiry
PASS: TickArbiter priority slots, inversions, repeat-owner dedup, decision commit and tick reset
PASS: profiler percentiles use the latest 1,024 samples and include TickArbiter conflicts
PASS: invalid replay rejection, intact prefix recovery and rewind
PASS: session-only storage when browser storage is unavailable
PASS: v1.8.2 table indexing, store IDs and movement values
PASS: TaskScheduler onCancel cleanup & PacketTracker generation/live food allocation
PASS snapshot identity and independent mutations
PASS exact padded contact, near miss and friendly spikes
PASS spatial grid, live state, bulk removal and world reset
PASS distant enemy, replacement, preplacement and extended blocker radius
PASS: standalone scripts, moomodding/sandbox scope and repeat injection guard
PASS: single unified extension covers moomodding + sandbox without extra permissions
PASS: multi-trap ring push (multi-target, chain-trap, ring-hold, pin-corner, geometry, budget, reset)
PASS: conflicts (in-flight placements, macro heal, ring re-place, AutoPlacer late overlap, AutoMiller blocked spot, item-in-hand weapon select, kill-action select dedup, trap gate, two-trap aim, lethal check)
PASS: MOVE single commit, key-up, autoPlay, push, oneTick and Safe Walk
PASS combo telemetry: toggle, steps, deferrals, cancels, damage windows, H2 flag, summary
PASS 251 attempts with 200 retained records
PASS combo sequences harness (30 runs)
PASS combo pre-wing scenarios (120 runs)
PASS P4 selection, priority, cancellation and retry
PASS: A1 survival before weapon selection and follow-up
PASS: A2 one equip defers, two equips hit
PASS: A3 attack hat wins over recovery probe
PASS: A4 forced Soldier with real AutoAttacker
PASS: A5/C4 two places, ring pair 6 packets vs spike and ring 5 packets
PASS: A6 replacement waits for a tick when food margin is tight
PASS: A7 stable hat owner and stationary Tank reload
PASS: A8 one aim per tick including a delayed place during reload
PASS: A9 manual gather mouse aim opt-in
PASS: A13 echo settlement only at tick start
PASS: A12 Bull credit only after echo
PASS: B2 bounded burst, update last
PASS: B3 synthetic tick only handles survival
PASS: B4 valid near-deadline recovery and counted stale drop
PASS: B5 one-second sampling and median
PASS: C1 default !plog, opt-out, analytics override
PASS: B6 optional clamp only for other players
PASS: C5 socket updates ping data without writing the HUD
PASS: A11 coalesced purchases on real ticks only
PASS: N1-N3 kill grading, defensive knockback below kills, cost tie-break
PASS: planner tick model (GH 5, Katana 4, Daggers 2, Polearm 8 decisions per swing)
PASS: scenario A (Tank safe): 500 HP in 2 Tank hits; Tank only on a hit where it saves time
PASS: scenario B (Soldier forced): hit now, 6 Soldier hits by +25, no hold-off
PASS: scenario C (Tank verified later): wait only when it breaks sooner
PASS: forced swing: Tank 5 vs Soldier 10
PASS: chip weapons: Katana / Daggers only when they break sooner; never under Soldier at 500 HP; they finish a weak trap
PASS: spike then trap planned to the escape (15 with the chip on the trap, 20 without)
PASS: planner bounds (horizon, zero damage, NaN)
PASS: Tank Gear risk: logged 104.65 death case unsafe, no double count, pattern rec cannot hide a lethal hit, several enemies and a spike on us add up
PASS: projectile spawn segment matches the server's first update
PASS: break planner unit tests
PASS: attack finalization, priority, profiler isolation and reset
PASS: no enemy near (GH + Polearm): wasted 0, swings 3, broke at tick 10, longest ready gap 0
PASS: one-shot enemy near, defense lets Tank, no spike: wasted 0, swings 3, broke at tick 10, longest ready gap 0
PASS: Tank Gear not owned: wasted 0, swings 7, broke at tick 30, longest ready gap 0
PASS: Great Hammer + Katana (double hit): wasted 0, swings 3, broke at tick 5, longest ready gap 0
PASS: Great Hammer + Polearm: wasted 0, swings 3, broke at tick 10, longest ready gap 0
PASS: Polearm only, no enemy: wasted 0, swings 4, broke at tick 24, longest ready gap 0
PASS: Katana only, no enemy: wasted 0, swings 4, broke at tick 12, longest ready gap 0
PASS: one-shot enemy near, defense lets Tank, adjacent spike: wasted 2, swings 5, broke at tick 22, longest ready gap 1
PASS: one-shot enemy near, defense forces Soldier (Tank unusable): wasted 0, swings 7, broke at tick 30, longest ready gap 0
PASS: GH + Katana, defense forces Soldier: wasted 0, swings 7, broke at tick 30, longest ready gap 0
PASS: GH + Katana, enemy near, adjacent spike: wasted 2, swings 5, broke at tick 17, longest ready gap 1
PASS: AutoAttacker active, GH + Polearm: wasted 1, swings 3, broke at tick 11, longest ready gap 1
PASS: AutoAttacker active, GH + Katana: wasted 1, swings 3, broke at tick 10, longest ready gap 1
PASS: Break Trap First on, Polearm only: wasted 0, swings 4, broke at tick 24, longest ready gap 0
PASS: AutoAttacker active, Katana only: wasted 0, swings 4, broke at tick 12, longest ready gap 0
PASS: Tank Gear only on hits it saves, never when not owned
PASS: GH + Katana double hit breaks the trap by tick 5
PASS: Tank risk: Soldier on every hit, no wait, no useless chip
PASS: new trap sid resets the breaker state; first hit on it 4 ticks later
PASS: walk breaker: Soldier under Tank risk even on a Bull tick (6,6), Tank Gear without it (40,40)
PASS: Daggers out of reach never chip; the Hammer still breaks
PASS: anti pre-hit holds 2 ticks for 5 hits
PASS: z and c before D and K on every tick
PASS: Katana only in a trap: AutoAttacker keeps a sure kill, other hits go to the breaker
PASS: breaker harness
PASS: equipment fault isolation, recovery, synthetic and dead ticks
PASS: failed preparation, weapon restore before stop, death reset and next life
PASS differential sim (64 objects, 250/250 exact match)
PASS differential sim (512 objects, 250/250 exact match)
PASS rust-anything recorded cases (150/150 exact match)
PASS 300 randomized 16x16..64x64 differential grids (100% exact match)
PASS AngleFinder differential (2000/2000 exact count & angle match)
PASS wired simulate() WASM vs TS (plains/64, 3000/3000 identical results)
PASS wired simulate() WASM vs TS (plains/512, 3000/3000 identical results)
PASS wired simulate() WASM vs TS (river/96, 3000/3000 identical results)
PASS wired simulate() WASM vs TS (desert/96, 3000/3000 identical results)
PASS useWasm=false falls back to TypeScript (12000 differential cases total)
PASS wired simTick() WASM vs TS (plains/64, 3000/3000 identical states)
PASS wired simTick() WASM vs TS (plains/512, 3000/3000 identical states)
PASS wired simTick() WASM vs TS (river/96, 3000/3000 identical states)
PASS wired simTick() WASM vs TS (desert/96, 3000/3000 identical states)
PASS wired simTick() WASM vs TS (snow/96, 3000/3000 identical states)
PASS world churn 64 objects (400 rounds of toggles/rotations/adds/removals, simulate + simTick identical)
PASS world churn 512 objects (400 rounds of toggles/rotations/adds/removals, simulate + simTick identical)
PASS distinct worlds sharing the same version, repeated sync cached
PASS AutoPusher push vector WASM vs TS (6000/6000 identical, 5741 with a target spike)
~~~

### merge-stress

~~~
PASS: attack finalization, priority, profiler isolation and reset
PASS sustained breaker ticks 110000
PASS: no enemy near (GH + Polearm): wasted 0, swings 3, broke at tick 10, longest ready gap 0
PASS: one-shot enemy near, defense lets Tank, no spike: wasted 0, swings 3, broke at tick 10, longest ready gap 0
PASS: Tank Gear not owned: wasted 0, swings 7, broke at tick 30, longest ready gap 0
PASS: Great Hammer + Katana (double hit): wasted 0, swings 3, broke at tick 5, longest ready gap 0
PASS: Great Hammer + Polearm: wasted 0, swings 3, broke at tick 10, longest ready gap 0
PASS: Polearm only, no enemy: wasted 0, swings 4, broke at tick 24, longest ready gap 0
PASS: Katana only, no enemy: wasted 0, swings 4, broke at tick 12, longest ready gap 0
PASS: one-shot enemy near, defense lets Tank, adjacent spike: wasted 2, swings 5, broke at tick 22, longest ready gap 1
PASS: one-shot enemy near, defense forces Soldier (Tank unusable): wasted 0, swings 7, broke at tick 30, longest ready gap 0
PASS: GH + Katana, defense forces Soldier: wasted 0, swings 7, broke at tick 30, longest ready gap 0
PASS: GH + Katana, enemy near, adjacent spike: wasted 2, swings 5, broke at tick 17, longest ready gap 1
PASS: AutoAttacker active, GH + Polearm: wasted 1, swings 3, broke at tick 11, longest ready gap 1
PASS: AutoAttacker active, GH + Katana: wasted 1, swings 3, broke at tick 10, longest ready gap 1
PASS: Break Trap First on, Polearm only: wasted 0, swings 4, broke at tick 24, longest ready gap 0
PASS: AutoAttacker active, Katana only: wasted 0, swings 4, broke at tick 12, longest ready gap 0
PASS: Tank Gear only on hits it saves, never when not owned
PASS: GH + Katana double hit breaks the trap by tick 5
PASS: Tank risk: Soldier on every hit, no wait, no useless chip
PASS: new trap sid resets the breaker state; first hit on it 4 ticks later
PASS: walk breaker: Soldier under Tank risk even on a Bull tick (6,6), Tank Gear without it (40,40)
PASS: Daggers out of reach never chip; the Hammer still breaks
PASS: anti pre-hit holds 2 ticks for 5 hits
PASS: z and c before D and K on every tick
PASS: Katana only in a trap: AutoAttacker keeps a sure kill, other hits go to the breaker
PASS: breaker harness
PASS: equipment fault isolation, recovery, synthetic and dead ticks
PASS: failed preparation, weapon restore before stop, death reset and next life
PASS wired simulate() WASM vs TS (plains/64, 20000/20000 identical results)
PASS wired simulate() WASM vs TS (plains/512, 20000/20000 identical results)
PASS wired simulate() WASM vs TS (river/96, 20000/20000 identical results)
PASS wired simulate() WASM vs TS (desert/96, 20000/20000 identical results)
PASS useWasm=false falls back to TypeScript (80000 differential cases total)
PASS wired simTick() WASM vs TS (plains/64, 20000/20000 identical states)
PASS wired simTick() WASM vs TS (plains/512, 20000/20000 identical states)
PASS wired simTick() WASM vs TS (river/96, 20000/20000 identical states)
PASS wired simTick() WASM vs TS (desert/96, 20000/20000 identical states)
PASS wired simTick() WASM vs TS (snow/96, 20000/20000 identical states)
PASS world churn 64 objects (2000 rounds of toggles/rotations/adds/removals, simulate + simTick identical)
PASS world churn 512 objects (2000 rounds of toggles/rotations/adds/removals, simulate + simTick identical)
PASS distinct worlds sharing the same version, repeated sync cached
~~~

### merged-browser

~~~
{
  age8: [ 'great axe', 'katana', 'crossbow', 'power mill' ],
  age9: [
    'repeater crossbow',
    'musket',
    'poison spikes',
    'spinning spikes',
    'spawn pad'
  ],
  upgrades: [ [ 146, 161, 72, 145, 12 ], [ 146, 161, 72, 145, 15 ] ],
  errors: [],
  slots: 39
}
~~~
