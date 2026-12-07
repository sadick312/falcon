# FALCON_STATE.md

## Mimari Özeti
- `mod-source/` — Ana mod (TypeScript + esbuild → `mod-source/dist/bundle.js`).
  - `src/core/ModManager.ts` — Tick döngüsü, hata yalıtımı (`safe()`) ve Safe Mode.
  - `src/core/socket/` & `src/core/utils/` — WebSocket, `MooModdingTranslator` (v1.8.2), `PacketBatcher`, `PacketTracker`, `PacketManager`, `CaptchaManager`.
  - `src/core/mod/combat/placing/` — `AutoPlacer`, `AutoReplacer`, `AutoGrinder`, `AutoMiller`, `Placer`, `AngleFinder`, `AngleGrader`, `SpikeGrader`, `TrapGrader`.
  - `src/core/mod/defense/` — `DefenseSystem`, `AutoHealer`, `HatSystem`, `MovementManager`, `AutoBreaker`, `ObjectBreaker`, `TurretManager`, `DefensiveKnockbacker`.
  - `src/core/mod/combat/` — `CombatController`, `AttackManager`, `AutoPusher`, savaş modülleri (`OneTicker`, `SpikeTicker`, `AutoInstakiller`, `AntiBuller`, `AutoPushStriker`, vb.).
  - `src/core/mod/simulation/` — `MovementPhysicsSimulator` (`GOLD_TECH.md` tabanlı).
  - `src/rendering/`, `src/core/menu/`, `src/services/` (`Pathfinder`, `PacketRecorder`, `TaskScheduler`, `WebhookSender`), `src/ui/`.
- `falcon-launcher/` — Chrome eklentisi (Quick Inject → `falcon-launcher/dist/`).
- `backend/` — Yerel geliştirme sunucusu (`localhost:8080`).

