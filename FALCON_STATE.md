# FALCON_STATE.md

## Mimari Özeti
- `mod-source/` — Ana mod (TypeScript + esbuild → `mod-source/dist/bundle.js`).
  - `src/core/ModManager.ts` — Tick döngüsü, hata yalıtımı (`safe()`) ve Safe Mode.
  - `src/core/socket/` & `src/core/utils/` — WebSocket, `MooModdingTranslator` (v1.8.2), `PacketBatcher`, `PacketTracker`, `PacketManager`.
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

## Tamamlanan Değişiklikler
- Eski kayıt `FALCON_HISTORY.md` dosyasında (her turda yüklenmez). Yeni biten iş: buraya en fazla 1 satır özet, ayrıntı HISTORY'ye.
- 2026-12-09 `chore/moomodding-only` (`fix/clown-respawn-stuck` üstünde): launcher manifest + host kapısı, backend CORS (anchored RegExp) ve sunucu listesi artık moomodding.io + tüm alt alan adları (`cb5a9a8`, `b2e8b26`, test #32); başlık/README/açıklamalar moomodding.io (`633c6ec`). Kalan "moomoo.io" sadece `GOLD_TECH.md` (oyunun kendi sunucu kodu, KEEP) ve `MOOMOO_*` protokol tipleri. Oyunda denenmedi (TESTING.md §2.1).

## Bilinen Hatalar (açık, 2026-12-08 moomodding denetimi)
- Step 2 envanteri (2026-12-09, salt okuma): `FEATURE_INVENTORY.md` (82 ayar, tüm modüller, F1-F10). Öne çıkanlar: F1 `MovementPhysicsSimulator.ts:406/437` altın sırası indeksini altın sırasında olmayan `visible.all` listesinde kullanıyor; F4 7 toggle'ın varsayılanı yok (`autoPlacing` dahil, `Menu.ts:481`) → ilk kurulumda kapalı; F7 tek bir savaş modülünün hatası 50 tick sonra tüm `AttackManager.main`'i kapatıyor. Sıralama/düzeltme Step 3'te.
- Step 3 denetimi (2026-12-09, salt okuma): `AUDIT_REPORT.md`. P0 yok. P1: A1 lag (watchdog) tick'leri altın sırası haritasını siliyor (`PlayerUpdateEvent.ts:40` + `PacketBatcher.ts:129`); A2 simülatör çarpışma sırası (F1); A3 modül başına hata yalıtımı yok (`AttackManager.ts:180-187`, `DefenseSystem.ts:823-825`); A4 7 toggle varsayılansız; A5 backend tüm arayüzlerde dinliyor (`backend/index.ts:29`) + `npm audit` (7/9 kırılmadan düzelir). P2: A6 yerleştirmede odun/taş kontrolü yok, A7 her eşya kullanımında silah yeniden seçimi (önce ölç), A8 küçük büyümeler. Önerilen hakem tasarımı: `TickArbiter` (önce sadece ölç, sonra uygula). Onay bekliyor.
- A5 bitti (2026-12-09, `fix/backend-localhost-audit`, `docs/inventory-audit` üstünde): backend sadece `127.0.0.1:8080` (`0410b38`, test #33; localhost + 127.0.0.1 200, soket yalnız loopback); `npm audit fix` kilit dosyası, 0 major (`89d36ad`) → 9 açıktan 2 düşük (esbuild) kaldı. Not: 16:45'te başlatılmış eski backend (pid 17140) hâlâ `::` üzerinde dinliyordu; yeniden başlatınca düzelir.
- A1 bitti (2026-12-09, `fix/fake-tick-gold-index`, A5 üstünde): `PlayerUpdateEvent.onTick` `placementMap`'i yalnız `positions.length > 0` iken temizliyor; watchdog'un boş sahte güncellemesi son altın sırasını koruyor (13 okuma yeri artık lag tick'inde `undefined` almıyor). Test #34 gerçek guard satırını çalıştırır. NEEDS MANUAL TEST: Artificial Ping 80 ms ile sandbox'ta knockback/insta kararları.
- A3 bitti (2026-12-09, `fix/combat-module-isolation`, A1 üstünde): `AttackManager.main` her savaş modülünü ayrı try/catch ile çalıştırır; hata veren modül o tick atlanır, 50 tick üst üste hata → yalnız o modül kapanır (chat log'da adıyla), ölünce `resetSafeMode` → `AttackManager.resetModuleErrors()` ile geri açılır. `modules` artık isim→modül kaydı (build sınıf adlarını küçültüyor). `HatSystem.main` ve `MovementManager.main` `DefenseSystem.resolve`'dan çıkıp kendi `safe` adımları oldu (sıra aynı). Test #35 gerçek metotları esbuild ile derleyip çalıştırır.
- A4 bitti (2026-12-09, `fix/toggle-defaults`, A3 üstünde). Kullanıcı kararı: "All 7 off" → `autoPlacing`, `autoGrind`, `autoRespawn`, `buildingHealthAlwaysShow`, `renderTurretReload`, `stackedText`, `improvementLoggingLCopy` için açık `status: false` (davranış aynı: `undefined` da kapalıydı). Kayıtlı ayarlar aynen yüklenir (`isValidSetting` toggle için boolean kabul eder). Test #36: menüdeki 67 toggle'ın hepsinde boolean varsayılan var.
- A2 bitti (2026-12-09, `fix/sim-collision-gold-order`, A4 üstünde): `MovementPhysicsSimulator.simulate/simTick` oyuncu çarpışmasını artık `visible.all[altın+1..]` değil, altın sırası kurbandan büyük olan görünür oyuncularla yapar (`collectLaterPlayers`, ortak scratch dizi, tahsis yok). Bilinmeyen kurban sırası → çarpışma yok (eskisi de `NaN` ile hiç dönmüyordu). Ölçüm (çarpışma kısmı, 10 oyuncu, 9 tick, 20k çağrı, 7 koşu medyanı): 0.435 → 0.469 µs/çağrı. Test #37 gerçek metodu esbuild ile derleyip çalıştırır. NEEDS MANUAL TEST: sandbox 2v1, knockback/spike tahminleri.
- A6 bitti (2026-12-09, `fix/place-resource-check`, A2 üstünde): `PlacementSystem.canAfford(id)` eşyanın `req` maliyetini (`food/wood/stone`) oyuncu değerleriyle karşılaştırır; `place()` karşılanamazsa paket göndermez (sayıyı değiştirmeden döner), `checkPlace()` false döner, `Placer.place` açı/sayaç/işaretçi kaydetmez. Sandbox'ta (`Client.unlimitedBuilds`) hiç engellemez. Not: aynı tick içindeki birden çok yerleştirmede değer düşülmez (sunucu güncellemesi gelene kadar), eskisi gibi fazla gönderebilir. Test #38 gerçek `canAfford`/`place`'i esbuild ile çalıştırır. NEEDS MANUAL TEST: normal sunucuda odun/taş bitince paket sayacı ve sandbox'ta yerleştirme.
- A8 bitti (2026-12-09, `fix/text-cap-path-timeout`, A6 üstünde): `TextManager.add` haritayı 200 yazıda sınırlar (en eskiyi siler; gizli sekmede render yokken büyümesin). `Pathfinder.find` her isteğe 2 s zaman aşımı koyar: cevap gelmezse `[]` döner ve uyarı yazar (AutoPusher tek istek bekler, aksi halde `pathRequestPending` sonsuza kadar kalırdı); cevap/hata zamanlayıcıyı temizler. Test #39 gerçek kodu sahte worker/zamanlayıcıyla çalıştırır.
- A11 bitti (2026-12-09, `fix/packet-error-context`, A8 üstünde): `Socket.dispatch` her handler çağrısını try/catch ile sarar (doğrudan, batch, artificial ping gecikmeli ve UI paketleri tek noktadan geçer); log paket tipini yazar, tip başına 1. ve her 100. hata; hata veren paket yine `logPacket` ile kaydedilir (replay için). `onMessage` içinde `MooModdingTranslator.translate` hatası paket tipiyle loglanır. `PacketBatcher` logları bağlam içerir. Test #40 gerçek `dispatch`'i çalıştırır.
- A14 bitti (2026-12-09, `fix/recent-server-key`, A11 üstünde): `falcon-recent-server` artık JSON `{key, region, name}` olarak `ServerBrowser.saveRecent` ile yazılır, `ServerBrowser.readRecent` ile okunur (adında `:` olan sunucu "son sunucu" butonunu bozmaz). Eski `key:region:name` kayıtları yüklenmeye devam eder (isim kalanların birleşimi); bozuk kayıt → butonlar gizli. `ServerBrowser.find(key, region)` imzası değişti (tek çağıran Loader). Test #41.
- A13 bitti (2026-12-09, `fix/translator-partial-warn`, A14 üstünde): `MooModdingTranslator` updatePlayers (13'lük) veya loadAI (7'lik) kaydı yarım gelirse sayfa başına bir kez `console.warn` yazar (kaç değer düştüğünü söyler); ayrıştırma aynı. Test #42 (eski kodda kırmızı doğrulandı).
- A10 bitti (2026-12-09, `chore/place-distance-helper`, A13 üstünde): yeni `@utils/geometry/placeDistance` → `PLAYER_RADIUS = 35` ve `placeDistance(item)` (= 35 + scale + placeOffset). 7 kopya formül (PlacementSystem, AngleFinder x2, AutoBreaker, ObjectUtils, IntervalHelper, PlayerPlacementManager) ve 14 "35 + scale" çarpışma literali bunlara bağlandı; değerler aynı (`||`/`??` farkı bu verilerde yok). Bilerek dokunulmayan 35'ler: ProjectileManager turret menzili, AutoPusher yol toleransı, AutoPushStriker `35.8` (ayar), SimulationProjectile/DefenseUtils kutu sınırları. Test #43.
- A12 bitti (2026-12-09, `chore/placement-order-helper`, A10 üstünde): `PlayerStateManager.updatesBefore(a, b)` (ikisi de biliniyorsa ve `a < b`); 21 `placementMap.get(...)!` kaldırıldı, tüm gold-index `<`/`>` karşılaştırmaları bu yardımcıdan geçer (ModManager, AutoAttacker, AutoInstakiller, AutoMeleeSyncer, OneTicker, VelocityAttacker, SpikeGrader, DefenseSystem, AutoBreaker, DefensiveKnockbacker). Eski `undefined` davranışıyla birebir aynı; tek fark: VelocityAttacker sıra bilinmiyorsa artık saldırmaz (eskiden `undefined <= x` false olduğu için devam ediyordu). `placementOf()` sarmalayıcısı eklenmedi (`Map.get` zaten `number | undefined`). Test #44.
- auth paketleri (2026-12-09, `fix/ignore-auth-packets`, A12 üstünde): moomodding sunucusu artık `auth_challenge` gönderiyor (isteğe bağlı hesap girişi, anti-bot değil; resmi `accountSystem.js` giriş yapılmışsa `['auth_ticket',[ticket]]` ile cevaplar). Kullanıcı kararı "A, stay guest": `MooModdingTranslator` `auth_challenge`/`auth_success`/`auth_failed`'ı sessizce düşürür (uyarı yok, dispatch/kayıt yok); Falcon ticket okumaz/göndermez. Canlı test (2026-12-09, Frankfurt 1): Falcon misafir olarak girdi, ping 99 ms. Test #45.
- **`B` (kick sebebi) işleyicisi yok.**
- **Sunucu ip'sinde `:` olursa** `localStorage` `key:region:name` biçimi bozulur (bugünkü iki sunucuda yok).
- **Hata/sızıntı taraması (2026-12-08, kod okuma, oyunda denenmedi):**
  - (YÜKSEK hayalet oyuncu/bina/yeniden bağlanma `0dc4c25`'te; ölüm sıfırlama, chat log, recorder, görünmez ai, config kaydı, render catch, item-count null `3c97f93`/`afbc653`/`c592586`'da düzeltildi.)
  - ORTA: ölümde `enemyData`, `AutoPusher` yolu, `bullTick` hâlâ sıfırlanmaz. `player.damages` müttefiklerde sınırsız büyür (`HealthUpdateEvent.ts:56`). `AutoPusher.pathRequestPending` için worker hata/zaman aşımı yok.
  - (Bull ×1.5 sahiplik hatası düzeltildi: `AttackManager.getBullHitDamage()` — Bull alınmamışsa veya Daggers (Soldier) ise ×1; AutoAttacker, AutoMeleeSyncer, ProjectileSyncer, VelocityAttacker, PredictiveMethod, SpikeGrader, AntiBuller kullanır. Kullanıcı onayı 2026-12-08.)
  - (Silah başına reload tehdidi: `HealerUtils.isReloadThreat(reload, speed)` — eşik `min(0.9, 1 - 111/speed)`; sabit 0.9 katana/kılıç/sopa (300 ms) ve balyoz/baltalar (400 ms) için bir tick geç tehdit sayıyordu. Yavaş silah/taret 0.9'da kalır (defans düşmez). Kullanıcı onayı 2026-12-08.)
  - (Taret hedefi: bize taret tehdidi artık sadece turete başka geçerli oyuncu (sahibin klanı değil, EMP'siz) en az 30 px daha yakın değilse sayılır; kendi EMP'miz yok sayılır (aç/kapa döngüsü olmasın), hayvanlar tehdidi silmez. Sunucu taret hedefleme kodu elde yok (`moo.umd.js` sadece eşya verisi); kural modun düşmanlar için kullandığı "en yakın oyuncu" kuralı. Kullanıcı onayı 2026-12-08.)  - Sıcak yol (ölçülmedi, düşük değer): `renderWillBreakVisuals` her karede `makeDarker`; `SpriteCache` anahtar string'i; `DefenseSystem.processEnemy` düşman başına nesne.
- **HatSystem denetimi (2026-12-09, kod okuma, oyunda denenmedi):**
  - (Düzeltildi, `fix/hat-attack-lock`: `DefenseSystem.skinIndex` Soldier'a sahip olmadan / `defensiveHatSwitching` kapalıyken de set edildiği için `allowHatSwitch()` 16 saldırı/savunma çağrısını kilitliyor, `CombatController` süren instakill'i bile durduruyordu. Artık `HatSystem.forcedDefenseHat()` sadece takılabilir şapkayı döndürür; `allowHatSwitch` ve `fetchBestHat` bunu kullanır, giyilemezse Bull/EMP'ye düşer. Test #30. Kullanıcı onayı 2026-12-09.)
  - `HealthUpdateEvent.onDamage` bull tick'i sadece -5 / Angel Wings ile -2 olarak tanıyor; Apple Basket (+1) ile -4 olur, tanınmaz (bullTick senkronu kaybolur).
  - `DefenseSystem.start` bTick hasarında bayat `Client.player.skinIndex` okuyor (kural: `HatSystem.wornHat()`).
  - (Silindi: hiç çağrılmayan `ModManager.hasDoneHatResponse`.)
  - (Kombo sırası eski Falcon'a döndü, `feat/hat-combos-old-falcon`: Bull + Shadow Wings, push strike Shadow önce; Angel Wings bekleme ve clown iyileşme kanatları kaldırıldı, AutoBuyer artık Angel Wings almaz. Şapkalar değişmedi. Speed Near Enemy aynen. Test #13 güncellendi. Kullanıcı onayı 2026-12-09.)
  - (Breaker kanadı: tuzakta veya AutoBreaker/ObjectBreaker modunda her zaman Monkey Tail (düşman yakın olsa da; sadece CX anti-bull önce gelir). Shadow Wings sadece saldırırken. Test #13. Kullanıcı onayı 2026-12-09.)
  - (Kullanıcı raporu 2026-12-09: yeniden doğunca clown görünüyor. `clowned` sadece şapka 45'ten geliyor; clowned iken hiç şapka paketi yok ve `AutoHealer` çalışmıyor → 45 kalırsa tüm hayat kilit. `fix/clown-respawn-stuck`: clowned iken ~saniyede bir şapka denemesi, ölümde sıfırlanır. Test #31. Oyunda denenmedi; sunucunun clown'u ölümden sonra gerçekten sürdürüp sürdürmediği bilinmiyor.)
  - Açık, kullanıcı şimdilik seçmedi: bull tick tanıma (Apple Basket -4, bTick hasarında `wornHat()`), Medic Gear güvenli bekleme.
  - Medic Gear (+3 HP/s), Samurai Armor (atkSpd 0.78), Bloodthirster, Dark Knight, Apple Basket `store.ts` dışında hiç kullanılmıyor.
- **Shame Grind:** çalışan sürüm `fe8cbb7` ("Build Shame Grind (B2)", `ShameGrinder.ts` 136 satır + test) uzak dallarda var (`origin/improve/master`, `origin/classic-upgrades` vb.), HEAD'de yok; taşımak uyarlama ister.
- **Development Analytics:** `WebhookSender` URL boş → hiçbir şey gönderilmez; ayar varsayılan açık ama etkisiz.

## Test Durumu
- `npx tsc --noEmit` (`mod-source`, `backend`): Çalıştırılıyor / doğrulandı.
- `npm run mod:build` & `npm run ext:build`: Çalıştırılıyor / doğrulandı.
- `node tests/verify.mjs`: Otomatik birim testleri + bundle geçerlilik + benchmarklar.
- `sandbox.moomodding.io` canlı oyun testi: Kullanıcı tarafından elle doğrulama bekliyor (`TESTING.md`).
- Baseline 2026-12-09 (`fix/clown-respawn-stuck`; `main`'den 126 commit ileri, 30 açık PR): `npm install` ok; `npm audit` 9 açık (critical: proxy-addr; high: axios, body-parser, follow-redirects, source-map-js, vite; moderate: qs; low: esbuild, esbuild-plugin-inline-worker); `ext:build`, `mod:build` ok; `tsc --noEmit` backend / falcon-launcher / mod-source / packaging 0 hata; `node tests/verify.mjs` exit 0.

## Teknik Borç & Sonraki İşler
- `Menu.ts` (~1550 satır) ve `DefenseSystem.ts` (~815 satır) istenirse davranış değişmeden küçük parçalara bölünebilir.
- Yayın öncesi `scriptConfiguration.json` içindeki `IS_DEVELOPMENT_MODE` (`true`, yalnızca boş `WebhookSender` gönderimini kısıtlar) ve `SocketListener.ts:103` otomatik `.fpl` indirme koşulu gözden geçirilmeli.
- `Menu.ts` içindeki `shameGrind` ayarı destekleyici modülü (`ShameGrinder`) bulunmadığı için `disabled: true` olarak bırakıldı.
- `sandbox.moomodding.io` testinden sonra `fix/audit-all-bugs` dalının `test/stable-port` / `main` ile birleştirilmesi.
- NotebookLM MCP bağlantısı çalışmıyor (Google girişi kaydedilmiyor, 2026-12-09). Karar: kalıcı notlar bu dosyada ve `LESSONS.md`te tutulur, NotebookLM kullanılmaz.
