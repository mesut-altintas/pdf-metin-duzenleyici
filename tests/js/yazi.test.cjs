/* public/static/yazi.js — node --test */
const test = require('node:test');
const assert = require('node:assert/strict');
const Y = require('../../public/static/yazi.js');

// Sözcükler eşit genişlikte, aralarında sözcük boşluğu (yüksekliğin 0,3 katı).
const soz = (text, x0, y0, x1, y1, confidence = 90) => ({ text, confidence, bbox: { x0, y0, x1, y1 } });
const satir = (text, x0, y0, x1, y1, ek = {}) => {
  const { confidence = 90, ...kalan } = ek;
  const t = text.trim().split(/\s+/);
  const bosluk = (y1 - y0) * 0.3;
  const en = (x1 - x0 - bosluk * (t.length - 1)) / t.length;
  const words = t.map((w, i) => soz(w, x0 + i * (en + bosluk), y0, x0 + i * (en + bosluk) + en, y1, confidence));
  return { text, bbox: { x0, y0, x1, y1 }, confidence, words, ...kalan };
};
const blok = (...lines) => [{ paragraphs: [{ lines }] }];
const yuvarla = (a) => a.map((v) => Math.round(v * 1e6) / 1e6);

test('satırlar: oran konum, taban çizgisi; imza çizgisi ve güveni düşük satır alınmaz', () => {
  const s = Y.satirlar(blok(
    satir('TESLİM  TUTANAĞI\n', 100, 50, 500, 90, { baseline: { x0: 100, y0: 85, x1: 500, y1: 85, has_baseline: true } }),
    satir('İmza: ____  Kaşe: ____', 100, 200, 900, 240),
    satir('________________', 100, 300, 900, 320),
    satir('Tutar: 1.250,00 TL', 100, 400, 600, 440, { baseline: { has_baseline: false } }),
    satir('xx~ ba', 100, 500, 250, 520, { confidence: 59 }),
  ), 1000, 2000);
  assert.deepEqual(s.map((x) => x.t), ['TESLİM TUTANAĞI', 'İmza: ____ Kaşe: ____', 'Tutar: 1.250,00 TL']);
  assert.deepEqual(yuvarla(s[0].k), [0.1, 0.025, 0.5, 0.045]);
  assert.equal(s[0].taban, 85 / 2000);
  assert.equal(s[2].taban, 440 / 2000);                     // taban çizgisi yoksa kutunun altı
});

test('satır büyük boşlukta bölünür: tablo hücresi ayrı satır; eğik taban çizgisi parçanın başına taşınır', () => {
  const l = { text: 'Güç kaynağı 2 1.250,00 TL', confidence: 90, bbox: { x0: 100, y0: 400, x1: 900, y1: 440 },
    baseline: { x0: 100, y0: 430, x1: 900, y1: 438, has_baseline: true },
    words: [soz('Güç', 100, 400, 160, 440), soz('kaynağı', 172, 400, 300, 440), soz('2', 500, 402, 515, 440),
      soz('1.250,00', 700, 402, 820, 440), soz('TL', 860, 402, 900, 440)] };      // 40 = 1 yükseklik: bölünmez
  const s = Y.satirlar(blok(l), 1000, 1000);
  assert.deepEqual(s.map((x) => x.t), ['Güç kaynağı', '2', '1.250,00 TL']);
  assert.deepEqual(yuvarla(s[2].k), [0.7, 0.402, 0.9, 0.44]);
  assert.deepEqual(yuvarla(s.map((x) => x.taban)), [0.43, 0.434, 0.436]);
  // Güven parça parça: kötü okunan hücre ötekini götürmez.
  l.words[3].confidence = 20; l.words[4].confidence = 20;
  assert.deepEqual(Y.satirlar(blok(l), 1000, 1000).map((x) => x.t), ['Güç kaynağı', '2']);
});