## Onaylanan Özellik Öncelik Sırası
1. Altyapı & Çekirdek (Socket, Paketler, `ModManager`, Ayarlar)
2. Yerleştirme Sistemi (`AutoPlacer`, `Preplacer`, `AutoReplacer`, `AngleFinder` & Graders)
3. Savunma Sistemi (`DefenseSystem`, `AutoHealer`, `HatSystem`, Breaker, `MovementManager`)
4. Saldırı Çekirdeği (`CombatController`, `AttackManager`, Syncer'lar)
5. Savaş Modülleri (`AutoInstakiller`, `OneTicker`, `AntiBuller`, `AutoPushStriker`, vb.)
6. Fizik Simülasyonu & Zamanlama (`MovementPhysicsSimulator`, `PingTracker`, `TaskScheduler`)
7. Yardımcı Otomasyon (`AutoPusher` + `Pathfinder`, `AutoBuyer`, `AutoGrinder`, `AutoMiller`)
8. Paket Kayıt & Tekrar Oynatma (`PacketRecorder`, `PacketReplayer`)
9. Görsel Katman (`rendering/`)
10. Arayüz & Çevre (`Menu`, `ServerBrowser`, `Hook`, `Loader`, `falcon-launcher`, `backend`)

## Tamamlanan Değişiklikler (`fix/audit-all-bugs`)
- `96be864` — **Yerleştirme P0:** `AutoReplacer` `scale` kopyası, `AutoPlacer` paket sızıntısı ve ölü oyuncu koruması, `MovementPhysicsSimulator` benzersiz negatif SID (`<= -2`) + `tmpCollisionMap`, `TrapGrader` kareli mesafe düzeltmesi.
- `fa3e089` — **Savunma P0/P1:** `AutoHealer` 100 HP erken çıkışı & Soldier sahiplik kontrolü, `DefenseUtils.canUseEMP` düzeltmesi, `DefenseSystem` `longestTickSinceHit` ve ters `MOVE` bütçesi, `HatSystem` şapka düşürmeme, `TurretManager` en yakın hedef, `BreakerUtils.hitsUntilBreak`, `ObjectUtils.getSpikeBounceArc`.
- `3ce8fa9` — **Savaş P0/P1:** `TurretGearKnockbacker` ters LOS, `AntiBuller` aritmetik ve `consider` sıfırlama, `AutoInstakiller` `isTrapPush` + Hunting Bow (`projectile: 0`), `AutoPusher.refineTarget`, `AutoPushStriker` / `ShameStrikeMethod` / `PredictiveMethod` korumaları.
- `53acbfd` — **Yerleştirme/Sim/Otomasyon:** `SpikeGrader` (`spikesNearMap` + `damageAction.dontUse = false`), `simTick` `clearCollisionMap()`, `getDirComp` sıfır mesafe koruması, `Placer` ikinci geçiş, `PlacementSystem` `itemCounts` varsayılanı, `AutoBuyer` yıkıcı olmayan tarama, `Pathfinder.worker.js` `MinHeap.push` düzeltmesi.
- `d6278f6` — **Görsel/UI/Altyapı:** Render null korumaları (`renderBuildingHealth`, `renderNames`, `renderOneTickLine`), zoom sınırı, `onblur` hareket sıfırlama, `event.repeat` ve `Space` replay modu, `Menu.loadFavorites` `try/catch`, `drawSavedConfigs` `stopPropagation()`, `PacketReplayer` XSS (`textContent`), `PacketManager` `SEND_UPGRADE`, `HealthUpdateEvent` çift `-5` temizliği, `TaskScheduler` re-entrancy, `Socket` `artificialPing` açık soket kontrolü.
- `50d1fe2` — **Sıcak Yol Optimizasyonları:** `handleCollision` erken çıkış (5x+), `tmpObjectPool`, `AutoPlacer.preStart()` ön kontrolü, `TurretManager` doğrusal tarama (4.7x+), `Placer` karşılaştırıcı kaldırma, `MovementUtils` sabit önbelleği, toplu path çizimi, bağlı `rAF`.
- `4d26860`, `154238c`, `93bae8d`, `f8cee5b`, `b21fecc` — **Kapsamlı İyileştirmeler (1–10):** `SocketListener` interval & disconnect koruması, `Socket` dinamik buffer, `PacketTracker` ilk 1s düzeltmesi, `Menu` `setValue`/`loadSettings` UI senkronizasyonu, `PingTracker` uç değer filtresi, `AutoPlacer` bayrak ve `twoTickPlacements` koruması, `DefenseSystem` reflection menzili & `resetTicks`, `HatSystem` nehir/bullTick, `MovementManager` respawn, `ObjectBreaker.id`, `AttackManager.isAttacking()`, `TurretAPAssister`, `CombatController` bullspam, `AutoGrinder` Age 7 & silah yükseltme, `Pathfinder` `requestId` + `onerror`, `PacketRecorder` stride-4, `PacketReplayer` bozuk `.fpl` koruması, `renderGameObjects`/`renderPlacements`/`renderOneTickLine` (Ruby Katana), `ServerBrowser`/`Loader`, `falcon-launcher` (`Turnstile` onerror + XSS + rAF kaldırma), `backend` CORS düzeltmesi.
- `caad20f` — **Angles & Graders:** `AngleFinder` `MAX_INTERVALS = 64`, taşma korumaları, dar aralık (`>= 0.01 rad`) orta nokta örneklemesi, `replace`/`preplace` `playerNextPos` hizalaması; `Grader` ölü `trapSpikesMap` temizliği ve erken çıkış; `SpikeGrader` tuzak erken çıkışı; `TrapGrader` `next_position` öngörü bonusu.
- **Tick-ms & Frame-ms Azaltma:** `PacketBatcher` tahsissiz paket sıralama ve temiz `init()`, `ObjectPool` modül-seviyesi sıralayıcı ve `DESERT_TOP` sabiti, `Grader` mesafe-önce erken çıkış, `AngleFinder` ertelenmiş `Math.sqrt`, `ModManager.updateObjects()` uzak oyuncu erken çıkışı, `renderGrid` modülo başlangıç optimizasyonu.
- **İstemci Gecikme (Ping/Latency) Azaltma:** `AutoPlacer` preplacement zamanlaması `setTimeout` → `TaskScheduler` (tarayıcı 4–15ms clamp kaldırıldı), `Socket` gönderim/alım hızlı yolu (`artificialPing` kapalıyken `parseInt` atlanır, düz sunucuda `maskIncoming` atlanır, `dispatch` callback'i `PacketRecorder`'dan önce çalışır, `this.send` `PacketTracker.add()`'den önce çağrılır).
- **Bağlantı Yaşam Döngüsü & Protokol Optimizasyonu:** `Client.connect()` / `Socket.onClose()` / `SocketListener.unhook()` / `PacketBatcher.stop()` ile temiz kopma ve yeniden bağlanma; `MooModdingTranslator` ön-boyutlu diziler + çift tamponlu `Set`, `CustomEncoder` `writeSmallInt` msgpack koruması, `ServerBrowser` 5s önbellek.
- **Sertleştirme (Risk Listesi Kapatma):** `SocketListener` ölümde otomatik `.fpl` indirme düzeltmesi, `falcon-launcher` kesin hostname kontrolü & daraltılmış `MutationObserver`, `PlacementSystem.macro()` & `AutoMiller` paket bütçesi uyumu, `DefenseSystem.willHitSpike` `next_position`, `BullspamMethod` / `BarbarianKnockbacker` / `OneTicker` korumaları, `RendererSystem` `catch` + canvas sıfırlama, `Loader` boş buton kilidi kaldırma, paket işleyicilerinde null/weapon korumaları, `SpriteCache` `crossOrigin`.
- **Son Temizlik & GC Optimizasyonu:** `DefenseSystem` primary+turret EMP hasar muhasebesi, `AutoBreaker` `placementRadius` & `peek` koruması, `AutoPusher` `next_position` & worker `catch`, `renderObjectBreakerVisuals` silah koruması, `RendererUtils` 11. ten rengi, `WebhookSender` `try/catch`, `TaskScheduler` `NOOP` closure GC temizliği.
- **6 Fazlı Kalite Yükseltme:** `ModManager` 20-tick runtime metriği & `resetSafeMode()` (ölümde sıfırlama), `Menu.loadSettings` geçersiz ayar `ChatLog` uyarısı, `PingTracker.getSmoothedPing()` medyan filtresi + `AutoPlacer` kullanımı, `AngleFinder` 4+ düşman/yüksek ms adaptif bütçe, `DefenseSystem` bina tareti EMP uyumu & `ignoredEnemySids` ile `checkLateHit` çift sayım önleme, `AutoHealer` yemek varlık kontrolü, `AutoInstakiller` menzilli reverse insta zamanlaması, `AutoPusher` path temizliği, `AutoGrinder` `PacketTracker` bütçesi, `falcon-launcher` `backend_offline` hata ayrımı.
- **Hat + Wing Geçiş Optimizasyonu:** `HatSystem` `shameCount === 0` iken `needTick` sıfırlama, `DAGGER_RANGE_SQ`/`POLEARM_TICK_RELOAD` sabitleri, sahip olunmayan şapka/kanatlarda temiz fallback, `canHitSoon` ertelenmiş `Math.sqrt` + `getSmoothedPing()`, şapka değiştiğinde gereksiz `fetchBestAccessory()` atlama.
- **Çoklu Origin (`moomodding.io` + `sandbox.moomodding.io`) & Denetim Düzeltmeleri:** `public/style.css` ve `public/index.html` asset URL'leri `https://moomodding.io` tabanına taşındı; `backend/index.ts` CORS, `falcon-launcher/manifest.json`, `falcon-launcher/src/background.ts` (`||moomodding.io`) ve `ServerBrowser.ts` her iki hostu da destekleyecek şekilde güncellendi; `Menu.ts` / `drawMenuParagraph.ts` virgül operatörü hatası, `RendererSystem.ts` koşullu `nightMode` katmanı ve `backend/tsconfig.json` `include`/`exclude` ayarı düzeltildi.
- **Yerleştirme Denetimi (`AutoPlacer`):** `AutoPlacer.preStart()` içinde `twoTickPlacements` açıkken atlanan normal yerleştirmelerin `potentialPreplacements` döngüsünde `totalActions` kotasını tüketip sonraki preplacement'ları kesmesi düzeltildi; `execute()` içindeki kullanılmayan `preplacementInformalCount` kaldırıldı.
- **Sıcak Yol GC & Render Optimizasyonları:** `MovementManager.project()` / `checkAngleCollision()` / `SpikeGrader.factorBlockedMovement()` sıfır-tahsislı `out` tamponlarına taşındı (3.05x); `AutoPusher.calculatePushVector()` & `calculateMoveTarget()` yeniden kullanılabilir `Vec2`/`Point` tamponları + `distSq` erken çıkışı ile güncellendi (2.21x); `renderNames` içinde `measureText()` oyuncu başına en fazla 1 keze düşürüldü ve ortak canvas durumları döngü dışına alındı; `ModManager.updateBrainUI()` yalnızca aktivite metni değiştiğinde `innerHTML` yazar.
- **Kapsamlı Optimizasyon Turu (`fix/audit-all-bugs`):** `PlayerStateManager` tick-başı closure kaldırıldı (`checkPlayer`), `AutoPusher.refineTarget()` skaler matematiğe taşındı (2.63x), `AutoPushStriker` sabit arama dizileri ve tembel ayar okumaya geçirildi, `renderBuildingHealth` 400 px `getObjectsByBounds` ile daraltıldı, `renderMinimap` tek-pass müttefik nokta çizimi + `MAP_SCALE` ile güncellendi, `AutoBuyer` `hatMap`/`accessoryMap` O(1) aramaya ve `updateUpgrades` doğrudan karşılaştırmalara geçirildi.
- **Erken Çıkış & Havuz Daraltma (`ObjectBreaker` & Savaş Modülleri):** `ObjectBreaker.processPitSpikeModule()` `allSpikes` havuzuna daraltıldı ve ucuz bayrak/mesafe kontrolleri öne alındı; `ProjectileSyncer`, `VelocityAttacker`, `AutoAttacker`, `TurretGearKnockbacker` ve `BarbarianKnockbacker` içine tetiklenmeyen tick'ler için ucuz erken çıkışlar eklendi.
- **Son Sıcak Yol & Null Koruması:** `renderPlayers` içinde indeksli döngü + yalnızca hata durumunda `renderKey` string üretimi, `renderPlacements` içinde yalnızca normal marker'larda sprite arama, `AutoMeleeSyncer` içinde O(1) `PlayerManager.get()`, `ProjectileManager.add()` içinde `Client.player` null koruması eklendi.
- **HatSystem Mantık & Performans Güncellemesi:** `clowned` iken şapka paketi gönderimi atlanarak aksesuar geçişi serbest bırakıldı; `defensiveHatSwitching` ayarı savunma şapkalarını (Soldier/EMP/Spike Gear) gerçekten kapatacak şekilde bağlandı; Soldier sahiplik kontrolleri ile sahip olunmayan durumda biyom/hareket şapkalarına temiz fallback eklendi; `fetchBestAccessory()` içinde tek `enemyDistSq` hesaplaması ve `SHADOW_WINGS` sahiplik korumaları uygulandı.

## Test Durumu
- `npx tsc --noEmit` (`mod-source`, `backend`): Çalıştırılıyor / doğrulandı.
- `npm run mod:build` & `npm run ext:build`: Çalıştırılıyor / doğrulandı.
- `node tests/verify.mjs`: Otomatik birim testleri + bundle geçerlilik + benchmarklar.
- `sandbox.moomodding.io` canlı oyun testi: Kullanıcı tarafından elle doğrulama bekliyor (`TESTING.md`).

## Teknik Borç & Sonraki İşler
- `Menu.ts` (~1550 satır) ve `DefenseSystem.ts` (~815 satır) istenirse davranış değişmeden küçük parçalara bölünebilir.
- Yayın öncesi `scriptConfiguration.json` içindeki `IS_DEVELOPMENT_MODE` (`true`, yalnızca boş `WebhookSender` gönderimini kısıtlar) ve `SocketListener.ts:103` otomatik `.fpl` indirme koşulu gözden geçirilmeli.
- `Menu.ts` içindeki `shameGrind` ayarı destekleyici modülü (`ShameGrinder`) bulunmadığı için `disabled: true` olarak bırakıldı.
- `sandbox.moomodding.io` testinden sonra `fix/audit-all-bugs` dalının `test/stable-port` / `main` ile birleştirilmesi.
