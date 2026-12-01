/* public/static/tarama.js — node --test */
const test = require('node:test');
const assert = require('node:assert/strict');
const T = require('../../public/static/tarama.js');

const yakin = (a, b, e = 1e-6) => Math.abs(a - b) <= e;

test('görüntü seçenekleri kullanıcı kararıyla: Belge, Renkli, Siyah-beyaz (Belge ilk)', () => {
  assert.deepEqual(T.MODLAR.map((m) => m.ad), ['belge', 'renkli', 'sb']);
});

test('homografi dört köşeyi tam eşler, aradaki noktayı izdüşürür', () => {
  const kaynak = [[0, 0], [100, 0], [100, 50], [0, 50]];
  const hedef = [[10, 20], [210, 5], [230, 140], [0, 120]];
  const H = T.homografi(kaynak, hedef);
  kaynak.forEach((p, i) => {
    const [u, v] = T.uygula(H, p[0], p[1]);
    assert.ok(yakin(u, hedef[i][0]) && yakin(v, hedef[i][1]), `${i}: ${u},${v}`);
  });
  // Ters yöndeki homografi geri getirir.
  const G = T.homografi(hedef, kaynak);
  const [x, y] = T.uygula(G, ...T.uygula(H, 37, 21));
  assert.ok(yakin(x, 37) && yakin(y, 21));
  assert.equal(T.homografi(kaynak, [[0, 0], [1, 1], [2, 2], [3, 3]]), null);   // bir doğruda
});

test('dörtgen geçerli mi: dışbükey, çapraz değil, çok küçük değil', () => {
  assert.equal(T.gecerliMi(T.TAM), true);
  assert.equal(T.gecerliMi([[0.1, 0.1], [0.9, 0.2], [0.8, 0.9], [0.2, 0.8]]), true);
  assert.equal(T.gecerliMi([[0.1, 0.1], [0.8, 0.9], [0.9, 0.2], [0.2, 0.8]]), false);   // çapraz
  assert.equal(T.gecerliMi([[0.1, 0.1], [0.5, 0.4], [0.9, 0.1], [0.5, 0.9]]), false);   // içbükey
  assert.equal(T.gecerliMi([[0.5, 0.5], [0.55, 0.5], [0.55, 0.55], [0.5, 0.55]]), false); // %0,25 alan
  assert.equal(T.gecerliMi([[0, 0], [1, 0], [1, 1]]), false);
});

test('çıktı ölçüsü karşılıklı kenarların uzunundan, uzun kenar sınırlı', () => {
  assert.deepEqual(T.ciktiBoyutu([[0, 0], [100, 0], [100, 200], [0, 200]], 1800), { en: 100, boy: 200 });
  // Alt kenar 1200, eğik sağ kenar 4005: 1200 × 1800 / 4005 = 539.
  assert.deepEqual(T.ciktiBoyutu([[0, 0], [1000, 0], [1200, 4000], [0, 4000]], 1800), { en: 539, boy: 1800 });
});

/* Kağıdı (mm) iğne deliği kamerayla çeker: `rx` yatay, `ry` dik eksende eğim (derece), `mm` 35 mm eşdeğeri odak,
 * `kay` kâğıdın ortasının karedeki kayması (oran). Fotoğraf piksellerinde dört köşe. Beklenen değer kâğıdın
 * kendi ölçüsünden gelir, koddaki formülden değil. */
function cek(en, boy, { rx = 0, ry = 0, mm = 26, kay = [0, 0], ken = 1500, kboy = 2000, uzaklik = 420 }) {
  const f = (mm / 43.2666) * Math.hypot(ken, kboy);
  const [a, b] = [(rx * Math.PI) / 180, (ry * Math.PI) / 180];
  return [[-en, -boy], [en, -boy], [en, boy], [-en, boy]].map(([x, y]) => {
    let [X, Y, Z] = [x / 2, y / 2, 0];
    [Y, Z] = [Y * Math.cos(a) - Z * Math.sin(a), Y * Math.sin(a) + Z * Math.cos(a)];
    [X, Z] = [X * Math.cos(b) + Z * Math.sin(b), -X * Math.sin(b) + Z * Math.cos(b)];
    Z += uzaklik;
    X += (kay[0] * ken * uzaklik) / f;
    Y += (kay[1] * kboy * uzaklik) / f;
    return [(f * X) / Z + ken / 2, (f * Y) / Z + kboy / 2];
  });
}
const kenarOrani = (k) => { const c = T.ciktiBoyutu(k, 1e6); return c.en / c.boy; };
const yuzde = (oran, gercek) => Math.abs(Math.log(oran / gercek)) * 100;

