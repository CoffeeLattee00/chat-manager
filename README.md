# Chat Manager

Claude Code masaüstü uygulaması (Code sekmesi) için sade bir bilgi haritası.

Yapay zekâyla konuşurken bilgi hep yukarıdan aşağı akar. Oysa düşünce böyle işlemez: her şey her şeyle ilişkilidir, sıralama önemlidir, konu bazen ikiye ayrılır ve bir tarafı inceledikten sonra öbür tarafa dönmek gerekir. Chat Manager sohbetin yanında, bilginin yapısını gösteren ikinci bir katman tutar: önemli cevaplar konuların altına yerleşir, birbirine bağlanır; sonra dönmek istediğin konular seni bekler.

## Üç sekme

Üstte sırasıyla İçindekiler, Sonra dön ve Harita.

**Harita**
- Yalnızca başlıklardan oluşan sade bir liste. Konular kapalı başlar; ▸ ile açarsın ve nasıl bıraktıysan (bütün sohbetlerde) öyle kalır.
- Bir başlığa tıklayınca o kaydın sayfası açılır: üstte yolu, sonra cevabın tamamı, en altta **Bağlantılar** (üst konu, alt konular, ilişkili kayıtlar). Bir bağlantıya tıklayınca o kayda geçersin; “← Harita” listeye döner.
- Sayfada iki düğme var: **↔ Bağla** (bu kaydı başka bir kayıtla ilişkilendir: İlgili, Devamı, Örneği, Karşıt) ve **↩ Sonra döneceğim**. Gerisi (alt konu, taşı, sırala, sohbete ekle, kopyala, not, adlandır, sil) **Diğer** altında.
- “+ Konu” ile kendi başlıklarını açarsın; arama kutusu başlıkta, metinde, soruda ve notta arar.

**Sonra dön**
- Konu ikiye ayrıldığında bir tarafı burada bekletirsin.
- **↩ Geri dön**, kaldığın yeri (soru, cevabın özeti, notun) Claude'a hatırlatan bir mesajı yazı kutusuna ekler; yazdığın bir şey varsa silinmez, hatırlatma sonuna eklenir. Bitince **✓ Döndüm**.

**İçindekiler**
- Bu sohbette sorduğun soruların numaralı listesi; soruya tıklayınca cevabın tamamı açılır.
- **☆** cevabı yıldızlar ve haritaya ekler; tekrar basınca yıldız kalkar.
- Başlığı değiştirmek için satırın üzerine gelip **✎**'ye bas ya da sohbette o soruya veya cevaba sağ tıklayıp **✎ Başlığı değiştir**'i seç. Boş bırakırsan soru yeniden görünür.

## Kaydetme

- Bir Claude cevabına sağ tıkla: **☆ Chat Manager'a kaydet** ya da **↩ Sonra döneceğim**. Metnin bir kısmını seçersen yalnızca onu da kaydedebilirsin.
- `/kaydet [başlık]` son cevabı kaydeder, `/sonra [başlık]` son cevabı “sonra döneceğim” listesine ekler. Aynı cevap iki kez eklenmez.
- Sağ alt köşedeki **☰** ya da `/chat-manager` paneli açar ve kapatır.

## ✨ Düzenle

Claude haritayı ve bu sohbeti okur; konu başlıkları, yerleşimler, bağlantılar ve dönülecek konular önerir ve uygular. Beğenmezsen **Geri al** ile tek tıkla eski haline döner. Bir model çağrısıdır, kullanım hakkından harcar; yalnızca sen bastığında çalışır.

**Dışa aktar** haritanın tamamını, bağlantıları ve bir Mermaid diyagramıyla birlikte `Belgeler\Chat Manager\` klasörüne Markdown olarak kaydeder.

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
- Sohbetin kendisi yine yukarıdan aşağı akar; harita onun yanında duran ayrı bir katmandır. Masaüstü uygulaması eklentilerin sohbeti kaydırmasına izin vermediği için haritadan sohbetteki yere atlanamaz; cevap panelde gösterilir.
- Panel kapanınca uygulamanın sağ alanı geniş kalabilir; bu alanın genişliğini uygulama yönetir.

## Geliştirme

```powershell
claude plugin validate .
claude plugin test .
```

## Lisans

MIT
