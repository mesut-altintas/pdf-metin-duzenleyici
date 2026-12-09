# PDF Metin Düzenleyici

Yüklenen PDF'in sayfalarını gösterir. Değiştirilecek metne tıklanır, yeni hâli
yazılır, sonuç asıl dosyanın görünümünde indirilir. **Yalnız seçilen metnin
değişen harfleri** yeniden yazılır; diğer metin, resim, çizgi, bağlantı ve
açıklamalara dokunulmaz. Uygulama bunu her üretimde ayrıca denetler; dokunulmuş
bir metin bulursa dosyayı üretmez.

PDF hiçbir yere kaydedilmez: sunucuda istek belleğinde işlenir, sonuç
tarayıcıdan indirilir.

Canlı: https://pdf.altintas.biz · Flask + [PyMuPDF](https://github.com/pymupdf/PyMuPDF) · Arayüz Türkçe.

Özellikler: metni yerinde değiştirme, toplu bul ve değiştir, yeni metin ve resim ekleme,
paragraf düzenleme, Word ve Excel'e çevirme, değişiklik listesini kaydet / yükle, telefonda kullanım (PWA),
kullanıcı yönetimi, aylık belge kotası, e-postayla kayıt ve şifre yenileme.

## Yerelde çalıştırma

```bash
python3.11 -m venv .venv
.venv/bin/pip install -r requirements-dev.txt
cp .env.example .env            # SECRET_KEY ve KULLANICILAR'ı doldurun
.venv/bin/python sifre_ozeti.py ahmet    # KULLANICILAR için özet üretir
set -a; . ./.env; set +a; .venv/bin/python app.py   # http://127.0.0.1:5050
```

Testler:

```bash
.venv/bin/python -m pytest tests -q -p no:cacheprovider
```

## Ortam değişkenleri

| Ad | Açıklama |
|---|---|
| `SECRET_KEY` | Oturum çerezini imzalar. Vercel'de zorunlu; yoksa uygulama açılmaz. |
| `KULLANICILAR` | Kalıcı yöneticiler: `ad=özet,ad2=özet`. Özet `sifre_ozeti.py` ile üretilir; şifre hiçbir yere yazılmaz. Sayfadan değiştirilemezler; veritabanına ulaşılamasa da girebilirler. |
| `DATABASE_URL` | Neon Postgres. Diğer kullanıcılar burada; yöneticiler `/yonetim` sayfasından ekler, şifre sıfırlar, pasife alır, yönetici yapar, hesabı kapatıp anonimleştirir. Boşsa yalnız `KULLANICILAR` girer. |
| `KOTA_KAPALI` | `1` ise aylık belge kotası kapalı: sayılmaz, ekranda sayaç çizilmez (`docs/plan-kota.md`). |
| `RESEND_API_KEY`, `EPOSTA_GONDEREN`, `UYGULAMA_ADRESI` | E-posta gönderimi (Resend). Üçü de doluysa "Şifremi unuttum" açık; bağlantılar `UYGULAMA_ADRESI`'nden kurulur (`docs/kayit.md`). |
| `KAYIT_ACIK` | `1` ise herkes e-postayla kayıt olabilir (e-posta da tanımlı olmalı). Varsayılan kapalı. |
| `RECAPTCHA_SITE_KEY`, `RECAPTCHA_SECRET` | "Ben robot değilim" (Google reCAPTCHA v2). İkisi de doluysa kayıt ve şifremi unuttum formlarında kutu çıkar; `ROBOT_DOGRULAMA_KAPALI=1` kapatır. |

## Vercel'e yayın

