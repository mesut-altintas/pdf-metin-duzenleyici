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

## 1.28: fotoğraf ölçümü ve düzeltmeler (30.11–01.12.2026)

Kullanıcı sorusu: "Çekilen fotoğrafı okuyabiliyor muyuz?" Yukarıdaki 1.27 ölçümü düz sayfaya hafif bulanıklık
ve ışık eklemişti; telefon çekimine benzemiyordu. 12 MP kare taklit edildi (300 dpi sayfa → kıvrım → perspektif
→ ışık, el gölgesi → bulanıklık → gürültü → JPEG) ve uygulamanın **kendi** kodundan geçirildi (fotoOku ölçüsü,
`koseleri_bul`, `tarama.js`, `pdf_olustur`, `_resimleri_ekle`, `yazi.js`, tesseract.js). Gerçek telefon
fotoğrafıyla ve el yazısıyla **ölçülmedi**.

1.27'nin okuması (üç sayfa: Arial 12, Times 11, Arial 9; Belge görünümü):

| Çekim | Harf hatası |
|---|---|
| Net, 25° eğik, kıvrık kâğıt, loş, WhatsApp'tan (1600 px) | %0–0,2 |
| El gölgesinin kenarı yazının üstünde | ≤ %3,9 |
| Hafif bulanık / uzaktan (kâğıt karenin yarısı) | %0,7–5,7 / %0,2–4,8 |
| Eğik + gölge + kıvrık + bulanık | %1,4–27,9 |
| Çok bulanık | %62–92 |
| Yan / baş aşağı | %85–100 |
| Taramadan geçmeden PDF yapılmış fotoğraf | %2,2–7,8 |
| **Siyah çizgili tablo / form** (net çekim dahil) | **%97–100** |

Yoğun 16 sayfa (4,4 MB sınırı) editörde 110 dpi'de kalıyor; sayfa sayısı okumayı düşürmüyor.

### Kullanıcı kararları

| Soru | Karar |
|---|---|
| Yan / baş aşağı taranmış sayfa | **"Kâğıt belge tara"dan gelen kendiliğinden dik çevrilir; başka PDF'te sorulur** ("Sayfayı döndür") |
| Çizgili tablo okuma | **1.28'e katıldı** (onaydan sonra ölçülürken çıktı) |

### Kurallar ve dayanakları

- **Tablo çizgisi** (`cizgileriSil`): uzun kenarın %6'sından uzun, %0,55'inden ince koyu çizgi, yalnız tanınan
  kopyada beyaza boyanır; PDF'e dokunulmaz. Form %97,2 → %1,7; tablo %99,9 → %1,6; ince gri çizgili fatura ve
  düz sayfalar değişmedi; bedeli sayfa başına ~20–40 ms. Tanıyıcının sayfa bölme kipi (PSM) varsayılanda (6)
  bırakıldı: 3, 4, 11 bulanık tabloda belirgin kötü.
- **Hücre bölme**: satır, sözcük yüksekliğinin 1,5 katından büyük boşlukta bölünür; hücreler ayrı tıklanır.
- **Satır güveni 60** (1.27: 40): gerçek satırlardan yalnız çok bulanık sayfadaki ikisi bunun altında.
- **Yön** (`okunan`, `yonSec`): "sağlam harf" = güveni ≥ 60 parçada, güveni ≥ 60 ve en az 3 harfli sözcüklerin
  harfleri. Geldiği yönde 100'den azsa 180°, 90°, 270° de tanınır; en iyisi ≥ 20 ve **denenenlerin hepsinin**
  ≥ 3 katıysa sayfa o yöne çevrilir. Yanlış yönde ölçülen en çok 30. Salt satır güveni yetmiyor (yan sayfada 93
  harflik "güvenli" gürültü). İlk kural (30 harf yeter, ilk uygun yönde dur) ayrı sette çizgili bir formu ters
  çevirdi; bu yüzden hepsi karşılaştırılır. Son kod 4 sette (719 görüntü; 192'si kural kesinleştikten sonra, başka
  yazı tipleriyle üretildi) hiçbir sayfayı yanlış çevirmedi; çevrilmeyenler okunmayan ya da çok az yazılı
  sayfalardı, hepsi uyarıldı. Dik sayfa ortalama ~0,5–0,7 sn, yan sayfa ~1,2–1,6 sn (bu Mac).
