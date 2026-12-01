# Kâğıt belge tarama (1.25)

Yükleme ekranında **Kâğıt belge tara**: telefonda kamera açılır (`capture="environment"`),
bilgisayarda fotoğraf seçilir. Kod: `pdf_duzenle/tarama.py` (köşe bulma, PDF), uçlar
`/api/tarama/kose` ve `/api/tarama` (`rotalar.py`), `public/static/tarama.js` (saf işlevler),
`editor.js` "Kamerayla tarama (1.25)".

## Kullanıcı kararları (29.11.2026)

| Soru | Karar |
|---|---|
| Köşeler | **Otomatik bulunur, elle düzeltilir**. Bulunamazsa fotoğrafın tamamı seçili gelir, sayfada "köşe bulunamadı" yazar |
| Görüntü | **Belge** (varsayılan), **Renkli**, **Siyah-beyaz** — bütün sayfalara birden |
| Sayfa boyutu | **A4'e sığdır**: yatay görüntü yatay A4; oran korunur, ortalanır |
| Akış ve belge hakkı | **Birleştirmedeki gibi**: "Düzenleyicide aç" ya da "PDF olarak indir"; indirmek 1 belge, açmak saymaz; aynı sayfalar aynı belge. Kullanım'da "Taranan" (olay `tarandi`, sayfa sayısı) |

Sayfalar ↑ ↓ ile sıralanır, ⟳ ile 90° döner, ✕ ile çıkar (taramada sayfa düzeyi gerekli).

## Akış

1. Fotoğraf tarayıcıda en çok 2000 piksele küçültülür (JPEG); tam boyutlusu cihazdan çıkmaz.
2. 800 piksellik kopyası `/api/tarama/kose`'ye gider (yalnız bellekte; kullanım kaydına
   yazılmaz) → dört köşe ya da null.
3. Kamerayla çekilen tek fotoğrafta köşe penceresi hemen açılır; galeriden seçilenler listede,
   sayfaya dokununca düzeltilir. Çapraz ya da çok küçük dörtgen (alan < %1) uygulanmaz.
4. Tarayıcıda: köşeler merkeze %1,5 çekilir (kenar payı), sayfanın en-boy oranı hesaplanır
   (`kagitOrani`, 1.29), perspektif düzeltme (homografi, çift doğrusal örnekleme), uzun kenar en
   çok 1800 piksel; Belge / Siyah-beyaz işlenir; JPEG 0,85 (Siyah-beyaz PNG).
5. `/api/tarama`: görüntüler sırayla A4 sayfalara (`no_new_id`: aynı sayfalar aynı bayt).

## Ölçümler (29.11.2026)

**Köşe bulma** — 40 sentetik fotoğraf (gerçek bir fatura sayfası, 2000 × 1500, eğik ve
perspektifli, ışık eğimi, renk kayması, gürültü, JPEG 75; dört zemin × 10):

| Zemin | Yalnız kenar (Canny) | Kenar + kâğıtlık, eşik 0,12 |
|---|---|---|
| Koyu ahşap | 10 / 10 | 10 / 10 |
| Gri masa | 10 / 10 | 10 / 10 |
| Açık (beyaza yakın) masa | 9 / 10 | 9 / 10 |
| Desenli (rastgele renk karoları) | 0 / 10 | 8 / 10 (2'si %2–2,5 hatayla) |

Başarı: en kötü köşe hatası köşegenin %1,5'inden az. Süre ~15–20 ms (bu Mac; Vercel ~3 kat).
Yalnız kâğıtlık (parlak, az doygun) açık masada ışığın parlak yarısını kâğıtla birleştiriyordu
(3 yanlış); kenar adayı önce gelir, kâğıtlık adayı ancak 0,12'den fazla daha kâğıt gibiyse
seçilir (desenlide en az 0,14 önde, açık masada yanlış aday en çok 0,09 önde). **Eşik sentetik
veriden; gerçek telefon fotoğrafıyla ölçülmedi.**

**Kenar payı** — tarayıcıda bulunan köşelerle düzleştirilen sayfanın üst ve sol kenarında
2–3 piksel masa kaldı (kenar çizgisi kâğıdın biraz dışında). %1'lik payda karışık pikseller
kaldı, %1,5'te dört kenar da beyaz (A4'te kenar başına ~2–3 mm kırpılır).

**Belge görüntüsü** — imzadaki zemin düzleme (`imza.js zeminiDuzle`, karo başına %90'lık
parlaklık) + düzey ayarı (30 → 0, 235 → 255): mor ışıklı açık masadaki sayfa beyaz, mavi ve
kırmızı yazı renkli kaldı. Sentetikte sayfa başına 1600–2000 pikselde Renkli 75–115 KB, Belge
56–84 KB, Gri 46–70 KB, Siyah-beyaz (PNG) 10–17 KB. Gerçek fotoğraf daha büyük olur (ölçülmedi);
4,4 MB sınırı ekranda toplamla denetlenir.

## Sayfanın gerçek oranı (1.29, 01.12.2026)

