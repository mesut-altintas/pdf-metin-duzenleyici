/* İmza ekleme (1.21): saf işlevler (DOM yok).
 *
 * Tarayıcıda window.ImzaCiz, Node testinde module.exports. Çizim penceresi ve sayfaya
 * yerleştirme editor.js'de; imza sayfaya bir resim olarak girer (resim.js ile aynı yol).
 *
 * Kullanıcı kararları (29.11.2026): kalem renkleri siyah, lacivert, mavi; "Bu cihazda
 * hatırla" kapalı gelir; imza kullanım kaydında ayrıca sayılır (yalnız sayı).
 */
(function (kok) {
  'use strict';

  const RENKLER = [
    { ad: 'siyah', etiket: 'Siyah', deger: '#16181d' },
    { ad: 'lacivert', etiket: 'Lacivert', deger: '#1b2a5e' },
    { ad: 'mavi', etiket: 'Mavi', deger: '#1f49c4' },
  ];
  const KALEM = { ince: 1.2, kalin: 3.4 };   // CSS pikseli

  const kis = (v, a, b) => Math.min(b, Math.max(a, v));

  /* Hız (piksel / ms) → kalem kalınlığı: hızlı çizgi incelir, ıslak imzadaki gibi.
   * Bir önceki kalınlıkla yumuşatılır; ani sıçrama olmaz. */
  function kalinlik(hiz, onceki, k = KALEM) {
    const hedef = kis(k.kalin / (1 + 0.9 * Math.max(0, hiz)), k.ince, k.kalin);
    return onceki == null ? hedef : onceki * 0.7 + hedef * 0.3;
  }

  /* Kalem (stylus) basıncı 0–1 → kalınlık. */
  function basinctan(basinc, k = KALEM) {
    const b = kis(basinc, 0, 1);
    return k.ince * (1 - b) + k.kalin * b;
  }

  /* Çizgilerin kapladığı kutu (kalınlık ve pay dahil): {x, y, w, h}; çizgi yoksa null.
   * cizgiler: [{noktalar: [{x, y, g}]}] — g kalınlık. */
  function cizgiKutusu(cizgiler, pay = 0) {
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const c of cizgiler) {
      for (const n of c.noktalar) {
        const r = n.g / 2;
        x0 = Math.min(x0, n.x - r); y0 = Math.min(y0, n.y - r);
        x1 = Math.max(x1, n.x + r); y1 = Math.max(y1, n.y + r);
      }
    }
    if (x0 === Infinity) return null;
    return { x: x0 - pay, y: y0 - pay, w: x1 - x0 + 2 * pay, h: y1 - y0 + 2 * pay };
  }

  /* İmza sayılır mı: en az bir çizgi gerçekten çizilmiş (tek nokta değil). */
  function cizimVar(cizgiler) {
    return cizgiler.some((c) => c.noktalar.length > 1);
  }

  const parlaklik = (v, i) => (v[i] * 299 + v[i + 1] * 587 + v[i + 2] * 114) / 1000;

  /* Fotoğraf (RGBA, yerinde): kâğıt zemini beyaza çekilir. Fotoğrafta ışık düzgün değildir
   * (gölge, sarı ampul); zemin her karoda ayrı ölçülür (parlaklığın 90. yüzdeliği) ve karo
   * merkezleri arasında doğrusal geçişle bölünür. Sonra murekkebiAyir zemini saydam yapar. */
  function zeminiDuzle(v, en, boy) {
    const karo = Math.max(16, Math.round(Math.max(en, boy) / 12));
    const kx = Math.ceil(en / karo);
    const ky = Math.ceil(boy / karo);
    const hist = new Uint32Array(256);
    const yuzdelik = (adet) => {
      let say = 0;
      const hedef = adet * 0.9;
      for (let l = 0; l < 256; l++) { say += hist[l]; if (say >= hedef) return l; }
      return 255;
    };
    // Bütün resmin zemini: koyu bir karo (kalın mürekkep) zemin sanılmasın diye alt sınır.
    for (let i = 0; i < v.length; i += 4) hist[Math.round(parlaklik(v, i))] += 1;
    const genel = yuzdelik(en * boy);
    const zemin = new Float32Array(kx * ky);
    for (let ty = 0; ty < ky; ty++) {
      for (let tx = 0; tx < kx; tx++) {
        hist.fill(0);
        let adet = 0;
        for (let y = ty * karo; y < Math.min(boy, (ty + 1) * karo); y++) {
          for (let x = tx * karo; x < Math.min(en, (tx + 1) * karo); x++) {
            hist[Math.round(parlaklik(v, (y * en + x) * 4))] += 1;
            adet += 1;
          }
        }
        zemin[ty * kx + tx] = Math.max(yuzdelik(adet), genel * 0.6, 1);
      }
    }
    for (let y = 0; y < boy; y++) {
      const gy = kis((y + 0.5) / karo - 0.5, 0, ky - 1);
      const y0 = Math.floor(gy);
      const y1 = Math.min(y0 + 1, ky - 1);
      const fy = gy - y0;
      for (let x = 0; x < en; x++) {
        const gx = kis((x + 0.5) / karo - 0.5, 0, kx - 1);
        const x0 = Math.floor(gx);
        const x1 = Math.min(x0 + 1, kx - 1);
        const fx = gx - x0;
        const ust = zemin[y0 * kx + x0] * (1 - fx) + zemin[y0 * kx + x1] * fx;
        const alt = zemin[y1 * kx + x0] * (1 - fx) + zemin[y1 * kx + x1] * fx;
        const z = ust * (1 - fy) + alt * fy;
        const i = (y * en + x) * 4;
        for (let k = 0; k < 3; k++) v[i + k] = Math.min(255, Math.round((v[i + k] * 255) / z));
      }
    }
    return v;
  }

  /* Düzlenmiş fotoğraf (RGBA, yerinde): zemin saydam, mürekkep opak, arası kademeli. Fotoğrafta
   * kâğıt dokusu ve sensör gürültüsü taramadakinden çoktur; ResimGeo.beyaziKaldir'in eşikleri
   * (245 / 205) gürültüyü yarı saydam bırakıyordu (tarayıcıda ölçüldü, 29.11.2026). Burada 215
   * ve üstü zemin, 150 ve altı mürekkep. */
  function murekkebiAyir(v, zemin = 215, murekkep = 150) {
    for (let i = 0; i < v.length; i += 4) {
      const l = parlaklik(v, i);
      v[i + 3] = l >= zemin ? 0 : l <= murekkep ? 255 : Math.round((255 * (zemin - l)) / (zemin - murekkep));
    }
    return v;
  }

  /* Saydamlaştırılmış fotoğrafta mürekkebin kutusu: {x, y, w, h} piksel; iz yoksa null.
   * Resim 8×8'lik hücrelere bölünür; içinde en az %20 opak piksel olan hücre mürekkeptir.
   * Tek tük toz ve kâğıt dokusu (birkaç piksel) kutuyu büyütmez. Kutu her yandan bir hücre
   * genişletilir: çizginin eşiğe varmayan kenarı (ucu, ince yeri) kırpılmasın. */
  function murekkepKutusu(v, en, boy, hucre = 8) {
    const hx = Math.ceil(en / hucre);
    const hy = Math.ceil(boy / hucre);
    const sayac = new Uint16Array(hx * hy);
    for (let y = 0; y < boy; y++) {
      for (let x = 0; x < en; x++) {
        if (v[(y * en + x) * 4 + 3] >= 128) sayac[Math.floor(y / hucre) * hx + Math.floor(x / hucre)] += 1;
      }
    }
    let x0 = Infinity, y0 = Infinity, x1 = -1, y1 = -1;
    for (let cy = 0; cy < hy; cy++) {
      for (let cx = 0; cx < hx; cx++) {
        const alan = (Math.min(en, (cx + 1) * hucre) - cx * hucre) * (Math.min(boy, (cy + 1) * hucre) - cy * hucre);
        if (sayac[cy * hx + cx] >= Math.max(1, alan * 0.2)) {
          x0 = Math.min(x0, cx); y0 = Math.min(y0, cy); x1 = Math.max(x1, cx); y1 = Math.max(y1, cy);
        }
      }
    }
    if (x1 < 0) return null;
    const x = Math.max(0, x0 - 1) * hucre;
    const y = Math.max(0, y0 - 1) * hucre;
    return { x, y, w: Math.min(en, (x1 + 2) * hucre) - x, h: Math.min(boy, (y1 + 2) * hucre) - y };
  }

  /* Kutuya pay ekler, resmin dışına taşırmaz. */
  function payEkle(k, pay, en, boy) {
    const x = Math.max(0, k.x - pay);
    const y = Math.max(0, k.y - pay);
    return { x, y, w: Math.min(en, k.x + k.w + pay) - x, h: Math.min(boy, k.y + k.h + pay) - y };
  }

  /* Çizilen imzanın sayfadaki eni (sayfa eninin oranı): çizim alanının tamamı sayfa
   * eninin %40'ı sayılır; kısa paraf küçük, uzun imza büyük konur. */
  function sayfaEni(cizimEni, alanEni) {
    return kis((0.4 * cizimEni) / Math.max(1, alanEni), 0.05, 0.4);
  }

  const disa = { RENKLER, KALEM, kalinlik, basinctan, cizgiKutusu, cizimVar, zeminiDuzle, murekkebiAyir, murekkepKutusu,
    payEkle, sayfaEni };
  if (typeof module !== 'undefined' && module.exports) module.exports = disa;
  else kok.ImzaCiz = disa;
})(typeof window !== 'undefined' ? window : this);
