/* public/static/imza.js — node --test */
const test = require('node:test');
const assert = require('node:assert/strict');
const I = require('../../public/static/imza.js');
const G = require('../../public/static/resim.js');

test('kalem renkleri: siyah, lacivert, mavi (kullanıcı kararı 29.11.2026)', () => {
  assert.deepEqual(I.RENKLER.map((r) => r.ad), ['siyah', 'lacivert', 'mavi']);
  for (const r of I.RENKLER) assert.match(r.deger, /^#[0-9a-f]{6}$/);
});

test('hızlı çizgi incelir, kalınlık sınırlar içinde ve yumuşar', () => {
  const yavas = I.kalinlik(0, null);
  const hizli = I.kalinlik(5, null);
  assert.equal(yavas, I.KALEM.kalin);
  assert.ok(hizli < yavas && hizli >= I.KALEM.ince, `${hizli}`);
  assert.equal(I.kalinlik(1e9, null), I.KALEM.ince);
  // Ani hız değişimi kalınlığı bir adımda hedefe sıçratmaz.
  const sonra = I.kalinlik(5, yavas);
  assert.ok(sonra < yavas && sonra > hizli, `${sonra}`);
  assert.equal(I.kalinlik(-3, null), I.KALEM.kalin);           // geri giden saat hızı eksi yapmaz
});

test('kalem basıncı kalınlığa çevrilir', () => {
  assert.equal(I.basinctan(0), I.KALEM.ince);
  assert.equal(I.basinctan(1), I.KALEM.kalin);
  assert.equal(I.basinctan(7), I.KALEM.kalin);
});

test('çizgi kutusu kalınlığı ve payı içerir; çizgi yoksa null', () => {
  assert.equal(I.cizgiKutusu([]), null);
  const c = [{ noktalar: [{ x: 10, y: 20, g: 2 }, { x: 50, y: 30, g: 4 }] }, { noktalar: [{ x: 30, y: 5, g: 2 }] }];
  // x 9…52, y 4…32 (yarım kalınlık dahil), her yana 3 pay.
  assert.deepEqual(I.cizgiKutusu(c, 3), { x: 6, y: 1, w: 49, h: 34 });
});

test('tek nokta imza sayılmaz', () => {
  assert.equal(I.cizimVar([]), false);
  assert.equal(I.cizimVar([{ noktalar: [{ x: 1, y: 1, g: 2 }] }]), false);
  assert.equal(I.cizimVar([{ noktalar: [{ x: 1, y: 1, g: 2 }] }, { noktalar: [{ x: 1, y: 1, g: 2 }, { x: 5, y: 1, g: 2 }] }]), true);
});

/* Fotoğraf benzeri: soldan sağa 150 → 235 gri kâğıt (gölge), ±9 gürültü (sabit tohumlu),
 * ortada koyu yatay çizgi. */
function fotograf(en = 240, boy = 120) {
  const v = new Uint8ClampedArray(en * boy * 4);
  let tohum = 7;
  const gurultu = () => { tohum = (tohum * 1103515245 + 12345) % 2147483648; return Math.round((tohum / 2147483648 - 0.5) * 18); };
  for (let y = 0; y < boy; y++) {
    for (let x = 0; x < en; x++) {
      const i = (y * en + x) * 4;
      const kagit = 150 + Math.round((85 * x) / (en - 1)) + gurultu();
      const murekkep = y >= 55 && y < 63 && x >= 40 && x < 200;
      const d = murekkep ? Math.round(kagit * 0.4) : kagit;
      v[i] = d; v[i + 1] = d; v[i + 2] = Math.min(255, d + 4); v[i + 3] = 255;
    }
  }
  return v;
}
const murekkepMi = (x, y) => y >= 55 && y < 63 && x >= 40 && x < 200;

function saydam(v, en, boy) {
  let zeminSaydam = 0, zemin = 0, murekkepOpak = 0, murekkep = 0;
  for (let y = 0; y < boy; y++) {
    for (let x = 0; x < en; x++) {
      const a = v[(y * en + x) * 4 + 3];
      if (murekkepMi(x, y)) { murekkep += 1; if (a === 255) murekkepOpak += 1; }
      else { zemin += 1; if (a === 0) zeminSaydam += 1; }
    }
  }
  return { zemin: zeminSaydam / zemin, murekkep: murekkepOpak / murekkep };
}

test('gölgeli, gürültülü fotoğrafta kâğıt saydam olur, mürekkep kalır', () => {
  const en = 240, boy = 120;
  const v = fotograf(en, boy);
  I.zeminiDuzle(v, en, boy);
  I.murekkebiAyir(v);
  const s = saydam(v, en, boy);
  assert.ok(s.zemin > 0.99, `zemin ${s.zemin}`);
  assert.equal(s.murekkep, 1);
});

test('zemin düzlenmeden gölgeli kâğıt kalır (düzlemenin gerekçesi)', () => {
  const en = 240, boy = 120;
  const v = fotograf(en, boy);
  I.murekkebiAyir(v);
  assert.ok(saydam(v, en, boy).zemin < 0.5);
});

test('taramanın eşikleri fotoğraf gürültüsünü yarı saydam bırakır (ayrı ayırıcının gerekçesi)', () => {
  const en = 240, boy = 120;
  const v = fotograf(en, boy);
  I.zeminiDuzle(v, en, boy);
  G.beyaziKaldir(v);
  assert.ok(saydam(v, en, boy).zemin < 0.9);
});

test('mürekkep ayırma: zemin, mürekkep ve arası', () => {
  const piksel = (l) => new Uint8ClampedArray([l, l, l, 255]);
  assert.equal(I.murekkebiAyir(piksel(230))[3], 0);
  assert.equal(I.murekkebiAyir(piksel(215))[3], 0);
  assert.equal(I.murekkebiAyir(piksel(150))[3], 255);
  assert.equal(I.murekkebiAyir(piksel(40))[3], 255);
  const ara = I.murekkebiAyir(piksel(180))[3];
  assert.ok(ara > 0 && ara < 255, `${ara}`);
});

test('mürekkep kutusu tozu saymaz; iz yoksa null', () => {
  const en = 240, boy = 120;
  const v = new Uint8ClampedArray(en * boy * 4);
  const boya = (x, y) => { v[(y * en + x) * 4 + 3] = 255; };
  for (let y = 55; y < 63; y++) for (let x = 40; x < 200; x++) boya(x, y);
  boya(3, 3); boya(230, 110); boya(231, 110);                 // toz
  const k = I.murekkepKutusu(v, en, boy);
  // 8'lik hücreler, her yandan bir hücre pay: çizginin eşiğe varmayan kenarı (55. satır) kalır.
  assert.deepEqual(k, { x: 32, y: 48, w: 176, h: 24 });
  // Kenardaki mürekkep resmin dışına taşırılmaz.
  const v2 = new Uint8ClampedArray(16 * 16 * 4);
  for (let i = 3; i < v2.length; i += 4) v2[i] = 255;
  assert.deepEqual(I.murekkepKutusu(v2, 16, 16), { x: 0, y: 0, w: 16, h: 16 });
  assert.equal(I.murekkepKutusu(new Uint8ClampedArray(en * boy * 4), en, boy), null);
});

test('pay eklenir, resmin dışına taşmaz', () => {
  assert.deepEqual(I.payEkle({ x: 2, y: 10, w: 20, h: 5 }, 4, 24, 100), { x: 0, y: 6, w: 24, h: 13 });
});

test('çizilen imzanın sayfadaki eni çizim alanına oranla, sınırlı', () => {
  assert.equal(I.sayfaEni(500, 500), 0.4);
  assert.equal(I.sayfaEni(250, 500), 0.2);
  assert.equal(I.sayfaEni(5, 500), 0.05);
  assert.equal(I.sayfaEni(900, 500), 0.4);
});

test('imza verilen enle yerleşir, oranı korur, sayfadan taşmaz', () => {
  const k = G.yerlestir(0.5, 0.5, 900, 300, 600, 800, 0.25);
  assert.ok(Math.abs(k.w - 0.25) < 1e-12);
  assert.ok(Math.abs((k.w * 600) / (k.h * 800) - 3) < 1e-9);  // görünen oran 900 / 300
  const kenar = G.yerlestir(0.99, 0.99, 900, 300, 600, 800, 0.25);
  assert.ok(kenar.x + kenar.w <= 1 + 1e-12 && kenar.y + kenar.h <= 1 + 1e-12);
  // `en` verilmezse eski davranış (en çok %30 ya da resmin kendi boyu).
  assert.equal(G.yerlestir(0.5, 0.5, 60, 30, 600, 800).w, 0.1);
});
