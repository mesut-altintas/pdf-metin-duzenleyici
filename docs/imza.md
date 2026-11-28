# İmza ekleme (1.21)

Kod: `public/static/imza.js` (saf işlevler), pencere ve yerleştirme `public/static/editor.js`
("İmza (1.21)" bölümü), şablon `templates/editor.html` (`#imza-pencere`). Sunucu tarafında
imza ayrı bir yol değildir: sayfaya **resim** olarak girer (`motor._dogrula_resim`,
`_sayfaya_resim_koy`); `imza: true` işareti yalnız uyarı metninde ("eklenen imza") ve kullanım
sayısında kullanılır. Testler `tests/js/imza.test.cjs`, `tests/js/liste.test.cjs`,
`tests/test_uygulama.py`, `tests/test_kullanim.py::test_imza_ayrica_sayilir`.

## Kararlar (kullanıcı, 29.11.2026)

| Konu | Karar |
|---|---|
| Kapsam (ilk adım) | Ekranda çizerek imza + kâğıda atılmış imzanın fotoğrafından imza. Yazarak imza (el yazısı yazı tipi) sonraki adım: Türkçe harfleri çizen, lisansı uygun yazı tipi ve paket boyutu önce ölçülür. |
| Hukuki değer | Görsel imza; 5070 sayılı Kanun'daki güvenli elektronik imza değildir. Pencerede ve koşullarda açıkça yazar; "geçerli imza" gibi söz verilmez. Gerçek e-imza (akıllı kart / mobil imza) önerilmedi. |
| Saklama | Sunucuda saklanmaz. "Bu cihazda hatırla" **kapalı** gelir; işaretlenirse imza yalnız tarayıcının yerel deposunda (`pdfed-imza:<kullanıcı adı>`). "Bu cihazdan sil" ile silinir. |
| Kalem renkleri | Siyah `#16181d`, lacivert `#1b2a5e`, mavi `#1f49c4`; siyah seçili gelir. |
| Kullanım kaydı | İmza ayrıca sayılır: `kullanim_olayi.imza` (yalnız sayı). `resim` sütunu imzaları da içerir. Yönetim > Kullanım'da "Eklenen imza" ve "İmza" sütunu (yalnız başarılı PDF üretimi). |
| Kota | Değişmedi: imza eklenen belge aylık haktan bir kez sayılır. |

## Çizim

- Fare, parmak ve kalem (stylus). Kalınlık hızdan (hızlı çizgi incelir, 1,2–3,4 CSS pikseli,
  önceki kalınlıkla yumuşatılır); kalemde basınçtan. Noktalar orta noktalarından ikinci derece
  eğriyle birleşir. `getCoalescedEvents` varsa ara noktalar da alınır.
- Renk bütün imzaya uygulanır (renk değişince çizim yeniden boyanır). "Geri al" son çizgiyi,
  "Temizle" hepsini siler. Tek nokta imza sayılmaz ("Sayfaya yerleştir" kapalı kalır).
- Dışa aktarım: çizgilerin kutusu (kalınlık + 4 piksel pay) en çok 3 kat keskinlikte
  (1600 piksele kadar) saydam PNG.
- Sayfadaki ilk en: çizim alanının tamamı sayfa eninin %40'ı sayılır
  (`ImzaCiz.sayfaEni`, %5–40); kısa paraf küçük, uzun imza büyük konur. Fotoğraftan gelen
  imza sayfa eninin %25'i.
- Tuval ekranın piksel yoğunluğunda kurulur; pencere daralıp genişlerse çizim yeni ene
  ölçeklenir.

## Fotoğraftan

Ölçüm (29.11.2026, tarayıcıda, 1200×800 gölgeli ve gürültülü sahte fotoğraf):

| Yöntem | Saydam zemin | Kırpılan boyut | PNG |
|---|---|---|---|
| Resim eklemenin "beyaz zemini kaldır"ı (245 / 205 eşikleri) | %11; kalan zemin yarı saydam | 973×800 (neredeyse tamamı) | ~2 MB |
| Zemin düzleme + `murekkebiAyir` (215 / 150) | %92,5 | 744×272 | 63 KB |

