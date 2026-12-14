# Chat Manager

Claude Code masaüstü uygulaması (Code sekmesi) için sohbet yöneticisi eklentisi. Sohbetlerdeki önemli cevapları tek bir yerde toplar, düzenler ve yeniden kullanmanı sağlar. Minimalist bir sağ panel olarak çalışır.

## Özellikler

**Kaydetme**
- Bir Claude cevabına sağ tıkla ve "☆ Chat Manager'a kaydet"i seç. Önce metnin bir kısmını seçersen "☆ Seçili metni Chat Manager'a kaydet" ile sadece o kısmı kaydedebilirsin.
- Ya da mesaj kutusuna `/kaydet` yaz: son Claude cevabını kaydeder. İstersen arkasına bir başlık ekle, örneğin `/kaydet Kaynakça formatı`.
- Aynı cevap iki kez kaydedilmez.

**Panel**
- Sağ alt köşedeki beyaz **☰** düğmesi ya da `/chat-manager` komutu paneli açar, tekrar basınca (ya da ✕ ile) kapanır.
- Arama: başlıkta, metinde, notta ve klasör adında arar.
- Klasörler: kendi klasörlerini aç, kayıtları klasörlere taşı.
- Yıldız: yıldızlı kayıtlar listenin en üstünde durur ve ayrı bir sekmede görünür.
- Not ekle, yeniden adlandır, sil (onay ister).

**Kullanma**
- Bir karta tıkla: cevabın tamamı panelin içinde açılır.
- Sohbete ekle: kaydı alıntı olarak mesaj kutusuna koyar.
- Kopyala: cevabın tamamını panoya alır.
- Dışa aktar: görünen listeyi `Belgeler\Chat Manager\` klasörüne Markdown dosyası olarak kaydeder.

Kayıtlar bilgisayardaki tüm Code sohbetlerinde ortaktır ve yalnızca o bilgisayarda saklanır, GitHub'a ya da başka bir yere gönderilmez.

## Kurulum

Claude Code kurulu bir bilgisayarda:

```powershell
claude plugin marketplace add CoffeeLattee00/chat-manager
claude plugin install chat-manager@chat-manager
```

Sonra açık bir sohbette `/reload-plugins` yaz ya da uygulamayı yeniden başlat. Yeni açılan sohbetlerde Chat Manager kendiliğinden yüklenir.

## Güncelleme

```powershell
claude plugin marketplace update chat-manager
claude plugin update chat-manager@chat-manager
```

## Sınırlar

- Yalnızca Code sekmesinde ve terminaldeki Claude Code'da çalışır. Normal sohbet (Chat) sekmesi, web sitesi ve telefon uygulaması eklenti desteklemez.
- Panel kapanınca uygulamanın sağ alanı geniş kalabilir; bu alanın genişliğini uygulama yönetir.
- Masaüstü uygulaması eklentilerin sohbeti kaydırmasına izin vermediği için kayda tıklayıp sohbetteki yerine gitmek yalnızca terminalde çalışır.

## Geliştirme

```powershell
claude plugin validate .
claude plugin test .
```

## Lisans

MIT
