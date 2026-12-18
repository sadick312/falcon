# Falcon — TrapBreaker Optimizasyonu Raporu (2026-12-18)

Dal: `feat/trapbreaker-opt` (taban `feat/combo-telemetry` @ `2a0fc53`). Deploy edilmedi.
Proje dili: TypeScript. Oyun içi test YAPILMADI: aşağıdaki her sonuç offline test, harness veya log analizidir.

## 1. Bulunan gerçek problemler

| # | Problem | Kanıt |
|---|---------|-------|
| P1 | Savunma Tank'ı yasaklayınca kırıcı 2 tick `tankHoldOff` bekliyordu; bu sürede Tank penceresi doğrulanmıyordu. | `m_log_2026-12-17_02-08-14.fpl` 5587→5611: 24 tick, 6 holdOff tick'i, ilk vuruş +3. Harness: zorunlu Soldier'da vuruşlar [2, 7, 12, 17]. |
| P2 | Zorunlu Soldier altında Katana ara vuruşu işe yaramıyordu ama Hammer'a 1 tick kaybettiriyordu. | 5595 Hammer, 5596 Katana (Soldier), 5601 Hammer: Katana 40 hasar, 500 HP tuzakta hiçbir Hammer vuruşunu kurtarmıyor. `isFreePrimaryChip` Tank hasarıyla hesaplıyordu. |
| P3 | Tank Gear, mermi havadayken ve Bull Polearm bir adım ötedeyken giyiliyordu: 5 ölüm. | 6685, 6907, 7111, 7389 (`d_log_2026-12-17_02-10-*.fpl`, `02-11-28`) ve 1945 (`m_log_2026-12-16_17-23-27.fpl`): her birinde tek güncellemede 79.65 (Bull + Polearm, 205–232 px) + 25 (Turret mermisi) = 104.65, 100 HP. |
| P4 | Mermi simülasyonu bir güncelleme geç: sunucu ilk güncellemede `[P0, P0+s]` aralığını hareket etmeden kontrol ediyor (skipMov), mod etmiyordu. `projDamages` bir sonraki güncellemede gelecek mermiyi kaçırıyordu. | Ölüm logları: mermi `X` paketi güncelleme U'da, isabet U+1'de. |
| P5 | Elmas+ Polearm için uzatılmış menzil sadece `projDamages` doluyken kullanılıyordu; P4 yüzünden kısa menzil (205 px) kullanılıyordu. | 6907: düşman 215 px, 7111: 205 px, 6685: 232 px. |
| P6 | Pattern recognition (AntiPreHit) bir düşmanı tamamen yok sayabiliyordu; Tank kararı da bu yok sayılan ölümcül vuruşu görmüyordu. | `DefenseSystem.processEnemy` eski `return this.noThreat`. |
| P7 | Yeni tuzağa geçince (SID değişimi) AntiPreHit hafızası (`antiPreHitRejects`, `lastRejectedTank`, `shouldUseTankLate`) eski tuzaktan kalıyordu. | Kod incelemesi; artık test #24 kapsıyor. |
| P8 | Sabit bekleme kuralları gerçek tick maliyetine bakmıyordu (beklemek kırmayı ne kadar geciktirir, ne kadar hızlandırır). | Kod incelemesi; harness ve log sayıları aşağıda. |

## 2. Problemlerin temel nedenleri

- P1/P8: Karar sabit kurallardı ("Tank yoksa 2 tick bekle, sonra Soldier"); gelecekteki Tank penceresi doğrulanmadan bekleniyordu.
- P2: Ara vuruş kazancı Tank hasarıyla sayılıyordu, oysa Tank o tick'te yasaktı.
- P3: Tank kararı sadece `HatSystem.canUseHat(TANK)` (zorunlu şapka var mı) kontrol ediyordu. "Tank'ta en kötü durum" (Bull ×1.5 veya +Turret, bir adım yürüme menzili, havadaki mermi) hesaplanmıyordu.
- P4: `ProjectileManager.add` sunucunun ilk güncelleme segmentini simüle etmiyordu.
- P5: P4'ün sonucu (boş `projDamages`) + menzil kuralının `projDamages`'a bağlı olması.
- P6: Pattern recognition iyileştirme (healer) kararını kontrol ediyordu ama aynı yol Tank riskini de sıfırlıyordu.

