# Falcon Integrated · P1 karar yönetimi
18 Aralık 2026

## Kullanım
Tek başına dağıtılan Falcon-Integrated-P1.user.js ile ZIP içindeki deployment/falcon.user.js aynı dosyadır. Betik ve deployment/extension seçeneklerinden yalnızca birini etkinleştir. Önceki sürüme dönmek için bu sürümü devre dışı bırakıp eski sürümü aç.

Bu paket önceki Falcon-Integrated sürümünün devamıdır. Downloads/mod içindeki diğer çalışma ağaçlarını değiştirmez. Eş zamanlı geliştirilen BreakPlanner dalı bu pakete dahil edilmedi. Bu belgede verilen P1 bilgileri önceki FINAL_ENGINEERING_REPORT.md dosyasındaki P1 durumunu günceller.

## Beş karar türü
TickArbiter boş, önerilmiş ve kesinleşmiş durumları ayırır. Karar kesinleşene kadar daha yüksek öncelik kazanır. Eşit öncelikte ilk değer korunur. İşlem tamamlandığında ikinci gönderim engellenir. Sıfır geçerli bir kimlik veya yön, null ise durma kararıdır. Profili sıfırlamak mevcut kararı değiştirmez.

| Karar | Uygulama |
|---|---|
| Silah | Savaş planı sonuçlanınca yalnızca kazanan gönderilir. Elde doğru silah varken gereksiz paket yoktur. Hatalı plan geri çekilir. |
| Şapka | Savaş önerileri önceliğe göre sıralanır. HatSystem sahiplik, zorunlu savunma ve son Tank kontrolünü uygulayıp gönderilecek kararı kesinleştirir. |
| Aksesuar | Ayrı karar kilidi kullanır. Ekipman bütçesi ve gecikmeli sunucu onayı korunur. |
| Hareket | OneTick, AutoPush ve AutoPlay seçimleri Safe Walk kontrolünden sonra kesinleşir. Tuş bırakma ve manuel girişler anında işlenir. |
| Saldırı | Ekipman doğrulamasından sonra tek karar verilir. Aynı adım tekrar çalışsa bile otomatik saldırı tersine çevrilmez. |

Öncelik karşılaştırması her karar türü içinde yapılır. Yemek ve yerleştirme sırasındaki geçici eşya seçimleri ile silaha dönüş, gerekli paket dizisini korur. Mevcut AttackManager puanlaması ve savunma modülleri adayları belirlemeye devam eder. Bu sürümde bütün oyun kuralları tek bir sınıfa taşınmadı.

## Hata ve yaşam döngüsü
Hazırlık hatasında yarım kalmış vuruş durdurulur. Ekipman hatasında saldırı iptal edilir, hareket ve iyileştirme adımları çalışmaya devam eder. Ölü, normal ve sentetik güncellemelerde eski kararlar temizlenir. Bağlantı kapanışında mevcut onDeath yolu kullanılır. Profil açıkken reddedilen ve kesinleşmeden sonra gelen istekler !prof raporunda sayılır.

## Doğrulama
- npm run check, npm test, npm run test:stress ve npm run bench geçti. Kaynakta 6 üretim ve 6 test dosyası değişti.
- 100.000 tuzak adımı, 80.000 çok adımlı simülasyon ve 100.000 tek adım karşılaştırması geçti.
- a5ffc69 ile 2.000 simülasyon ve 600 açı kontrolü geçti. npm run bench geçmişte bu commit'i gerektirir.
- Çevrimdışı Chrome testinde 39 yuva ve sıfır sayfa hatası görüldü. Canlı maç ve gerçek sunucu bağlantı kesintisi doğrulanmadı.
- Özellikle test edilen durumlar arasında eşit öncelik, gecikmiş istek, profil sıfırlama, hazırlık hatası, ekipman hatası, manuel tuş bırakma, yerleştirme sonrası silaha dönüş ve yeniden doğma bulunuyor.

## İşlem süresi
Aynı çevrimdışı test düzeneğinde önceki ve yeni sürüm dönüşümlü olarak 7 kez çalıştırıldı. Her turda 300 hazırlık ve 3.000 ölçüm adımı vardı. Tabloda her yüzdeliğin turlar arasındaki medyanı mikrosaniye cinsinden gösteriliyor.

| Koşul | P50 önce → sonra | P95 önce → sonra | P99 önce → sonra |
|---|---:|---:|---:|
| Tuzak, yakın düşman, spike ve AutoAttacker | 9,4 → 10,1 | 20,7 → 19,3 | 42,7 → 43,0 |
| Tuzak, düşman yok | 9,7 → 10,2 | 14,9 → 15,9 | 33,2 → 31,7 |

Ortanca süre her iki koşulda da arttı. Genel bir hız veya FPS artışı doğrulanmadı. Canlı sunucudaki gecikme bu ölçüme dahil değildir.
