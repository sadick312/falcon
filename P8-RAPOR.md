# Falcon Integrated P8

18 Aralık 2026

P3 tabanlı P7 CPU ve bellek çalışmasına P4 saldırı seçimi, combo telemetrisi ve testleri eklendi. Ayrı P5 ve P6 paketleri bulunmadığından bu aşamaların yeni revizyonları doğrulanmadı. Önceki Falcon yükleyicisini kapatıp yalnızca bir sürümü çalıştırın.

## Yükseltmeler

Utility → Farming / Store Utilities → Auto Upgrade → All Age 8/9 Items değişince açık seçim ekranı hemen yenilenir. Açıkken Age 8 için Great Axe, Katana, Crossbow, Power Mill ve Age 9 için Repeater Crossbow, Musket, Poison Spikes, Spinning Spikes, Spawn Pad gösterilir. Kapalıyken mevcut ön koşullar geçerlidir. Her yaşta tek manuel seçim yapılır. Envanter sunucu paketinden güncellenir. Canlı kabul veya ret doğrulanmadı. Sunucu ön koşulu eksik bir seçimi reddederse aynı yaş için otomatik tekrar yoktur.

## Simülasyon ve testler

Sürüm sayacı aynı olan farklı nesne dizilerinin birbirinin WASM durumunu kullanması önlendi. Kimlik ve değişen alanlar tek döngüde kontrol edilir. Kısmi güncelleme işlevleri yoksa tam kopya kullanılır. Testler Cargo.lock ile Rust kaynağını derleyip gömülü baytlarla karşılaştırır. Node 24, Rust ve wasm32-unknown-unknown hedefi gerekir. npm ci ardından npm run check çalıştırın. Uzun test için node tests/sim-wired.mjs --full kullanın.

- npm run check geçti. 80.000 simulate ve 100.000 simTick karşılaştırmasında fark görülmedi. 4.000 değişken dünya turu geçti.
- Çevrimdışı Chrome testinde ayar açık, kapalı ve tekrar açık denendi. Dört ve beş seçenek, 39 slot, yalnızca 12 ve 15 numaralı seçim paketleri, sıfır sayfa hatası. Dokuz seçimin her biri ayrıca birim testinden geçti.
- node tests/sim-sync-bench.mjs ile beşer koşuda 1.024 nesnenin artımlı eşitleme p50 medyanı P7 için 6,7 µs ve P8 için 6,9 µs. Yük değişkendi. Hız artışı doğrulanmadı.

Betik SHA-256 9E74F2237079E37F0AAF8F58F4C59B6A6815DCA8450ED3A5002CFC9B06B19E74