Flask uygulaması `app.py`'deki `app` nesnesi; Vercel bunu kendisi tanır.
Statik dosyalar `public/static/` altında (Vercel CDN'den sunar).

```bash
vercel link
vercel env add SECRET_KEY production
vercel env add KULLANICILAR production
vercel deploy --prod
```

Sınırlar: Vercel işlevinin istek ve yanıt gövdesi 4,5 MB olduğundan dosya en
fazla 4,4 MB (4.400.000 bayt) ve 40 sayfa olabilir. İşlev süresi 300 sn (Word / Excel'e
çevirme uzun sürebiliyor; ölçümler `docs/cevirme.md`).

## Lisans

Copyright © 2026 Mesut Altıntaş

Bu program özgür yazılımdır: Free Software Foundation'ın yayımladığı **GNU Affero
Genel Kamu Lisansı sürüm 3** (AGPL-3.0) ya da (tercihinize göre) daha sonraki bir
sürümü koşullarıyla dağıtabilir ve değiştirebilirsiniz. Program yararlı olacağı
umuduyla, hiçbir garanti olmadan dağıtılır. Lisansın tam metni: [LICENSE](LICENSE).

AGPL, programı ağ üzerinden sunan herkesin, kullanıcılarına **çalışan sürümün**
kaynak kodunu sunmasını ister. Her sayfanın alt bilgisindeki "Hakkında" sayfası
çalışan sürümün koduna bağlantı verir (`surum.py`: `KAYNAK_DEPO`, `v<SURUM>` etiketi). Kodu kendi sunucunuzda
çalıştırıyorsanız bağlantıyı kendi deponuza çevirin.

Kullanılan PDF kütüphanesi PyMuPDF (Artifex Software) de AGPL-3.0 lisanslıdır. Word ve
Excel'e çevirmede pdf2docx (MIT), python-docx (MIT), openpyxl (MIT), OpenCV (Apache-2.0)
ve NumPy (BSD) kullanılır. Taranmış sayfadaki yazı tarayıcıda tesseract.js (Apache-2.0) ve
Tesseract'ın Türkçe modeliyle tanınır; dosyaları değiştirilmeden `public/static/ocr/` altında,
lisanslarıyla birlikte durur (`public/static/ocr/README.md`).

## Sürümler

Sürüm `surum.py`'de; her yayından önce bir artırılır, buraya yazılır ve açık depoya
`v<SURUM>` etiketiyle gönderilir. Ekranın altında görünür.

| Sürüm | Tarih | Değişiklik |
|---|---|---|
| 1.31 | 10.12.2026 | Word ve Excel'e çevirme düzeltmeleri: ayrışık yazılmış harfler ("O" + ayrı iki nokta) tek harf olur, Excel'de ayrı işaret görünmez ve aramada bulunur; adı "ArialUnicodeMS" olan yazı tipi (iText ile üretilmiş PDF'lerde sık) artık Courier New'e değil Arial'a çevrilir; tabloda yan hücreye taşan karakter (miktarın ardındaki boşluk) fiyat hücresine karışmaz, fiyat sayı olur |
| 1.30 | 09.12.2026 | Excel'e bütün belge: metin, tablo ve resimler sayfadaki yerlerinde, bütün sayfalar tek "Belge" sekmesinde alt alta (her PDF sayfasından sonra yazdırma sayfa sonu); tablo varsa 1.18'in birleşik tabloları ayrıca "Tablolar" sekmesinde. Tablo hücresi kenarı, zemini ve hizasıyla; karışık biçimli satır (kalın etiket + düz değer) biçimiyle; tutar ve tarih gerçek değer. Resimler yerinde ve boyunda, gerektiği kadar küçültülür; Excel dosyası 4,4 MB'ı aşarsa resimler daha da küçültülür ve kullanıcıya söylenir. Tablosuz belge artık hata vermez. Kullanım koşulları güncellendi |
| 1.29 | 01.12.2026 | Taranan sayfanın gerçek oranı: eğik çekilen kâğıt artık yassı çıkmaz; en-boy oranı perspektiften hesaplanır (telefonun görüş açısı fotoğraftan tahmin edilir). 25° eğimde oran hatası ortanca %14 → %0,3 (taklit fotoğraflarla ölçüldü); tepeden çekim değişmedi |
| 1.28 | 01.12.2026 | Taranmış sayfa okuma düzeltmeleri: siyah çizgili tablo ve formlar okunur (1.27'de okunmuyordu), tabloda her hücre ayrı değiştirilir; yan ya da baş aşağı çekilmiş sayfa "Kâğıt belge tara"dan geliyorsa kendiliğinden dik çevrilir, başka PDF'te "Sayfayı döndür" sorulur (indirilen PDF'te de dik çıkar; belge hakkından sayılmaz); okunamayan, çoğu okunamayan ve yazı bulunmayan sayfalar ayrı söylenir, anlamsız satır gösterilmez; değiştirilen satırın rengi asıl mürekkepten (siyah yazı griye çıkmaz); okuma iletisi sayfaların üstünde, telefonda da görünür |
| 1.27 | 30.11.2026 | Yazı tanıma: taranmış sayfa (düzenlenebilir yazısı olmayan) düzenleyicide açılınca yazısı tarayıcıda kendiliğinden tanınır (Türkçe), satırlar tıklanıp değiştirilir; eski satır zemin rengiyle kapatılıp gerçekten silinir, yenisi aynı yere, satırın eninden önerilen boyda ve mürekkep renginde yazılır. Tanıma motoru ve dil verisi bu sitenin kendisinden bir kez iner (~3,6 MB), yazı sunucuya gönderilmez; asıl yazı tipi korunmaz. Yönetim > Kullanım'da "Yazısı tanınan sayfa"; aydınlatma metni ve koşullar güncellendi |
| 1.26 | 29.11.2026 | Kapatma: "Kapat" ile sürüklenen alanın üstü zemin rengi (kutunun çevresindeki kâğıttan), beyaz ya da siyah bir kutuyla kapanır ve altındaki yazı ve görüntü PDF'ten gerçekten silinir (taranmış sayfada fotoğrafın pikselleri de); üstüne "Metin ekle" ile yazılır, yazı boyu kutudan önerilir. Taranmış sayfadaki yazıyı düzeltmenin yolu. Kenara değen sözcük bütünüyle silinir, uyarı verir; silme sunucuda denetlenir. Yönetim > Kullanım'da "Kapatma"; koşullardaki hizmet tanımı güncellendi |
| 1.25 | 29.11.2026 | Kâğıt belge tarama: telefonda kamerayla (bilgisayarda fotoğraftan); kâğıdın köşeleri kendiliğinden bulunur ve elle düzeltilir, eğiklik düzelir; Belge (kâğıt beyazlar, gölge kalkar, renk kalır), Renkli ya da Siyah-beyaz; sayfalar sıralanır, döndürülür, çıkarılır; her sayfa A4'e sığdırılır. "Düzenleyicide aç" ya da "PDF olarak indir" (birleştirmedeki gibi tek belge sayılır); Yönetim > Kullanım'da "Taranan". Fotoğrafın tam boyutlu hâli cihazdan çıkmaz; aydınlatma metni ve koşullar güncellendi |
| 1.24 | 29.11.2026 | PDF birleştirme: yükleme ekranında birden çok PDF seçilir ya da sürüklenir, sırası oklarla değiştirilir; "Düzenleyicide aç" (imza, vurgu, metin değişikliği) ya da "Birleştir ve indir". Sayfa boyutu, döndürme, notlar, form alanları, bağlantılar ve yer imleri korunur; birleştirilmesine izin verilmeyen PDF reddedilir. En çok 20 dosya, 40 sayfa, toplam 4,4 MB. Birleşen belge tek belge sayılır (aynı dosyalar aynı sırayla aynı belge); Yönetim > Kullanım'da "Birleştirilen"; koşullardaki hizmet tanımı güncellendi |
| 1.23 | 29.11.2026 | Vurgu ve çizim: "Vurgula" sürüklenen yerdeki metnin satırlarına okur gibi oturur (yazı olmayan yerde dikdörtgen; sarı, yeşil, pembe, mavi) ve PDF vurgusu olarak eklenir — yazı okunur kalır, yazdırılır; "Çiz" ile düz çizgi (yataya / dikeye yakınsa düzelir, sürükleyerek taşınır) ya da kalemle serbest çizim, sayfaya kalıcı (siyah, lacivert, mavi, kırmızı; ince, orta, kalın). Telefonda çizerken sayfa iki parmakla kaydırılır. Değişiklik listesine kaydedilir; Yönetim > Kullanım'da vurgu ve çizgi ayrı sayılır; koşullardaki hizmet tanımı güncellendi |
| 1.22 | 29.11.2026 | İmza ve resim sayfalar arasında: sürükleyerek başka sayfaya taşınır (gerçek boyu korunur, ekranın kenarında sayfa kayar) ya da ayar penceresinden sayfası seçilir; "Başka sayfalara da ekle" ile bütün ya da seçilen sayfalara (ör. 1-3, 5) aynı yere kopya (paraf), "Bütün sayfalardan kaldır". Kopyalar sunucuya ve PDF'e bir kez gider; sınır 20 farklı resim, kopyalar dahil 200 yerleşim |
| 1.21 | 29.11.2026 | İmza ekleme: ekranda çizerek (siyah, lacivert, mavi; geri al, temizle) ya da kâğıda atılmış imzanın fotoğrafından (zemin temizlenir, imzaya kırpılır); sayfaya resim gibi taşınır ve boyutlandırılır; "Bu cihazda hatırla" isteğe bağlı, imza yalnız tarayıcıda saklanır. İmzanın görüntüsüdür, e-imza değildir (koşullar ve aydınlatma metni güncellendi). Yönetim > Kullanım'da imza sayısı |
| 1.20 | 27.11.2026 | Word / Excel'e çevirme sürerken ekranda gösterge: düğmede dönen simge, kayan çubuk ve geçen süre; uzun sürerse "sayfayı kapatmayın" notu; çevirme sürerken sayfadan çıkışta tarayıcı sorar |
| 1.19 | 26.11.2026 | Word'e çevirme: Chrome'dan yazdırılmış (web sayfası) PDF'lerde sözcük arası boşluklar korunur; yazı tipinin ailesi, kalınlığı ve eğimi PDF'teki tanımından okunur, Word'e yaygın bir yazı tipi adıyla yazılır |
| 1.18 | 26.11.2026 | Word ve Excel'e çevirme: ekrandaki değişiklikler dahil; Excel'de tablolar tek sayfada, sayfalara bölünmüş tablo birleşir, tutar ve tarih gerçek değer olur; aynı belge hakkından sayılır. Kullanım koşulları ve aydınlatma metni buna göre güncellendi |
| 1.17 | 26.11.2026 | Resim ekleme: PNG / JPEG; sürükleyerek taşıma, köşeden oranlı ve kenardan serbest boyutlandırma, 90° döndürme, beyaz zemini kaldırma, saydamlık, resmi değiştirme; değişiklik listesine girer |
| 1.16 | 24.11.2026 | Kullanım koşulları: tüketici olmayanlarla uyuşmazlıkta İstanbul mahkemeleri ve icra daireleri |
| 1.15 | 24.11.2026 | Kayıt ve şifremi unuttum formlarında "Ben robot değilim" (reCAPTCHA v2); aydınlatma metnine Google aktarımı |
| 1.14 | 24.11.2026 | Alt bilgi sadeleşti: kaynak bağlantısı yeni "Hakkında" sayfasına taşındı |
| 1.13 | 24.11.2026 | Kullanım koşulları ve aydınlatma metni yeniden yazıldı (taslak); hesabı kapatıp kişisel veriyi anonimleştirme; kullanım kayıtlarında 2 yıl sınırı; kayıtta 18 yaş beyanı |
| 1.12 | 24.11.2026 | Kaynak kod AGPL-3.0 ile açıldı: alt bilgide çalışan sürümün kaynak bağlantısı, kullanım koşullarında açık kaynak notu |
| 1.11 | 23.11.2026 | Adres pdf.altintas.biz (e-postadaki bağlantılar gönderenle aynı alan adında); eski vercel.app adresi de açık |
| 1.10 | 22.11.2026 | E-postayla kayıt (kapalı, `KAYIT_ACIK` ile açılır), şifremi unuttum, e-postayla giriş, yönetimde kullanıcıya e-posta, kullanım koşulları ve aydınlatma metni taslağı |
| 1.9 | 22.11.2026 | Plan ve aylık belge kotası: hesap tablosu, ücretsiz plan ayda 3 farklı belge, mevcut kullanıcılara sınırsız hediye plan, Yönetim'de plan seçimi ve bu ayın sayısı |
| 1.8 | 22.11.2026 | Giriş (yükleme) sayfasının yeni görünümü: tek odaklı yükleme kartı, gizlilik notu, özellik kartları; telefonda tam genişlik düğme |
| 1.7 | 22.11.2026 | Paragraf düzenleme (yeniden dizme, hizalama, taşmada küçültme/uzatma, kalın sözcükleri koruma) |
| 1.6 | 22.11.2026 | Yeni metin ekleme (belgenin ya da standart yazı tipiyle, sürükleyerek konum, çok satır) |
| 1.5 | 22.11.2026 | Toplu bul ve değiştir (Türkçe büyük/küçük harf, tam sözcük, eşleşme seçimi, geri al) |
| 1.4 | 22.11.2026 | Değişiklik listesini kaydet / yükle (aynı şablona yeniden uygulama) |
| 1.3 | 22.11.2026 | Kullanım ölçümü (Yönetim > Kullanım), sürüm ve telif alt bilgisi |
| 1.2 | 22.11.2026 | Mobil kullanım, yüklenebilir uygulama (PWA), simge; boyut sınırı Vercel'in ölçülen sınırına göre |
| 1.1 | 22.11.2026 | Yönetim sayfası; kullanıcılar Neon'da |
| 1.0 | 22.11.2026 | İlk yayın: PDF metin düzenleme, giriş |

## Belgeler

- [docs/motor.md](docs/motor.md): motorun yöntemi, dayandığı ölçümler, bilinen sınırlar.
- [docs/plan-kota.md](docs/plan-kota.md): planlar, aylık belge kotası, kararlar ve akış.
- [docs/kayit.md](docs/kayit.md): e-postayla kayıt, şifremi unuttum, kötüye kullanım önlemleri.
