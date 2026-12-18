# Falcon Integrated P4 — Combo ve saldırı seçimi

18 Aralık 2026

## Kurulum

Eski Falcon sürümünü devre dışı bırak. Falcon-Integrated-P4.user.js dosyasını kullanıcı betiği yöneticisinde aç. ZIP içindeki deployment/falcon.user.js aynı betiktir. Eklenti ve betiği birlikte çalıştırma. P3 ayrı tutuldu.

## Saldırı kararları

İlk adımda silahın elde bulunması, vuruş için hazır olması, hedefin durumu, gereken düşman tuzağı ve savunma şapkası kontrol edilir. Kullanılamayan teklif sıralamaya girmez. Böylece geçerli bir alternatif aynı tick içinde seçilebilir. Vuruş yapmayan hazırlık adımları silah dolarken başlayabilir. Ölümcül vuruşun puanı, eşitlikte düşük maliyet ve ardından modül sırası korunur.

Hedef öldüğünde veya görünmez olduğunda ikinci adım iptal edilir. Hedef kimliği, tuzak değişimi, gecikmiş tick, zorunlu savunma, silah değişimi ve yeniden dolum kontrolleri korunur. Ekipman gecikmesinde bir kez yeniden denenir. Seçim sırasında modül hata verirse yarım plan temizlenir. Geri alınamayan yan etkiler olabileceği için o seçimin ardından ikinci bir combo başlatılmaz.

## Tanılama

Oyun içinde !combo ile kaydı başlat. Tekrar !combo yazınca özet çıkar. Rejected proposals satırı başlamadan elenen teklifleri gösterir. Aynı tick içinde birden çok teklif elenebilir.

| Kayıt | Açıklama |
|---|---|
| invalidPlan | Kullanılmayan ilk adım, tanımsız sayısal puan veya geçersiz maliyet |
| targetLost | Hedef yok, ölü veya görünmez |
| weaponLost | İstenen silah envanterde yok |
| reloading | Vuruş silahı henüz dolmadı |
| trapLost | Gereken tuzak yok, kaldırılmış veya geçici bir görüntü |
| defenseHat | Savunma gereken şapkaya izin vermiyor |
| selectionFailed | Seçim sırasında modül hata verdi |

Son 200 ayrıntılı kayıt saklanır. Özet toplam deneme sayısını oturumun tamamından hesaplar. 251 denemelik testte 200 ayrıntı ve 251 deneme doğrulandı.

## Doğrulama

P3 ve P4 aynı sahte sunucu üzerinde karşılaştırıldı. 30, 110 ve 220 ms gecikmelerde, iki paket bütçesinde 30 temel combo ve 120 aksesuar hazırlığı senaryosunun çıktıları aynı kaldı. İlk 30 senaryodaki 48 isabetin hepsinde beklenen şapka kullanıldı. Monkey Tail ile isabet görülmedi. Ekipman için 12 erteleme korundu. Bu sonuçlar canlı sunucuda daha fazla hasar veya hız garantisi vermez.

P3 üzerinde yeni sınama beş geçersiz teklif türünde alternatif seçimin bozulduğunu, seçim hatasının dışarı taşmasını ve kuyruğun temizlenmemesini gösterdi. P4 bu sınamaları geçti. 22 tuzak senaryosunun sonuçları değişmedi. Sürekli kesin öldürme fırsatı sunulan yapay senaryoda 80 tick içinde tuzak kırılmadı.

Tekrar çalıştırmak için bağımlılıkları kurup Rust wasm32-unknown-unknown hedefiyle npm run wasm:build, npm run check ve npm run test:stress komutlarını kullan. Yalnızca saldırı testleri için node tests/combo-sequences.mjs ve node tests/combo-telemetry.mjs yeterlidir.
