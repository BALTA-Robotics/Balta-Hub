# Kendi Linux sunucunda Balta Hub: adım adım

Bu rehber, boşta duran bir Linux bilgisayarı takımın sunucusu yapar. Hiçbir şey ücretli değil, modem ayarı gerekmez. İstediğin zaman buluta geri dönebilirsin.

## Başlamadan önce

Gerekenler:

- 64 bit, systemd'li bir Linux (Ubuntu, Debian, Mint, Fedora). Her zaman açık kalacak.
- Bilgisayarda internet ve `sudo` yetkisi.
- Cloudflare'deki **admin kodu** (takımı kurarken kendi yazdığın).
- Balta Hub uygulamasında admin hesabı.

Kodları kimseyle ve bu sohbette paylaşma. Kurulum sırasında yalnızca bilgisayara yazılır.

## 1. Sunucuyu kur

Linux bilgisayarda bir terminal aç ve sırayla çalıştır:

```bash
sudo apt-get install -y git
git clone -b yonerge-puanlama https://github.com/BALTA-Robotics/Balta-Hub.git
sudo bash Balta-Hub/server/kur.sh
```

Fedora kullanıyorsan ilk satırda `apt-get` yerine `dnf` yaz.

Kurulum şunları yapar: Node.js ve cloudflared indirir (sağlama toplamını denetler), `balta` adında yetkisiz bir kullanıcı açar, servisi bilgisayar açılınca kendiliğinden başlayacak şekilde kurar.

## 2. İki kod belirle

Kurulum sorar:

1. **Takım kodu:** yeni kayıt olanların gireceği kod.
2. **Admin kodu:** admin olmak ve ayar değiştirmek için.

Her biri en az 8 karakter, harf ve rakam. Yazarken ekranda görünmez, iki kez yazarsın. İkisi birbirinden farklı olmalı. Cloudflare'dekilerle aynı olabilirler.

## 3. Eşleştirme kodunu not al

Kurulum bitince şuna benzer bir satır yazar:

```
Eşleştirme kodu: e2ff89
```

Bu 6 karakterlik kodu bir yere yaz. Sunucunun gerçekten senin sunucun olduğunu doğrular.

Sunucu çalışıyor mu bakmak için:

```bash
journalctl -u balta-hub -f
```

Günlükte `Tünel açıldı: https://...trycloudflare.com` satırını görmelisin. Görmüyorsan 2 dakika bekle. Hâlâ yoksa aşağıdaki Sorun giderme bölümüne bak.

## 4. Uygulamada sunucuya geç

1. Balta Hub uygulamasını aç, admin olarak gir.
2. **Öğrenciler** sayfasında **Sunucu ayarı**'nı aç.
3. Eşleştirme kodunu ve **Cloudflare'deki** admin kodunu yaz.
4. **Takımı bu sunucuya geçir**'e bas. Veriler kopyalanır, bitince takım sunucuya geçer.

Kopyalama sırasında yeni kayıt ve değişiklik durur, sadece okunur. Sayfa durumu gösterir. Vazgeçersen **Taşımayı iptal et** der, takım Cloudflare'de kalır. Geçiş bitince herkes aynı uygulamayı eskisi gibi kullanır.

**İlk denemeyi önce boş bir kodla yap.** Gerçek takım verisiyle denemeden önce her şeyin çalıştığından emin ol.

## 5. Günlük kullanım

- Sunucu bilgisayarı hep açık ve internette tut. **Uykuya geçmesini kapat.**
- Sunucu kapalıyken kimse giriş yapamaz, uygulama "Takım sunucusuna ulaşılamıyor" der.
- Sunucu her gün kendini yedekler: `/var/lib/balta-hub/yedek` içinde son 7 gün. Aynı diskte durur, ara sıra USB'ye kopyala.
- Güncellemek için sunucuda:

  ```bash
  cd Balta-Hub && git pull && sudo bash server/kur.sh
  ```

  Kodlar sorulursa aynılarını yaz.

## 6. Buluta geri dön

Uygulamada **Öğrenciler > Sunucu ayarı** sayfasında **Cloudflare’e dön**'e bas. Sunucudaki veriler Cloudflare'e kopyalanır. Sunucunun açık olması gerekir.

Sunucu bozulduysa ve ulaşılamıyorsa aynı sayfada **Sunucu bozuldu, eski veriyle dön** var. Bu, Cloudflare'de kalan eski veriyle döner. Sunucuda sonradan yapılan her şey kaybolur. Önce sunucuyu düzeltmeyi dene.

## Sorun giderme

| Belirti | Ne yap |
|---|---|
| "Sunucu bilgisayarı açık ve internete bağlı mı?" | Bilgisayarı ve interneti kontrol et. `systemctl status balta-hub` ile servise bak. |
| Günlükte tünel adresi yok | Birkaç dakika bekle. `sudo systemctl restart balta-hub` dene. |
| "Tünel adresi henüz internetten görünmüyor" | Sunucu adresi test ediyor, çalışmadan Cloudflare'e bildirmez. Kendiliğinden yeniden dener. |
| Eşleştirme kodu kayboldu | `sudo bash Balta-Hub/server/kur.sh` yeniden çalıştırınca tekrar yazar. Kodlar yeniden sorulmaz. |
| Yanlış admin kodu | Günde en fazla 20 deneme hakkı var, sonra bir gün beklenir. |

## Bilmen gerekenler

- Ücretsiz tünelin (Cloudflare quick tunnel) kesintisizlik garantisi yoktur. Adres sunucu her başladığında değişir, bunu sunucu Cloudflare'e kendisi bildirir.
- Depolama sınırı 20 GB olur. İstekler Cloudflare'den geçtiği için günde 100.000 istek sınırı kalır.
- Bu özellik gerçek bir Linux bilgisayarda uçtan uca denenmedi. Önce küçük bir denemeyle başla.
