# Word / Excel'e çevirme (1.18; Excel'e bütün belge 1.30)

Kod: `pdf_duzenle/cevir.py` (Flask'sız), uç `POST /api/cevir` (`pdf_duzenle/rotalar.py`),
arayüz `public/static/editor.js` ("Word / Excel'e çevirme" bölümü). Testler
`tests/test_cevir.py`, uç `tests/test_uygulama.py`, kota `tests/test_kota.py`.

## Kararlar (kullanıcı, 26.11.2026)

| Konu | Karar |
|---|---|
| Kota | Çevirme aylık belge hakkından sayılır, üretimle aynı parmak iziyle: aynı belgeyi o ay düzenleyip hem Word'e hem Excel'e çevirmek tek hak. Başarısız çevirme sayılmaz; dolu kotada çevirme hiç çalışmaz. |
| Excel düzeni | Tek çalışma sayfası ("Tablolar"). Sayfalara bölünmüş aynı tablo birleşir, tekrarlanan başlık satırı atlanır. Tutar, tarih ve yüzde gerçek sayı / tarih hücresi olur. |
| Excel'e bütün belge (09.12.2026) | Metin, tablo ve resimler sayfadaki yerlerinde aktarılır; bütün sayfalar tek "Belge" sekmesinde alt alta. Tablo varsa yukarıdaki birleşik tablolar ikinci "Tablolar" sekmesinde kalır; tek "Excel'e çevir" düğmesi, kullanıcı seçim yapmaz. |
| Değişiklikler | Ekranda ne görünüyorsa o çevrilir: değişiklik varsa sunucu önce PDF'i üretir (`motor.uygula`), sonra çevirir. Değişiklik yoksa yüklenen dosya olduğu gibi çevrilir. |
| Paket boyutu | Büyük paket (aşağıda) ve soğuk açılış bedeli kabul edildi; yavaşlık hissedilirse OpenCV'siz hafif paket ya da ayrı servis sonra konuşulur. |

## Kütüphane seçimi (ölçüm, 26.11.2026)

- **pdf2docx 0.5.13** (Artifex, **MIT**; eski sürümler AGPL sanılıyordu, paketteki
  LICENSE MIT). Sayfa düzenini, paragrafları, resimleri ve tabloları (çizgili + çizgisiz)
  çözümler; Word dosyasını python-docx ile yazar.
- **Excel de pdf2docx'in tablo bulucusundan.** PyMuPDF'in kendi `find_tables()`'ı
  çizgili faturada doğru, ama yalnız yatay çizgili banka ekstresinde ya hiç bulmuyor
  (`lines`) ya da sözcükleri hücrelere bölüyor (`text`: "MAAŞ ÖDE | MESİ"). pdf2docx aynı
  ekstrede 110 hareketi hücre hücre doğru buldu.
- pdf2docx OpenCV ve NumPy'ı zorunlu çeker (OpenCV yalnız vektör çizimleri resme
  kırpma ve resim döndürmede kullanılıyor). OpenCV 4.14 seçildi: Linux paketi açılmış
  153 MB (5.1: 172 MB).

## Vercel ölçümleri (önizleme yayını, fra1, 1 vCPU)

| Ölçüm | Değer |
|---|---|
| Paket | 325 MB → Vercel "exceeds the standard size; optimizing dependencies" kipine geçiyor (işlev 68 MB + bağımlılıklar çalışma anında). main: 81 MB, bu kip yok. |
| Soğuk açılış, giriş sayfası | main 1,8–2,2 sn → çevirmeli 3,4–3,6 sn (ikişer örnek). Sıcakta fark yok (0,3 sn). pdf2docx yalnız ilk çevirmede yüklenir; fark paketin kendisinden. |
| 3 sayfalık ekstre | Word 6,8 sn (ilk yükleme dahil), Excel 3,1 sn |
| 30 sayfalık ekstre (1.100 satır) | Word 61 sn, Excel 27 sn. Bu Mac'te 21 / 10 sn: sunucu ~3 kat yavaş. Word'de yazım (python-docx) çözümleme kadar sürüyor. |
| Düz metinli iki sütunlu rapor | Word 1 sn |

60 sn'lik işlev sınırında 30 sayfalık Word 504 aldı → `vercel.json` `maxDuration`
300 (projenin Fluid varsayılanı da 300). `cevir.SURE_BUTCESI` = 120 sn çözümleme
bütçesi: aşılırsa yarım dosya gönderilmez, "süre sınırı" hatası (kod `sure`) döner.
Sayfa sınırı düzenleyiciyle aynı (40).