test('kâğıt oranı: ana kamerayla eğik çekimde gerçek ölçü (kenarlardan çıkan yassı)', () => {
  for (const [en, boy] of [[210, 297], [297, 210], [80, 200], [86, 54]]) {
    for (const poz of [{ rx: 25 }, { rx: -25 }, { ry: 25 }, { ry: 12, rx: 20 }, { rx: 25, ry: -10, kay: [0.06, -0.05] }]) {
      const k = cek(en, boy, poz);
      assert.ok(yuzde(T.kagitOrani(k, 1500, 2000), en / boy) < 0.5, `${en}×${boy} ${JSON.stringify(poz)}`);
    }
  }
  assert.ok(yuzde(kenarOrani(cek(210, 297, { rx: 25 })), 210 / 297) > 10);      // düzeltilen kusur
  // Yatık fotoğraf: odak uzun kenardan hesaplanır.
  assert.ok(yuzde(T.kagitOrani(cek(297, 210, { rx: 25, ken: 2000, kboy: 1500 }), 2000, 1500), 297 / 210) < 0.5);
});

test('kâğıt oranı: tepeden çekimde ve fotoğrafın tamamında kenarların oranı', () => {
  for (const mm of [13, 26, 50]) assert.ok(yuzde(T.kagitOrani(cek(210, 297, { mm, kay: [0.05, 0.02] }), 1500, 2000), 210 / 297) < 0.01);
  assert.ok(yuzde(T.kagitOrani([[0, 0], [1500, 0], [1500, 2000], [0, 2000]], 1500, 2000), 0.75) < 0.01);
});

test('kâğıt oranı: mercek iki eksende eğimden tahmin edilir, tek eksende 26 mm kalır', () => {
  for (const mm of [13, 18, 35, 50]) {
    const k = cek(210, 297, { rx: 32, ry: 14, mm, uzaklik: mm * 18 });
    assert.ok(yuzde(kenarOrani(k), 210 / 297) > 15);
    assert.ok(yuzde(T.kagitOrani(k, 1500, 2000), 210 / 297) < 3, `${mm} mm`);
  }
  // Tek eksende fotoğraf merceği söylemez: 26 mm varsayılır, sonuç kenarlardan çıkandan kötü olmaz.
  for (const mm of [18, 23, 30, 50]) {
    const k = cek(210, 297, { rx: 25, mm, uzaklik: mm * 18 });
    assert.ok(yuzde(T.kagitOrani(k, 1500, 2000), 210 / 297) < yuzde(kenarOrani(k), 210 / 297) / 2, `${mm} mm`);
  }
});

test('kâğıt oranı: köşe birkaç piksel kaysa da oran dağılmaz', () => {
  for (const poz of [{}, { rx: 8 }, { rx: 25 }, { rx: 20, ry: 15 }]) {
    const k = cek(210, 297, poz);
    for (let maske = 0; maske < 256; maske++) {                 // her köşe her yönde ±5 piksel (köşegenin ~%0,3'ü)
      const g = k.map(([x, y], i) => [x + (maske >> (2 * i) & 1 ? 5 : -5), y + (maske >> (2 * i + 1) & 1 ? 5 : -5)]);
      assert.ok(yuzde(T.kagitOrani(g, 1500, 2000), 210 / 297) < 3.5, `${JSON.stringify(poz)} ${maske}`);
    }
  }
});

test('kâğıt oranı: bir doğrudaki köşelerde null', () => {
  assert.equal(T.kagitOrani([[0, 0], [100, 0], [200, 0], [300, 0]], 1500, 2000), null);
});

