/* public/static/isaret.js — node --test */
const test = require('node:test');
const assert = require('node:assert/strict');
const I = require('../../public/static/isaret.js');

const yakin = (a, b, e = 1e-9) => Math.abs(a - b) <= e;

test('renk ve kalınlıklar kullanıcı kararıyla (29.11.2026)', () => {
  assert.deepEqual(I.VURGU_RENKLERI.map((r) => r.ad), ['sari', 'yesil', 'pembe', 'mavi']);
  assert.deepEqual(I.CIZGI_RENKLERI.map((r) => r.ad), ['siyah', 'lacivert', 'mavi', 'kirmizi']);
  assert.deepEqual(I.KALINLIKLAR.map((k) => k.ad), ['ince', 'orta', 'kalin']);
  for (const r of I.VURGU_RENKLERI.concat(I.CIZGI_RENKLERI)) assert.match(r.deger, /^#[0-9a-f]{6}$/);
  // Çizgi ve imza aynı koyu tonlar (imza.js): aynı belgede iki "siyah" olmasın.
  const imza = require('../../public/static/imza.js').RENKLER;
  for (const r of imza) assert.equal(I.CIZGI_RENKLERI.find((c) => c.ad === r.ad).deger, r.deger);
});

// Üç satırlık paragraf: her satır iki parça; ikinci satırın yanında aynı yükseklikte ayrı bir hücre.
const P = [
  { id: '0-0-0-0', t: 'Birinci satır ', k: [0.1, 0.10, 0.3, 0.12] },
  { id: '0-0-0-1', t: 'devam', k: [0.3, 0.10, 0.4, 0.12] },
  { id: '0-0-1-0', t: 'İkinci satır burada', k: [0.1, 0.13, 0.4, 0.15] },
  { id: '0-1-0-0', t: 'Hücre', k: [0.6, 0.13, 0.7, 0.15] },
  { id: '0-0-2-0', t: 'Üçüncü', k: [0.1, 0.16, 0.25, 0.18] },
  { id: '0-2-0-0', t: 'Dikey yazı', k: [0.9, 0.1, 0.92, 0.4], dikey: true },
];

test('satırlar parça kimliğinin ilk üç bölümünden; dikey yazı girmez', () => {
  const s = I.satirlar(P);
  assert.equal(s.length, 4);                                   // dikey yazı sayılmaz
  const ilk = s.find((x) => x.parcalar.length === 2);
  assert.deepEqual(ilk.k, [0.1, 0.10, 0.4, 0.12]);
  assert.ok(!s.some((x) => x.parcalar.some((p) => p.dikey)));
});

const aralik = (bas, son) => I.vurguAraliklari(bas, son, I.satirlar(P))
  .map(({ satir, a, b }) => [satir.parcalar[0].t, a, b]);

test('tek satır: iki nokta arası; kutuya yüksekliğinin %40ından azı giren satır girmez', () => {
  assert.deepEqual(aralik([0.15, 0.11], [0.35, 0.11]), [['Birinci satır ', 0.15, 0.35]]);
  // Ters yönde sürükleme aynı aralığı verir.
  assert.deepEqual(aralik([0.35, 0.11], [0.15, 0.11]), [['Birinci satır ', 0.15, 0.35]]);
  // Kutu 0,105…0,1305 (yükseklik 0,0255): birinci satıra 0,015 girer (eşik 0,4 × 0,02 = 0,008), ikinci
  // satıra yalnız 0,0005 değer.
  assert.deepEqual(aralik([0.15, 0.105], [0.35, 0.1305]).map((x) => x[0]), ['Birinci satır ']);
});

test('birden çok satır okur gibi: ilk satır üstteki noktadan, son satır alttaki noktaya', () => {
  const r = aralik([0.2, 0.11], [0.15, 0.17]);
  assert.deepEqual(r, [
    ['Birinci satır ', 0.2, Infinity],
    ['İkinci satır burada', -Infinity, Infinity],
    ['Üçüncü', -Infinity, 0.15],
  ]);
  // Aşağıdan yukarı sürükleme aynı seçimi verir.
  assert.deepEqual(aralik([0.15, 0.17], [0.2, 0.11]), r);
});

test('aynı yükseklikteki satırlar (tablo hücreleri) tek sıra sayılır', () => {
  // İkinci satırdan hücreye yatay sürükleme: tek sıra, ikisi de aynı aralıkla.
  assert.deepEqual(aralik([0.2, 0.14], [0.65, 0.14]), [
    ['İkinci satır burada', 0.2, 0.65], ['Hücre', 0.2, 0.65],
  ]);
});

test('yatayda kutuya değmeyen satır girmez', () => {
  assert.deepEqual(aralik([0.45, 0.11], [0.55, 0.17]), []);
});

test('önizleme: ortası aralıkta kalan harf girer, uçtaki boşluk girmez', () => {
  const p = { t: 'ab cd ', k: [0, 0, 0.6, 0.1] };        // harf eni 0,1
  assert.deepEqual(I.parcaAraligi(p, -Infinity, Infinity).map((v) => Math.round(v * 10) / 10), [0, 0.5]);
  // 0,16…0,46: "b"nin ortası 0,15 (dışarıda), "c" 0,35 ve "d" 0,45 içeride; aradaki boşluk baştan atılır.
  assert.deepEqual(I.parcaAraligi(p, 0.16, 0.46).map((v) => Math.round(v * 10) / 10), [0.3, 0.5]);
  assert.deepEqual(I.parcaAraligi(p, 0.16, 0.44).map((v) => Math.round(v * 10) / 10), [0.3, 0.4]);
  assert.equal(I.parcaAraligi(p, 0.21, 0.29), null);   // yalnız boşluk
});

test('vurgu kutuları: satır yüksekliğinde; metin yoksa sürüklenen kutu, çok küçükse hiçbiri', () => {
  const k = I.vurguKutulari([0.2, 0.11], [0.15, 0.17], P);
  assert.equal(k.alan, false);
  assert.equal(k.kutular.length, 3);
  assert.ok(k.kutular.every((r) => r[2] > r[0]));
  assert.deepEqual(k.kutular[1].slice(1, 4).filter((_, i) => i !== 1), [0.13, 0.15]);
  const bos = I.vurguKutulari([0.5, 0.5], [0.7, 0.6], P);
  assert.deepEqual(bos, { kutular: [[0.5, 0.5, 0.7, 0.6]], alan: true });
  assert.deepEqual(I.vurguKutulari([0.5, 0.5], [0.505, 0.6], P), { kutular: [], alan: false });
});

test('düz çizgi 4°den yatıksa yataya / dikeye oturur; açı gerçek ölçüden', () => {
  assert.deepEqual(I.duzelt([0.1, 0.5], [0.9, 0.51]), [0.9, 0.5]);           // ~0,7°
  assert.deepEqual(I.duzelt([0.5, 0.1], [0.51, 0.9]), [0.5, 0.9]);
  assert.deepEqual(I.duzelt([0.1, 0.5], [0.5, 0.6]), [0.5, 0.6]);            // ~14°: dokunulmaz
  // Oranda 3,6° ama yatay sayfada (en 842, boy 595) gerçekte ~2,5°; dikey sayfada (595 × 842) ~5°.
  assert.deepEqual(I.duzelt([0, 0], [1, 0.063], 842, 595), [1, 0]);
  assert.deepEqual(I.duzelt([0, 0], [1, 0.063], 595, 842), [1, 0.063]);
});

test('kalem izi sadeleşir: doğru üstündeki noktalar düşer, köşe kalır', () => {
  const duz = Array.from({ length: 50 }, (_, i) => [i / 49, 0.5]);
  assert.deepEqual(I.sadelestir(duz, 0.3, 600, 800), [[0, 0.5], [1, 0.5]]);
  const kose = [[0, 0], [0.25, 0.25], [0.5, 0.5], [0.75, 0.25], [1, 0]];
  assert.deepEqual(I.sadelestir(kose, 0.3, 600, 800), [[0, 0], [0.5, 0.5], [1, 0]]);
  // Tolerans gerçek ölçüde: 0,001'lik sapma 600 pt'lik sayfada 0,6 pt (kalır), 100 pt'likte 0,1 pt (düşer).
  const sapma = [[0, 0], [0.5, 0.001], [1, 0]];
  assert.equal(I.sadelestir(sapma, 0.3, 600, 600).length, 3);
  assert.equal(I.sadelestir(sapma, 0.3, 100, 100).length, 2);
});

test('çizgiye uzaklık ve taşıma sayfada kalır', () => {
  assert.ok(yakin(I.uzaklik([0.5, 0.6], [[0, 0.5], [1, 0.5]], 100, 100), 10));
  assert.ok(yakin(I.uzaklik([1.5, 0.5], [[0, 0.5], [1, 0.5]], 100, 100), 50));
  const t = I.kaydir([[0.8, 0.1], [0.9, 0.2]], 0.5, -0.5);
  assert.deepEqual(t.map((n) => n.map((v) => Math.round(v * 100) / 100)), [[0.9, 0], [1, 0.1]]);
});

test('kapatma renkleri kullanıcı kararıyla: zemin rengi (ilk), beyaz, siyah', () => {
  assert.deepEqual(I.KAPAT_RENKLERI.map((r) => r.ad), ['zemin', 'beyaz', 'siyah']);
});

test('zemin rengi kutunun çevresindeki kâğıttan; içindeki yazı ve şeritteki azınlık yazı etkilemez', () => {
  const en = 100, boy = 60;
  const v = new Uint8ClampedArray(en * boy * 4);
  for (let i = 0; i < v.length; i += 4) { v[i] = 246; v[i + 1] = 238; v[i + 2] = 214; v[i + 3] = 255; }   // sarımsı kâğıt
  const boya = (x0, y0, x1, y1, r, g, b) => {
    for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) { const i = (y * en + x) * 4; v[i] = r; v[i + 1] = g; v[i + 2] = b; }
  };
  boya(30, 20, 70, 40, 20, 20, 20);          // kutunun içi tamamen yazı
  boya(26, 18, 34, 42, 10, 10, 10);          // şeride taşan bir yazı parçası (azınlık)
  assert.equal(I.zeminRengi(v, en, boy, [30, 20, 70, 40]), '#f6eed6');
  // Görüntünün kenarındaki kutu: şerit yalnız içeride.
  assert.equal(I.zeminRengi(v, en, boy, [0, 0, 20, 10]), '#f6eed6');
  // Görüntünün tamamını kaplayan kutu: şerit yok → beyaz.
  assert.equal(I.zeminRengi(v, en, boy, [-10, -10, 110, 70]), '#ffffff');
});

test('kapatma kutusuna yazılan metnin boyutu kutunun yüksekliğinden, sınırlı', () => {
  assert.equal(I.kutuYaziBoyu(36), 21.5);        // ölçüm: 36 pt kutu, 22 pt yazı
  assert.equal(I.kutuYaziBoyu(2), 4);
  assert.equal(I.kutuYaziBoyu(1000), 200);
});
