# Chat Manager

Claude Code (masaüstü uygulaması, Code sekmesi) için sohbet yöneticisi. Şimdilik ilk modülü yer imleri.

## Ne yapar

- Bir Claude cevabına sağ tıkla, "Bu cevaba yer imi koy"u seç, ya da `/yerimi [başlık]` yaz. Aynı cevap iki kez eklenmez.
- Sağ alt köşedeki beyaz **☰** düğmesi ya da `/chat-manager` Chat Manager'ı sağ panelde açar; tekrar basınca (ya da ✕) kapanır.
- Panel: arama, klasörler, yıldız, not, yeniden adlandırma, taşıma, silme (onaylı).
- Bir karta tıkla: cevabın tamamı panelde açılır. Sohbete ekle, Kopyala.
- Dışa aktar: görünen listeyi `Belgeler\Chat Manager\` altına Markdown olarak yazar.

Yer imleri tüm Code oturumlarında ortaktır ve yalnızca o bilgisayarda saklanır; GitHub'a gitmez.

Not: sağ alanın genişliğini uygulama yönetir; panel kapanınca alan geniş kalabilir. Masaüstü uygulaması eklentilerin sohbeti kaydırmasına izin vermediği için "Git" yalnızca terminalde görünür.

## Kurulum

```powershell
claude plugin marketplace add CoffeeLattee00/chat-manager
claude plugin install chat-manager@chat-manager
```

Sonra açık bir oturumda `/reload-plugins` çalıştır ya da uygulamayı yeniden başlat.

## Güncelleme

```powershell
claude plugin marketplace update chat-manager
claude plugin update chat-manager@chat-manager
```

## Geliştirme

```powershell
claude plugin validate .
claude plugin test .
```
