# Vurgu, düz çizgi ve kalem (1.23)

Araç çubuğunda **Vurgula** ve **Çiz** (Düz çizgi / Kalem). Kod: `public/static/isaret.js`
(saf işlevler), `public/static/editor.js` "Vurgu, düz çizgi ve kalem (1.23)" bölümü,
`pdf_duzenle/motor.py` "çizgi, kalem, vurgu (1.23)" bölümü.

## Kullanıcı kararları (29.11.2026)

| Soru | Karar |
|---|---|
| Vurgu PDF'e nasıl yazılsın? | **PDF vurgusu** (Highlight açıklaması). Alıcı Acrobat gibi okuyucularda silebilir. |
| Vurgu renkleri | Sarı, yeşil, pembe, mavi |
| Çizgi aracı neleri çizsin? | **Düz çizgi + serbest kalem**. Ok ucu seçilmedi (bu kapsamda yok). |
| Çizgi PDF'e nasıl yazılsın? | **Sayfaya kalıcı** (içerik; imza ve resim gibi), alıcı silemez. |
| Çizgi renkleri, kalınlık | Siyah, lacivert, mavi, kırmızı (siyah / lacivert / mavi imzayla aynı ton); ince 1, orta 2, kalın 4 pt |
| Kullanım sayımı | Ayrı: `kullanim_olayi.vurgu`, `kullanim_olayi.cizgi` (düz çizgi + kalem), Yönetim > Kullanım'da "Vurgu", "Çizgi" |

## Ölçümler (PyMuPDF 1.28.2, 29.11.2026)

- **Vurgu açıklaması:** `add_highlight_annot` → Multiply karışımı, yazdırma bayrağı açık;
  altındaki siyah yazı siyah kalır (piksel 0,0,0), kayıttan sonra açıklama durur, metin
  okunur kalır.
- **Kalıcı yarı saydam dikdörtgen** (`draw_rect(fill_opacity=0.4)`): siyah yazı koyu zeytine
  döner (101,91,0) — bu yüzden vurgu kalıcı yazılmadı. `doc.bake()` yazıyı siyah tutuyor ama
  belgedeki **bütün** açıklamaları (kullanıcının var olan notlarını da) içeriğe gömüyor;
  `_set_opacity` karışım kipini yok sayıyor. Kalıcı vurgu istenirse düşük seviyeli içerik
  yazımı gerekir (ayrı iş).
- **Döndürülmüş sayfa:** açıklama içerik (döndürülmemiş) düzleminde. Dörtgen ekrandaki
  köşelerden `quad * derotation_matrix` ile kurulur; normalize edilmiş dikdörtgenden kurulunca
  köşe sırası yazının yönünü kaybediyor, vurgu satırın üstüne ve altına taşan bir oval
  çiziliyordu (test: `test_donmus_sayfada_vurgu_yazi_yonunde`).
- **Word'e çevirme (pdf2docx):** saf sarı sözcük vurgusu Word vurgusu, öbür renkler ve tam
  satır aynı renkte gölgelendirme olur — ikisi de Word'de renkli zemin. Çizgi ve kalem izi
  Word'e geçmez (iki yazım yolunda da ölçüldü); arayüz Word'e çevirince bunu söyler.
- **Excel'e çevirme (1.30, ölçüldü 09.12.2026):** vurgu satırın hücresine zemin rengi olur;
  kalem izi ve eğik çizgi resim olarak gelir, yatay ve dikey çizgi gelmez; arayüz söyler
  (`docs/cevirme.md`).

## Vurgunun satıra oturması

Sürüklemenin başı ve sonu gönderilir (`bas`, `son`); kutular sunucuda hesaplanır.

1. Satır = aynı blok + satırdaki parçalar (kimlik `sayfa-blok-satır-parça`'nın ilk üçü).
   Ekranda yatay olmayan satır girmez (analizde `dikey: true`).
2. Sürüklenen kutuya yüksekliğinin en az %40'ı kadar giren ve yatayda kutuya değen satırlar
   seçilir; dikey örtüşmesi %50 olan satırlar (tablo hücreleri) bir **sıra** sayılır.
3. Tek sıra: iki nokta arası. Birden çok sıra: ilk sıra üstteki noktadan sona, aradakiler tam,
   son sıra baştan alttaki noktaya (metin seçer gibi).
4. Satırda ortası aralıkta kalan harfler vurgulanır (uçtaki boşluk girmez); yükseklik satırın.
5. Hiç satır yoksa (taranmış sayfa, resim) sürüklenen kutunun kendisi, en az %1 × %0,5 ise.

Kural iki dilde yazılı: `isaret.js` (ekrandaki önizleme; harfler eşit enli sayılır, tahmin)
ve `motor._vurgu_araliklari` (PDF; gerçek harf kutuları). Seçim kuralının aynı kaldığını
`test_satir_kurali_tarayicidakiyle_ayni` 400 rastgele vakada iki dili karşılaştırarak sınar.
Ekrandaki önizleme ile PDF arasında harf kadar fark olabilir; metin düzeltilmişse vurgu,
PDF'te düzeltilmiş metnin harflerine oturur (ekranda asıl metnin).

## Çizim

- Düz çizgi 4°'den yatıksa yataya / dikeye oturur (açı sayfanın gerçek ölçüsünden).
- Kalem izi Ramer–Douglas–Peucker ile 0,3 pt sapmayla sadeleşir; 2000 noktayı aşarsa tolerans
  ikiye katlanarak yeniden. 2 pt'den kısa iz yok sayılır (yanlışlıkla dokunma).
- Sunucuda kırık çizgi (`draw_polyline`, yuvarlak uç ve köşe), resimlerden sonra; ardından
  dokunulmayan harflerin yerinde olduğu denetlenir.
- Kipteyken sayfadaki metin, resim, eklenen metin tıklanmaz. Düz çizgi kipinde var olan
  çizgiyi sürüklemek taşır; tıklamak ayarlarını açar (her kipte). Vurgu taşınmaz.
- Telefonda kipteyken sayfa iki parmakla kaydırılır (`touch-action: none` yalnız kipte;
  ikinci parmak çizimi bırakır). Kip Bitti, Esc ya da düğmeye yeniden basınca kapanır;
  Ctrl/Cmd+Z ve "Geri al" son ekleneni kaldırır.

## Sınırlar

`motor.AZAMI_ISARET` 300 işaret, `AZAMI_NOKTA` 2000 nokta (bir kalem izi),
`AZAMI_TOPLAM_NOKTA` 20 000; kalınlık 0,5–12 pt. Tarayıcı (`editor.js`) ve değişiklik
listesi (`liste.js`) aynı sınırları uygular. İşaretler JSON olarak istek gövdesine girer ve
4,4 MB sınırına sayılır.

Vurgu açıklama olduğu için PDF'in "not ekleme" izni de gerekir (yoksa `kod='izin'`);
çizgi için değiştirme izni yeter.

## Açık

- Gerçek telefonda (parmakla çizim, iki parmakla kaydırma) denenmedi; tarayıcıda sentetik
  dokunma olaylarıyla denendi.
- Ok ucu, kalıcı vurgu, vurguyu taşımak: istenmedi.
