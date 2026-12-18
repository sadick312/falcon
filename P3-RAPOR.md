# Falcon Integrated P3 — Savunma ve tarayıcı ölçümü

18 Aralık 2026

Önceki Falcon betiğini kapatıp Falcon-Integrated-P3.user.js dosyasını aç. ZIP içindeki deployment/falcon.user.js aynıdır. Eklentiyle kullanıcı betiğini aynı anda etkinleştirme. P2 ayrı tutuldu.

## Savunma

- Toplam risk cana eşit veya daha büyükse otomatik Tank Gear engellenir. Negatif ek risk toplam hasarı azaltamaz. Geçersiz can ve geçersiz toplam risk için Tank seçilmez.
- Savunma kararı değişirse ekipman gönderimi öncesi tekrar kontrol yapılır. Zorunlu Soldier ve EMP korunur. Hat Switching kapalıysa riskli Tank isteği iptal edilir, oyuncunun mevcut şapkası değişmez. Üzerinde zaten Tank varsa bu ayar onu otomatik çıkarmaz.
- Tekrar kaydında forcedHat ile tankRisk ayrılır. Geç veto durumunda lateTankVeto gösterilir ve eski süre tahmini kaldırılır. Aksesuar öncelikleri ve vuruş kuralları korundu.
- İki hatanın düzeltme öncesinde testte oluştuğu doğrulandı. Beş modda 25 ekipman durumu, hasar sınırları, npm run check, npm run test:stress (110.000 tuzak tick’i) ve yerel Chrome açılış testi geçti.
- Ortak 22 tuzak senaryosunun sonuçları P2 ile aynı. 21 senaryoda tuzak kırıldı. Her tick kesin öldürme fırsatı veren yapay senaryoda saldırı önceliği nedeniyle 80 tick içinde kırılmadı.

## Tarayıcı ölçümleri

Yerel Chrome, 1366 × 768, tek oyunculu sahne ve koşu başına 40 konum güncellemesi kullanıldı. Tablo her sürüm için üç koşunun medyanını gösterir. p95, örneklerin yüzde 95’inin aşmadığı süredir. Ölçüm araçları açıkken alınan bu kısa test canlı savaş FPS’ini veya uzun vadeli bellek kullanımını göstermez.

Oyun içinde !prof ile ölçümü başlatıp aynı komutla raporu alabilirsin. P3, zemin, nesne ve bilgi katmanlarını ayrı gösterir. Son bellek örneği tepe değerine dahildir. Otomatik testi tekrarlamak için derlenmiş projede Playwright ve Chrome ile node tests/browser-profile.mjs çalıştır. PLAYWRIGHT_MODULE değişkeni isteğe bağlı olarak kurulu Playwright modülünü seçer. HTTP ve oyun soketi yerel olarak taklit edilir.

| Ölçüm | P2 | P3 |
|---|---:|---:|
| Kare aralığı p95 (ms) | 17.000 | 16.900 |
| Çizim p95 (ms) | 0.500 | 0.400 |
| Ortalama çizim (ms) | 0.307 | 0.257 |
| Tick p95 (ms) | 0.500 | 0.400 |
| Savunma başlangıcı ortalaması (ms) | 0.017 | 0.023 |
| Ekipman seçimi ortalaması (ms) | 0.010 | 0.008 |
| Örneklenen en yüksek JS belleği (MiB) | 12.100 | 12.100 |

P3 çizim aşamalarının ortalama süreleri aşağıda gösterilmiştir.

- Zemin ve su 0.05 ms
- Oyuncular, nesneler ve mermiler 0.047 ms
- Bilgi katmanları ve mini harita 0.109 ms

## Ham ölçümler

### P2 / 1

    profile 4.3 s (avg / max ms, calls, p50 / p95 / p99 ms over last 1024)
    frame interval: 16.664 / 17.20, 258, 16.700 / 16.900 / 17.200
    render frame: 0.261 / 0.90, 259, 0.300 / 0.400 / 0.700
    tick total: 0.217 / 0.50, 40, 0.200 / 0.500 / 0.500
    DefenseSystem.start: 0.017 / 0.10, 40, 0.000 / 0.100 / 0.100
    HatSystem.main: 0.013 / 0.10, 40, 0.000 / 0.100 / 0.100
    heap MB start / end / peak: 10.4 / 10.4 / 12.1, growth 0.0, GC drops seen 1