## 3. Değiştirilen dosyalar

| Dosya | Değişiklik |
|-------|-----------|
| `mod-source/src/core/mod/defense/utils/BreakPlanner.ts` (yeni) | Tahsissiz BFS kırma planlayıcı (bkz. §4). |
| `mod-source/src/core/mod/defense/modules/AutoBreaker.ts` | `tankHoldOff`/`underPressure`/`holdOffOrHit` kaldırıldı; karar planlayıcıdan; Katana/Dagger ara vuruş kuralı; Tank kuralı; trap SID sıfırlama; debug alanları. |
| `mod-source/src/core/mod/defense/modules/ObjectBreaker.ts` | `tankAllowed()` (canUseHat + isTankSafe); `breakHat`/`getDoubleHitId`/`isFreePrimaryChip` Tank izni yoksa Soldier hasarıyla hesaplar. |
| `mod-source/src/core/mod/defense/DefenseSystem.ts` | `state.tankExtra`, `tankRisk()`, `isTankSafe()`; `processEnemy` Tank'ta en kötü vuruşu hesaplar (çift sayım yok); pattern rec yolu Tank riskini korur; diken (onMe) Tank riskine eklenir; `checkLateHit` tekrar çalıştırmasında çift sayım düzeltmesi. |
| `mod-source/src/core/mod/defense/utils/DefenseUtils.ts` | `isInTankReach` (bir yürüme adımlı menzil, tüm yakın dövüş silahları). |
| `mod-source/src/constants/SimulationProjectile.ts` | `skipSpawnSegment()` (sunucunun ilk güncelleme segmenti). |
| `mod-source/src/core/logic/ProjectileManager.ts` | Bize çarpabilecek mermilerde `skipSpawnSegment()`; kendi/takım mermilerinin zamanlaması (ProjectileSyncer) aynı. |
| `mod-source/src/core/ModManager.ts`, `PacketReplayer.ts` | `breakerInternal` yeni alanlar (targetSid, targetHp, decision, reason, weapon, tankRisk, tankSafe, estBreakTicks, planRuns) + replay overlay satırı. |
| `tests/break-planner.mjs` (yeni) | Planlayıcı, Tank riski, mermi segmenti birim testleri. |
| `tests/breakers.mjs` | BreakPlanner yükleniyor; hold-off beklentisi yeni davranışa; 3 yeni senaryo + SID testi. |
| `tests/verify.mjs` | #56 yeni tasarımı doğrular (eski hold-off metin kontrolleri kaldırıldı, yerine yeni kurallar). |
| `tests/plog-breaker.mjs` (yeni) | `.fpl` tuzak analizi + `--shadow` karşılaştırma. |
| `package.json` | `npm test` içine `tests/break-planner.mjs`. |

## 4. Eski ve yeni algoritma farkları