Önizlemede ölçmek için: ortam değişkenleri yalnız Production'da, önizlemede giriş için
`vercel deploy --env KULLANICILAR=… --env SECRET_KEY=…` (yalnız o yayına). Önizlemeler
Vercel girişiyle korunuyor; `vercel curl` projede kalıcı bir "Protection Bypass for
Automation" anahtarı açar — açılırsa ölçümden sonra iptal edilir
(`PATCH /v1/projects/<id>/protection-bypass` `{"revoke": …}`).

## Word

- Bağlantı: pdf2docx bağlantıyı `w:r > w:hyperlink > w:r` diye yazıyor (OOXML şemasına
  aykırı). `_baglanti_ekle` yerine geçer: bağlantı paragrafın doğrudan çocuğu.
- Yalnız `http(s)` ve `mailto:` bağlantısı taşınır; `file:`, UNC, `javascript:` gibi
  adreslerin metni düz yazı kalır (Word'de tıklanınca zarar verebilir).
- pdf2docx'in sayfa döngüsü çözümlenemeyen sayfayı **sessizce** atlıyor; kendi döngümüz
  var: atlanan sayfa uyarıya yazılır ("Şu sayfalar çevrilemedi ve dosyada yok: 2."),
  hepsi atlanırsa hata.
- Seçilebilir metni olmayan (taranmış) PDF: uyarı — sayfalar resim olarak geçer, OCR yok.
- python-docx şablonunun yazar / açıklama ("python-docx") alanları boşaltılır.
- pdf2docx yüklenirken kök kaydediciye `basicConfig(level=INFO)` uyguluyor; yükleme
  anında köke geçici boş işleyici konur, uygulamanın log düzeyi değişmez.

### Chrome / web sayfası PDF'leri (1.19)

Ölçüm, 26.11.2026, Chrome'dan yazdırılmış 22 sayfalık bir web sayfası:

- Sözcük arası boşluk ayrı bir parçada (Skia boşluğu ayrı bir Type3 yazı tipinden çiziyor);
  pdf2docx yalnız boşluk olan parçayı atıyordu → "sözcüklerbirbirineyapışık". Bir metin parçasının
  ardındaki boşluk parçası artık korunur (`Spans.restore` yaması).
- Yazı tipleri Type3: MuPDF adı "Type3 (9 0 R)", kalın / eğik bayrağı boş. Aile, kalınlık
  (`FontWeight` ≥ 600) ve eğim `FontDescriptor`'dan okunur (`RawPageFitz._preprocess_text`
  yaması). Bu belgede 151 Type3 yazı tipi: IBM Plex Sans 400 / 700, Archivo SemiBold.
- Word'e yazılan ad: yaygın yazı tipiyse kendisi ("Calibri-Bold", "TimesNewRomanPSMT"
  tanınır), değilse türüne göre Arial / Times New Roman / Courier New (web yazı tipleri
  çoğu bilgisayarda yok, Word rastgele bir yazı tipine düşüyordu).
- Kalan sınır: kartlar, rozetler ve akış şeması gibi çizimler Word'de ayrı resim ve
  tablo olarak geliyor; metinle hizaları kayabiliyor. pdf2docx'in yapısı gereği; web
  sayfası düzeni Word'ün akan metin düzenine birebir oturmuyor.

## Excel: "Tablolar" sekmesi (1.18)

- Tablo: en az 2 satır ve 2 sütun (çerçeveli tek hücreli metin kutusu tablo sayılmaz).
- Birleştirme: sütun sayısı aynı ve (a) ilk satırı grubun başlığıyla aynı (başka
  sayfada) — başlık atlanır — ya da (b) sayfanın ilk tablosu, önceki sayfanın son
  tablosunun devamı ve sütun sınırları 3 pt içinde. Başka tablolar arasında bir boş satır.
- Birleşik hücreler korunur; her tablonun ilk satırı kalın; sütun eni en uzun metinden
  (8–60).
- Sayı biçimi belgeden okunur: açık örnekler sayılır ("12,50" Türkçe, "12.50"
  İngilizce; tarihler sayılmaz), "1.250" gibi iki yana çekilebilen değer çoğunluğa göre,
  eşitlikte Türkçe.
- Sayı olmayanlar metin kalır: baştaki sıfır ("0012"), 9 haneden uzun tam sayı (VKN,
  hesap no), 15 haneden uzun, geçersiz tarih, İngilizce belgede "/" ile tarih (ay / gün
  belirsiz).
