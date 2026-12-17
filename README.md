# Balta Hub (FRC 10213)

Ekibin ödev ve proje uygulaması. Windows ve Android için ayrı uygulaması vardır; ikisi de https://balta-hub.balta-hub.workers.dev sayfasından indirilir. Veriler Cloudflare'in ücretsiz planında durur, hiçbir bilgisayarın açık kalması gerekmez.

- **Windows:** her şey (kod yükleme, notlar, projeler, admin, AI).
- **Android:** yalnızca takip (ödevler, notlar, portfolyo, admin tablosu).

| Klasör | İçinde ne var |
|---|---|
| `app/` | Uygulamanın ekranları. İki uygulamanın da içine gömülür. |
| `windows/`, `android/` | Ekranları çalıştıran uygulamalar ve derleme komutları |
| `src/` | Cloudflare'deki sunucu kodu |
| `public/` | İndirme sayfası |

## Kendi Linux sunucunda çalıştırmak (isteğe bağlı)

Takım varsayılan olarak Cloudflare'dedir. Her zaman açık duran, 64 bit, systemd'li bir Linux bilgisayarın (Ubuntu, Debian, Mint, Fedora) varsa veriler ve notlama oraya alınabilir. Uygulamalarda hiçbir şey değişmez: Cloudflare istekleri ücretsiz bir tünelle sunucuna iletir, modem ayarı gerekmez.

1. Sunucu bilgisayarında:
   ```bash
   sudo apt-get install -y git
   git clone -b yonerge-puanlama https://github.com/BALTA-Robotics/Balta-Hub.git
   sudo bash Balta-Hub/server/kur.sh
   ```
2. Kurulum iki kod sorar (takım ve admin) ve sonunda bir **eşleştirme kodu** yazar.
3. Uygulamada **Öğrenciler > Sunucu ayarı**: eşleştirme kodunu ve Cloudflare'deki admin kodunu gir. Veriler kopyalanır ve takım sunucuya geçer.
4. Güncellemek için: `cd Balta-Hub && git pull && sudo bash server/kur.sh`

Ayrıntılı adım adım rehber: [SUNUCU.md](SUNUCU.md)

Bilmen gerekenler:

- Sunucu kapalıyken ya da internetsizken **kimse giriş yapamaz**. Bilgisayarın uykuya geçmesini kapat.
- Ücretsiz tünelin (Cloudflare quick tunnel) kesintisizlik garantisi yoktur.
- Depolama sınırı 20 GB olur. İstekler yine Cloudflare'den geçtiği için günde 100.000 istek sınırı kalır.
- Yedek: `/var/lib/balta-hub/yedek` içinde son 7 gün. Aynı diskte durur, ara sıra USB'ye kopyala.
- Geri dönmek için aynı **Sunucu ayarı** sayfası kullanılır. Sunucu bozulduysa eski veriyle dönülür ve sonradan yapılanlar kaybolur.

## Yeni sürüm çıkarmak

1. `src/limits.js` içindeki `APP_VERSION`, `windows/BaltaHub.cs` içindeki `Version` ve `AssemblyVersion`, `MainActivity.java` içindeki `version:`, `AndroidManifest.xml` içindeki `versionCode` sayılarını aynı yeni sayıya çıkar.
2. İki uygulamayı derle:
   ```powershell
   powershell -ExecutionPolicy Bypass -File windows/build.ps1
   ```
   ```powershell
   powershell -ExecutionPolicy Bypass -File android/build.ps1
   ```
3. Yayınla. Windows uygulaması açılışta yeni sürümü kendisi indirip kurar; Android'de "Yeni sürümü indir" düğmesi çıkar.
   ```powershell
   npx wrangler deploy
   ```

`android/balta.keystore` ve `android/balta.pass` Android uygulamasının imzasıdır. İkisini yedekle, kimseyle paylaşma. Kaybolurlarsa kurulu uygulamalar güncellenemez, herkes silip yeniden kurar.

## İlk kurulum (bu ekip için yapıldı)

Node.js kurulu olmalı. Komutları bu klasörde, sırayla çalıştır.

