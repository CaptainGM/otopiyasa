@echo off
title OtoPiyasa - Veri Cekme
cd /d "%~dp0"

where node >nul 2>nul
if errorlevel 1 (
    echo [HATA] Node.js bulunamadi. Once Node.js kurulu oldugundan emin ol.
    pause
    exit /b 1
)

echo ====================================================================
echo               OTOPIYASA - GELISMIS VERI CEKME MERKEZI
echo ====================================================================
echo  [★] EN HIZLI SERI CEKIM (50.000 Canli Ilan Hedefi: once marka, sonra model model)
echo   ------------------------------------------------------------------
echo    T  - TURBO SERI CEKIM   (Sayfa basina 20 arac direkt iceri; marka turu + model turu)
echo    2  - TURBO Arabam Cekim (Tum vasita kategorileri + 40 marka)
echo    Z  - ZAMANLI TEKRAR     (Az ilanli modelleri tur tur ceker: tur basina N ilan, sonra M dk mola, durdurana kadar)
echo    K  - KATEGORI CEKIMI    (Motosiklet, Ticari, SUV/Pickup, Minivan, Karavan: secilen kategorinin tamami)
echo.
echo  [A] COKLU KAYNAK TARAMALARI (6 Kurumsal Platform + Arabam)
echo   ------------------------------------------------------------------
echo    1  - Hizli Cekim        (7 Kaynak, toplam ~175 taze ilan, ~3 dk)
echo    12 - TAM 7 KAYNAK CEKIM (6 kurumsal kaynak + Arabam, en genis havuz)
echo.
echo  [B] FIYAT TAHMIN ^& AI MODELINI GUCLENDIRME (Model Dogrulugu Icin)
echo   ------------------------------------------------------------------
echo    6  - Nadir MODEL        (kademeli: once her modeli 5 ilana, sonra 10, 15, 20... cikarir; kaynakta olup bizde hic olmayan modeller dahil)
echo    7  - Nadir MODEL genis  (ayni kademeli mantik, tur basina 500 modele kadar)
echo    23 - Populer aileler    (100+ ilanli modellerde 2020 ve sonrasi ilanlari hedefe kadar tamamlar; yil liste sayfasindan suzulur)
echo    22 - Marka/Model katalogu (kaynagin kendi model listesini okur; ayri model listesi ve eksik modeller buradan gelir, ~25 dk)
echo    20 - AZ EMSALLI SEGMENT (marka/model/yil, 12'den az ilanli olanlari 12'ye tamamlar; en azlilar once)
echo    24 - YENI NESIL TAM (2020 ve sonrasi, tum aileler; aile basina 1000'e kadar)
echo    4  - Nadir MARKA        (^<40 ilanli markalari Arabam'da tarar: Alfa, Jeep vb.)
echo    5  - En Az Markalar     (^<15 ilanli nadir markalari Arabam'da 20 sayfa tarar)
echo.
echo  [C] TEKIL KURUMSAL KAYNAKLAR (6 Kurumsal Envanter; sayilar 6 Ara 2026 yayindaki ilan)
echo   ------------------------------------------------------------------
echo    18 - Yalnizca DOD       (Dogus Otomotiv ekspertizli ~1.700 ilan)
echo    17 - Yalnizca Otokoc    (Koc Grubu 2. el agi ~1.200 ilan)
echo    3  - Yalnizca Otomerkezi(Tam kurumsal envanter ~230 ilan)
echo    16 - Yalnizca Carvak    (Uluslararasi ekspertizli envanter ~110 ilan)
echo    15 - Yalnizca Otoplus   (Sahibinden garantili envanter ~70 ilan)
echo    13 - Yalnizca VavaCars  (Tam ekspertizli envanter ~20 ilan)
echo    (Ikinciyeni kapali: site bos veri donduruyor ve erisimi reddediyor)
echo.
echo  [D] VERITABANI BAKIM ^& SENKRONIZASYON (Mevcut Ilanlari Guncelleme)
echo   ------------------------------------------------------------------
echo    11 - Arabam Dogrula     (Tum Arabam ilanlari: fiyat, km, aciklama esitle, satilani arsivle;
echo                             ZAMANLI: tur tur + mola, engel gelirse kendiliginden dinlenip devam eder)
echo    8  - Fiyat Taramasi     (En uzun suredir dogrulanmayan 800 Arabam ilani)
echo    9  - Adres Tamamlama    (Ilcesi eksik ilanlarin adresini doldur - Harita)
echo    21 - Son 3 Gun Ilanlari (sitemap'ten yalnizca son 3 gunun ilanlari, en yeniden baslar; site taze kalir)
echo    N  - Arabam Yeni Ilanlar (sitemap'ten en yeni ilanlari bul ve tam detayla ekle)
echo    S  - Arabam Sitemap     (tum sitemap dosyalari, ~1,1 milyon adres, ~2 dk; dogrulama onceligi icin)
echo    E  - Kurumsal Envanter  (Otokoc, DOD, VavaCars... tum envanteri senkronla)
echo.
echo    G  - GALERI ^& ACIKLAMA  (Arabam + kurumsal kaynaklar: tum fotograf, aciklama, tramer/boya)
echo    D  - EKSIK DETAY TARAMASI (DB'yi tara: kac ilanda ne eksik, raporla ve tamamla)
echo    P  - PARALEL MOD        (Iki modu ayni anda calistir, ornegin 11 + 12)
echo ====================================================================
echo.
set /p secim="Secimin (T, Z, K, G, D, N, S, E, 1-24 veya P, varsayilan T): "
if "%secim%"=="" set secim=T
if "%secim%"=="19" (
    echo.
    echo Ikinciyeni kapatildi: site bos veri donduruyor ve erisimi reddediyor. Baska bir secim yap.
    pause
    exit /b 0
)

if /i "%secim%"=="T" goto :turbo
if "%secim%"=="2" goto :turbo
if /i "%secim%"=="K" goto :kategori
if /i "%secim%"=="G" goto :galeri
if /i "%secim%"=="D" goto :eksikdetay
if "%secim%"=="11" goto :mod11
if "%secim%"=="8" goto :mod8
rem 10 ve 14 eski "tam yenileme / stealth" modlariydi; artik ayni isi 11 yapiyor.
if "%secim%"=="10" goto :mod11
if "%secim%"=="14" goto :mod11
if /i "%secim%"=="S" goto :sitemap
if /i "%secim%"=="N" goto :yeniilan
if "%secim%"=="21" goto :songun
if "%secim%"=="22" goto :katalog
if "%secim%"=="24" goto :mod24
if "%secim%"=="20" goto :mod20
if "%secim%"=="6" goto :mod6
if "%secim%"=="7" goto :mod6
if /i "%secim%"=="E" goto :envanter

rem Sunucu artik scrape.mjs tarafindan ayri pencere acilmadan, bu terminalin arka planinda baslatilir ve kapatilir.
rem Yalnizca paralel modda (iki tarama ayni sunucuyu paylasir) sunucu ayri pencerede acilir.
if /i not "%secim%"=="P" goto :sunucusuz

echo.
echo Sunucu kontrol ediliyor...
powershell -NoProfile -Command "try { Invoke-WebRequest -Uri 'http://localhost:3000' -TimeoutSec 5 -UseBasicParsing | Out-Null; exit 0 } catch { exit 1 }"
if errorlevel 1 (
    echo Sunucu kapali. start.bat ile ayri pencerede baslatiliyor...
    start "OtoPiyasa Sunucu" cmd /k "%~dp0start.bat"
    echo Sunucunun hazir olmasi bekleniyor ^(bu birkac dakika surebilir^)...
    powershell -NoProfile -Command "$ok=$false; for($i=0; $i -lt 120; $i++){ try{ Invoke-WebRequest -Uri 'http://localhost:3000' -TimeoutSec 3 -UseBasicParsing | Out-Null; $ok=$true; break } catch { Start-Sleep -Seconds 2 } }; if($ok){ Write-Host 'Sunucu hazir.' } else { exit 1 }"
    if errorlevel 1 (
        echo.
        echo [HATA] Sunucu 4 dakikada hazir olmadi.
        echo Acilan "OtoPiyasa Sunucu" penceresini kontrol et; hazir olunca
        echo bu scrape.bat'i tekrar calistir ^(sunucu acikken hemen taramaya gecer^).
        pause
        exit /b 1
    )
) else (
    echo Sunucu zaten calisiyor.
)

:sunucusuz
if /i "%secim%"=="P" goto :paralel
if /i "%secim%"=="Z" goto :zamanli

echo.
node scripts\scrape.mjs %secim%

echo.
echo Not: veri cekme bitti. Tarama icin acilan sunucu da kapatildi.
pause
goto :eof

:zamanli
echo.
echo ====================================================================
echo   ZAMANLI TEKRAR: kisa turlar + mola (Cloudflare uzun taramada takiliyor)
echo   Secilen tarama her turda en fazla N ilan ceker, M dakika mola verir,
echo   sen durdurana kadar ya da istedigin tur sayisi bitene kadar tekrarlar.
echo   Arabam bekcisi bu sure boyunca (molalar dahil) KENDILIGINDEN BEKLER;
echo   durdurunca ya da pencereyi kapatinca bekci kendiliginden devam eder.
echo   Durdurmak icin: Ctrl+C ya da pencereyi kapat.
echo ====================================================================
echo.
echo   Hangi tarama?
echo     6  - Nadir MODEL         (en az ilanli model aileleri)
echo     7  - Nadir MODEL genis   (en az ilanli, daha cok model ailesi)
echo    20  - Az emsalli segment (12'den az ilanli marka/model/yil; en azlilar once, 12'ye tamamlar)
echo    24  - Yeni nesil TAM    (2020 ve sonrasi, tum aileler; aile basina 1000'e kadar)
echo    21  - Son 3 gun ilanlari (en yeni ilanlar)
echo     2  - Genis Arabam taramasi (tum markalar)
echo    11  - Arabam Dogrula (eski ilanlarin fiyat/km/aciklama kontrolu; 6 sn aralik, tur 600 ilan, mola 15 dk onerilir)
set /p zmod="Tarama numarasi (varsayilan 6): "
if "%zmod%"=="" set zmod=6
set /p zilan="Tur basina kac ilan? (varsayilan 1200): "
if "%zilan%"=="" set zilan=1200
set /p zmola="Turlar arasi kac dakika mola? (varsayilan 20): "
if "%zmola%"=="" set zmola=20
set /p ztur="Kac tur? (0 = ben durdurana kadar, varsayilan 0): "
if "%ztur%"=="" set ztur=0
echo.
if "%zmod%"=="11" goto :zamanli11
if "%zmod%"=="21" goto :zamanli21
if "%zmod%"=="24" goto :zamanli24
if "%zmod%"=="20" goto :zamanli20
if "%zmod%"=="6" goto :zamanli6
if "%zmod%"=="7" goto :zamanli6
node scripts\scrape.mjs %zmod% --tur-ilan %zilan% --mola %zmola% --tur %ztur%
echo.
pause
goto :eof

:zamanli20
echo.
set /p z20yil="Sadece belirli bir yil ve sonrasi mi? (Orn: 2020, Enter = Tum Yillar): "
set z20yilarg=
if not "%z20yil%"=="" set z20yilarg=--minYear %z20yil%
echo.
npx tsx scripts\scrape-emsal.ts --tur-ilan %zilan% --mola %zmola% --tur %ztur% %z20yilarg%
echo.
pause
goto :eof

:zamanli6
echo.
npx tsx scripts\scrape-emsal.ts --nadir --tur-ilan %zilan% --mola %zmola% --tur %ztur%
echo.
pause
goto :eof

:zamanli11
npx tsx scripts\sync-arabam.ts 11 --tur-ilan %zilan% --mola %zmola% --tur %ztur%
echo.
pause
goto :eof

:paralel
echo.
echo === PARALEL MOD ===
echo Iki modu ayni anda, ayri pencerelerde calistirir.
echo Ornek: 11 ve 12 yazarak dogrulama + yeni ilan toplamayı birlikte baslatabilirsin.
echo.
set /p mod1="Birinci mod numarasi (ornegin 11): "
set /p mod2="Ikinci mod numarasi  (ornegin 12): "
echo.
echo Baslatiliyor: Mod %mod1% ve Mod %mod2% ayri pencerelerde...
start "OtoPiyasa Mod %mod1%" cmd /k "cd /d "%~dp0" && node scripts\scrape.mjs %mod1% && pause"
start "OtoPiyasa Mod %mod2%" cmd /k "cd /d "%~dp0" && node scripts\scrape.mjs %mod2% && pause"
echo.
echo Her iki tarama ayri pencerelerde baslatildi.
echo Pencerelerini kapatarak istedigin zaman durdurabilirsin.
pause
goto :eof

:turbo
echo.
echo ====================================================================
echo   TURBO SERI VERI CEKIM MODU (Dakikada ~1.000 Ilan)
echo   Hedeflenen taze ilan sayisina ulasana kadar tum kategorileri,
echo   40 farkli markayi ve siralama filtrelerini kesintisiz tarar.
echo ====================================================================
echo.
set /p hedef="Hedef yeni ilan adedi (Varsayilan 50000, direk baslatmak icin Enter): "
if "%hedef%"=="" set hedef=50000
echo   Not: Arabam bekcisi tarama bitene kadar bekler, sonra kendiliginden devam eder.
set /p tdetay="Yeni ilanlarin kendi sayfasi da acilsin mi? E = galeri ve kasa tipi gelir ama cok yavas, H = hizli, galeriyi bekci tamamlar (E/H, varsayilan H): "
set tflag=--detaysiz
if /i "%tdetay%"=="E" set tflag=
echo.
echo [BASLATILIYOR] %hedef% taze ilan icin Turbo Motor devreye giriyor...
echo.
npx tsx scripts\turbo-arabam.ts %hedef% "" %tflag%
echo.
pause
goto :eof

:kategori
echo.
echo ====================================================================
echo   KATEGORI CEKIMI (az ilanli kategorilerin tamami)
echo   1 - Motosiklet
echo   2 - Ticari Araclar (kamyon, kamyonet, minibus, otobus)
echo   3 - Arazi, SUV ve Pickup
echo   4 - Minivan ve Panelvan
echo   5 - Karavan
echo   6 - Hepsi (otomobil haric)
echo   Not: Arabam bekcisi bu tarama sirasinda KENDILIGINDEN BEKLER; tarama bitince
echo   (ya da pencereyi kapatinca) kendiliginden devam eder. Elle bir sey yapma.
echo ====================================================================
echo.
set /p kat="Kategori (1-6, varsayilan 6): "
if "%kat%"=="" set kat=6
set katlist=motosiklet,ticari-araclar,arazi-suv-pick-up,minivan-panelvan,karavan
if "%kat%"=="1" set katlist=motosiklet
if "%kat%"=="2" set katlist=ticari-araclar
if "%kat%"=="3" set katlist=arazi-suv-pick-up
if "%kat%"=="4" set katlist=minivan-panelvan
if "%kat%"=="5" set katlist=karavan
set /p khedef="Hedef yeni ilan adedi (varsayilan 5000): "
if "%khedef%"=="" set khedef=5000
set /p kdetay="Yeni ilanlarin kendi sayfasi da acilsin mi? Galeri ve kasa tipi gelir ama yavaslar (E/H, varsayilan E): "
set kflag=
if /i "%kdetay%"=="H" set kflag=--detaysiz
echo.
npx tsx scripts\turbo-arabam.ts %khedef% %katlist% %kflag%
echo.
pause
goto :eof

:galeri
echo.
echo ====================================================================
echo   TAM DETAY, GALERI ^& HASAR TAMAMLAMA MOTORU
echo   1 - Arabam.com (Tum fotograflar, saticinin aciklamasi, hasar matrisi)
echo   2 - Kurumsal Kaynaklar (Otokoc, Otoplus, DOD, Carvak, Otomerkezi)
echo   3 - Hepsi (Once Arabam, sonra Kurumsal)
echo ====================================================================
echo.
set gsecim=1
set /p gsecim="Hangi kaynagin detaylari tamamlansin? (1 = Arabam, 2 = Kurumsal, 3 = Hepsi, varsayilan 1): "
if "%gsecim%"=="" set gsecim=1
set /p glimit="Kac aracin detaylari tamamlansin? (Varsayilan 35000 - Tum DB, Enter'a bas): "
if "%glimit%"=="" set glimit=35000
echo.

if "%gsecim%"=="1" (
    echo [Arabam.com] Eksik fotograflar, aciklama ve hasar tamamlaniyor...
    echo.
    call npx tsx scripts\enrich-arabam.ts %glimit%
    goto :galerison
)

if "%gsecim%"=="2" (
    echo [Kurumsal Kaynaklar] Otokoc, DOD, VavaCars, Otoplus tamamlaniyor...
    echo.
    call npx tsx scripts\enrich-details.ts %glimit%
    goto :galerison
)

echo [1/2] Arabam.com tamamlaniyor...
echo.
call npx tsx scripts\enrich-arabam.ts %glimit%
echo.
echo [2/2] Kurumsal kaynaklar tamamlaniyor...
echo.
call npx tsx scripts\enrich-details.ts %glimit%

:galerison
echo.
pause
goto :eof

:eksikdetay
echo.
echo ====================================================================
echo   EKSIK DETAY TARAMASI
echo   1) Tum aktif ilanlar taranir: fotograf, aciklama, km, fiyat, konum,
echo      hasar/boya, motor ve beygir bilgisi kac ilanda eksik raporlanir.
echo   2) Ilan detayi okunabilen kaynaklarda (Arabam ve kurumsal kaynaklar) eksikler
echo      tamamlanir; satilmis ilanlar arsive tasinir. Ctrl+C ile guvenle durur.
echo ====================================================================
echo.
set dlimit=
set /p dlimit="Kac ilan tamamlansin? (Enter = hepsi, R = yalnizca rapor): "
if /i "%dlimit%"=="R" (
    npx tsx scripts\complete-details.ts --rapor
) else (
    npx tsx scripts\complete-details.ts %dlimit%
)
echo.
pause
goto :eof

:mod11
echo.
echo ====================================================================
echo   ARABAM TUM ILANLARI DOGRULA VE SENKRONIZE ET
echo   - Olu/satilan ilanlar tespit edilir ve arsive kaldirilir.
echo   - Fiyat degisiklikleri kaynakla esitlenir.
echo   - Harici sunucu / ayri CMD penceresi ACILMAZ, tum islem burada calisir.
echo   - YAVAS: her ilanda fiyat, km, aciklama, hasar bilgisi karsilastirilir; istekler arasi ~6 sn beklenir.
echo   - ZAMANLI: her turda belirledigin kadar ilan dogrulanir, sonra mola verilir.
echo   - Arabam engel verirse (429) parti birakilir, 10-20-40-60 dk kendiliginden dinlenilir ve devam edilir.
echo   - Istedigin an Ctrl+C ile durdurabilirsin (ilerleme kaydedilir).
echo ====================================================================
echo.
set m11aralik=
set m11ilan=
set m11mola=
set /p m11aralik="Ilan basina kac saniye beklensin? (varsayilan 6): "
if "%m11aralik%"=="" set m11aralik=6
set /p m11ilan="Tur basina kac ilan? (varsayilan 600): "
if "%m11ilan%"=="" set m11ilan=600
set /p m11mola="Turlar arasi kac dakika mola? (varsayilan 15): "
if "%m11mola%"=="" set m11mola=15
echo.
npx tsx scripts\sync-arabam.ts 11 --aralik %m11aralik% --tur-ilan %m11ilan% --mola %m11mola%
echo.
pause
goto :eof

:mod8
echo.
echo ====================================================================
echo   ARABAM EN BAYAT 800 ILAN FIYAT TARAMASI
echo   - En uzun suredir guncellenmemis 800 ilan kontrol edilir.
echo   - Harici sunucu / ayri CMD penceresi ACILMAZ, tum islem burada calisir.
echo ====================================================================
echo.
npx tsx scripts\sync-arabam.ts 8
echo.
pause
goto :eof


:yeniilan
echo.
echo ====================================================================
echo   ARABAM YENI ILANLAR (SITEMAP)
echo   - Arabam'in sitemap'inden bizde olmayan EN YENI ilanlar bulunur.
echo   - Her ilanin detay sayfasi gercek tarayiciyla acilir: tum fotograflar,
echo     aciklama, hasar/boya bilgisi. (robots.txt'e uygun: kategori gezilmez.)
echo   - Ev IP'si gerekir. Kuyruk bos ise once sitemap okunur (~2 dk).
echo ====================================================================
echo.
set /p nlimit="Kac yeni ilan eklensin? (Varsayilan 200): "
if "%nlimit%"=="" set nlimit=200
npx tsx scripts\arabam-discover.ts %nlimit%
echo.
pause
goto :eof

:katalog
echo.
echo ====================================================================
echo   MARKA / MODEL KATALOGU
echo   - Kaynagin kendi marka ve model listesi (sayilariyla) okunur; i20 / i20 N / i20 Active ayri model sayilir.
echo   - Bizde hic ilani olmayan modeller bu listeden bulunur ve Nadir MODEL taramasina (6, 7) girer.
echo   - Yaklasik 170 istek, 20-30 dk. Bekci bitene kadar bekler. Haftada bir yeterli.
echo   - Bitince model listesi dosyasi degistiyse kendiliginden commit edilip GitHub'a gonderilir (senin yapacagin bir sey yok).
echo ====================================================================
echo.
npx tsx scripts\model-catalog.ts
if errorlevel 2 (
    echo.
    echo [!] Kaynak hiz siniri koydu, katalog yarim kaldi. Biraz sonra 22'yi tekrar calistir ^(kaldigi yerden devam eder^).
    goto :katalogson
)
rem Model listesi dosyasi degistiyse kendiliginden commit edilir ve gonderilir (site filtresi buradan okur).
git diff --quiet -- src\lib\model-catalog-data.ts
if errorlevel 1 (
    git add src\lib\model-catalog-data.ts
    git commit -m "model listesi guncellendi" -- src\lib\model-catalog-data.ts
    git push origin main
    echo.
    echo Model listesi degisti: commit edildi ve GitHub'a gonderildi. Site birkac dakika icinde guncellenir.
) else (
    echo.
    echo Model listesi degismedi, commit gerekmedi.
)
:katalogson
echo.
pause
goto :eof

:songun
echo.
echo ====================================================================
echo   SON 1-3 GUNUN YENI ILANLARI (Arabam Hizli Liste Cekimi)
echo   Dogrudan https://www.arabam.com/ikinci-el?days=1 veya ?days=3
echo   uzerinden en taze ilanlari saniyeler icinde yuksek hizla ceker.
echo   Detay sayfalari acilmaz; 20 ilan tek istekte dogrudan eklenir.
echo ====================================================================
echo.
set /p sggun="Kac gunluk ilanlar? (1 = Son 24 saat, 3 = Son 3 gun, varsayilan 1): "
if "%sggun%"=="" set sggun=1
set /p sghedef="Hedef yeni ilan sayisi (varsayilan 2000): "
if "%sghedef%"=="" set sghedef=2000
set /p sgyil="Sadece 2020 ve sonrasi mi olsun? (E/H, varsayilan E): "
if /i "%sgyil%"=="" set sgyil=E
set sgyilarg=--minYear 2020
if /i "%sgyil%"=="H" set sgyilarg=--minYear 0
echo.
npx tsx scripts\scrape-2020.ts --hedef %sghedef% --days %sggun% %sgyilarg%
echo.
pause
goto :eof

:sitemap
echo. 
echo ====================================================================
echo   ARABAM SITEMAP SENKRONU
echo   - Arabam'in arama motorlari icin yayinladigi 32 sitemap dosyasi okunur.
echo   - Arsivde olup hala yayinda gorunen ilanlar yeniden kontrole alinir.
echo   - Sitemap'te gorunmeyenler dogrulamada one alinir (tek basina silinmez).
echo ====================================================================
echo.
npx tsx scripts\arabam-sitemap.ts
echo.
pause
goto :eof

:envanter
echo.
echo ====================================================================
echo   KURUMSAL KAYNAKLAR TAM ENVANTER SENKRONU
echo   - Her kaynagin tum ilan listesi bastan sona taranir.
echo   - Fiyat/km degisiklikleri islenir, satilanlar arsive tasinir,
echo     geri gelenler yeniden yayina alinir.
echo ====================================================================
echo.
npx tsx scripts\reconcile-sources.ts
echo.
pause
goto :eof

:mod24
echo.
echo ====================================================================
echo   2020 VE SONRASI ARABAM TAM DETAYLI ILAN CEKIMI
echo   Hedef: 20.000 - 30.000 Ilan (Tum fotograflar, aciklama, hasar dahil)
echo   Dogrudan https://www.arabam.com/ikinci-el?minYear=2020 uzerinden
echo   tum kategori ve markalardaki 2020+ guncel ilanlari eksiksiz ceker.
echo   Istedigin zaman Ctrl+C ile durdurabilirsin; kaldigi yeri hatirlar.
echo ====================================================================
echo.
set /p hedef2020="Hedef yeni ilan adedi (Varsayilan 25000, direk baslatmak icin Enter): "
if "%hedef2020%"=="" set hedef2020=25000
echo.
npx tsx scripts\scrape-2020.ts --hedef %hedef2020%
echo.
pause
goto :eof

:zamanli24
echo.
echo ====================================================================
echo   ZAMANLI 2020+ ARABAM TAM DETAYLI CEKIM: Tur basina %zilan% ilan, %zmola% dk mola
echo   https://www.arabam.com/ikinci-el?minYear=2020 uzerinden
echo   tum fotograflar, aciklamalar ve hasar bilgileriyle eksiksiz ceker.
echo   Durdurmak icin: Ctrl+C
echo ====================================================================
echo.
npx tsx scripts\scrape-2020.ts --tur-ilan %zilan% --mola %zmola% --tur %ztur%
echo.
pause
goto :eof

:zamanli21
echo.
echo ====================================================================
echo   ZAMANLI SON GUNLER CEKIMI: Tur basina %zilan% ilan, %zmola% dk mola
echo   https://www.arabam.com/ikinci-el?days=1 veya ?days=3 uzerinden
echo   surekli en yeni ilanlari veritabanina taze olarak ekler.
echo   Durdurmak icin: Ctrl+C
echo ====================================================================
echo.
set /p z21gun="Kac gunluk ilanlar? (1 = Son 24 saat, 3 = Son 3 gun, varsayilan 1): "
if "%z21gun%"=="" set z21gun=1
set /p z21yil="Sadece 2020 ve sonrasi mi olsun? (E/H, varsayilan E): "
if /i "%z21yil%"=="" set z21yil=E
set z21yilarg=--minYear 2020
if /i "%z21yil%"=="H" set z21yilarg=--minYear 0
echo.
npx tsx scripts\scrape-2020.ts --tur-ilan %zilan% --mola %zmola% --tur %ztur% --days %z21gun% %z21yilarg%
echo.
pause
goto :eof


:mod20
echo.
echo ====================================================================
echo   AZ EMSALLI SEGMENT KADEMELI TURBO MOTORU (Marka / Model / Yil)
echo   - Veritabaninda en az ilanli segmentlerden baslayip kademeli olarak
echo     seviyeleri artirir (1 olanlari 4 yapar, 3 olanlari 4 yapar; sonra 8, 12...).
echo   - Filtreli URL ile sadece hedef yil ve en taze ilanlari alir (?minYear=X&maxYear=X).
echo   - Tum fotograflar, aciklama ve hasar detaylari tek seferde eklenir!
echo   - Hedefe ulastigi anda beklemeden aninda siradaki eksik modele atlar.
echo ====================================================================
echo.
set /p zilan="Tur basina kac ilan cekilsin? (Varsayilan 1000): "
if "%zilan%"=="" set zilan=1000
set /p zmola="Turlar arasi kac dakika mola? (Varsayilan 20): "
if "%zmola%"=="" set zmola=20
set /p ztur="Kac tur? (0 = ben durdurana kadar, varsayilan 0): "
if "%ztur%"=="" set ztur=0
set /p z20yil="Sadece belirli bir yil ve sonrasi mi? (Orn: 2020, Enter = Tum Yillar): "
set z20yilarg=
if not "%z20yil%"=="" set z20yilarg=--minYear %z20yil%
echo.
npx tsx scripts\scrape-emsal.ts --tur-ilan %zilan% --mola %zmola% --tur %ztur% %z20yilarg%
echo.
pause
goto :eof

:mod6
echo.
echo ====================================================================
echo   NADIR MODEL KADEMELI TURBO MOTORU
echo   - Katalogda olup veritabaninda hic olmayan veya en az olan modellerden
echo     baslayarak kademeli seviye artirimi yapar (0-1 olanlari 4 yapar, sonra 8, 12...).
echo   - Tum fotograflar, aciklama ve hasar detaylari tek seferde eklenir!
echo   - Hedefe ulastigi anda beklemeden aninda siradaki nadir modele atlar.
echo ====================================================================
echo.
set /p zilan="Tur basina kac ilan cekilsin? (Varsayilan 1000): "
if "%zilan%"=="" set zilan=1000
set /p zmola="Turlar arasi kac dakika mola? (Varsayilan 45): "
if "%zmola%"=="" set zmola=45
set /p ztur="Kac tur? (0 = ben durdurana kadar, varsayilan 0): "
if "%ztur%"=="" set ztur=0
echo.
npx tsx scripts\scrape-emsal.ts --nadir --tur-ilan %zilan% --mola %zmola% --tur %ztur%
echo.
pause
goto :eof