test('çıktı ölçüsü: oran verilince çözünürlük atılmaz, uzun kenar sınırlı, oran sınırlı', () => {
  const kare = [[0, 0], [1000, 0], [1000, 1000], [0, 1000]];
  assert.deepEqual(T.ciktiBoyutu(kare, 1800, 0.8), { en: 1000, boy: 1250 });      // boy uzar, en kısalmaz
  assert.deepEqual(T.ciktiBoyutu(kare, 1800, 1.25), { en: 1250, boy: 1000 });
  assert.deepEqual(T.ciktiBoyutu(kare, 1000, 0.5), { en: 500, boy: 1000 });
  assert.deepEqual(T.ciktiBoyutu(kare, 1800, null), { en: 1000, boy: 1000 });
  // Çarpık dörtgende (kâğıt değil) hesap ×95'e gidebiliyor: kenarlardan çıkandan en çok 2,5 kat uzaklaşılır.
  assert.deepEqual(T.ciktiBoyutu(kare, 2500, 40), { en: 2500, boy: 1000 });
  assert.deepEqual(T.ciktiBoyutu(kare, 2500, 0.01), { en: 1000, boy: 2500 });
  const egik = cek(210, 297, { rx: 25, ry: 8 });
  const eski = T.ciktiBoyutu(egik, 1e6);
  const c = T.ciktiBoyutu(egik, 1e6, T.kagitOrani(egik, 1500, 2000));
  assert.ok(c.en >= eski.en && c.boy >= eski.boy && yuzde(c.en / c.boy, 210 / 297) < 0.5);
});

/* Kaynak: 200×150, gri zemin; içinde eğik bir "kâğıt" (beyaz) ve kâğıdın sol üst çeyreğinde kırmızı,
 * sağ alt çeyreğinde mavi leke. Kâğıt köşeleri bilinen bir homografiyle konur. */
function sahne(o = 1) {
  const ken = 200 * o, kboy = 150 * o;
  const v = new Uint8ClampedArray(ken * kboy * 4);
  const kose = [[40, 20], [170, 35], [160, 140], [30, 120]].map(([x, y]) => [x * o, y * o]);
  const G = T.homografi(kose, [[0, 0], [1, 0], [1, 1], [0, 1]]);      // kaynak → kâğıt düzlemi
  for (let y = 0; y < kboy; y++) {
    for (let x = 0; x < ken; x++) {
      const [u, w] = T.uygula(G, x + 0.5, y + 0.5);
      let r = 90, g = 90, b = 90;
      if (u >= 0 && u <= 1 && w >= 0 && w <= 1) {
        [r, g, b] = [240, 240, 240];
        if (u > 0.1 && u < 0.4 && w > 0.1 && w < 0.4) [r, g, b] = [220, 30, 30];
        if (u > 0.6 && u < 0.9 && w > 0.6 && w < 0.9) [r, g, b] = [30, 30, 200];
      }
      const i = (y * ken + x) * 4;
      v[i] = r; v[i + 1] = g; v[i + 2] = b; v[i + 3] = 255;
    }
  }
  return { v, ken, kboy, kose };
}

const piksel = (v, en, x, y) => Array.from(v.slice((y * en + x) * 4, (y * en + x) * 4 + 3));

test('düzleştirme kâğıdı dikdörtgene açar: lekeler yerinde, zemin dışarıda kalır', () => {
  const { v, ken, kboy, kose } = sahne();
  const en = 100, boy = 80;
  const c = T.duzlestir(v, ken, kboy, kose, en, boy);
  assert.equal(c.length, en * boy * 4);
  const kirmizi = piksel(c, en, 25, 20);
  const mavi = piksel(c, en, 75, 60);
  const kagit = piksel(c, en, 50, 40);
  assert.ok(kirmizi[0] > 180 && kirmizi[2] < 80, `${kirmizi}`);
  assert.ok(mavi[2] > 160 && mavi[0] < 80, `${mavi}`);
  assert.ok(kagit.every((d) => d > 220), `${kagit}`);
  // Köşelere yakın pikseller de kâğıt (gri zemin içeri sızmaz).
  for (const [x, y] of [[2, 2], [97, 2], [97, 77], [2, 77]]) assert.ok(piksel(c, en, x, y)[0] > 200, `${x},${y}`);
});

