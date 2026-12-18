# Falcon Integrated | 18 Aralık 2026

## Kullanım

Hazır betik deployment/falcon.user.js dosyasıdır. Eklenti için deployment/extension klasörü kullanılabilir. Aynı anda yalnızca bir yükleyici etkin olsun. Eski sürüme dönmek için bu sürümü devre dışı bırakıp eski sürümü etkinleştir.

Kaynak ağacı feat/trapbreaker-opt dalının 2a0fc53 tabanlı yerel kopyasından oluşturuldu. Bu sürüm bağımsızdır. Orijinal klasörde aynı sırada yürütülen BreakPlanner, AutoBreaker ve ModManager değişiklikleri ayrı kaldı. Özellikle bu klasörün tamamını başka bir çalışma ağacının üzerine kopyalama. Çalışma sırasında gelen savunma ve mermi değişikliklerinin 03.04 itibarıyla alınan sürümü dahildir.

## Uygulanan değişiklikler

- P1. Aynı tick içinde ikinci saldırı çözümü engellendi. Profil sayacının sıfırlanması kapanmış kararları yeniden açmıyor. Yerleştirme için gerekli ara silah seçimleri korunuyor.
- P2. Polearm ve Dagger için ilk normal saldırıdan sonra trap vuruşu ayrılıyor. Kesin öldürme ve Break Trap First öncelikleri korunuyor. Kısa bitirişlerde hasar, hazır olma süresi ve beklenen vuruş sayısı karşılaştırılıyor. Bu sınırlı tahmin tüm olası dizileri aramıyor.
- P3. Ölümcül riskte Tank beklenmiyor. Savunma hesabından sonra ekipman gönderiminden önce tekrar kontrol var. Mevcut aksesuar seçimi ve dönüşümlü hız ayarı korundu.
- P4. Combo takibi hedef, silah, zaman, savunma ve trap kaynaklı iptalleri ayırıyor.
- P5–P6. Aynı kaldırma bildirimi sırada ikinci bir yer kaplamıyor. Gecikmiş yol sonuçları hedef ve trap kimliğine ve hedef konumuna göre doğrulanıyor.
- P7–P8. Gerçek tuzak yükü ölçülüyor. Rust yön hesaplaması JS ile aynı işlem sırasını kullanıyor. Dört eksik durum alanı geri yazılıyor. Derlenmiş ve gömülü WASM baytları testte karşılaştırılıyor.
- P9. Görünmez etiketlerin çizimi atlanıyor. Geçersiz ölçek ve boyutlar önbelleğe alınmıyor.
- P10. Backend koşullu istek ve sıkıştırma denetimi düzeltildi. Launcher boş dosya yüklemeyi reddediyor. Kimlik bilgili istekler önbelleğe alınmıyor.
- P11. FPL komutunda ilk dosyanın atlanması düzeltildi. Paket uzunluğu, zamana göre trap kimliği ve son 60 durum inceleniyor. Ölüm ve eksik kayıtlar çıkış süresine katılmıyor.
- P12. Temiz derleme, regresyon, uzun süreli testler ve çevrimdışı Chrome kontrolü çalıştırıldı.

## Kırılma sonuçları

Senaryolar çevrimdışı, başlangıç tick'i sıfır. AutoAttacker açıkken normal ilk saldırı korunuyor. Kesin öldürme simülasyonu bilinçli istisnadır.

| Senaryo | Önce | Sonra |
|---|---:|---:|
| Polearm ve AutoAttacker | 80 adımda kırılmadı | 32 |
| Aynı koşul, Break Trap First açık | 24 | 24 |
| Hammer ve Polearm, zorunlu Soldier | 32 | 30 |
| Hammer ve Katana, zorunlu Soldier | 33 | 30 |
| Hammer ve Katana, düşman yok | 6 | 6 |
| Hammer ve Dagger, düşman yok | Ölçülmedi | 6 |
| Düşman ve bitişik spike, Hammer ve Polearm | 22 | 22 |

## Doğrulama

Node 24.22.3 üzerinde npm run wasm:build, npm run check ve npm run test:stress geçti. Rust testleri 78/78. Uzun testte 100.000 tuzak adımı, 80.000 çok adımlı simülasyon ve 100.000 tek adım karşılaştırması geçti. JS geçmiş sürümle bire bir karşılaştırıldı. Ek WASM geçmiş karşılaştırmasında hız ve konum için 1e-9 mutlak tolerans kullanıldı. 2.000 simülasyon ve 600 açı sorgusu geçti. Chrome yerel testinde 39 yuva görüldü, sayfa hatası kaydedilmedi. Bağlantı izni olmadığı için HTTP testi Express üzerinde bellek içinde çalıştırıldı.

10 eski FPL dosyası toplam 1.305 güncelleme ve 40 tuzak karşılaşması içeriyordu. 35 çıkış ve 5 ölüm görüldü. Bu veriler yeni sürümün başarı oranını ölçmez. Özel oyun kayıtları pakete dahil edilmedi.

Son beş ölçümün medyanı, yakın düşman ve spike ile P50 12,9 µs, P95 35,3 µs ve P99 73,0 µs. Aynı anda derleme çalışıyordu. Genel CPU veya FPS kazancı doğrulanmadı. Canlı sunucuda hasar ve ağ davranışı, bellek sızıntısı, otomatik geri alma, bütün modüller için tek karar sistemi, yeni grafik profilleri ve kayıtların bire bir yeniden oynatılması açık kaldı.

## Tekrar çalıştırma

Node bağımlılıkları için npm ci, Rust hedefi için rustup target add wasm32-unknown-unknown, ardından npm run wasm:build, npm run check ve npm run test:stress çalıştırılabilir. npm run bench Git geçmişinde a5ffc69 ister. Geçmiş içermeyen ZIP'te node tests/spatial.mjs --bench kullanılabilir. Kayıt analizi için node tests/plog-breaker.mjs kayıt.fpl --json analiz.json çalıştırılır. ZIP bağımlılık ve derleyici önbelleklerini içermez.