1.25–1.28'de çıktının ölçüsü fotoğraftaki kenarların uzunluğundan geliyordu. Eğik çekimde uzak kenar
kısaldığı için sayfa yassı çıkıyordu (25°'de ortanca ~%13, en kötü ~%25). `kagitOrani` oranı
perspektiften hesaplar (dikdörtgenin iki kenar yönü; Zhang & He). Hesabın bilmediği tek şey merceğin
görüş açısı:

- **Başlangıç 26 mm** (telefon ana kamerası, 35 mm eşdeğeri; odak fotoğrafın uzun kenarından).
- Fotoğraf iki eksende eğikse görüş açısı **fotoğraftan tahmin edilir**: kenarlar dik çıksın
  (`DIKLIK_PAYI`), 26 mm'den boşuna uzaklaşılmasın (`MERCEK_PAYI`); 49 adımlık arama, ~4 µs.
- Tek eksende eğikse fotoğraf görüş açısını söylemez; 26 mm kalır.
- Çözünürlük atılmaz: kenarlardan çıkan ölçü alt sınır, kısa kalan yön uzar. Kenarlardan çıkan
  orandan en çok 2,5 kat uzaklaşılır (`ORAN_SINIRI`; kâğıt olmayan çarpık dörtgende hesap ×95'e gidiyordu).

**Geometri ölçümü** (2000 poz × eğim × mercek; köşe hatası köşegenin %0,1–0,6'sı; kâğıt A4, Letter,
fiş, kart, kare) — oran hatası, ortanca / %95:

| | Eğim | Kenarlardan (eski) | Sabit 26 mm | Tahmin (kullanılan) | EXIF'ten gerçek mercek |
|---|---|---|---|---|---|
| Ana kamera 23–30 mm | 10° | 3,8 / 8,3 | 0,4 / 2,1 | 0,4 / 2,1 | 0,4 / 2,1 |
| | 25° | 12,5 / 23,9 | 0,9 / 3,4 | **0,7 / 3,3** | 0,5 / 2,8 |
| | 40° | 26,4 / 44,9 | 1,7 / 5,4 | **1,0 / 5,6** | 0,6 / 3,6 |
| Çok geniş 13 mm | 25° | 15,6 / 33,4 | 15,6 / 22,3 | **3,3 / 19,6** | 0,4 / 2,5 |
| Tele 50–77 mm | 25° | 9,6 / 16,4 | 5,6 / 8,7 | **5,1 / 8,6** | 0,8 / 5,0 |
| Ana kamera, galeride kırpılmış | 25° | 12,7 / 23,4 | 2,4 / 7,6 | **2,3 / 7,3** | 2,3 / 7,6 |

Salt fotoğraftan mercek (Zhang'ın kapalı formülü, başlangıç değeri olmadan) tek eksende eğimde
kararsız: 25°'de %95 4,8–9,4. EXIF okumak çok geniş ve tele merceği de düzeltirdi; ana kamerada farkı
küçük, WhatsApp'tan gelen fotoğrafta EXIF yok, okuyucu ayrı kod ister — yapılmadı.

**Ayrı sette, uygulamanın kendi koduyla** (kural kesinleştikten sonra üretilen 180 taklit fotoğraf:
gerçek `koseleri_bul`, gerçek `tarama.js`; ana kamera, 150 fotoğraf) — ortanca / en kötü:

| Eğim | 0° | 8° | 15° | 25° | 35° | 45° |
|---|---|---|---|---|---|---|
| Eski | 0,1 / 2,1 | 4,2 / 7,9 | 4,9 / 14,9 | 14,2 / 25,2 | 18,4 / 42,7 | 40,2 / 59,0 |
| Yeni | 0,1 / 1,1 | 0,1 / 0,8 | 0,3 / 0,8 | 0,3 / 5,2 | 0,4 / 2,7 | 1,0 / 4,5 |

Aynı sette yazı okuma (143 sayfa; harf hatası ortanca): 0° 1,8 → 2,7, 8° 0,0 → 0,2, 15° 1,2 → 1,0,
25° 3,8 → 2,9, 35° 7,6 → 3,4, 45° 20,9 → 15,7. Tek tek bakınca 24 sayfa 2 puandan fazla iyileşti, 8'i
kötüleşti (0–15°'de ölçü birkaç piksel değişiyor, iki yöne 2 ↔ 5 sayfa: tanıyıcının gürültüsü);
yanlış çevrilen sayfa yok. Süre 27 → 29 ms (bu Mac); dosya 25°'de
~%10, 45°'de ~%27 büyür (1.28'de eksik kalan pikseller). Gerçek telefon fotoğrafında **cetvelle
ölçülmedi**; mercek bükülmesi (distorsiyon) hesaba katılmaz.

Sınırlar: kâğıdın bir köşesi karenin dışında kalmışsa (kullanıcı köşeyi kenara dayarsa) oran tepeden
çekimde eskisinden biraz kötü olabilir (ortanca 0,8 → 2,3), eğik çekimde yine çok daha iyidir.

## Sınırlar

- En çok 40 sayfa (`AZAMI_SAYFA`), toplam 4,4 MB; sayfa görüntüsü en çok 3 MB, 4096 piksel.
- Köşe için gelen kopya en çok 1,5 MB (`KOSE_AZAMI_BAYT`).
- OpenCV işlev içinde yüklenir: ilk köşe bulmada soğuk açılış bedeli (Word çevirmede ~1,5 sn
  ölçülmüştü, `docs/cevirme.md`).

## Açık

- Gerçek telefon fotoğrafıyla köşe bulma ve dosya boyutu ölçülmedi; HEIC (iPhone galerisi)
  tarayıcının JPEG'e çevirmesine bağlı, açılamazsa "JPEG ya da PNG deneyin" der.
- Taranan sayfada düzenlenecek metin yok (yazı tanıma ayrı iş); imza, vurgu (alan), çizgi olur.
- "Düzenleyicide aç" yolu birleştirmedeki gibi belge hakkına sayılmadan dosya verir
  (`docs/plan-kota.md`).