- **Okunamayan sayfa** (`coguOkunamadi`): 30'dan az sağlam harf ve tanınanın %35'inden azı güvenilirse "yazının
  çoğu okunamadı"; hiç satır yoksa "yazı okunamadı"; tanıyıcı hiçbir harf görmediyse "yazı bulunamadı".
- **Mürekkep rengi** (`metinRengi`): 1.27 koyu piksellerin ortancasını alıyordu, siyah 12 pt yazı ~110 parlaklıkta
  gri çıkıyordu (1.27'nin tarayıcı doğrulaması 19 pt başlıkta yapılmıştı, orada görünmüyordu). Kâğıttan eksilen
  toplam ışık bulanıklıkla değişmez: kâğıt − eksilen / aynı metnin siyah basılınca kapladığı piksel. Siyah 110 → 11,
  kırmızı 150 → 101 (gerçeği 87), mavi 140 → 79 (63). Asıl yazı tipi inceyse (Times) siyah koyu griye kalıyordu:
  renk farkı < 30 ve parlaklık < 100 ise siyah (siyah satırların %92'si; #777 gri satırların %17'si, mavi %4).
- **Döndürme** (`/api/dondur`, `motor.dondur`): yalnız sayfanın dönüş bilgisi değişir; izin ve kilit korunur; belge
  hakkından sayılmaz; aynı belge aynı dönüşle aynı bayt. Tarayıcı dönen PDF'i yeniden açar. Kendiliğinden
  çevirmede kullanıcı bu arada bir değişikliğe ya da pencereye başladıysa belge yeniden açılmaz (değişiklik
  silinirdi), sorulur. Döndürme bir kez kendiliğinden olur; sonra hep sorulur.
- **İletinin yeri**: `#ocr-durum`, sayfaların üstünde. 1.27'de yan paneldeydi; panel telefonda kapalı durduğu
  için ileti telefonda **hiç görünmüyordu**, Önizle'ye basınca da siliniyordu.

Bilerek bırakılan (ölçüldü, karar bekliyor): 25° eğik çekimde sayfa ~%20 yassı (`ciktiBoyutu` perspektif
kısalmasını geri almıyor, 1.25'ten beri); fotoğraf 2000 piksele küçültülüyor (4032 px kaynak + 3000 px çıktı
birlikte uzak ve hafif bulanık çekimlerin çoğunda daha iyi okudu; telefondaki hız ve dosya boyutu ölçülmedi).

## Bilinen sınırlar

- Asıl yazı tipi korunamaz (Helvetica varsayılan; pencerede değiştirilir).
- Renkli taramada ışık farkı olan yerde tek renkli kapatma kutusu hafifçe belli olur; Belge
  görünümünde kâğıt her yerde beyaz, kutu görünmez.
- Bul ve değiştir, tanınan satırlarda çalışmaz; satır tek tek değiştirilir.
- "PDF olarak indir" (düzenleyiciye girmeden) yan çekilmiş sayfayı çevirmez: yön ancak tanıyınca anlaşılır.
  Tarama listesindeki döndürme düğmesi kullanılır.
- Çok az yazılı (20 sağlam harften az) yan sayfa çevrilmez; yönüne güvenle karar verilemez.
- Çok ince yazı tipi (Courier) siyah da olsa gri önerilir; renk pencerede değiştirilir.
- Değişiklik listesine kaydedilince tanınan satır değişikliği kapatma + eklenen metin olarak durur.
