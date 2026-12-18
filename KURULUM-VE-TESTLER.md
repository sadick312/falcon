# Falcon P12 + Opus | 18 Aralık 2026

Bu paket önceki P12’nin üzerine falcon-placement ve falcon-combo çalışma kopyalarından birleştirildi. Önceki raporlar tarihsel kayıttır. Dosyalar karşılaştırılırken ortak Git sürümü 2a0fc53 kullanıldı. Yerel çalışma kopyalarında değişiklik yapılmadı.

## Kurulum

Eski betiği ve uzantıyı kapat. deployment/falcon.user.js dosyasını elle güncelle veya deployment/extension klasörünü tek başına kullan. Betik sürüm alanı 1.0.0 kaldı.

## Entegrasyon

- P5 kapsamında yerleştirme açıları için yakındaki nesnelerin listesi toplu hesaplanıyor. Track Placement Results varsayılan olarak kapalı. Açınca henüz onaylanmamış konumlara tekrar yerleştirme önlenir. !place komutu gönderilen, onaylanan ve zaman aşımına uğrayan yerleştirmeleri gösterir. Sonradan gelen onaylar sayacı düzeltebilir.
- P6 kapsamında AutoPusher hedef ve yön kararlılığı, yolun tekrar kullanımı, takılma sonrası yeni rota, spike ve kaktüslerden kaçınma eklendi. AttackManager itilen hedefi izler. Önceki sürümün gecikmiş rota, nesne kimliği ve çift kaldırma kontrolleri korunur.
- P12’nin güncel TrapBreaker, savunma ve saldırı öncelikleri korundu. Eski ortak oturumun bu modüllerdeki önceki sürümleriyle üzerine yazılmadı. Opus’un çevrimdışı tahmin analizi P11 kayıt doğrulamasıyla birleştirildi. Kullanım için node tests/plog-breaker.mjs kayit.fpl --shadow --hits çalıştır. Sonuçlar tahmindir.
- P7–P12 nesne havuzu, WASM, Age 8/9, etiket önbelleği, backend ve launcher değişiklikleri pakette yer alıyor.

## Doğrulama

npm run check ve npm run test:stress geçti. Ardından güncel kayıt analizi için node tests/release-regression.mjs geçti. Node 24, aynı kilit dosyasına sahip yerel bağımlılıklar ve Rust wasm32-unknown-unknown kullanıldı.

300 tick gecikmeli onay testinde seçenek kapalıyken 205 gönderim, 78 kabul, 127 ret görüldü. Açıkken 78 gönderim, 78 kabul, 0 ret görüldü. Beş yoğun yerleştirme sahnesi, hareket, 110.000 breaker tick’i, 180.000 simülasyon karşılaştırması ve 4.000 değişken dünya turu geçti. Çevrimdışı Chrome testinde 39 slot ve sıfır sayfa hatası görüldü. Canlı sunucu performansı ölçülmedi.

Betik SHA-256 — 5a49dcda25294ab308d82ad90e50991cbab4ed9f34cc00d6211376bc4663ba80

## P12 üzerine eklenen veya güncellenen dosyalar

- deployment/bundle.js
- deployment/extension/falcon.inject.js
- deployment/falcon.inject.js
- deployment/falcon.user.js
- mod-source/src/core/logic/ObjectManager.ts
- mod-source/src/core/menu/menuContent.ts
- mod-source/src/core/mod/combat/core/AttackManager.ts
- mod-source/src/core/mod/combat/core/AutoPusher.ts
- mod-source/src/core/mod/combat/core/PlacementSystem.ts
- mod-source/src/core/mod/combat/placing/AngleGrader.ts
- mod-source/src/core/mod/combat/placing/grader-modules/Grader.ts
- mod-source/src/core/mod/combat/placing/grader-modules/SpikeGrader.ts
- mod-source/src/core/mod/combat/placing/modules/AutoPlacer.ts
- mod-source/src/core/mod/combat/placing/modules/AutoReplacer.ts
- mod-source/src/core/mod/defense/utils/hurtsMe.ts
- mod-source/src/core/utils/PacketManager.ts
- mod-source/src/services/pathfinding/Pathfinder.ts
- package.json
- tests/autopush-movement.mjs
- tests/autopush-wasm.mjs
- tests/multi-trap-ring-push.mjs
- tests/placement-bench.mjs
- tests/placement-engine.mjs
- tests/plog-breaker.mjs
- tests/release-regression.mjs
- tests/sim-wired.mjs
- tests/upgrades.mjs