1. https://dash.cloudflare.com/sign-up adresinden ücretsiz hesap aç. Ücretli plan seçme; kart istenirse dur.
2. Giriş yap (ilk seferde wrangler indirilir):
   ```powershell
   npx wrangler login
   ```
3. Veritabanını oluştur:
   ```powershell
   npx wrangler d1 create balta-hub
   ```
   Ekranda çıkan `database_id` değerini `wrangler.jsonc` içine yaz. Yeni adresi `BaltaHub.cs` ve `MainActivity.java` içindeki adresin yerine de yaz.
4. Tabloları kur:
   ```powershell
   npx wrangler d1 execute balta-hub --remote --file=schema.sql
   ```
5. Yayınla (adres `...workers.dev` olarak ekrana yazılır):
   ```powershell
   npx wrangler deploy
   ```
6. İki kod belirle. Uzun ve tahmin edilemez olsunlar, birbirinden farklı olsunlar.
   ```powershell
   npx wrangler secret put TEAM_CODE
   ```
   ```powershell
   npx wrangler secret put ADMIN_CODE
   ```

`TEAM_CODE` ile kayıt olan **öğrenci**, `ADMIN_CODE` ile kayıt olan **admin** olur. Admin kodunu yalnızca mentorlara ver.

## Sınırlar

| Ne | Uygulamanın sınırı | Cloudflare ücretsiz sınırı |
|---|---|---|
| Günlük istek | 10.000 | 100.000 |
| Günlük okunan satır | 1.000.000 | 5.000.000 |
| Günlük yazılan satır | 40.000 | 100.000 |
| Depolanan dosyalar | 300 MB | 500 MB (veritabanı başına) |
| Ödev yüklemesi | 60 KB | istek başına 10 ms işlemci |
| Proje sürümü | 200 KB, dosya başına 100 KB, en fazla 40 dosya | |
| Üye | 150 | |

Sayılar `src/limits.js` içinde. Admin güncel kullanımı "Öğrenciler" sayfasında görür.

Günlük bir sınır dolunca uygulama ertesi gün 03:00'e (Türkiye) kadar istekleri reddeder. Dışarıdan biri adresi istek yağmuruna tutarsa reddedilen istekler de Cloudflare'in sayacına yazılır; ücretsiz planda bunun sonucu fatura değil, o günlük kesintidir.

## Notlama

Kod çalıştırılmaz. Her ödevde toplamı 100 olan bir liste yazarsın:

- **Kodda şu geçsin / geçmesin:** yorumlar ve yazı içleri sayılmaz. `for (` yazarsan boşluk farkı önemli değildir.
- **Şu dosya olsun:** ör. `DriveSubsystem.java`
- **Cevabıma benzerlik:** senin dosyana ne kadar benzediğine göre puan verir.

Cevap dosyan kendi listenden 100 alamıyorsa ödev yayınlanmaz.

## Şifreler

Şifre sunucuya gönderilmez, cihazda ondan üretilen anahtar gider. Şifresini unutan öğrenciye admin, öğrencinin sayfasındaki "Geçici şifre ver" ile yeni şifre verir. Herkes "Hesabım" sayfasından şifresini değiştirebilir.

## AI

İsteğe bağlıdır ve öğrencinin kendi bilgisayarında çalışır (Ollama). Öğrenci Windows uygulamasında AI sayfasından onay verince iner. Notu değiştirmez.

## Yazı tipi

Ekibin yazı tipi Decalotype cihazda kuruluysa o kullanılır. Değilse benzeri olan, açık lisanslı Sofia Sans Semi Condensed görünür (`app/sofia-LICENSE.txt`).

## Bilgisayarında denemek

```powershell
node local.mjs
```

http://localhost:8787 adresini tarayıcıda aç. Deneme kodları: `takim-deneme` ve `admin-deneme`.

Testler:

```powershell
node --test
```

## Bağlantı sorunu olursa

Bazı internet ağları `workers.dev` adreslerini ara ara kesiyor. Uygulama kendiliğinden yeniden dener. Sayfa hiç açılmıyorsa telefon internetiyle dene. Kesin çözüm, ekibin kendi alan adını Cloudflare'e bağlamaktır; alan adı ücretlidir.
