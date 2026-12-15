# Chat Manager

Claude Code masaüstü uygulaması (Code sekmesi) için bir bilgi haritası.

Yapay zekâyla konuşurken bilgi hep yukarıdan aşağı akar. Oysa düşünce böyle işlemez: her şey her şeyle ilişkilidir, sıralama önemlidir, konu bazen ikiye ayrılır ve bir tarafı inceledikten sonra öbür tarafa dönmek gerekir. Chat Manager sohbetin yanında, bilginin yapısını gösteren ikinci bir katman tutar: önemli cevaplar düğüm olur, düğümler konuların altına yerleşir, birbirine ilişkilerle bağlanır, açılıp sonra dönülecek konular dal olarak bekler.

## Özellikler

**Harita**
- Konular ve alt konulardan oluşan bir ağaç. Dallar açılıp kapanır, “Hepsini aç / kapat” ile bütüne bakarsın.
- Her düğümün sırası senindir: ↑ ↓ ile sırala, “Taşı” ile başka bir konunun altına koy.
- “+ Konu” ve “+ Alt konu” ile kendi başlıklarını aç; kayıtları onların altına yerleştir.
- Arama: başlıkta, metinde, soruda, notta ve konu yolunda arar; sonuçlar bulundukları yolla gösterilir.

**İlişkiler**
- Bir düğümü başka bir düğümle ilişkilendir: ↔ İlgili, → Devamı, ◇ Örneği, ⇄ Karşıt.
- İlişki iki tarafta da görünür (devamı olanın öbür tarafında “← Öncesi” yazar). Bir ilişkiye tıklayınca o düğüme gidersin.

**Dallar**
- Konu ikiye ayrıldığında bir tarafı “⑂ Dal” olarak işaretle; Dallar sekmesinde bekler.
- “↩ Geri dön”, kaldığın yeri (soru, cevabın özeti, notun) Claude'a hatırlatan bir mesajı yazı kutusuna hazırlar; göndermen yeterli. Bitince “✓ Tamamlandı”.

**İçindekiler**
- Bu sohbette sorduğun soruların numaralı listesi. Soruya tıklayınca cevabın tamamı açılır.
- ☆ soruyu cevabıyla birlikte haritaya ekler, ⑂ açık dal olarak ekler; haritada olanlar ★ ile görünür.

**✨ Claude ile düzenle**
- Claude haritayı ve bu sohbeti okur; konu başlıkları, yerleşimler, ilişkiler ve açık dallar önerir ve bunları uygular. Beğenmezsen “Geri al” ile tek tıkla eski haline döner.
- Bir model çağrısıdır, kullanım hakkından harcar; yalnızca sen bastığında çalışır.

**Kaydetme ve kullanma**
- Bir Claude cevabına sağ tıkla: “☆ Chat Manager'a kaydet” ya da “⑂ Dal olarak kaydet (sonra döneceğim)”. Metnin bir kısmını seçersen yalnızca onu da kaydedebilirsin.
- `/kaydet [başlık]` son cevabı kaydeder, `/dal [başlık]` son cevabı açık dal olarak kaydeder. Aynı cevap iki kez eklenmez.
- Sağ alt köşedeki **☰** ya da `/chat-manager` paneli açar ve kapatır.
- Düğümde: Sohbete ekle, Kopyala, Not, Adlandır, Sil, ★ yıldız.
- Dışa aktar: haritanın tamamını, ilişkileri ve bir Mermaid diyagramıyla birlikte `Belgeler\Chat Manager\` klasörüne Markdown olarak kaydeder.

Harita bilgisayardaki tüm Code sohbetlerinde ortaktır ve yalnızca o bilgisayarda saklanır; GitHub'a ya da başka bir yere gönderilmez. (✨ Düzenle'ye bastığında harita ve sohbet, cevabı üretmesi için Claude'a gönderilir.)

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
- Sohbetin kendisi yine yukarıdan aşağı akar; harita onun yanında duran ayrı bir katmandır. Masaüstü uygulaması eklentilerin sohbeti kaydırmasına izin vermediği için haritadan sohbetteki yere atlanamaz; düğümün içeriği panelde gösterilir.
- Panel kapanınca uygulamanın sağ alanı geniş kalabilir; bu alanın genişliğini uygulama yönetir.

## Geliştirme

```powershell
claude plugin validate .
claude plugin test .
```

## Lisans

MIT
