/* Yazı tanıma (1.27) — saf işlevler (DOM yok): tarayıcıda window.Yazi, Node testinde module.exports.
 *
 * Taranmış sayfanın görüntüsü tarayıcıda tanınır (tesseract.js, public/static/ocr/); burada
 * tanıyıcının çıktısı düzenleyicinin satırlarına çevrilir. Satır değiştirilince eskisi zemin
 * rengiyle kapatılır (1.26 kapatma), yenisi aynı yere, aynı enle yazılır. Ölçümler
 * docs/yazi-tanima.md. Konumlar sayfa görüntüsünde oran (sol üst 0, 0).
 */
(function (kok) {
  'use strict';

  const EN_AZ_GUVEN = 40;          // tanıyıcının satır güveni (0–100); altı gürültü sayılır

  /* blocks → paragraphs → lines (tesseract.js `blocks: true`) → [{t, k, taban}]. en, boy: tanınan
   * görüntünün pikseli. Harf ya da rakam içermeyen satır (imza çizgisi "____") ve güveni düşük
   * satır alınmaz. taban: satırın başındaki taban çizgisi (yoksa kutunun altı). */
  function satirlar(blocks, en, boy) {
    const sonuc = [];
    for (const b of blocks || []) {
      for (const p of b.paragraphs || []) {
        for (const l of p.lines || []) {
          const t = (l.text || '').replace(/\s+/g, ' ').trim();
          if (!/[\p{L}\p{N}]/u.test(t) || (l.confidence !== undefined && l.confidence < EN_AZ_GUVEN)) continue;
          const { x0, y0, x1, y1 } = l.bbox;
          if (!(x1 > x0 && y1 > y0)) continue;
          const tb = l.baseline && l.baseline.has_baseline !== false && Number.isFinite(l.baseline.y0) ? l.baseline.y0 : y1;
          sonuc.push({ t, k: [x0 / en, y0 / boy, x1 / en, y1 / boy], taban: Math.min(1, Math.max(0, tb / boy)) });
        }
      }
    }
    return sonuc;
  }

  /* Yeni yazının boyutu (pt): satırın enini, seçilen yazı tipiyle aynı metnin 1 pt'deki enine böler
   * (ölçüldü: 12 pt satırlarda 11,9–12,5). Tanıyıcının atladığı çizgi ("İmza: ____") eni şişirir:
   * satır yüksekliğinin 1,3 katını geçmez. 0,5'e yuvarlanır, 4–200. */
  function boyutTahmini(enPt, birimEn, yukseklikPt) {
    let b = birimEn > 0 ? enPt / birimEn : NaN;
    if (!Number.isFinite(b) || b <= 0) b = yukseklikPt;
    b = Math.min(b, yukseklikPt * 1.3);
    return Math.min(200, Math.max(4, Math.round(b * 2) / 2));
  }

  /* Satırdaki mürekkebin rengi: kutunun içinde kâğıttan (kutudaki en parlak %10) belirgin koyu
   * piksellerin ortancası. Mürekkep bulunamazsa siyah. veri RGBA, kutu piksel [x0, y0, x1, y1]. */
  function metinRengi(veri, en, boy, kutu) {
    const [x0, y0, x1, y1] = kutu.map(Math.round);
    const lum = [];
    const px = [];
    for (let y = Math.max(0, y0); y < Math.min(boy, y1); y++) {
      for (let x = Math.max(0, x0); x < Math.min(en, x1); x++) {
        const i = (y * en + x) * 4;
        lum.push(0.299 * veri[i] + 0.587 * veri[i + 1] + 0.114 * veri[i + 2]);
        px.push(i);
      }
    }
    if (!lum.length) return '#000000';
    const sirali = lum.slice().sort((a, b) => a - b);
    const zemin = sirali[Math.floor(sirali.length * 0.9)];
    const kanallar = [[], [], []];
    lum.forEach((l, n) => {
      if (l < zemin - 80) for (let k = 0; k < 3; k++) kanallar[k].push(veri[px[n] + k]);
    });
    if (!kanallar[0].length) return '#000000';
    const ortanca = (a) => { a.sort((p, q) => p - q); return a[a.length >> 1]; };
    return `#${kanallar.map((a) => ortanca(a).toString(16).padStart(2, '0')).join('')}`;
  }

  /* Eski satırı kapatacak kutu: satırın kutusu, yüksekliğinin %20'si kadar payla (aksan ve alt
   * uzantı kalmasın), sayfadan taşmaz. oran = sayfanın eni / boyu (yatay pay aynı mutlak ölçüde). */
  function kapatmaKutusu(k, oran) {
    const pay = (k[3] - k[1]) * 0.2;
    const payX = pay / oran;
    return [Math.max(0, k[0] - payX), Math.max(0, k[1] - pay), Math.min(1, k[2] + payX), Math.min(1, k[3] + pay)];
  }

  const disa = { EN_AZ_GUVEN, satirlar, boyutTahmini, metinRengi, kapatmaKutusu };
  if (typeof module !== 'undefined' && module.exports) module.exports = disa;
  else kok.Yazi = disa;
})(typeof window !== 'undefined' ? window : this);
