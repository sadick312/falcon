# Falcon Integrated P7 | CPU ve bellek

18 Aralık 2026 • P3 tabanlı bağımsız sürüm. P4–P6 için ayrı çalışma kopyaları birleştirilmedi. Önceki Falcon betiğini ve uzantısını kapatıp yalnızca P7 betiğini etkinleştir.

## Değişiklikler

GameObject değişen can, yön, aktiflik, hayalet ve kırılma durumlarını işaretler. Sonraki eşitlemede yalnızca değişen nesnelerin simülasyon alanları yazılır. ObjectPool ve ObjectManager bölge geçişlerinde aynı dizinin alanını tekrar kullanır ve kalan öğeleri keser. Saldırı, savunma ve aksesuar öncelikleri aynı kaldı. Alanlar artık erişimci kullandığından harici kodda GameObject nesnesinin tamamını JSON'a dönüştürenler alan isimlerini kontrol etmeli.

## Sonuçlar

1.024 nesnede hareket medyanı yaklaşık %35 düştü. 64 nesnede sürekli sınır geçişi %8 yavaşladı. 512 nesnede sınır geçişi medyanı hafif arttı. Özellikle tekil maksimumlar değişken. Canlı FPS ve uzun süreli RAM kazanımı doğrulanmadı.

Node 24.22.3 ile beşer ayrı süreç, sıra dönüşümlü, tohum 31. Sabit, hareketli ve her adımda bir yön değişen sahnelerde 5.000 ısınma ve 12.000 ölçüm yapıldı. Sınır testinde x=5759 ve 5760 arasında 2.000 ısınma ve 2.000 ölçüm yapıldı. Her satırda P3 → P7 gösterilir. Süreler mikrosaniye, ilk üç değer koşu yüzdeliklerinin medyanı, maksimum tüm koşuların en yüksek değeri. Heap farkı ölçüm aralığındaki net değişimin medyanıdır ve ölçüm kodunu da içerir.

| Nesne ve hareket | P50 | P95 | P99 | Maksimum | Heap farkı KiB |
|---|---:|---:|---:|---:|---:|
| 64 sabit | 0.4 → 0.2 | 0.7 → 0.4 | 1.0 → 0.5 | 214.5 → 221.0 | 1966 → 1992 |
| 64 hareket | 0.9 → 0.5 | 1.1 → 0.8 | 1.6 → 1.1 | 238.7 → 2308.7 | 1175 → 1088 |
| 64 yön | 0.3 → 0.2 | 0.5 → 0.3 | 0.7 → 0.4 | 88.8 → 159.1 | 762 → 786 |
| 64 sınır | 3.9 → 4.2 | 7.0 → 7.8 | 9.1 → 12.9 | 449.8 → 734.4 | 1058 → 2838 |
| 512 sabit | 2.9 → 0.7 | 4.7 → 0.9 | 6.1 → 1.1 | 259.3 → 2188.5 | 1494 → 1373 |
| 512 hareket | 4.0 → 2.4 | 6.4 → 4.1 | 10.3 → 5.5 | 450.1 → 3395.0 | 1611 → 466 |
| 512 yön | 2.7 → 0.8 | 3.8 → 1.2 | 5.1 → 1.6 | 249.5 → 2231.8 | 1909 → 1304 |
| 512 sınır | 30.4 → 31.0 | 54.2 → 50.2 | 100.4 → 75.8 | 704.8 → 2947.7 | 3110 → 838 |
| 1024 sabit | 5.2 → 1.2 | 8.5 → 2.0 | 14.2 → 3.4 | 1702.8 → 440.6 | 1258 → 1739 |
| 1024 hareket | 7.4 → 4.8 | 12.5 → 9.1 | 21.5 → 15.2 | 2335.9 → 369.3 | 1398 → 1650 |
| 1024 yön | 5.0 → 1.2 | 7.8 → 1.6 | 12.4 → 2.2 | 395.8 → 99.4 | 1497 → 657 |
| 1024 sınır | 61.4 → 59.9 | 108.0 → 101.8 | 228.0 → 155.9 | 1419.3 → 705.5 | 2212 → 1021 |

V8 günlüklerinde süreç başına küçük çöp toplama medyanı 59 → 23. GC satırlarındaki allocated toplamının medyanı yaklaşık 264 → 117 MB. Bu değerler test altyapısını ve sık sınır geçişlerini içerir. Son GC sonrasını kapsamaz. Kalıcı bellek tüketimi bazı sahnelerde artabilir.

## Doğrulama

npm run check, npm run test:stress (110.000 tuzak tick'i), bağımsız alan güncellemeleri, nesne kimliği, SID değişimi, dünya sıfırlama ve Chrome yerel testi geçti. Rust değişmedi, P3 WASM çıktısı kullanıldı. Temiz kurulumda npm ci ve npm run wasm:build sonrasında kontrolleri çalıştır. Profil için her iki sürümde P7 tests/spatial.mjs dosyasını kullan ve aşağıdaki komutu beş kez çalıştır.

    node --expose-gc --trace-gc-nvp tests/spatial.mjs --pool-profile

Yerel Chrome testinde 40 güncelleme, kare aralığı P95 17,2 ms, tick P95 0,6 ms, örneklenen en yüksek heap 12 MiB. Canlı sunucu testi yapılmadı.
