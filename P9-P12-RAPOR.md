# Falcon P9–P12 | 18 Aralık 2026

Kurulum için önceki Falcon betiğini veya uzantısını kapat. Tek başına deployment/falcon.user.js dosyasını kur veya deployment/extension klasörünü kullan. Betik sürüm alanı 1.0.0 kaldığı için elle güncelle. Backend ve geliştirme launcher değişiklikleri kaynak pakettedir.

Falcon-Birlesik.zip (P8) temel alındı. Aşamalar FINAL_ENGINEERING_REPORT.md içindeki başlıklara göre sürdürüldü. Claude’daki ayrı P5 ve P6 değişiklikleri doğrulanamadı. Savaş, savunma, şapka ve aksesuar kararları değişmedi.

## P9 · Görüntüleme

Cache Text Labels açıkken 512 etiket veya 4.194.304 piksel sınırında en uzun süredir kullanılmayan etiketler gerektiği kadar çıkarılır. Ölçek ve yazı tipi değişimleri önbelleği sıfırlar. Testte 512 etiketten sonra ilk etiket yeniden kullanıldı, 513. etiket eklendi ve ilk etiket tekrar çizildi. Toplam 513 tuval üretildi. Eski toplu temizleme bu sırada 514 tuval gerektirirdi.

## P10 · Backend ve launcher

Gzip yalnızca sıkıştırılmış gövde gerektiğinde başlar. Sıkıştırmasız ve 304 yanıtlarında test sayacı sıfır kaldı. Sekiz eşzamanlı gzip isteği tek işlem kullandı. Yetkilendirmeli yanıtlar private, no-store alır. Geliştirme launcher’ı yalnızca aynı anda bekleyen aynı yola ait anonim okumaları paylaşır. Hata sonrası yeniden deneme ve token ayrımı sınandı.

## P11 · FPL tuzak analizi

node tests/plog-breaker.mjs kayit.fpl --ticks --json sonuc.json

İlk karar, ilk savurma ve ilk isabet ayrı izlenir. hits yalnızca didHit olumlu savurmaları içerir. Bu bayrak vurulan hedefi kanıtlamaz. Tuzak HP’si istemci tahminidir ve yalnızca bir önceki tick ile ilişkilendirilir. Durum eksikse çıkış varsayılmaz. Son güncellemeden sonraki ölüm paketinde died.inferredTick tahmini zamanı gösterir. Sentetik kayıtlarla test edildi.

## P12 · Doğrulama

Node 24, Rust wasm32-unknown-unknown. Temiz npm ci bu ortamda çalışma alanı bağlantısı oluşturamadı. Aynı kilit dosyasına sahip önceki yerel bağımlılıklarla npm run check ve npm run test:stress geçti. Son FPL düzeltmesinden sonra node tests/release-regression.mjs tekrar geçti.

- 110.000 breaker tick’i, 80.000 simulate ve 100.000 simTick karşılaştırması, 4.000 değişken dünya turu geçti.
- Yakın düşman ve bitişik spike senaryosunda kırılma 22 tick sürdü, 2 savurma boşa gitti. Bu turda kırma davranışı değiştirilmedi.
- Çevrimdışı Chrome testinde 39 slot, Age 8/9 için 4/5 seçenek, 12 ve 15 seçimleri ve sıfır sayfa hatası görüldü.
- Kısa Chrome profilinde 40 güncelleme, p95 kare aralığı 17,1 ms, çizim 0,6 ms, tick 0,5 ms. Canlı FPS, ping veya uzun süreli bellek kazanımı doğrulanmadı.

Betik SHA-256 — f1db08d4b875d32094109b8b76ea621cbce51af6abe94dd7eeac77a19c1fbe08