/* Belge: soldan sağa 140 → 230 gölgeli kâğıt, ortada koyu yazı bandı ve kırmızı bant. */
function golgeli(en = 240, boy = 120) {
  const v = new Uint8ClampedArray(en * boy * 4);
  for (let y = 0; y < boy; y++) {
    for (let x = 0; x < en; x++) {
      const kagit = 140 + Math.round((90 * x) / (en - 1));
      let rgb = [kagit, kagit, kagit];
      if (y >= 40 && y < 46 && x % 12 < 7) rgb = [kagit * 0.25, kagit * 0.25, kagit * 0.25];
      if (y >= 80 && y < 86 && x % 12 < 7) rgb = [kagit * 0.9, kagit * 0.2, kagit * 0.2];
      const i = (y * en + x) * 4;
      v[i] = rgb[0]; v[i + 1] = rgb[1]; v[i + 2] = rgb[2]; v[i + 3] = 255;
    }
  }
  return v;
}

test('Belge: gölgeli kâğıt beyaz olur, siyah yazı koyu, kırmızı yazı kırmızı kalır', () => {
  const en = 240, boy = 120;
  const v = T.belge(golgeli(en, boy), en, boy);
  for (const x of [5, 120, 235]) assert.ok(piksel(v, en, x, 10).every((d) => d >= 250), `kâğıt ${x}: ${piksel(v, en, x, 10)}`);
  for (const x of [2, 122, 230]) assert.ok(piksel(v, en, x, 42).every((d) => d <= 60), `yazı ${x}: ${piksel(v, en, x, 42)}`);
  for (const x of [2, 122, 230]) {
    const [r, g, b] = piksel(v, en, x, 82);
    assert.ok(r > 180 && g < 90 && b < 90, `kırmızı ${x}: ${[r, g, b]}`);
  }
});

test('Siyah-beyaz yalnız siyah ve beyaz; gölgeli kâğıt beyaz, yazı siyah', () => {
  const en = 240, boy = 120;
  const v = T.siyahBeyaz(golgeli(en, boy), en, boy);
  for (let i = 0; i < v.length; i += 4) assert.ok(v[i] === 0 || v[i] === 255);
  assert.deepEqual(piksel(v, en, 235, 10), [255, 255, 255]);
  assert.deepEqual(piksel(v, en, 2, 42), [0, 0, 0]);
});

test('kenar payı: kâğıdın birkaç piksel dışında bulunan köşelerle bile kenarda masa kalmaz', () => {
  // Tarayıcıda ölçülen: ~900 piksellik sayfada üst ve sol kenarda 2–3 piksel masa. Aynı oranda:
  // 520 piksellik kâğıt, köşeler 2 piksel dışarıda.
  const { v, ken, kboy, kose } = sahne(4);
  const dis = [[kose[0][0] - 2, kose[0][1] - 2], [kose[1][0] + 2, kose[1][1] - 2], [kose[2][0] + 2, kose[2][1] + 2], [kose[3][0] - 2, kose[3][1] + 2]];
  const en = 520, boy = 400;
  // Dört kenarın bütün pikselleri (satır 0 ve son, sütun 0 ve son), kırmızı kanal.
  const kenar = (c) => [...Array.from({ length: en }, (_, x) => [piksel(c, en, x, 0)[0], piksel(c, en, x, boy - 1)[0]]),
    ...Array.from({ length: boy }, (_, y) => [piksel(c, en, 0, y)[0], piksel(c, en, en - 1, y)[0]])].flat();
  assert.ok(kenar(T.duzlestir(v, ken, kboy, dis, en, boy)).some((d) => d < 150));          // pay yokken masa görünür
  assert.ok(kenar(T.duzlestir(v, ken, kboy, T.icerAl(dis), en, boy)).every((d) => d > 200));
  const i = T.icerAl([[0, 0], [100, 0], [100, 100], [0, 100]], 0.1);
  assert.deepEqual(i[0].map((x) => Math.round(x * 10) / 10), [5, 5]);                     // merkeze %10
});
