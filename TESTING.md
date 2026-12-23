# TESTING.md — Falcon Doğrulama & Sandbox Test Rehberi

## 1. Otomatik Kontroller (PowerShell)

Kök dizinde (`c:\Users\sarip\Downloads\project mod\falcon`):

```powershell
Set-Location "mod-source"; npx tsc --noEmit; Set-Location ..
npm run mod:build
npm run ext:build
node tests/verify.mjs
```

Beklenen sonuç: Tüm komutlar `0` çıkış kodu ile tamamlanmalı ve `tests/verify.mjs` tüm `PASS` kontrollerini geçmelidir.

---

## 2. Canlı Sandbox Test Kontrol Listesi (`sandbox.moomodding.io`)

1. **Yükleme & Eklenti (`falcon-launcher`)**
   - `falcon-launcher/dist` klasörünü Chrome Eklentileri'ne yükleyin.
   - Backend kapalıyken sayfayı açtığınızda `Yerel backend çalışmıyor (npm run dev:start ile başlatın).` uyarısının göründüğünü doğrulayın.
   - `npm run dev:start` ile yerel backend'i başlatın ve `sandbox.moomodding.io` sayfasını açın.
   - Modun sorunsuz yüklendiğini, ana menüde (spawn olmadan önce) konsolda `TypeError` olmadığını doğrulayın.
   - **Sadece moomodding.io (`chore/moomodding-only`):** Eklentiyi yeniden yükleyin (`npm run ext:build` sonrası Chrome'da "Yenile").
     - `sandbox.moomodding.io` ve `moomodding.io`: Falcon yükleniyor, menü açılıyor, birkaç toggle açılıp kapanıyor, sayfa yenilenince ayarlar korunuyor.
     - Sunucu listesi moomodding.io sunucularını gösteriyor ve birine bağlanılabiliyor.
     - `moomoo.io` sayfası: Falcon yüklenmiyor (menü yok, konsolda `[Falcon]` logu yok).

2. **Yerleştirme (Placer / Preplacer / Replacer / AngleFinder)**
   - **AutoPlace:** Kalabalık yapıların arasındaki dar boşluklarda spike/tuzak yerleştirildiğini kontrol edin.
   - **TrapGrader:** Hareketli rakibin önüne (`next_position` yönüne) tuzak önceliği verildiğini gözlemleyin.
   - **AutoReplacer:** Bir yapı kırıldıktan hemen sonraki 2 tick içinde yerleştirmelerin bloklanmadığını doğrulayın.
   - **Preplacer & Two-Tick:** Uzun süreli çatışmada paket bütçesinin tükenip yerleştirmelerin donmadığını doğrulayın.

3. **Savunma (AutoHealer / HatSystem / Breaker / Movement)**
   - **Full-HP Anti-Insta:** Can 100 iken 100+ hasarlı kombolarda EMP/Soldier şapkasına geçildiğini kontrol edin.
   - **Şapka Sahipliği:** Satın alınmamış bir şapka tetiklendiğinde mevcut şapkanın çıkarılmadığını (`0`'a düşmediğini) doğrulayın.
   - **Nehir İçi Savaş:** Nehirde düşman varken Soldier/EMP önceliğinin `FLIPPER_HAT` tarafından ezilmediğini kontrol edin.
   - **Ölüm / Yeniden Doğma:** Ölüm sonrası hareket yönünün takılı kalmadığını ve `AutoRespawn` açıkken düzgün doğduğunu test edin.

4. **Savaş Modülleri & Otomasyon**
   - **One-Tick:** Diamond+ Polearm ve Ruby Katana ile one-tick çizgisinin ve `TurretAPAssister` ayrımının çalıştığını kontrol edin.
   - **AutoInstakiller:** Hunting Bow (`projectile: 0`) ile insta ve `isTrapPush` menzil kontrolünü test edin.
   - **AutoGrinder:** Age 7 öncesi boşa sallamadığını ve grind açıkken silah yükseltince yeni silahla devam ettiğini kontrol edin.

5. **Ayarlar & Paket Kayıt/Oynatma**
   - Ayarları kaydedin, sayfayı yenileyip geri yükleyin; görünür toggle'ların güncellendiğini ve kayıtlı profil silerken aktif ayarların bozulmadığını doğrulayın.
   - `.fpl` dosyasını `PacketReplayer` ile açıp ileri/geri sarma ve `Space` duraklatmanın (sadece replay modunda) çalıştığını kontrol edin.

## Tank + Monkey Tail ve Fast Trap Break (2026-12-23)
1. Tank spam aç, bir binaya vur: vuruş anında Tank Gear + Monkey Tail, arada Soldier + Shadow Wings görünmeli.
2. Apple insta: çekiç vuruşu Tank + Monkey Tail, hemen ardından Bull + Shadow Wings; düşman eskisi gibi ölmeli.
3. Fast Trap Break kapalıyken bir arkadaşın seni diken yanında tuzakta tutsun (vurmadan); çıkış süresini ölç.
4. Fast Trap Break açıp tekrarla: daha erken çıkmalısın; son vuruş Tank Gear ile olmalı.
5. Aynısını arkadaşın vururken dene: ölüm artıyorsa ayarı kapat ve bildir.
