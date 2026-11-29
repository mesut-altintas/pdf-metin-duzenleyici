# Yazı tanıma dosyaları (1.27)

Taranmış sayfadaki yazıyı tarayıcıda tanımak için, değiştirilmeden kopyalanmış üçüncü taraf dosyalar.
Uygulamanın kendi kodu değildir; sürüm yükseltilirken bütün dosyalar birlikte değiştirilir.

| Dosya | Kaynak | Sürüm | Lisans |
|---|---|---|---|
| `tesseract.min.js`, `worker.min.js` | npm `tesseract.js` (`dist/`) | 7.0.0 | Apache-2.0 (`LICENSE-tesseract.js.md`) |
| `tesseract-core-{relaxedsimd,simd,}-lstm.wasm.js` | npm `tesseract.js-core` | 7.0.0 | Apache-2.0 (`LICENSE-tesseract.js-core`) |
| `tur.traineddata.gz` | npm `@tesseract.js-data/tur` (`4.0.0_best_int/`); Tesseract projesinin tessdata_best Türkçe modeli | 1.0.0 | paket MIT; model Apache-2.0 |

Tarayıcı aygıtına göre üç çekirdekten birini indirir (relaxed SIMD, SIMD, ikisi de yoksa düz). Yalnız
LSTM motoru kullanılır (`oem 1`), eski motorun verisi gerekmez. Ölçümler: `docs/yazi-tanima.md`.
