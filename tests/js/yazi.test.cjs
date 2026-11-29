/* public/static/yazi.js — node --test */
const test = require('node:test');
const assert = require('node:assert/strict');
const Y = require('../../public/static/yazi.js');

const satir = (text, x0, y0, x1, y1, ek = {}) => Object.assign({ text, bbox: { x0, y0, x1, y1 }, confidence: 90 }, ek);

test('satırlar: oran konum, taban çizgisi; imza çizgisi ve güveni düşük satır alınmaz', () => {
  const blocks = [{ paragraphs: [{ lines: [
    satir('TESLİM  TUTANAĞI\n', 100, 50, 500, 90, { baseline: { x0: 100, y0: 85, x1: 500, y1: 86, has_baseline: true } }),
    satir('İmza: ____  Kaşe: ____', 100, 200, 900, 240),
    satir('________________', 100, 300, 900, 320),
    satir('Tutar: 1.250,00 TL', 100, 400, 600, 440, { baseline: { has_baseline: false } }),
    satir('xx~', 100, 500, 150, 520, { confidence: 20 }),
  ] }] }];
  const s = Y.satirlar(blocks, 1000, 2000);
  assert.deepEqual(s.map((x) => x.t), ['TESLİM TUTANAĞI', 'İmza: ____ Kaşe: ____', 'Tutar: 1.250,00 TL']);
  assert.deepEqual(s[0].k, [0.1, 0.025, 0.5, 0.045]);
  assert.equal(s[0].taban, 85 / 2000);
  assert.equal(s[2].taban, 440 / 2000);                     // taban çizgisi yoksa kutunun altı
});

test('boyut: satırın eninden; çizgi şişirirse yükseklikle sınırlı; 4–200, yarım pt', () => {
  // Ölçüm: 12 pt satır, en 300 pt; aynı metin Helvetica 1 pt'de 25 pt.
  assert.equal(Y.boyutTahmini(300, 25, 13), 12);
  assert.equal(Y.boyutTahmini(301, 25, 13), 12);
  // "İmza: ____" — tanıyıcı çizgiyi atlıyor, en üç kat: yükseklikle sınırlanır.
  assert.equal(Y.boyutTahmini(900, 25, 15.7), 20.5);
  assert.equal(Y.boyutTahmini(10, 0, 11), 11);              // ölçülemedi: yükseklik
  assert.equal(Y.boyutTahmini(1, 25, 2), 4);
  assert.equal(Y.boyutTahmini(10000, 25, 1000), 200);
});

test('metin rengi: kâğıttan belirgin koyu piksellerin ortancası; mürekkep yoksa siyah', () => {
  const en = 40, boy = 10;
  const v = new Uint8ClampedArray(en * boy * 4);
  for (let i = 0; i < v.length; i += 4) { v[i] = 245; v[i + 1] = 240; v[i + 2] = 225; v[i + 3] = 255; }
  for (let x = 5; x < 30; x++) for (let y = 3; y < 7; y++) { const i = (y * en + x) * 4; v[i] = 198; v[i + 1] = 40; v[i + 2] = 40; }  // kırmızı yazı
  assert.equal(Y.metinRengi(v, en, boy, [0, 0, en, boy]), '#c62828');
  assert.equal(Y.metinRengi(v, en, boy, [32, 0, 40, 10]), '#000000');   // yalnız kâğıt
  assert.equal(Y.metinRengi(v, en, boy, [50, 50, 60, 60]), '#000000');  // görüntünün dışı
});

test('kapatma kutusu satırdan payla büyük, sayfadan taşmaz; yatay pay aynı mutlak ölçüde', () => {
  const k = Y.kapatmaKutusu([0.1, 0.1, 0.5, 0.12], 0.5);    // sayfa boyu eninin iki katı
  const yuvarla = (a) => a.map((v) => Math.round(v * 1e6) / 1e6);
  assert.deepEqual(yuvarla(k), [0.092, 0.096, 0.508, 0.124]);  // dikey pay 0,004; yatay 0,008
  assert.deepEqual(Y.kapatmaKutusu([0, 0, 1, 0.02], 1), [0, 0, 1, 0.024]);
});