Eski: `breakHat` (Tank vuruş kurtarıyorsa) → `canUseHat(TANK)` yoksa 2 tick bekle (`tankHoldOff`), sonra `underPressure` ile Soldier → `shouldUseTank` (AntiPreHit) yoksa 1 tick bekle → Tank ile vur. Ara vuruş: `getDoubleHitId` (Hammer'dan hemen sonraki tick, Tank hasarıyla hesap).

Yeni: `BreakPlanner.plan()` tick tick sınırlı BFS:
- Durum: (Hammer kalan tick, ara silah kalan tick, hedef [diken→tuzak], hedef HP). Aynı (kalan, kalan) hücresi tek en iyi durumu tutar → katman başı ≤ 256 hücre, ufuk 80 tick.
- Erken çıkış: ilk kırılan katman = en erken kırma; budama: hücre baskınlığı (ilk hedefi geçmiş > daha düşük HP > daha az ara vuruş).
- Tick modeli loglarla doğrulandı: GH her 5 karar, Katana 4, Dagger 2, Polearm 8; Hammer'dan hemen sonra Katana Hammer'ı 1 tick geciktirir (5595 → 5596 → 5601).
- Senaryolar: A (Tank güvenli) = `tankNow`, `tankFrom = 1`; B (Soldier zorunlu, Tank doğrulanmadı) = `tankFrom = NEVER` → hazır Hammer ile asla beklenmez; C (Soldier şimdi, Tank sonraki tick doğrulanmış = AntiPreHit 1 tick) = `tankFrom = 1`. Doğrulanmamış Tank şansı varsayılmaz.
- Öncelik sırası: (1) ölümcül seçenek elenir: risk ≥ HP ise Tank yok; (2) en erken kırma: BFS katmanı; (3) daha çok HP: Tank sadece kesin daha hızlıysa (`tankSavesTime`), eşitlikte Soldier; (4) daha az değişim: eşitlikte daha az ara vuruş; (5) daha iyi sonraki reload: eşitlikte daha düşük Hammer kalan; (6) daha az ekipman değişimi: eşitlikte "şimdi Hammer" sırası.
- Ara vuruş (chip) planı sadece chip'siz plandan kesin daha erken kırıyorsa kullanılır.

## 5. Katana optimizasyonu

- Great Hammer varken TrapBreaker ara silahı SADECE Katana ve Dagger (`AutoBreaker.chipWeapon`). Polearm sadece mevcut özel diken mekaniği için (Poison Spike + 4 shame, `isDoubleHitPrimary`) korundu. Polearm/Bat/Axe/Short Sword/Stick ara vuruş yapmaz (test: "Polearm never chips"). Hammer yoksa bu kural uygulanmaz (Katana spike modu kendi kuralıyla devam eder). ObjectBreaker'ın kendi özellikleri bu kısıtlamayla değiştirilmedi; sadece Tank izni eklendi.
- Zorunlu Soldier'da 500 HP tuzakta Katana kullanılmaz (40 hasar 88.5'lik bir Hammer vuruşunu kurtarmaz, 1 tick kaybettirir). Harness "GH + Katana, defense forces Soldier": eski 2 boş tick / 5 vuruş → yeni 0 boş tick / 4 vuruş.
- Tank ile: 247.5 + 132 + 247.5 → 6. tick'te kırma (Katana'sız 10).
- Diken → tuzak: Katana kurtardığı yerde (tuzakta) planlanır: 16 tick (Katana dikende 21, Katana'sız 20).
- Hammer reload olurken Katana elde tutulmaz (AutoAttacker hazır Katana'yı düşmana harcıyordu: ara sürümde harness 5 boş tick gösterdi, bu kural düzeltti). Katana sadece "bedava" bekleme tick'lerinde (doğrulanmış Tank beklemesi) reload alır.
- Zayıf tuzağı Hammer reload olurken Katana bitirir (30 HP → hemen).

## 6. Dagger optimizasyonu

- Aynı kurallar, Dagger döngüsü 2 karar. Harness "Great Hammer + Daggers": 6. tick'te kırma, 0 boş tick, Dagger vuruşu tuzağa isabet etti.
- Dagger zayıf tuzağı bitirir (15 HP → hemen).
- Kısıt: Hammer reload olurken art arda çok Dagger vuruşu kullanılmaz (her biri Hammer'ı geciktirir; bkz. §15).
- Dagger menzil dışındaysa (`getObjectAttackDistance`, menzil − 1) ara vuruş yok: kodda var, ayrı testi yok (§14).

## 7. Tank ve Soldier karar mekanizması

Tank ancak hepsi doğruysa: Tank alınmış, `HatSystem.canUseHat(TANK)` (zorunlu savunma şapkası yok), `DefenseSystem.isTankSafe()`, Tank kırmayı kesin hızlandırıyor, AntiPreHit izin veriyor.

`isTankSafe`: `totalDamage + tankExtra < HP`. `tankExtra` = Tank'ta, healer'ın saymadığı en kötü durum:
- Bir yürüme adımı menzilindeki (`isInTankReach`) hazır yakın dövüş silahı için `max(dmg × 1.5 (Bull), dmg + 25 (Turret))`: bir güncellemede tek şapka, toplam değil → çift sayım yok.
- Healer'ın zaten saydığı kısım çıkarılır (`tankWorst − counted`).
- Havadaki mermi `projDamages` ile `totalDamage`'da (P4 düzeltmesi sonrası) → 25 + 79.65 = 104.65 ≥ 100 → Tank yok. Değer hardcode değil: `items` + varyant + şapka çarpanı.
- Pattern rec ile yok sayılan düşmanın en kötü vuruşu ve üzerimize konabilecek diken de eklenir.
Yürüme kırıcısı (`ObjectBreaker.breakHat`) aynı kontrolü kullanır.

## 8. AntiPreHit iyileştirmeleri

- `shouldUseTank()` mantığı değiştirilmedi (koruma kaldırılmadı).
- Artık "1 tick bekle" ile "şimdi Soldier ile vur" planlayıcıda karşılaştırılır (senaryo C); bekleme sadece kırmayı hızlandırıyorsa yapılır. Bekleme tick'inde hazır ara silah vurabilir (Hammer'a maliyeti yok).
- Trap SID değişiminde AntiPreHit hafızası sıfırlanır (test #24).
- Pattern recognition healer için yok saymaya devam eder ama matematiksel olarak ölümcül vuruşu Tank kararından gizleyemez (test: 70 HP'de 79.65 → Tank yok).
- Harness "adjacent spike": AntiPreHit 4 vuruş için 2 tick tuttu (eskiyle aynı).

## 9. Trap escape iyileştirmeleri

- Hold-off kaldırıldı: zorunlu Soldier'da ilk vuruş ilk hazır tick'te ([0, 5, 10, 15]; eski [2, 7, 12, 17]).
- Diken + tuzak birlikte planlanır (kaçış anına kadar).
- Gerçek loglarda shadow tahmini (offline, §11 ve §14):

| 41 log kaçışı (12 dosya) | Toplam tick | Daha hızlı | Daha yavaş |
|---|---|---|---|
| Eski (log) | 314 | – | – |
| Yeni zamanlama, eski Tank izni | 211 | 17 | 0 |
| Yeni zamanlama + yeni Tank güvenliği | 269 | 17 | 2 |

- 5587→5611 (24 tick): yeni zamanlama + eski Tank izni 7 tick; tam yeni kural 23 tick (−1). Burada düşman baskısı sürekli olduğu için yeni güvenlik kuralı çoğunlukla Soldier seçiyor.
- 2 yavaş kaçış (`d_log_2026-12-17_03-05-30` 972 ve 1003, +11 tahmini): beklenen hasar 145–195 ≥ HP, 150 px içinde iki düşman; eski kod yine de Tank giydi ve aynı hayat 1006'da tuzakta öldü. Yeni kod orada Tank giymez (bilinçli güvenlik maliyeti).
- 5 Polearm+Turret ölümünde (6685, 6907, 7111, 7389, 1945) karar tick'inde yeni Tank riski 104.65 ≥ 100 → Tank yok. Soldier'da o güncelleme 78.49 olurdu (< 100). Bu, Soldier'ın o güncellemede gerçekten giyildiği varsayımıdır; oyunda doğrulanmadı.

## 10. Performans optimizasyonları

- `BreakPlanner` hiç tahsis yapmaz: Float64Array/Uint8Array/Int32Array/Uint16Array tamponları, katman başı damga (temizleme yok), en fazla 256 hücre.
- V8 kutulama hatası bulundu ve düzeltildi: satır içine alınmayan `put()` çağrısına double parametre (HP) her çağrıda HeapNumber tahsis ediyordu. 1M çağrıda 72 GC (boşta 11) → HP `Float64Array(1)` ile geçince 7 GC (boşta 7) = tahsis yok.
- Erken çıkış (ilk kırılan katman), hücre baskınlığı ile budama.
- Tick başına planlayıcı en fazla ~6 kez çalışır (chip'siz/chip'li, Tank zorlamalı karşılaştırmalar, AntiPreHit); `breakerInternal.planRuns` gerçek sayıyı loglar.
- Debug alanları: tick başına birkaç sayı/sabit string ataması (tahsis yok). Log kapalıyken de atanırlar: "sıfır maliyet" değil, ihmal edilebilir maliyet. Overlay satırı sadece eski olmayan loglarda çizilir.

## 11. Önce/sonra benchmark tablosu

Tam tick (`ModManager.main`, gerçek CombatController/HatSystem/DefenseSystem/AutoBreaker), `node tests/breakers.mjs --bench`, 3000 tick, 3 koşu, µs:

| Senaryo | Eski p50 / p95 / p99 | Yeni p50 / p95 / p99 |
|---|---|---|
| Tuzak, düşman yakın, diken, AutoAttacker | 7.8/16.4/32.9 · 7.6/16.2/32.4 · 7.5/15.9/32.4 | 11.1/27.6/55.3 · 9.6/23.4/49.7 · 9.2/20.2/42.8 |
| Tuzak, düşman yok | 7.2/11.0/19.5 · 6.8/9.3/20.5 · 6.8/9.7/22.8 | 10.8/17.3/49.1 · 7.2/13.7/30.2 · 7.1/10.2/17.8 |

- Yeni kod medyanda ~+2 µs (düşman yakın), p99'da +10–20 µs. Hedef < 100 µs (0.1 ms) ve tick bütçesi 111 ms içinde. Yani daha hızlı değil, biraz daha pahalı; karşılığında daha iyi karar.
- `BreakPlanner.plan()` en kötü durum (600 HP diken + 500 HP tuzak + Dagger, Tank doğrulanmış bekleme): 1.8–3.6 µs/çağrı (koşudan koşuya), 100 000 çağrıda 0 GC.
- Harness kırma sonuçları (boş hazır tick / vuruş / kırılma tick'i, 20 tick):

| Vaka | Eski | Yeni |
|---|---|---|
| Düşman yok (GH + Polearm) | 0 / 3 / 10 | 0 / 3 / 10 |
| Zorunlu Soldier (Tank kullanılamaz) | 2 / 4 / – (vuruşlar 2,7,12,17) | 0 / 4 / – (0,5,10,15) |
| GH + Katana, zorunlu Soldier | 2 / 5 / – | 0 / 4 / – |
| GH + Katana çift vuruş | 0 / 3 / 6 | 0 / 3 / 6 |
| GH + Katana, düşman + diken | 2 / 5 / 18 | 2 / 5 / 18 |
| AutoAttacker + GH + Katana | 1 / 3 / 11 | 1 / 3 / 11 |
| GH + Daggers çift vuruş (yeni vaka) | – | 0 / 3 / 6 |
| Sadece Tank riski (Bull Polearm + mermi) (yeni) | – | 0 / 4 / – , Tank yok |

## 12. Test sonuçları

- `npm run check` (4 proje typecheck + tüm build'ler + `npm test`): exit 0, 163 PASS, 1 KNOWN. Önce: 142 PASS, aynı 1 KNOWN ("suspect 1, Polearm only", bilinçli bırakılmış).
- Yeni: `tests/break-planner.mjs` (planlayıcı A/B/C, chip, iki hedef, sınırlar, maliyet; DefenseSystem Tank riski 9 vaka: iki düşman, üzerimize diken dahil; mermi segmenti), `tests/breakers.mjs` 3 yeni vaka + SID, yürüme kırıcısı şapkası, Dagger menzili, tuzağı başkasının kırması testleri, `verify.mjs` #56 yeniden yazıldı (zayıflatılmadı: eski metin kontrolleri yerine yeni kuralların bağlantıları kontrol ediliyor; zamanlama gerçek kodla harness'ta).
- Gerçek log shadow: `node tests/plog-breaker.mjs C:\Users\sarip\Downloads\*.fpl --shadow [--hits]`.

34 senaryo kapsamı (✔ test var, ~ kısmi, ✗ yok):

| # | Durum | Nerede |
|---|---|---|
| 01 | ✔ | breakers "no enemy", planner A |
| 02 | ~ | breakers "one-shot enemy near" (tehdit stub'lı) |
| 03 | ✔ | break-planner "reloading Polearm adds nothing" |
| 04 | ~ | processEnemy birincil silahı kullanır (elde GH olsa da); shadow 6907 (düşman GH tutuyordu) |
| 05 | ✔ | mermi segmenti + "shot in flight" |
| 06 | ✔ | 104.65 vakası |
| 07 | ✔ | diken hedef + iki hedef planı; Bull Polearm + üzerimize diken = 114.65 → Tank yok, çift sayım yok |
| 08 | ✔ | iki Bull Polearm: tek başına güvenli (79.65), birlikte değil (159.3) |
| 09–11 | ✔ | B, A, "Tank Gear not owned" |
| 12–13 | ✔ | planlayıcı reload/hazır |
| 14 | ✔ | "Katana finishes now" |
| 15 | ✔ | Soldier'da gereksiz Katana yok |
| 16 | ✔ | "Daggers finish now" |
| 17 | ~ | tek Dagger ara vuruşu; Hammer reload'da çoklu Dagger bilinçli kullanılmıyor |
| 18 | ✔ | `chipWeapon`: Dagger menzil dışında → ara vuruş yok, Hammer erişiyor |
| 19 | ✔ | "Polearm never chips" |
| 20 | ✔ | "Polearm only", "Katana only" |
| 21 | ✔ | 80/88 HP planlayıcı |
| 22 | ✔ | diken → tuzak planı |
| 23 | ✔ | sürekli tehdit (threat 110) |
| 24–25 | ✔ | yeni SID testi (kırıldıktan hemen sonra yeni tuzak) |
| 26 | ✗ | ping/jitter |
| 27–28 | ✗ | AutoHealing / AutoPlace çakışması özel testi yok (mevcut testler geçiyor) |
| 29 | ~ | yürüme kırıcısı: her güncelleme Bull tick'i varken Tank riskinde Soldier, risksiz Tank; tuzak içi Bull yok (`canTick` tuzakta false) |
| 30 | ~ | tuzak dışı: AutoBreaker false döner; mevcut PvP testleri geçiyor |
| 31 | ✗ | manuel hareket |
| 32 | ~ | verify #56: Tank riski `main()`'de (DefenseSystem sonrası) okunuyor |
| 33 | ~ | hasar her tick `getObjectDamage`'den (varyant önbellekli); ayrı test yok |
| 34 | ✔ | tuzak vuruş arasında başkasınca kırıldı: sonraki tick kırıcı durur, hata yok |

## 13. Build sonucu

- `npm run check` exit 0:
  - typecheck: `mod-source`, `backend`, `falcon-launcher`, `packaging` hatasız.
  - `mod:build`: "Built source files and bundled code.", `mod-source/dist/bundle.js` 654 994 B.
  - `ext:build`: "✓ built in 99ms".
  - `npm run build` (packaging) tamam.

## 14. Doğrulanamayan durumlar

- Oyun içi test yok (sandbox.moomodding.io). Shadow sonuçları offline tahmindir, oyun testi değildir:
  - Düşmanlar bizim farklı zamanlamamıza tepki vermez.
  - Tank izni eski kodun sinyali + loglardan tahmini yeni risktir. Düşman reload'u log vuruşlarından tahmin edilir; silahın vuruştan beri elde tutulduğu varsayılır.
  - Ara silahın tuzak başında hazır olduğu varsayılır.
  - Tuzak HP'si eski vuruşların modeldeki hasarıdır.
  - 2 vaka logun bittiği yerden sonrasını eski tehditlerle tahmin eder.
- Ölümlerde "Soldier ile hayatta kalırdı" sonucu, o güncellemede gerçekten Soldier giyildiği varsayımına dayanır.
- Ping/jitter, AutoHealing/AutoPlace çakışmaları, manuel hareket: özel testi yok.
- 6685 ölümü tuzak dışındaydı (tuzak 6680'de kırıldı); o güncellemede Tank'ı hangi modülün istediği loglardan belirlenemedi.

## 15. Kalan riskler

- Yeni Tank güvenliği temkinli: bir adım yürüme menzili tüm yakın dövüş silahlarına uygulanıyor. Baskı altında daha çok Soldier → bazı kaçışlar daha yavaş (logda 2 vaka, tahmini +11 tick).
- Hammer reload olurken ara silah elde tutulmaz: AutoAttacker çakışmasını önler ama nadir durumlarda teorik en erken kırmayı kaçırır.
- (Düzeltme: ilk raporda "yürüme kırıcısı Bull tick alabilir" yazıyordu; yanlış. `HatSystem` "object breaking" modunda kırıcının Soldier'ını Bull tick'ten önce döndürür, `CombatController.main` `HatSystem.main`'den önce çalışır; test eklendi.)
- Döngüsel import (DefenseSystem ↔ AutoBreaker ↔ ObjectBreaker): sadece metot içinde kullanılıyor, build ve testler geçiyor.
- make-op-mod kuralı "zamanlamaya duyarlı değişiklik varsayılanı eski olan bir ayarın arkasında" uygulanmadı. Gerekçe:
  - Hold-off'u kaldırmak senin açık isteğin.
  - Eski Tank davranışı 5 logda öldürücü.
  - Varsayılanı eski olan bir ayar bu ölümleri korurdu.
  - İstersen `AutoBreaker` için "Legacy Trap Breaker" ayarı eklenebilir.

## 16. Yeni geliştirme önerileri

1. Sandbox'ta manuel test (aşağıdaki liste), sonra yeni `.fpl` logları ile `--shadow` yerine gerçek yeni kararları (`breakerInternal`) karşılaştır.
2. Ping/jitter, AutoHealing/AutoPlace çakışması ve manuel hareket için harness vakaları.
3. "Suspect 1" (sadece Polearm + AutoAttacker kırıcıyı aç bırakıyor) için karar.
4. Tank erişimini silah hızına göre (sadece hızlı silahlar bir adım) ince ayar; logla doğrulayarak.

NEEDS MANUAL TEST (sandbox.moomodding.io, Quick Inject):
1. Düşmansız tuzak: GH + Katana ile 2 Tank + 1 Katana, ~6 tick.
2. Turret + Polearm düşman yakında, 100 HP: Tank yerine Soldier ile vuruş, ölüm yok.
3. Zorunlu Soldier baskısında beklemeden vuruş (tankHoldOff yok).
4. Tuzak kırılır kırılmaz yeni tuzak: ilk hazır tick'te vuruş.
5. GH + Daggers ile kırma.
6. Replay overlay'de `breaker:` satırı (decision/reason/tankRisk).
