# PDF birleştirme (1.24)

Yükleme ekranında birden çok PDF seçilir ya da bırakılır → "PDF'leri birleştir" listesi
(`templates/editor.html` `#birlestir`, `editor.js` "PDF birleştirme (1.24)"). Sunucu:
`POST /api/birlestir` (`pdf` alanı sırayla tekrarlanır, `amac` = `ac` | `indir`) →
`motor.birlestir`.

## Kullanıcı kararları (29.11.2026)

| Soru | Karar |
|---|---|
| Akış | **Birleştir, sonra seç**: "Düzenleyicide aç" (imza, vurgu, metin değişikliği) ya da "Birleştir ve indir" |
| Sayfa düzeyi | **Yalnız dosya sırası** (oklarla sırala, listeden çıkar). Sayfa sırası, silme, döndürme sonraki adım |
| Belge hakkı | **Birleşen belge tek belge** (`docs/plan-kota.md` "Birleştirme") |
| Kullanım | **Ayrı görünür**: olay `birlestirildi`, `kullanim_olayi.dosya` (dosya sayısı) ve `sayfa`; Yönetim > Kullanım'da "Birleştirilen" |

## Ölçümler (PyMuPDF 1.28.2, 29.11.2026)

- `insert_pdf` sayfa boyutunu, döndürmeyi, açıklamaları ve bağlantıları taşıyor
  (bağlantı yeni sayfa numarasına gider). Aynı adlı form alanının adına numara ekleniyor
  (`ad [37]`), değeri kalıyor.
- **Yer imleri taşınmıyor**: her dosyanınki kendi sayfasına kaydırılarak eklenir; eklenemezse
  uyarı (`X-Uyarilar`).
- **İzin:** sahibi değiştirmeyi ve sayfa eklemeyi ("assemble") yasaklamış PDF birleşince
  kilitsiz çıkıyordu → reddedilir (`kod='izin'`). Yalnız sayfa ekleme izni yeter (PDF 1.7,
  7.6.3.2). Parolalı PDF düzenleyicideki gibi reddedilir.
- **Aynı baytlar:** `tobytes` her kayıtta yeni `/ID` yazıyor → aynı dosyalar her seferinde başka
  parmak izi. `no_new_id=True` ile aynı dosyalar aynı sırayla aynı baytları veriyor.
- **Boyut:** `garbage=3, deflate=True`. Beş örnek 477 KB → 318 KB (sıkıştırılmamış akışlar);
  13 × 3 sayfa 0,01 sn'de birleşti, 39 sayfanın analizi 2,5 sn.
- Birleşen belgede ikinci dosyanın sayfasındaki metin değiştirilebiliyor (yazı tipi kaynakları
  sayfayla geliyor).

## Sınırlar

- En az 2, en çok 20 dosya (`motor.AZAMI_BIRLESTIRME`); birleşen belge en çok 40 sayfa
  (`AZAMI_SAYFA`, düzenleyiciyle aynı).
- Dosyaların toplamı 4,4 MB (tek istek, Vercel gövde sınırı); tarayıcı aşanı göndermez,
  sunucu da her dosyayı ve birleşen sonucu (`AZAMI_YANIT`) ayrıca denetler. Büyük belgeler
  bekleyen Pro / 20 MB kararına bağlı.
- Bir dosya geçersizse hiçbir şey üretilmez; hata "N. dosya (ad): …" diye hangi dosya olduğunu
  söyler.

## Açık

- Sayfa düzeyinde işlem (sıra, silme, döndürme) ayrı iş.
- "Düzenleyicide aç" yolunun belge hakkına sayılmadan dosya vermesi (`docs/plan-kota.md`).
- Gerçek telefonda (Dosyalar'dan çoklu seçim) denenmedi.
