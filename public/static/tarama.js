/* Kamerayla tarama (1.25) — saf işlevler (DOM yok): tarayıcıda window.Tarama, Node testinde
 * module.exports. Görüntü RGBA dizisi (ImageData.data gibi), köşeler sol üst, sağ üst, sağ alt,
 * sol alt sırasıyla.
 *
 * Akış (editor.js "Kamerayla tarama"): fotoğraf → sunucu köşeleri bulur (pdf_duzenle/tarama.py)
 * → kullanıcı düzeltir → burada düzleştirilir (perspektif) ve görüntü seçeneği işlenir → sunucu
 * görüntüleri A4 PDF'e koyar. "Belge" kâğıdı beyazlatır, gölgeyi kaldırır, renkli yazıyı korur:
 * imzadaki zemin düzleme (imza.js) + düzey ayarı. Kullanıcı kararları docs/tarama.md.
 */
(function (kok) {
  'use strict';

  const Imza = typeof module !== 'undefined' && module.exports ? require('./imza.js') : kok.ImzaCiz;

  const MODLAR = [
    { ad: 'belge', etiket: 'Belge' },
    { ad: 'renkli', etiket: 'Renkli' },
    { ad: 'sb', etiket: 'Siyah-beyaz' },
  ];
  const SIYAH_NOKTA = 30;          // Belge: bunun altı siyah …
  const BEYAZ_NOKTA = 235;         // … bunun üstü beyaz (zemin düzlendikten sonra)
  const SB_ESIK = 165;             // Siyah-beyaz: Belge'den sonra parlaklık eşiği
  // Bulunan kenar kâğıdın birkaç piksel dışında kalabiliyor (tarayıcıda ölçüldü: üst ve sol kenarda
  // 2–3 piksel masa). Düzleştirmeden önce köşeler merkeze bu kadar çekilir (ince bir pay kırpılır).
  // %1'de kenarda karışık pikseller kalıyordu, %1,5'te kalmıyor (A4'te kenar başına ~2–3 mm).
  const KIRPMA_PAYI = 0.015;
  const ANA_KAMERA = 26 / (43.2666 / 1.25);   // odak / uzun kenar: 26 mm eşdeğeri, 4:3 kare (16:9 kırpmada da aynı)
  const MERCEK_ARALIK = Math.log(3.2);        // 26 mm'nin 1/3,2'si … 3,2 katı (8 … 83 mm)
  const MERCEK_ADIM = 24;
  const DIKLIK_PAYI = 0.02;                   // köşe hatasının diklikte (kosinüs) bırakabildiği pay
  const MERCEK_PAYI = 0.2;                    // ana kameraların 26 mm'den sapması (ln)
  const ORAN_SINIRI = 2.5;                    // kenarlardan çıkan orandan bundan fazla uzaklaşılmaz

  const uzaklik = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);

  /* Dört nokta çiftinden 3×3 izdüşüm (homografi): hedef = H · kaynak. Gauss eleme, 8 bilinmeyen. */
  function homografi(kaynak, hedef) {
    const A = [];
    for (let i = 0; i < 4; i++) {
      const [x, y] = kaynak[i];
      const [u, v] = hedef[i];
      A.push([x, y, 1, 0, 0, 0, -u * x, -u * y, u]);
      A.push([0, 0, 0, x, y, 1, -v * x, -v * y, v]);
    }
    for (let c = 0; c < 8; c++) {
      let enb = c;
      for (let r = c + 1; r < 8; r++) if (Math.abs(A[r][c]) > Math.abs(A[enb][c])) enb = r;
      if (Math.abs(A[enb][c]) < 1e-12) return null;              // dört nokta bir doğruda
      [A[c], A[enb]] = [A[enb], A[c]];
      for (let r = 0; r < 8; r++) {
        if (r === c) continue;
        const k = A[r][c] / A[c][c];
        for (let j = c; j < 9; j++) A[r][j] -= k * A[c][j];
      }
    }
    const h = A.map((satir, i) => satir[8] / satir[i]);
    return [h[0], h[1], h[2], h[3], h[4], h[5], h[6], h[7], 1];
  }

  function uygula(H, x, y) {
    const w = H[6] * x + H[7] * y + H[8];
    return [(H[0] * x + H[1] * y + H[2]) / w, (H[3] * x + H[4] * y + H[5]) / w];
  }

  /* Dışbükey, köşeleri sırasıyla dönen ve alanı en az %1 olan dörtgen (sayfaya oranla).
   * Kullanıcı köşeleri çaprazlarsa "Tamam" uygulanmaz. */
  function gecerliMi(k) {
    if (!Array.isArray(k) || k.length !== 4) return false;
    let isaret = 0;
    for (let i = 0; i < 4; i++) {
      const a = k[i];
      const b = k[(i + 1) % 4];
      const c = k[(i + 2) % 4];
      const vek = (b[0] - a[0]) * (c[1] - b[1]) - (b[1] - a[1]) * (c[0] - b[0]);
      if (Math.abs(vek) < 1e-12) return false;
      const s = Math.sign(vek);
      if (isaret && s !== isaret) return false;
      isaret = s;
    }
    let alan = 0;
    for (let i = 0; i < 4; i++) alan += k[i][0] * k[(i + 1) % 4][1] - k[(i + 1) % 4][0] * k[i][1];
    return Math.abs(alan) / 2 >= 0.01;
  }

  /* Kâğıdın gerçek en / boy oranı (1.29). Eğik çekimde kâğıdın uzak kenarı kısalır: fotoğraftaki kenar
   * uzunluğundan çıkan sayfa 25° eğimde ~%13 (en kötü %25'e yakın) yassıydı. Dikdörtgenin iki kenarı
   * birbirine dik olduğu için yönleri (Zhang & He, beyaz tahta tarama) merceğin görüş açısı bilinince
   * oranı verir. Görüş açısı fotoğrafın içinden tahmin edilir: telefonun ana kamerasından (26 mm) ne
   * kadar uzaklaşmak, kenarları ne kadar dik yapıyor. Tek eksende eğikse fotoğraf bunu söylemez, 26 mm
   * kalır. Eşikler ve ölçüm docs/tarama.md. koseler piksel, ken × kboy fotoğraf. Çözülemezse null. */
  function kagitOrani(koseler, ken, kboy) {
    const [a, b, c, d] = koseler.map(([x, y]) => [x - ken / 2, y - kboy / 2, 1]);
    const carp = (u, v) => [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
    const nokta = (u, v) => u[0] * v[0] + u[1] * v[1] + u[2] * v[2];
    const ac = carp(a, c);
    const kb = nokta(ac, d) / nokta(carp(b, c), d);
    const kd = nokta(ac, b) / nokta(carp(d, c), b);
    const enYonu = b.map((v, i) => kb * v - a[i]);
    const boyYonu = d.map((v, i) => kd * v - a[i]);
    let oran = null;
    let enAz = Infinity;
    for (let i = -MERCEK_ADIM; i <= MERCEK_ADIM; i++) {
      const sapma = (i / MERCEK_ADIM) * MERCEK_ARALIK;                    // ln(mercek / 26 mm)
      const f = ANA_KAMERA * Math.exp(sapma) * Math.max(ken, kboy);
      const e = [enYonu[0] / f, enYonu[1] / f, enYonu[2]];
      const y = [boyYonu[0] / f, boyYonu[1] / f, boyYonu[2]];
      const [eu, yu] = [Math.hypot(...e), Math.hypot(...y)];
      const ceza = (nokta(e, y) / (eu * yu) / DIKLIK_PAYI) ** 2 + (sapma / MERCEK_PAYI) ** 2;
      if (ceza < enAz) { enAz = ceza; oran = eu / yu; }          // köşeler bir doğrudaysa ceza NaN: null kalır
    }
    return oran;
  }

  /* Düzleştirilmiş sayfanın piksel ölçüsü: fotoğraftaki kenarların uzunu kadar (çözünürlük atılmaz),
   * en / boy `oran` olacak biçimde (yoksa kenarlardan); uzun kenar en çok `uzun`. koseler piksel. */
  function ciktiBoyutu(koseler, uzun, oran) {
    const [a, b, c, d] = koseler;
    let en = Math.max(uzaklik(a, b), uzaklik(d, c));
    let boy = Math.max(uzaklik(a, d), uzaklik(b, c));
    if (oran) {
      const r = Math.min(Math.max(oran, en / boy / ORAN_SINIRI), (en / boy) * ORAN_SINIRI);
      en = Math.max(en, boy * r);
      boy = en / r;
    }
    const o = Math.min(1, uzun / Math.max(en, boy));
    en = Math.max(1, Math.round(en * o));
    boy = Math.max(1, Math.round(boy * o));
    return { en, boy };
  }

  /* Köşeleri dörtgenin ortasına `oran` kadar yaklaştırır (kenardaki masa payı kırpılsın). */
  function icerAl(koseler, oran = KIRPMA_PAYI) {
    const ox = koseler.reduce((t, p) => t + p[0], 0) / koseler.length;
    const oy = koseler.reduce((t, p) => t + p[1], 0) / koseler.length;
    return koseler.map(([x, y]) => [x + (ox - x) * oran, y + (oy - y) * oran]);
  }

  /* Perspektif düzeltme: çıktının her pikseli kaynağa geri izdüşürülür, çift doğrusal örnekleme.
   * kaynak: RGBA (ken × kboy), koseler kaynakta piksel. → RGBA (en × boy) */
  function duzlestir(kaynak, ken, kboy, koseler, en, boy) {
    const H = homografi([[0, 0], [en, 0], [en, boy], [0, boy]], koseler);
    if (!H) throw new Error('Köşeler bir dörtgen oluşturmuyor.');
    const cikti = new Uint8ClampedArray(en * boy * 4);
    for (let y = 0; y < boy; y++) {
      for (let x = 0; x < en; x++) {
        const [sx, sy] = uygula(H, x + 0.5, y + 0.5);
        const fx = Math.min(Math.max(sx - 0.5, 0), ken - 1);
        const fy = Math.min(Math.max(sy - 0.5, 0), kboy - 1);
        const x0 = Math.floor(fx);
        const y0 = Math.floor(fy);
        const x1 = Math.min(x0 + 1, ken - 1);
        const y1 = Math.min(y0 + 1, kboy - 1);
        const ax = fx - x0;
        const ay = fy - y0;
        const i00 = (y0 * ken + x0) * 4;
        const i10 = (y0 * ken + x1) * 4;
        const i01 = (y1 * ken + x0) * 4;
        const i11 = (y1 * ken + x1) * 4;
        const o = (y * en + x) * 4;
        for (let k = 0; k < 3; k++) {
          const ust = kaynak[i00 + k] * (1 - ax) + kaynak[i10 + k] * ax;
          const alt = kaynak[i01 + k] * (1 - ax) + kaynak[i11 + k] * ax;
          cikti[o + k] = ust * (1 - ay) + alt * ay;
        }
        cikti[o + 3] = 255;
      }
    }
    return cikti;
  }

  /* Belge: zemin (kâğıt) her yerde beyaz olacak biçimde düzlenir (gölge kalkar, renk korunur),
   * sonra düzey ayarı yazıyı koyulaştırır. Yerinde. */
  function belge(v, en, boy) {
    Imza.zeminiDuzle(v, en, boy);
    const olcek = 255 / (BEYAZ_NOKTA - SIYAH_NOKTA);
    for (let i = 0; i < v.length; i += 4) {
      for (let k = 0; k < 3; k++) v[i + k] = (v[i + k] - SIYAH_NOKTA) * olcek;
    }
    return v;
  }

  /* Siyah-beyaz: Belge'den sonra parlaklık eşiği. Yerinde. */
  function siyahBeyaz(v, en, boy) {
    belge(v, en, boy);
    for (let i = 0; i < v.length; i += 4) {
      const l = 0.299 * v[i] + 0.587 * v[i + 1] + 0.114 * v[i + 2];
      const d = l > SB_ESIK ? 255 : 0;
      v[i] = d; v[i + 1] = d; v[i + 2] = d;
    }
    return v;
  }

  const TAM = [[0, 0], [1, 0], [1, 1], [0, 1]];

  const disa = { MODLAR, TAM, KIRPMA_PAYI, homografi, uygula, gecerliMi, kagitOrani, ciktiBoyutu, icerAl, duzlestir, belge, siyahBeyaz };
  if (typeof module !== 'undefined' && module.exports) module.exports = disa;
  else kok.Tarama = disa;
})(typeof window !== 'undefined' ? window : this);
