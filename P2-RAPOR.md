# Falcon Integrated P2 — TrapBreaker

18 Aralık 2026

## Kurulum

Kullanıcı betiği yöneticisinde eski Falcon sürümünü kapatıp Falcon-Integrated-P2.user.js dosyasını aç. ZIP içindeki deployment/falcon.user.js aynı betiktir. Eklenti ile kullanıcı betiğini birlikte etkinleştirme. Geri dönmek için P2’yi kapatıp P1’i aç.

## Neler değişti?

P1 karar öncelikleri korunarak ayrı sürümdeki BreakPlanner entegre edildi. Planlayıcı en fazla 80 tick içinde eldeki silahın dolumunu, nesne canını, Tank Gear iznini ve gerekirse önce diken sonra tuzak sırasını karşılaştırır. Katana veya Daggers yalnızca süre avantajı sağlıyorsa seçilir. Son vuruş Hammer’dan önce gelecekse birincil silah elde tutulabilir. Polearm için mevcut özel koşullar korunur.

Savunma Tank kullanımını engellediğinde belirsiz bir fırsat beklenmez. Anti-pre-hit reddinde bir tick beklemek ile hemen Soldier kullanmak karşılaştırılır. Tuzak kimliği değiştiğinde önceki retler temizlenir. AutoAttacker ilk saldırısını yaptıktan sonra kaçış için ayrılmış birincil vuruşu sürekli tüketemez. Kesin öldürme istisnası korunur.

Mevcut iki tuzağa ortak nişan ve son vuruşta Monkey Tail hazırlığı korundu. Hareket yönü otomatik değiştirilmedi. Tekrar ekranındaki breakerPlan satırı planlanan silahı, tuzak kimliğini, hedef canını, Tank riskini, karar nedenini ve tahmini süreyi gösterir. Plan tek başına isabet kanıtı değildir.

## P1 ile çevrimdışı karşılaştırma

İlk karar tick 0. Daha düşük değer daha erken kırılma anlamına gelir. İki sürümde ortak 20 senaryonun 3’ü hızlandı, 16’sı aynı tick’te tamamlandı. Sürekli kesin öldürme fırsatı üreten testte her iki sürüm de 80 tick içinde tuzağı kırmadı. Bu test saldırı önceliğini ölçer.

| Senaryo | P1 | P2 |
|---|---:|---:|
| Great Hammer + Katana | 6 | 5 |
| Aynı ikili, yakın düşman ve diken | 18 | 17 |
| Aynı ikili, AutoAttacker açık | 11 | 10 |
| Aynı ikili, zorunlu Soldier | 30 | 30 |
| Great Hammer + Daggers | 6 | 6 |
| Great Hammer + Polearm | 10 | 10 |
| Yalnız Polearm, AutoAttacker açık | 32 | 32 |
| Yalnız Polearm, Break Trap First açık | 24 | 24 |

P2’ye eklenen iki risk senaryosunda 100 cana karşı 104,65 olası hasarda Tank kullanılmadı. İlk vuruş tick 0, kırılma tick 30 oldu. Yeni tuzak testinde ilk isabet dört tick sonra geldi.

## Performans ve doğrulama

Her sahnede 3.000 sürekli tuzak tick’i ölçüldü. Yakın düşman, diken ve AutoAttacker ile medyan 30,4 → 27,5 µs, p95 88,3 → 86,0 µs oldu. Düşmansız medyan 28,2 → 25,9 µs, p95 ise 67,6 → 74,6 µs oldu. Tek koşuda sistem yükü sonucu etkiler. Bu ölçüm FPS veya ağ gecikmesini göstermez.

Tekrar üretmek için bağımlılıkları npm ci ile kur. Rust wasm32-unknown-unknown hedefiyle npm run wasm:build, npm run check ve npm run test:stress çalıştır. Senaryo dökümleri için node tests/breakers.mjs --report ve süreler için node tests/breakers.mjs --bench kullan.

Canlı sunucu ve gerçek oyuncu gecikmesi denenmedi. Yerel tarayıcı testi taklit ağ kullanır. P1 belgeleri önceki sürümü anlatır.