- Para birimi biçime yazılır (`#,##0.00 "TL"`, `"$"#,##0.00`); parantezli tutar eksi;
  "%18" → 0,18 (`0%`).
- `=` ile başlayan metin formül olmaz (hücre türü açıkça metin).
- 1.30'a kadar tablo yoksa hata veriyordu (kod `tablo_yok`; canlıda 26.11.2026'da bir kez, 3,5 MB'lık
  belgede). 1.30'dan beri tablo yoksa dosyada yalnız "Belge" sekmesi olur.

## Excel: "Belge" sekmesi — bütün belge (1.30)

Kod: `cevir._sayfa_ogeleri` (pdf2docx'in çözümlemesinden düz veri), `_belge_sayfasi` (yerleşim),
`excel` (sekmeler, boyut sınırı). Çözümleme Word ve "Tablolar" ile aynı (`_cozumle`), bir kez yapılır.

### Yerleşim

- Satır ve sütun sınırları sayfadaki konumlardan (pt). **Sütunlar bütün belgede ortak**, satırlar
  sayfa sayfa; her PDF sayfasının sonunda yazdırma sayfa sonu (Excel'den yazdırınca sayfalar
  PDF'teki gibi bölünür, sayfa enine sığdırılır). Kılavuz çizgileri kapalı.
- Satır yüksekliği pt (Excel'in birimi). Sütun eni: dosyadaki en = piksel / 7 (Calibri 11'in rakam
  eni; 5 px dolgu bu sayının içinde, ECMA-376 §18.3.1.13), 7 px'ten dar sütun 12 px'lik birimle.
  İlk yazımda dolgu iki kez düşülmüştü, her sütun ~4 pt dar çıkıyordu; resim konumu testi
  yakaladı (`test_excel_belge_resim_pdfteki_yerinde_ve_boyunda`).
- **Metin satırı** başladığı sütunda, alt kenarının düştüğü satırdaki hücreye (alta yaslı) yazılır;
  sağdaki boş hücrelere taşar. Satır sınırları tablo kenarları + metin satırlarının alt kenarları.
  Yan yana iki satırın alt kenarı satır boyunun üçte birinden yakınsa aynı sınırda buluşur
  (`SATIR_BULUSMA`): yoksa aradaki ince satır metni Excel'de keser.
- Excel satırı en çok 409 pt: daha uzun boşluk eşit parçalara bölünür (`AZAMI_SATIR_PT` = 400).
- **Tablo hücresi** ızgaraya oturur; birden çok satır / sütun kaplıyorsa birleştirilir. Kenar çizgisi
  (kalınlık > 1,6 pt kalın), zemin rengi ve paragraf hizası (pdf2docx'in bulduğu sol / orta / sağ)
  PDF'teki gibi. Hücre metni görünen satır satır (`\n`, satır kaydırma açık); aynı hizadaki satır
  parçaları (ör. düzenlenen sözcük ayrı satır nesnesi olur) tek satırda birleşir.
- **Biçim:** tek biçimli satırın yazı tipi, boyu, kalınlığı, eğimi ve rengi hücreye; satırda birden
  çok biçim varsa (kalın etiket + düz değer, mavi bağlantı sözcüğü) zengin metin. Yazı tipi adı
  Word'deki gibi yaygın bir eşine çevrilir (`yazi_tipi_adi`).
- **Sayı / tarih:** tek biçimli tek satır `deger`den geçer (Tablolar ile aynı kural; belgenin yereli
  bütün metinden). Tek başına tutar / tarih Excel'de taşmadığı için ("####") PDF'teki sağ kenarına
  kadar birleştirilir, sola yaslı. `=` ile başlayan metin formül olmaz.
- Aynı hücreye düşen iki metin (olmaması beklenir) sağdaki ilk boş hücreye (en çok üç adım), yer yoksa
  dolu hücrenin metnine eklenir: metin düşmez (`test_excel_ayni_yere_dusen_metin_kaybolmaz`).
- **Resim** hücreye bağlı (`OneCellAnchor`): hücre içi kayıklığı ve boyutu pt'den; hücre
  boyutları değişse de resmin boyu değişmez. Kaynaklar: satır içi resim, resim bloğu, tablo
  hücresindeki resim ve üstüne metin binen "yüzen" resim (kaşe, filigran). pdf2docx eğrili
  vektör çizimleri (logo, grafik, kalem izi, eğik çizgi) zaten resme çeviriyor; onlar da gelir.

### Resimler ve dosya boyutu

- pdf2docx her resmi PNG veriyor (fotoğraf PNG'de JPEG'in birkaç katı). Görüneceği boyutta 200 dpi'den
  büyükse küçültülür; saydamsız ve 30 KB'tan büyük PNG, daha küçükse JPEG (kalite 85) olur;
  saydam resim PNG kalır.
- Dosya yanıt sınırını (4,4 MB, uç `azami` olarak verir) aşarsa resimler 150, 100, 72 dpi ile
  yeniden yazılır (çözümleme yinelenmez); kullanıcıya "resimler küçültüldü" uyarısı. 72 dpi'de de
  sığmazsa uç bugünkü gibi 413 ("Excel dosyası N MB; … sınırı aşıyor") döner.
- **Pillow eklenmedi:** openpyxl Pillow'u yalnız resmin biçimini ve boyutunu okumak için çağırıyor;
  ikisi PyMuPDF'ten biliniyor (`_xl_resim`). Paket boyutu değişmedi.
- Seçilebilir metni olmayan (taranmış) belge: sayfa resmi gelir, uyarı "sayfalar Excel'e resim olarak
  aktarıldı" (OCR yok). Hiçbir sayfada metin, tablo ya da resim yoksa hata, kod `icerik_yok`.

### Ölçümler (09.12.2026, bu Mac; sunucu ~3 kat yavaş, 26.11 ölçümü)

| Belge | PDF | Excel | Süre |
|---|---|---|---|
| Resimli rapor (logo, fotoğraf, grafik, tablo; 2 sayfa) | 2,1 MB | 32 KB | 0,3 sn |
| Chrome ekstresi (3 sayfa, 110 hareket) | 201 KB | 12 KB | 1,0 sn |
| Chrome faturası | 70 KB | 6 KB | < 0,1 sn |
| 3 sayfa sıkışmayan fotoğraf (en kötü durum) | 10,3 MB | 200 dpi 11,3 MB → 150 dpi 4,8 MB → 100 dpi 1,7 MB | 3,3 sn |
| Taranmış tek sayfa | 1,1 MB | 1,2 MB | 0,2 sn |

Microsoft Excel'de (Mac) açılıp bakıldı: rapor, fatura ve ekstrede metin, tablo, resimler ve grafik
yerinde; faturadaki çerçeveli kutu üç satır, etiketler kalın, zemin renkli. (Mac'in hızlı önizlemesi
xlsx'teki resimleri göstermiyor.)

### Düzenleyicideki işaretler (ölçüldü 09.12.2026)

- Vurgu: pdf2docx dolgulu dikdörtgeni tek hücreli tablo sayıyor; satırın hücresi vurgu renginde
  zeminle gelir (sözcüğün bir kısmı vurgulansa da bütün hücre).
- Kalem izi ve eğik çizgi resim olarak gelir; **yatay ve dikey çizgi gelmez** (pdf2docx onları tablo /
  metin çizgisi sayıp resme çevirmiyor). Arayüz Excel'e çevirince çizgi varsa bunu söyler.

### Sınırlar

- Tablo dışındaki çizgiler (ayırıcı çizgi) ve yalnız dikdörtgenlerden çizilmiş grafik (sütun grafiği)
  aktarılmaz. Üstünde yazı olan dolgulu şerit ise tek hücreli tablo sayılır, yazı zemin rengiyle
  gelir (beyaz yazı okunur). Üçü de ölçüldü, 09.12.2026.
- Paragrafın her satırı ayrı hücre (Excel'de sayfa düzeni böyle korunuyor).
- Excel'in yazı tipi PDF'tekinden geniş olabilir: komşu hücre doluysa satırın sonu kesik görünür.
- Sağa yaslı metin başladığı yerden yazılır (sola yaslı).
- İç içe tablonun hücreleri dış hücrenin içinde satır satır metin olur.

## Bir kullanıcı PDF'inde üç kusur (1.31, ölçüldü 10.12.2026)

Kullanıcı 1.30'da bir PDF'i (iText 2.0.8 ile üretilmiş, yazı tipi ArialUnicodeMS) Excel'e çevirdi:
"garip bir karakter çıkıyor". Üçü de Word'de de vardı; düzeltmeler çözümlemede, ikisine birden.

- **Ayrışık harf.** Teklif metninde dört sözcük ayrışık yazılmış ("O" + U+0308 birleşen iki nokta,
  "s" + U+0327). MuPDF işareti ayrı karakter veriyor; Excel ayrı işaret gösteriyor, sözcük aramada
  bulunmuyordu. PDF'in kendisinde de büyük "Ö" noktasız "O" görünüyor: kaynak, PDF'i üreten
  sistemdeki metin (yapıştırılmış olabilir). `_harfleri_birlestir`: ham karakter düzeyinde,
  birleşen işaret önceki harfe NFC ile katılır ("Ö", "ş"), kutusu birleşir.
- **Yazı tipi.** `yazi_tipi_adi` "ArialUnicodeMS"in içindeki "code"u ("Uni**code**") programcı yazı
  tipi sayıp Courier New veriyordu — Word'de 1.19'dan beri, bu yazı tipli her PDF daktilo
  yazısıyla geliyordu; Courier geniş olduğu için yan hücre doluysa satır sonu kesik görünüyordu.
  Ad sözcüklerine ayrılır ("Arial", "Unicode", "MS"); yaygın bir aileyle başlayan ad o aile olur,
  tür sözcükleri (mono, courier, code, consol…) ayrı sözcük olarak aranır.
- **Komşu hücreye taşan karakter.** Miktar "1" ile fiyat aynı metin nesnesinde; MuPDF aradaki 8 pt'lik
  boşluğu bir boşluk karakteri yapıp ikisini tek satır veriyor, boşluk sütun çizgisini aşıyor.
  pdf2docx satırı Miktar'a ve fiyat hücresine de koyuyordu: "1 $12,500.00", sayı değil (Tablolar,
  Belge, Word). `_hucre_tasmalari` (çözümlemeden sonra): karakterin ortası başka bir hücredeyse o
  hücreye aittir, buradan atılır; hiçbir hücreye düşmüyorsa kalır. pdf2docx tablo dışına taşan
  yazıyı hücreye zaten koymuyor (ölçüldü); bu ikinci kural güvence, testi elle eklenen karakterle.
  Sentetik çoğaltma: `TJ` dizisinde -600 boşluk (`_tasan_bosluklu_tablo`); ayrı `Tj`/`Td` ile
  MuPDF satırları birleştirmiyor, kusur çıkmıyor.

## Ekranda bekleme göstergesi

Kullanıcı (27.11.2026): büyük dosyada yalnız düğme pasifleşiyor, işin sürdüğü görülmüyor.
Önceden yalnız PDF düğmelerinin altında soluk, sabit bir satır vardı.

- Tıklanan düğmede dönen simge ve "Çevriliyor…"; altında kayan çubuk ve geçen süre
  ("Word dosyası hazırlanıyor · 0:37").
- 20 sn'den sonra: "N sayfalık belgede çevirme bir iki dakika sürebilir. Sayfayı kapatmayın."
- Çevirme sürerken sekme kapatılır ya da sayfadan çıkılırsa tarayıcı sorar: sunucu işi
  bitirirse hak sayılır ama dosya inmez.
- **Yüzde yok:** sunucu ilerleme bildirmiyor; yüzde uydurma olurdu. Gerçek sayfa ilerlemesi
  ("Sayfa 8 / 22") sunucunun yanıtı akışla göndermesini ister (yanıt biçimi, hata ve kota
  başlıkları değişir) — gerekirse ayrı iş.
- Gösterge telefonda kapanan panelin (`yan-govde`) dışında, düğmelerle aynı yerde
  (`test_cevirme_gostergesi_gizli_baslar_ve_kapali_panelde_de_gorunur`). Saniye sayacı
  ekran okuyucuya okunmaz (`aria-hidden`).

## Kullanım kaydı

Olay türleri `word`, `excel`; hata kodları `tablo_yok` (1.30'a kadar), `sure`, `icerik_yok` (1.30). Yönetim > Kullanım'da
"Çevrilen" sütunu. Dosya adı ve içerik yine yazılmaz.

## Açık

- Excel'e bütün belge (1.30) sunucuda ölçülmedi: çözümleme 1.18'deki gibi, yazım ve resim
  küçültme bu Mac'te en çok 3,3 sn (sıkışmayan fotoğraf); 30 sayfalık ekstrede süre canlıda izlenmeli.
- Gerçek kullanıcı belgeleriyle kalite (özellikle çok sütunlu düzen ve grafikli
  belgeler Word'de) canlıda henüz denenmedi.
- Soğuk açılış bedeli (~1,5 sn) kullanım verisiyle izlenmeli.
