# Yazı tanıma (1.27)

Taranmış sayfa (düzenlenebilir yazısı olmayan) düzenleyicide açılınca yazı **tarayıcıda** tanınır;
satırlar tıklanabilir olur. Satır değiştirilince eskisi zemin rengiyle kapatılır (1.26 kapatma,
gerçek silme), yenisi aynı yere, aynı enle yazılır. Asıl yazı tipi korunamaz.

Kod: `public/static/yazi.js` (saf: satırlar, boyut, renk, kapatma kutusu), `editor.js` "Yazı tanıma
(1.27)", motor dosyaları `public/static/ocr/` (değiştirilmeden; sürüm ve lisanslar oradaki README).
Sunucuya yeni uç eklenmedi: değişiklik PDF'e kapatma + eklenen metin olarak gider.

## Kullanıcı kararları (30.11.2026)

| Soru | Karar |
|---|---|
| Ne zaman | **Kendiliğinden**: düzenlenebilir yazısı olmayan sayfa açılınca |
| Aranabilir metin katmanı | **Şimdilik hayır** (yalnız değiştirilen satırlar) |
| Motor dosyaları | **Bizim sunucumuzdan** (`public/static/ocr/`, başka siteye istek yok) |
| Kullanım | Ayrı: tarayıcı `yazi_tanindi` olayını tanınan sayfa sayısıyla bildirir (yazı gelmez); Yönetim > Kullanım'da "Yazısı tanınan sayfa" |

## Ölçümler (29–30.11.2026, tesseract.js 7.0.0, Node; tarayıcıda aynı motor)

Türkçe teslim tutanağı (12 satır; ç ğ ı ö ş ü İ dahil 54 Türkçe harf), Arial / Times, 12 / 9 pt.

| Görüntü | Harf hatası | Türkçe harf | Süre (bu Mac) |
|---|---|---|---|
| Tarama çıktısı (1800 px), Belge | %0,8 | 54/54 | ~0,25 sn |
| Aynı, Renkli (ışık eğimi, gürültü) | %54–80 | 3–23/54 | ~1,5 sn |
| Editörün sayfası (110 dpi JPEG), beyazlatılmış | %0,8–1,7 | 54/54 | ~0,17–0,24 sn |
| Aynı, beyazlatılmış + 2 kat büyütülmüş | %0,6–1,1 | 54/54 | ~0,3 sn |

- Kalan hata yalnız alt çizgili imza satırı ("____") ve küçük puntoda noktalama (":" → ";").
- **Beyazlatma şart**: ışık eğimi tanımayı çökertiyor; kullanıcı Renkli seçse de tanıma,
  sayfanın beyazlatılmış (Belge, `Tarama.belge`) ve 2 kat büyütülmüş kopyasında yapılır.
- Yalnız LSTM verisi (`best_int`, 2,1 MB) 8 MB'lık eski motor verisiyle aynı sonucu verdi.
- Tarayıcıda (önizleme): renkli, gölgeli taramada 7 satırın 7'si de harfi harfine doğru;
  "Düzenleyicide aç"tan satırların tıklanabilir olmasına 7,8 sn (PDF oluşturma, analiz, motorun
  ilk inişi dahil). Telefonda ölçülmedi.
- **İndirme:** tarayıcı bir kez ~3,65 MB (çekirdek ~1,46 MB sıkıştırılmış + dil verisi 2,14 MB +
  ~44 KB betik); dil verisi tarayıcının deposunda önbelleğe alınır. Depoda 14 MB (üç çekirdek:
  relaxed SIMD, SIMD, düz — tarayıcı birini seçer).
- **Yazı boyu:** satırın eni / aynı metnin seçilen yazı tipiyle 1 pt'deki eni (12 pt satırlarda
  11,9–12,5; 18 pt başlıkta 17,8). Satır yüksekliği tek başına ±%25 sapıyordu (aksan, alt uzantı).
  Tanıyıcının atladığı çizgi eni şişirir: yüksekliğin 1,3 katıyla sınırlı.
- **Dil verisi başlığı:** yerel Flask `.gz`'yi `Content-Encoding: gzip` ile veriyor; tarayıcı açar,
  motor gzip imzasına bakıp yalnız sıkıştırılmışsa çözdüğü için iki durumda da çalışır (test).

## Bilinen sınırlar

- Asıl yazı tipi korunamaz (Helvetica varsayılan; pencerede değiştirilir).
- Renkli taramada ışık farkı olan yerde tek renkli kapatma kutusu hafifçe belli olur; Belge
  görünümünde kâğıt her yerde beyaz, kutu görünmez.
- Bul ve değiştir, tanınan satırlarda çalışmaz; satır tek tek değiştirilir.
- Önizleme ya da PDF oluşturulunca uyarı kutusu PDF'in uyarılarına geçer; tanıma iletisi kaybolur.
- Değişiklik listesine kaydedilince tanınan satır değişikliği kapatma + eklenen metin olarak durur.