test('okunan: yalnız güvenilir parçadaki en az 3 harfli, güvenilir sözcükler sağlam sayılır', () => {
  const a = satir('Teslim alan Ömer', 100, 100, 500, 140);                                     // 6 + 4 + 4
  const b = { ...satir('5 S 3 o Z', 100, 200, 500, 240) };                                     // harf var, sözcük yok
  const c = satir('Gürültü metin', 100, 300, 500, 340, { confidence: 40 });                    // güveni düşük parça
  const d = satir('Uzunca bir metin', 100, 400, 500, 440);
  d.words[0].confidence = 59;                                                                  // düşük sözcük, parça yeterli
  const e = satir('Gürültü zzzzzzzzzzzzzz', 100, 500, 500, 540);
  e.words[1].confidence = 10;                                                                  // iyi sözcük, kötü parça
  const o = Y.okunan(blok(a, b, c, d, e));
  assert.equal(o.saglam, 14 + 3 + 5);
  assert.equal(o.toplam, 14 + 5 + 12 + 14 + 21);
  assert.deepEqual(Y.okunan(undefined), { saglam: 0, toplam: 0 });
});

test('yön: ölçülen sınırlarla — yeterli okunan sayfa çevrilmez, yanlış yöndeki az harf aldatmaz', () => {
  const d = (...n) => [0, 180, 90, 270].map((don, i) => ({ don, saglam: n[i] })).filter((x) => x.saglam !== undefined);
  assert.equal(Y.yonSec(d(380)), 0);
  assert.equal(Y.yonSec(d(100, 400, 0, 0)), 0);            // 100 harf yeter: dik sayılır
  assert.equal(Y.yonSec(d(30, 400, 0, 0)), 180);           // yanlış yönde ölçülen en çok harf 30
  assert.equal(Y.yonSec(d(6, 30, 25, 448)), 270);          // Courier yazılı çizgili form (ölçüm)
  assert.equal(Y.yonSec(d(6, 30, 25, 0)), 0);              // en iyisi öbürlerinden belirgin değil
  assert.equal(Y.yonSec(d(18, 259, 0, 3)), 180);           // bulanık faturanın baş aşağısı
  assert.equal(Y.yonSec(d(0, 0, 61, 15)), 90);
  assert.equal(Y.yonSec(d(0, 15, 0, 61)), 270);
  assert.equal(Y.yonSec(d(0, 0, 19, 0)), 0);               // 20'den az: karar verilmez
  assert.equal(Y.yonSec(d(14, 41, 0, 0)), 0);              // üç katı değil
  assert.equal(Y.yonSec(d(14, 42, 0, 0)), 180);
  assert.equal(Y.yonSec(d(0, 0, 0, 0)), 0);
  // Kalan yönler ancak son denenen tek başına yeterince okunduysa denenmez.
  assert.equal(Y.yonYeter(d(99)), false);
  assert.equal(Y.yonYeter(d(100)), true);
  assert.equal(Y.yonYeter(d(6, 30)), false);
  assert.equal(Y.yonYeter(d(6, 30, 448)), true);
});

test('çoğu okunamadı: az harfli sayfada güvenilen pay; kısa ama temiz sayfa uyarılmaz', () => {
  assert.equal(Y.coguOkunamadi({ saglam: 14, toplam: 300 }), true);
  assert.equal(Y.coguOkunamadi({ saglam: 6, toplam: 6 }), false);          // tek sözcük
  assert.equal(Y.coguOkunamadi({ saglam: 64, toplam: 900 }), false);       // resim + alt yazı
  assert.equal(Y.coguOkunamadi({ saglam: 0, toplam: 0 }), false);          // boş sayfa
});

test('döndürme saat yönünde; dört kez 90 aynı görüntü', () => {
  // 3 × 2:  A B C   90°: D A   180°: F E D   270°: C F
  //         D E F        E B         C B A          B E
  //                      F C                        A D
  const v = new Uint8ClampedArray(24);
  for (let i = 0; i < 6; i++) v.set([65 + i, i, 0, 255], i * 4);
  const harf = (r) => Array.from({ length: r.en * r.boy }, (_, i) => String.fromCharCode(r.v[i * 4])).join('');
  const r90 = Y.dondur(v, 3, 2, 90);
  assert.deepEqual([harf(r90), r90.en, r90.boy], ['DAEBFC', 2, 3]);
  assert.equal(harf(Y.dondur(v, 3, 2, 180)), 'FEDCBA');
  const r270 = Y.dondur(v, 3, 2, 270);
  assert.deepEqual([harf(r270), r270.en, r270.boy], ['CFBEAD', 2, 3]);
  assert.equal(harf(Y.dondur(r90.v, 2, 3, 270)), 'ABCDEF');
});

