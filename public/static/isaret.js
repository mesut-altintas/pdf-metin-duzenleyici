/* Çizgi, kalem ve vurgu (1.23) — saf işlevler (DOM yok): tarayıcıda window.Isaret,
 * Node testinde module.exports. Konumlar sayfa görüntüsünde oran (sol üst 0,0).
 *
 * Vurgu sürüklenen iki noktadan (bas, son) metnin satırlarına oturtulur, okur gibi:
 * tek satırda iki nokta arası; birden çok satırda ilk satır üstteki noktadan sona,
 * aradakiler tam, son satır baştan alttaki noktaya. Satır sürüklenen kutuya yüksekliğinin
 * en az %40'ı kadar girmeli ve yatayda kutuya değmeli. Aynı yükseklikteki satırlar (tablo
 * hücreleri) bir sıra sayılır. Hiç satır yoksa (taranmış sayfa, resim) kutunun kendisi.
 * Sunucu (pdf_duzenle/motor.py `_vurgu_araliklari`) aynı kuralı harf kutularıyla uygular;
 * ekrandaki önizleme parça kutusundan harf payı tahminidir, PDF'teki harfe tam oturur.
 */
(function (kok) {
  'use strict';

  const VURGU_RENKLERI = [
    { ad: 'sari', etiket: 'Sarı', deger: '#ffe94d' },
    { ad: 'yesil', etiket: 'Yeşil', deger: '#9be58a' },
    { ad: 'pembe', etiket: 'Pembe', deger: '#ff9fd0' },
    { ad: 'mavi', etiket: 'Mavi', deger: '#8fd0ff' },
  ];
  const CIZGI_RENKLERI = [
    { ad: 'siyah', etiket: 'Siyah', deger: '#16181d' },
    { ad: 'lacivert', etiket: 'Lacivert', deger: '#1b2a5e' },
    { ad: 'mavi', etiket: 'Mavi', deger: '#1f49c4' },
    { ad: 'kirmizi', etiket: 'Kırmızı', deger: '#d32f2f' },
  ];
  // Kapatma (1.26): varsayılan kutunun çevresindeki kâğıt rengi ("zemin" seçimi renk değil, işaret).
  const KAPAT_RENKLERI = [
    { ad: 'zemin', etiket: 'Zemin rengi', deger: 'zemin' },
    { ad: 'beyaz', etiket: 'Beyaz', deger: '#ffffff' },
    { ad: 'siyah', etiket: 'Siyah', deger: '#000000' },
  ];
  const KALINLIKLAR = [
    { ad: 'ince', etiket: 'İnce', deger: 1 },
    { ad: 'orta', etiket: 'Orta', deger: 2 },
    { ad: 'kalin', etiket: 'Kalın', deger: 4 },
  ];
  const SATIR_ORTUSU = 0.4;      // satırın kutuya girmesi gereken payı (yüksekliğine oranla)
  const SIRA_ORTUSU = 0.5;       // iki satırın aynı sıra sayılması için dikey örtüşme
  const ALAN_EN_AZ = [0.01, 0.005];   // metinsiz vurgunun en küçük eni / boyu
  const DUZ_ACI = Math.tan((4 * Math.PI) / 180);   // 4°'den yatık çizgi yataya / dikeye oturur

  /* Satırlar: aynı satırdaki parçalar (kimlik "sayfa-blok-satır-parça") birleşir.
   * parcalar: [{id, t, k: [x0, y0, x1, y1], dikey?}] → [{k, parcalar}] */
  function satirlar(parcalar) {
    const m = new Map();
    for (const p of parcalar) {
      if (p.dikey || !p.k) continue;
      const anahtar = String(p.id).split('-').slice(0, 3).join('-');
      const s = m.get(anahtar);
      if (!s) { m.set(anahtar, { k: p.k.slice(), parcalar: [p] }); continue; }
      s.k = [Math.min(s.k[0], p.k[0]), Math.min(s.k[1], p.k[1]), Math.max(s.k[2], p.k[2]), Math.max(s.k[3], p.k[3])];
      s.parcalar.push(p);
    }
    return Array.from(m.values());
  }

  function siraya(a, b) { return a[1] < b[1] || (a[1] === b[1] && a[0] <= b[0]); }

  /* [{satir, a, b}] — her satırın vurgulanacak yatay aralığı (sınırsız uç ±Infinity). */
  function vurguAraliklari(bas, son, satirListesi) {
    const [ust, alt] = siraya(bas, son) ? [bas, son] : [son, bas];
    const x0 = Math.min(bas[0], son[0]);
    const x1 = Math.max(bas[0], son[0]);
    const y0 = Math.min(bas[1], son[1]);
    const y1 = Math.max(bas[1], son[1]);
    const secilen = satirListesi.filter((s) => {
      const h = s.k[3] - s.k[1];
      if (!(h > 0)) return false;
      const ortu = Math.min(y1, s.k[3]) - Math.max(y0, s.k[1]);
      return ortu >= SATIR_ORTUSU * Math.min(h, y1 - y0) && s.k[0] <= x1 && s.k[2] >= x0;
    }).sort((a, b) => (a.k[1] + a.k[3]) - (b.k[1] + b.k[3]) || a.k[0] - b.k[0]);
    const siralar = [];
    for (const s of secilen) {
      const sira = siralar[siralar.length - 1];
      if (sira) {
        const ortu = Math.min(sira.y1, s.k[3]) - Math.max(sira.y0, s.k[1]);
        if (ortu >= SIRA_ORTUSU * Math.min(sira.y1 - sira.y0, s.k[3] - s.k[1])) {
          sira.satirlar.push(s);
          sira.y0 = Math.min(sira.y0, s.k[1]);
          sira.y1 = Math.max(sira.y1, s.k[3]);
          continue;
        }
      }
      siralar.push({ y0: s.k[1], y1: s.k[3], satirlar: [s] });
    }
    const sonuc = [];
    siralar.forEach((sira, i) => {
      let a = -Infinity;
      let b = Infinity;
      if (siralar.length === 1) { a = x0; b = x1; } else if (i === 0) a = ust[0]; else if (i === siralar.length - 1) b = alt[0];
      sira.satirlar.forEach((satir) => sonuc.push({ satir, a, b }));
    });
    return sonuc;
  }

  /* Ekrandaki önizleme: parçanın harfleri eşit enli sayılır; ortası aralıkta kalan harf girer,
   * uçtaki boşluklar girmez. → [x0, x1] ya da null */
  function parcaAraligi(p, a, b) {
    const n = p.t.length;
    if (!n) return null;
    const en = (p.k[2] - p.k[0]) / n;
    if (!(en > 0)) return null;
    let i = Math.max(0, Math.ceil((a - p.k[0]) / en - 0.5));
    let j = Math.min(n - 1, Math.floor((b - p.k[0]) / en - 0.5));
    while (i <= j && /\s/.test(p.t[i])) i += 1;
    while (j >= i && /\s/.test(p.t[j])) j -= 1;
    if (i > j) return null;
    return [p.k[0] + i * en, p.k[0] + (j + 1) * en];
  }

  /* → { kutular: [[x0, y0, x1, y1]], alan } — alan: metinsiz (kutunun kendisi). Boş kutular:
   * vurgulanacak bir şey yok (tıklama ya da metinsiz yerde ince sürükleme). */
  function vurguKutulari(bas, son, parcalar) {
    const kutular = [];
    for (const { satir, a, b } of vurguAraliklari(bas, son, satirlar(parcalar))) {
      let sol = Infinity;
      let sag = -Infinity;
      for (const p of satir.parcalar) {
        const r = parcaAraligi(p, a, b);
        if (r) { sol = Math.min(sol, r[0]); sag = Math.max(sag, r[1]); }
      }
      if (sag > sol) kutular.push([sol, satir.k[1], sag, satir.k[3]]);
    }
    if (kutular.length) return { kutular, alan: false };
    const k = [Math.min(bas[0], son[0]), Math.min(bas[1], son[1]), Math.max(bas[0], son[0]), Math.max(bas[1], son[1])];
    if (k[2] - k[0] >= ALAN_EN_AZ[0] && k[3] - k[1] >= ALAN_EN_AZ[1]) return { kutular: [k], alan: true };
    return { kutular: [], alan: false };
  }

  /* Düz çizgi: yataya ya da dikeye 4°'den yakınsa ona oturur. en, boy: sayfanın gerçek ölçüsü
   * (açı sayfa oranından bağımsız olsun diye). */
  function duzelt(bas, son, en = 1, boy = 1) {
    const dx = (son[0] - bas[0]) * en;
    const dy = (son[1] - bas[1]) * boy;
    if (Math.abs(dy) <= DUZ_ACI * Math.abs(dx)) return [son[0], bas[1]];
    if (Math.abs(dx) <= DUZ_ACI * Math.abs(dy)) return [bas[0], son[1]];
    return [son[0], son[1]];
  }

  /* Kalem izi: Ramer–Douglas–Peucker; tolerans gerçek ölçüde (en, boy ile çarpılmış). */
  function sadelestir(noktalar, tolerans, en = 1, boy = 1) {
    if (noktalar.length <= 2) return noktalar.slice();
    const tut = new Uint8Array(noktalar.length);
    tut[0] = 1;
    tut[noktalar.length - 1] = 1;
    const yigin = [[0, noktalar.length - 1]];
    while (yigin.length) {
      const [i, j] = yigin.pop();
      const ax = noktalar[i][0] * en;
      const ay = noktalar[i][1] * boy;
      const bx = noktalar[j][0] * en - ax;
      const by = noktalar[j][1] * boy - ay;
      const uz = Math.hypot(bx, by);
      let enUzak = -1;
      let k = -1;
      for (let m = i + 1; m < j; m++) {
        const px = noktalar[m][0] * en - ax;
        const py = noktalar[m][1] * boy - ay;
        const d = uz ? Math.abs(bx * py - by * px) / uz : Math.hypot(px, py);
        if (d > enUzak) { enUzak = d; k = m; }
      }
      if (enUzak > tolerans) {
        tut[k] = 1;
        yigin.push([i, k], [k, j]);
      }
    }
    return noktalar.filter((_, i) => tut[i]);
  }

  /* Noktanın çizgiye (kırık çizgi) gerçek ölçüde uzaklığı. */
  function uzaklik(nokta, noktalar, en = 1, boy = 1) {
    const px = nokta[0] * en;
    const py = nokta[1] * boy;
    let enKisa = Infinity;
    for (let i = 0; i < noktalar.length; i++) {
      const ax = noktalar[i][0] * en;
      const ay = noktalar[i][1] * boy;
      const b = noktalar[Math.min(i + 1, noktalar.length - 1)];
      const bx = b[0] * en - ax;
      const by = b[1] * boy - ay;
      const uz2 = bx * bx + by * by;
      const t = uz2 ? Math.max(0, Math.min(1, ((px - ax) * bx + (py - ay) * by) / uz2)) : 0;
      enKisa = Math.min(enKisa, Math.hypot(px - ax - t * bx, py - ay - t * by));
    }
    return enKisa;
  }

  /* Çizgiyi kaydırır; sayfanın dışına taşmaz (kutusu sayfada kalacak kadar). */
  function kaydir(noktalar, dx, dy) {
    let x0 = Infinity; let y0 = Infinity; let x1 = -Infinity; let y1 = -Infinity;
    for (const [x, y] of noktalar) { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); }
    const kx = Math.max(-x0, Math.min(1 - x1, dx));
    const ky = Math.max(-y0, Math.min(1 - y1, dy));
    return noktalar.map(([x, y]) => [x + kx, y + ky]);
  }

  /* Kutunun hemen dışındaki ince şeridin (2–6 piksel) ortanca rengi: kâğıdın rengi. Şeritteki yazı
   * pikselleri azınlıkta kaldıkça ortancayı değiştirmez. veri: sayfa görüntüsü RGBA; kutu piksel
   * [x0, y0, x1, y1]. Şerit görüntünün dışına taşmaz; hiç piksel yoksa beyaz. → '#rrggbb' */
  function zeminRengi(veri, en, boy, kutu, ic = 2, dis = 6) {
    const [x0, y0, x1, y1] = kutu.map(Math.round);
    const kanallar = [[], [], []];
    for (let y = Math.max(0, y0 - dis); y < Math.min(boy, y1 + dis); y++) {
      for (let x = Math.max(0, x0 - dis); x < Math.min(en, x1 + dis); x++) {
        const icinde = x >= x0 - ic && x < x1 + ic && y >= y0 - ic && y < y1 + ic;
        if (icinde) continue;
        const i = (y * en + x) * 4;
        for (let k = 0; k < 3; k++) kanallar[k].push(veri[i + k]);
      }
    }
    if (!kanallar[0].length) return '#ffffff';
    const ortanca = (a) => { a.sort((p, q) => p - q); return a[a.length >> 1]; };
    return `#${kanallar.map((a) => ortanca(a).toString(16).padStart(2, '0')).join('')}`;
  }

  /* Kapatılan alanın içine yazılacak metnin önerilen boyutu (pt): tek satırı örten kutu yazı boyunun
   * ~1,6 katı (tarayıcıda ölçüldü: 22 pt yazıyı örten kutu 36 pt). 0,5'e yuvarlanır, 4–200 arası. */
  function kutuYaziBoyu(yukseklikPt) {
    return Math.min(200, Math.max(4, Math.round(yukseklikPt * 0.6 * 2) / 2));
  }

  const yuvarla = (v) => Math.round(v * 1e5) / 1e5;
  const kis = (v) => Math.min(1, Math.max(0, v));

  const disa = {
    VURGU_RENKLERI, CIZGI_RENKLERI, KAPAT_RENKLERI, KALINLIKLAR, ALAN_EN_AZ, zeminRengi, kutuYaziBoyu,
    satirlar, vurguAraliklari, parcaAraligi, vurguKutulari, duzelt, sadelestir, uzaklik, kaydir, yuvarla, kis,
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = disa;
  else kok.Isaret = disa;
})(typeof window !== 'undefined' ? window : this);
