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
4. Tarayıcıda: köşeler merkeze %1,5 çekilir (kenar payı), perspektif düzeltme (homografi, çift
   doğrusal örnekleme), uzun kenar en çok 1800 piksel; Belge / Siyah-beyaz işlenir; JPEG 0,85
   (Siyah-beyaz PNG).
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