- Zemin karo karo ölçülür (parlaklığın 90. yüzdeliği, karo ≈ uzun kenarın 1/12'si) ve karo
  merkezleri arasında doğrusal geçişle bölünür: gölge ve sarı ışık kâğıdı griye çekmez.
  Kalın mürekkepli karo zemin sanılmasın diye alt sınır: bütün resmin zemininin %60'ı.
- Sonra parlaklık 215 ve üstü saydam, 150 ve altı opak, arası kademeli.
- Kırpma: 8×8 hücrelerde en az %20 opak piksel olan hücreler; kutu her yandan bir hücre
  genişler (çizginin eşiğe varmayan ucu kırpılmasın), sonra %4 pay. Tek tük toz sayılmaz.
- Sonuç en çok 1000 piksele küçültülür (yerel depoya da sığsın).
- Koyu iz bulunamazsa: "Fotoğrafta koyu bir iz bulunamadı…" — dosya eklenmez.

## Sayfalar arası: taşıma ve kopyalama (1.22)

Kullanıcı (29.11.2026): imza sayfalar arasında taşınamıyordu; "ikisini de yap" (sürükleyerek
taşıma + başka sayfalara kopyalama). Resimler için de aynı.

- **Sürükleme:** taşırken başka sayfanın üstüne gelinirse resim o sayfaya geçer. İşaretçi
  `#sayfalar`'a bağlanır (resim sayfa değiştirince bağ kopmasın); bu yüzden bırakınca gelen
  tıklama kabın kendisine düşer ve yutulur (`resimDokunusu`, yalnız `e.target === #sayfalar`).
  Ekranın üst / alt kenarında (telefonda alttaki panelin üstünde) sayfa kendiliğinden kayar.
- **Gerçek boy korunur:** bütün sayfalar ekranda aynı ende çizildiği için oran sayfanın pt
  boyundan (`sayfaBilgi.pt`); `ResimGeo.baskaSayfaya`. Dik → yatay sayfada imza ekranda küçülür
  (tarayıcıda ölçüldü: 111 → 78 piksel = 595 / 842).
- **Ayar penceresi:** sayfa seçimi; "Başka sayfalara da ekle" — bütün sayfalara ya da "1-3, 5"
  gibi seçilenlere aynı yere kopya, olan sayfa atlanır ("2 sayfaya eklendi. 1 sayfada zaten
  vardı."); "Bütün sayfalardan kaldır (N)". Kopya ayrı bir resimdir (tek tek taşınır, kaldırılır);
  aynı kaynağı paylaşanlar "kopya" sayılır.
- **Bir kez gönderim:** pişirme önbelleği kaynak + ayar başına ortak; kopyalar aynı Blob'u
  paylaşır, sunucuya bir dosya gider, öbürleri `dosya` ile bağlanır (tarayıcıda ölçüldü: üç
  yerleşim, bir `resim_r1` alanı).
- **PDF'te bir kez:** PyMuPDF aynı resmi PDF'e bir nesne olarak yazar (ölçüldü: 30 sayfaya aynı
  PNG → tek resim nesnesi; 1 sayfada 21,9 KB, 30 sayfada 32 KB).
- **Sınırlar:** en çok 20 **farklı** resim (içerikten), kopyalar dahil en çok 200 yerleşim
  (`motor.AZAMI_RESIM`, `AZAMI_YERLESIM`; arayüz ve değişiklik listesi aynı).
- Kullanım kaydında `imza` ve `resim` yerleşim sayısıdır: her sayfadaki paraf ayrı sayılır.
- Değişiklik listesinde her kopya kendi kaynağıyla yazılır (dosya büyür; yükleme sınırı 30 MB).

## Sınırlar (bilerek açık)

- Fotoğrafın kenarında koyu bir şey (masa kenarı, parmak, gölge şeridi) varsa o da imzaya
  girer ve kutuyu büyütür; kullanıcı fotoğrafı imzaya yakın kırpmalı (pencerede yazar).
- Kurşun kalem ve çok açık mavi mürekkep 150–215 arasına düşer: yarı saydam çıkar.
- Telefonda gerçek parmakla çizim yalnız masaüstü tarayıcının telefon görünümünde denendi
  (dokunma olayları fare olarak geldi); gerçek telefonda denenmedi.
- Değişiklik listesi kaydedilirse imza görüntüsü o dosyanın içine yazılır (resimler gibi);
  dosya kullanıcının cihazına iner (aydınlatma metninde yazar).