### P2 / 2

    profile 4.3 s (avg / max ms, calls, p50 / p95 / p99 ms over last 1024)
    frame interval: 16.664 / 17.80, 258, 16.700 / 17.000 / 17.400
    render frame: 0.332 / 0.80, 259, 0.300 / 0.500 / 0.700
    tick total: 0.262 / 0.70, 40, 0.200 / 0.600 / 0.700
    DefenseSystem.start: 0.025 / 0.20, 40, 0.000 / 0.100 / 0.200
    HatSystem.main: 0.008 / 0.10, 40, 0.000 / 0.100 / 0.100
    heap MB start / end / peak: 10.5 / 10.2 / 11.9, growth -0.3, GC drops seen 1

### P2 / 3

    profile 4.4 s (avg / max ms, calls, p50 / p95 / p99 ms over last 1024)
    frame interval: 16.661 / 19.10, 262, 16.700 / 17.100 / 17.900
    render frame: 0.307 / 1.40, 263, 0.300 / 0.500 / 1.100
    tick total: 0.230 / 0.80, 40, 0.200 / 0.500 / 0.800
    DefenseSystem.start: 0.013 / 0.30, 40, 0.000 / 0.100 / 0.300
    HatSystem.main: 0.010 / 0.10, 40, 0.000 / 0.100 / 0.100
    heap MB start / end / peak: 10.5 / 10.1 / 12.1, growth -0.3, GC drops seen 1

### P3 / 1

    profile 4.3 s (avg / max ms, calls, p50 / p95 / p99 ms over last 1024)
    frame interval: 16.664 / 17.70, 258, 16.700 / 16.900 / 17.000
    render frame: 0.238 / 0.60, 259, 0.200 / 0.400 / 0.500
    render overlays: 0.107 / 0.40, 259, 0.100 / 0.200 / 0.300
    render terrain: 0.044 / 0.20, 259, 0.000 / 0.100 / 0.200
    render entities: 0.041 / 0.20, 259, 0.000 / 0.100 / 0.200
    tick total: 0.197 / 0.40, 40, 0.200 / 0.400 / 0.400
    DefenseSystem.start: 0.023 / 0.10, 40, 0.000 / 0.100 / 0.100
    HatSystem.main: 0.007 / 0.10, 40, 0.000 / 0.100 / 0.100
    heap MB start / end / peak: 10.4 / 10.5 / 12.1, growth 0.1, GC drops seen 1

### P3 / 2

    profile 4.3 s (avg / max ms, calls, p50 / p95 / p99 ms over last 1024)
    frame interval: 16.664 / 23.90, 259, 16.700 / 16.900 / 17.700
    render frame: 0.257 / 0.70, 260, 0.300 / 0.400 / 0.500
    render overlays: 0.109 / 0.30, 260, 0.100 / 0.200 / 0.300
    render terrain: 0.050 / 0.20, 260, 0.000 / 0.100 / 0.200
    render entities: 0.049 / 0.20, 260, 0.000 / 0.100 / 0.200
    tick total: 0.247 / 0.80, 40, 0.200 / 0.600 / 0.800
    DefenseSystem.start: 0.028 / 0.10, 40, 0.000 / 0.100 / 0.100
    HatSystem.main: 0.008 / 0.10, 40, 0.000 / 0.100 / 0.100
    heap MB start / end / peak: 10.5 / 10.5 / 12.0, growth 0.0, GC drops seen 1

### P3 / 3

    profile 4.4 s (avg / max ms, calls, p50 / p95 / p99 ms over last 1024)
    frame interval: 16.664 / 18.20, 261, 16.700 / 17.000 / 17.500
    render frame: 0.301 / 1.60, 262, 0.300 / 0.600 / 1.300
    render overlays: 0.145 / 1.40, 262, 0.100 / 0.300 / 1.000
    render terrain: 0.052 / 0.50, 262, 0.000 / 0.100 / 0.200
    render entities: 0.047 / 0.50, 262, 0.000 / 0.100 / 0.300
    tick total: 0.223 / 0.60, 40, 0.200 / 0.400 / 0.600
    DefenseSystem.start: 0.015 / 0.10, 40, 0.000 / 0.100 / 0.100
    HatSystem.main: 0.010 / 0.10, 40, 0.000 / 0.100 / 0.100
    heap MB start / end / peak: 10.4 / 10.1 / 12.1, growth -0.3, GC drops seen 1

