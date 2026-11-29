# Kapatma (1.26)

Araç çubuğunda **Kapat**: sürüklenen alanın üstü kapanır ve altındaki yazı ve görüntü PDF'ten
silinir; üstüne "Metin ekle" ile yeni yazı yazılır. Taranmış sayfada ("kâğıt belge tara") yazıyı
düzeltmenin yolu budur: taranmış sayfada değiştirilebilir harf yok, yazı fotoğrafın içinde.

Kod: işaret altyapısı (`docs/isaret.md`) yeni tür `kapat` (iki nokta: `bas`, `son`); sunucu
`motor._sayfaya_kapat`; tarayıcı `editor.js` "Vurgu, düz çizgi ve kalem" bölümü, `isaret.js`
`zeminRengi`, `kutuYaziBoyu`.

## Kullanıcı kararları (29.11.2026)

| Soru | Karar |
|---|---|
| Kapatılan alanın altı | **Gerçekten silinir** (PDF karartması). Kişisel bilgi gizlemek için de güvenli. |
| Renk | **Zemin rengi** (varsayılan, kutunun çevresindeki kâğıttan), **beyaz**, **siyah** |
| Kullanım | Ayrı sayılır: `kullanim_olayi.kapat`, Yönetim > Kullanım'da "Kapatma" |

## Ölçümler (PyMuPDF 1.28.2, 29.11.2026)

- **Yalnız üstünü örtmek** (`draw_rect`): kutunun altındaki resim yazıyı aynen taşıyordu (taranmış
  sayfada kutu altında 10 737 koyu piksel) — kutuyu kaldıran okur. Bu yüzden seçilmedi.
- **Karartma** (`add_redact_annot` + `apply_redactions(images=PDF_REDACT_IMAGE_PIXELS)`): resmin o
  pikselleri siliniyor (0 koyu piksel), taranmış sayfada 12 ms, dosya +2,5 KB.
- **Metin:** kutuya harf kutusunun %9'u bile değen harf bütünüyle siliniyor; yarısı açıkta kalan
  sözcük de gider. Sunucu bunu sözcüğü adlandırarak uyarır.
- **Çizim:** tamamen örtülen yol silinir (`REMOVE_IF_COVERED`), kısmen örtülen (tablo çizgisi) kalır,
  kutunun dolgusu üstünü örter.
- **Sıra:** kapatma metin düzeltmelerinden sonra, eklemelerden önce: kutunun üstüne yazılan metin,
  konan resim, çizgi, vurgu silinmez (test).
- **Zemin rengi:** ekrandaki sayfa görüntüsünde kutunun 2–6 piksel dışındaki şeridin ortancası
  (renkli taramada kâğıt #f3ecd9, kutu kâğıtla aynı). **Yazı boyu:** kutuya yazılan metnin
  önerilen boyu kutu yüksekliğinin 0,6'sı (22 pt yazıyı örten kutu 36 pt; tarayıcıda denendi).

## Güvence

Sunucu karartmadan sonra iki şeyi denetler, tutmazsa PDF üretmez (`kod='denetim'`):
kutuya değmeyen her harf yerinde mi; kutunun içinde ortası kalan harf var mı (söz verilen silme).

## Açık / bilerek bırakılan

- Sayfanın açıklamaları (bağlantı, not) metin düzeltmedeki gibi yerinde bırakılır; kutunun
  üstündeki bir not silinmez.
- Kutu taşınmaz, boyutlanmaz; yanlışsa kaldırılıp yeniden çizilir.