test('tablo çizgisi silinir; yazı, kısa çizgi ve dolu alan kalır; hafif eğik çizgi de silinir', () => {
  const en = 1000, boy = 1000;
  const v = new Uint8ClampedArray(en * boy * 4).fill(255);
  const koy = (x, y, d = 0) => { const i = (y * en + x) * 4; v[i] = v[i + 1] = v[i + 2] = d; };
  const al = (x, y) => v[(y * en + x) * 4];
  for (let x = 100; x < 900; x++) for (let y = 200; y < 203; y++) koy(x, y);             // yatay çizgi
  for (let y = 200; y < 700; y++) for (let x = 400; x < 403; x++) koy(x, y);             // dikey çizgi
  for (let x = 100; x < 900; x++) for (let k = 0; k < 2; k++) koy(x, 500 + Math.floor(x / 25) + k);   // ~2° eğik: bir satırda en çok 50 piksel
  for (let x = 100; x < 150; x++) for (let y = 800; y < 803; y++) koy(x, y);             // kısa çizgi (50 < %6)
  for (let x = 500; x < 800; x++) for (let y = 800; y < 860; y++) koy(x, y);             // dolu kutu
  for (let h = 0; h < 8; h++) for (let y = 300; y < 320; y++) for (let k = 0; k < 4; k++) koy(120 + h * 12 + k, y);   // harf gövdeleri
  assert.ok(Y.cizgileriSil(v, en, boy) > 0);
  assert.equal(al(300, 201), 255);
  assert.equal(al(401, 400), 255);
  for (const x of [150, 300, 600, 850]) assert.equal(al(x, 500 + Math.floor(x / 25)), 255, `eğik ${x}`);
  assert.equal(al(120, 801), 0);
  assert.equal(al(650, 830), 0);
  assert.equal(al(121, 310), 0);
  // Çizginin gri saçağı da gider (kalırsa tanıyıcı onu çizgi sayıyor).
  const t = new Uint8ClampedArray(en * boy * 4).fill(255);
  for (let x = 100; x < 900; x++) for (const [y, d] of [[496, 235], [497, 225], [498, 215], [499, 120], [500, 0], [501, 120], [502, 215], [503, 225], [504, 235]]) { const i = (y * en + x) * 4; t[i] = t[i + 1] = t[i + 2] = d; }
  Y.cizgileriSil(t, en, boy);
  for (let y = 495; y < 506; y++) assert.equal(t[(y * en + 500) * 4], 255, `saçak ${y}`);
  // Çizgisiz sayfa: hiçbir piksel değişmez.
  const d = new Uint8ClampedArray(200 * 200 * 4).fill(255);
  d[(100 * 200 + 100) * 4] = 0;
  const once = d.slice();
  assert.equal(Y.cizgileriSil(d, 200, 200), 0);
  assert.deepEqual(d, once);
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

/* Kâğıtta ince çizgili yazı: mürekkep `renk`, çizgi eni 2 piksel; `yay` bulanıklık (kutu ortalaması). */
function yazili(renk, yay, zemin = [245, 240, 225]) {
  const en = 160, boy = 40;
  const t = Array.from({ length: en * boy }, (_, i) => { const x = i % en, y = (i / en) | 0; return y >= 12 && y < 28 && x >= 10 && x < 150 && x % 7 < 2 ? 1 : 0; });
  let m = t;
  for (let n = 0; n < yay; n++) m = m.map((_, i) => { const x = i % en, y = (i / en) | 0; let s = 0; for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) s += (x + dx >= 0 && x + dx < en && y + dy >= 0 && y + dy < boy) ? m[(y + dy) * en + x + dx] : 0; return s / 9; });
  const v = new Uint8ClampedArray(en * boy * 4);
  m.forEach((a, i) => { for (let k = 0; k < 3; k++) v[i * 4 + k] = Math.round(zemin[k] + a * (renk[k] - zemin[k])); v[i * 4 + 3] = 255; });
  return { v, en, boy, kaplama: t.reduce((a, b) => a + b, 0), kutu: [10, 12, 150, 28] };
}
const kanal = (c) => [1, 3, 5].map((k) => parseInt(c.slice(k, k + 2), 16));

test('metin rengi: ince ve bulanık yazıda da mürekkebin kendi rengi (1.27: siyah griye çıkıyordu)', () => {
  for (const renk of [[0, 0, 0], [198, 40, 40], [26, 63, 160], [119, 119, 119]]) {
    for (const yay of [0, 1, 2]) {
      const s = yazili(renk, yay);
      const c = kanal(Y.metinRengi(s.v, s.en, s.boy, s.kutu, s.kaplama));
      c.forEach((d, k) => assert.ok(Math.abs(d - renk[k]) <= 22, `${renk} bulanık ${yay}: ${c}`));
    }
  }
  const s = yazili([0, 0, 0], 0);
  assert.equal(Y.metinRengi(s.v, s.en, s.boy, s.kutu, s.kaplama), '#000000');
  // Kâğıdın benekleri (kâğıttan 14'ten az koyu) mürekkep sayılmaz.
  const b = yazili([0, 0, 0], 0);
  for (let i = 0; i < b.v.length; i += 8) for (let k = 0; k < 3; k++) b.v[i + k] = Math.max(0, b.v[i + k] - 13);
  const gri = yazili([119, 119, 119], 0);
  for (let i = 0; i < gri.v.length; i += 8) for (let k = 0; k < 3; k++) gri.v[i + k] = Math.max(0, gri.v[i + k] - 13);
  kanal(Y.metinRengi(gri.v, gri.en, gri.boy, gri.kutu, gri.kaplama)).forEach((d) => assert.ok(d > 95 && d < 135, `benekli gri: ${d}`));
});

test('metin rengi: renksiz koyu ton siyaha oturur; gri, lacivert ve bordo oturmaz', () => {
  const bul = (renk) => { const s = yazili(renk, 1); return Y.metinRengi(s.v, s.en, s.boy, s.kutu, s.kaplama); };
  assert.equal(bul([60, 60, 60]), '#000000');
  assert.equal(bul([80, 75, 62]), '#000000');
  const oturmaz = (renk) => { const c = kanal(bul(renk)); c.forEach((d, k) => assert.ok(Math.abs(d - renk[k]) <= 22, `${renk}: ${c}`)); };
  oturmaz([125, 125, 125]);
  oturmaz([20, 30, 90]);
  oturmaz([110, 20, 20]);
});

test('metin rengi: mürekkep yoksa, kutu görüntünün dışındaysa ya da kaplama ölçülemediyse siyah', () => {
  const s = yazili([198, 40, 40], 0);
  assert.equal(Y.metinRengi(s.v, s.en, s.boy, [10, 33, 150, 38], s.kaplama), '#000000');   // yalnız kâğıt
  assert.equal(Y.metinRengi(s.v, s.en, s.boy, [400, 400, 420, 420], s.kaplama), '#000000');
  assert.equal(Y.metinRengi(s.v, s.en, s.boy, s.kutu, 0), '#000000');
  assert.equal(Y.metinRengi(s.v, s.en, s.boy, s.kutu, NaN), '#000000');
  // Kaplaması küçük ölçülen (asıl yazı daha kalın) renk taşmaz.
  assert.match(Y.metinRengi(s.v, s.en, s.boy, s.kutu, s.kaplama / 4), /^#[0-9a-f]{6}$/);
});

test('kapatma kutusu satırdan payla büyük, sayfadan taşmaz; yatay pay aynı mutlak ölçüde', () => {
  const k = Y.kapatmaKutusu([0.1, 0.1, 0.5, 0.12], 0.5);    // sayfa boyu eninin iki katı
  assert.deepEqual(yuvarla(k), [0.092, 0.096, 0.508, 0.124]);  // dikey pay 0,004; yatay 0,008
  assert.deepEqual(Y.kapatmaKutusu([0, 0, 1, 0.02], 1), [0, 0, 1, 0.024]);
});
