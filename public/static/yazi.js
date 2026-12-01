/* Yazı tanıma (1.27, 1.28) — saf işlevler (DOM yok): tarayıcıda window.Yazi, Node testinde module.exports.
 *
 * Taranmış sayfanın görüntüsü tarayıcıda tanınır (tesseract.js, public/static/ocr/); burada görüntü
 * tanımaya hazırlanır (tablo çizgileri silinir, gerekirse döndürülür), tanıyıcının çıktısı
 * düzenleyicinin satırlarına çevrilir, sayfanın yönü ve okunup okunmadığı anlaşılır. Satır
 * değiştirilince eskisi zemin rengiyle kapatılır (1.26 kapatma), yenisi aynı yere, aynı enle yazılır.
 * Eşikler ölçümden (docs/yazi-tanima.md). Konumlar sayfa görüntüsünde oran (sol üst 0, 0).
 */
(function (kok) {
  'use strict';

  // Tanıyıcının güveni (0–100). Ölçüm (30 + 28 taklit fotoğraf, dört yön): gerçek satırlardan yalnız
  // çok bulanık sayfadaki ikisi bunun altında, gürültünün %90'ı altında.
  const EN_AZ_GUVEN = 60;
  // Satır, sözcük yüksekliğinin bu kadar katından büyük boşlukta bölünür (tablo hücreleri, yan yana alanlar).
  const BOSLUK_KATI = 1.5;
  // "Sağlam harf": güvenilir sözcüklerdeki (en az 3 harfli) harf. Yanlış yönde ölçülen en çok 30 (çizgili
  // form, Courier); doğru yön öbürlerinin en az 4 katı (dört satırlık tablo), çoğunlukla 7 katından çok.
  const SOZCUK_HARFI = 3;
  const YETERLI_HARF = 100;        // bu kadarı varsa sayfa dik ve okunuyor; başka yön denenmez
  const YON_HARFI = 20;            // başka yöne karar vermek için en az bu kadar …
  const YON_KATI = 3;              // … ve denenen öbür yönlerin her birinin en az bu kadar katı
  const AZ_HARF = 30;              // "çoğu okunamadı" yalnız bundan az okunan sayfada sorulur …
  const OKUNAN_PAYI = 0.35;        // … ve tanınanın bu payından azı güvenilirse
  // Tablo / form çizgisi: uzun kenarın %6'sından uzun, %0,55'inden ince koyu çizgi.
  const CIZGI_BOYU = 0.06;
  const CIZGI_KALIN = 0.0055;
  const CIZGI_ESIK = 190;
  const CIZGI_CEVRE = 2;           // silinen çizginin iki yanındaki gri saçak (piksel)

  const harfSayisi = (s) => (s.match(/[\p{L}\p{N}]/gu) || []).length;

  function satirlariTopla(blocks) {
    return (blocks || []).flatMap((b) => (b.paragraphs || []).flatMap((p) => p.lines || []));
  }

  /* Tanıyıcının satırı → büyük boşluklarda bölünmüş parçalar [{t, guven, kutu, sozcukler}] (piksel). */
  function parcala(l) {
    const ws = (l.words || []).filter((w) => w.text.trim());
    if (!ws.length) return [];
    const yuk = ws.map((w) => w.bbox.y1 - w.bbox.y0).sort((a, b) => a - b)[ws.length >> 1];
    const grup = [[ws[0]]];
    for (let i = 1; i < ws.length; i++) {
      if (ws[i].bbox.x0 - ws[i - 1].bbox.x1 > BOSLUK_KATI * yuk) grup.push([ws[i]]);
      else grup[grup.length - 1].push(ws[i]);
    }
    return grup.map((p) => {
      const agirlik = p.map((w) => Math.max(1, w.text.length));
      return {
        t: p.map((w) => w.text).join(' ').replace(/\s+/g, ' ').trim(),
        guven: p.reduce((t, w, i) => t + w.confidence * agirlik[i], 0) / agirlik.reduce((a, b) => a + b, 0),
        kutu: [Math.min(...p.map((w) => w.bbox.x0)), Math.min(...p.map((w) => w.bbox.y0)),
          Math.max(...p.map((w) => w.bbox.x1)), Math.max(...p.map((w) => w.bbox.y1))],
        sozcukler: p,
      };
    });
  }

  // Parçanın solundaki taban çizgisi: satırınki eğik olabilir, parçanın başlangıcına taşınır.
  function tabanY(b, x, yoksa) {
    if (!b || b.has_baseline === false || !Number.isFinite(b.y0)) return yoksa;
    if (!Number.isFinite(b.y1) || !(b.x1 > b.x0)) return b.y0;
    return b.y0 + ((x - b.x0) * (b.y1 - b.y0)) / (b.x1 - b.x0);
  }

  /* blocks → paragraphs → lines → words (tesseract.js `blocks: true`) → [{t, k, taban}]. en, boy:
   * tanınan görüntünün pikseli. Harf ya da rakam içermeyen (imza çizgisi "____") ve güveni düşük
   * parça alınmaz. taban: parçanın solundaki taban çizgisi (yoksa kutunun altı). */
  function satirlar(blocks, en, boy) {
    const sonuc = [];
    for (const l of satirlariTopla(blocks)) {
      for (const p of parcala(l)) {
        const [x0, y0, x1, y1] = p.kutu;
        if (!harfSayisi(p.t) || p.guven < EN_AZ_GUVEN || !(x1 > x0 && y1 > y0)) continue;
        const taban = tabanY(l.baseline, x0, y1);
        sonuc.push({ t: p.t, k: [x0 / en, y0 / boy, x1 / en, y1 / boy], taban: Math.min(1, Math.max(0, taban / boy)) });
      }
    }
    return sonuc;
  }

  /* Sayfadan güvenle ne kadar okundu: {saglam, toplam} harf (yukarıda "sağlam harf"). */
  function okunan(blocks) {
    let saglam = 0;
    let toplam = 0;
    for (const l of satirlariTopla(blocks)) {
      for (const p of parcala(l)) {
        toplam += harfSayisi(p.t);
        if (p.guven < EN_AZ_GUVEN) continue;
        for (const w of p.sozcukler) {
          const n = harfSayisi(w.text);
          if (n >= SOZCUK_HARFI && w.confidence >= EN_AZ_GUVEN) saglam += n;
        }
      }
    }
    return { saglam, toplam };
  }

  /* denemeler: [{don, saglam}], ilki geldiği yön (don 0). → sayfayı dik duruma getiren saat yönündeki
   * dönüş (90 | 180 | 270) ya da 0 (dik, ya da yönü anlaşılmadı). Kesin: en iyisi öbürlerinin hepsinden
   * belirgin iyi olmalı (tek yönle karşılaştırmak çizgili formu ters çevirmişti). */
  function yonSec(denemeler) {
    if (denemeler[0].saglam >= YETERLI_HARF) return 0;
    const en = denemeler.reduce((a, b) => (b.saglam > a.saglam ? b : a));
    const belirgin = denemeler.every((d) => d === en || en.saglam >= YON_KATI * Math.max(1, d.saglam));
    return en.don && en.saglam >= YON_HARFI && belirgin ? en.don : 0;
  }

  /* Denenen son yön tek başına yeterince okundu: kalan yönler denenmez. */
  const yonYeter = (denemeler) => denemeler[denemeler.length - 1].saglam >= YETERLI_HARF;

  /* Dik duran sayfanın çoğu okunamadı mı? (bulanık fotoğraf; tanınan çok, güvenilen az) */
  const coguOkunamadi = (o) => o.saglam < AZ_HARF && o.saglam < OKUNAN_PAYI * o.toplam;

  /* Görüntüyü saat yönünde 90 / 180 / 270 derece döndürür. → {v, en, boy} (RGBA) */
  function dondur(v, en, boy, don) {
    if (!don) return { v, en, boy };
    const e2 = don === 180 ? en : boy;
    const b2 = don === 180 ? boy : en;
    const kaynak = new Uint32Array(v.buffer, v.byteOffset, en * boy);
    const cikti = new Uint8ClampedArray(en * boy * 4);
    const hedef = new Uint32Array(cikti.buffer);
    for (let y = 0; y < boy; y++) {
      for (let x = 0; x < en; x++) {
        const yer = don === 90 ? x * e2 + (boy - 1 - y)
          : don === 180 ? (boy - 1 - y) * e2 + (en - 1 - x)
            : (en - 1 - x) * e2 + y;
        hedef[yer] = kaynak[y * en + x];
      }
    }
    return { v: cikti, en: e2, boy: b2 };
  }

  /* Uzun ve ince koyu çizgileri (tablo, form) beyaza boyar: tanıyıcı siyah çizgili tabloyu hiç okuyamıyor
   * (ölçüldü, docs/yazi-tanima.md). Yalnız tanınan kopyada; PDF'e dokunulmaz. v: beyazlatılmış RGBA,
   * yerinde. Hafif eğik çizgi de bulunsun diye komşu iki satır birlikte bakılır; kalınlığı (24 yerden
   * ortanca) sınırı aşan alan (dolu kutu, kalın başlık) çizgi sayılmaz. → silinen çizgi parçası sayısı */
  function cizgileriSil(v, en, boy) {
    const koyu = new Uint8Array(en * boy);
    for (let i = 0; i < koyu.length; i++) {
      const j = i * 4;
      koyu[i] = 0.299 * v[j] + 0.587 * v[j + 1] + 0.114 * v[j + 2] < CIZGI_ESIK ? 1 : 0;
    }
    const uzun = Math.max(en, boy);
    const enAz = Math.round(uzun * CIZGI_BOYU);
    const kalin = Math.max(4, Math.round(uzun * CIZGI_KALIN));
    const bulunan = [];
    // dis: çizgiye dik yöndeki satır sayısı; ic: çizgi boyunca; aDis, aIc: bellekteki adımlar.
    const tara = (dis, ic, aDis, aIc) => {
      const incelik = (y, bas, bit) => {
        const k = [];
        for (let i = 0; i < 24; i++) {
          const x = (bas + Math.floor(((i + 0.5) * (bit - bas)) / 24)) * aIc;
          let a = y;
          let b = y;
          while (a > 0 && y - a <= kalin && koyu[(a - 1) * aDis + x]) a--;
          while (b < dis - 1 && b - y <= kalin && koyu[(b + 1) * aDis + x]) b++;
          k.push(b - a + 1);
        }
        return k.sort((p, q) => p - q)[12];
      };
      for (let y = 1; y < dis - 1; y++) {
        let bas = -1;
        for (let x = 0; x <= ic; x++) {
          const p = y * aDis + x * aIc;
          const d = x < ic && (koyu[p] || koyu[p - aDis] || koyu[p + aDis]);
          if (d && bas < 0) bas = x;
          else if (!d && bas >= 0) {
            if (x - bas >= enAz && incelik(y, bas, x) <= kalin) bulunan.push([y, bas, x, dis, ic, aDis, aIc]);
            bas = -1;
          }
        }
      }
    };
    tara(boy, en, en, 1);
    tara(en, boy, 1, en);
    for (const [y, bas, bit, dis, ic, aDis, aIc] of bulunan) {
      for (let yy = Math.max(0, y - CIZGI_CEVRE); yy <= Math.min(dis - 1, y + CIZGI_CEVRE); yy++) {
        for (let x = Math.max(0, bas - CIZGI_CEVRE); x < Math.min(ic, bit + CIZGI_CEVRE); x++) {
          const j = (yy * aDis + x * aIc) * 4;
          v[j] = 255; v[j + 1] = 255; v[j + 2] = 255;
        }
      }
    }
    return bulunan.length;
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

  /* Satırdaki mürekkebin rengi. Küçük ya da bulanık yazıda hiçbir piksel mürekkebin kendi renginde
   * değildir (1.27'de ortanca alınıyordu: siyah yazı griye çıkıyordu); ama kâğıttan eksilen toplam ışık
   * bulanıklıkla değişmez. kaplama: aynı metnin aynı boyda, tam siyah basılınca kapladığı piksel (kesirli);
   * renk = kâğıt − eksilen toplam / kaplama. Kâğıt: kutudaki parlak piksellerin ortancası; ondan 14'ten az
   * koyu piksel gürültüdür. Kutu payla büyütülür (bulanık kenar). Hesaplanamazsa siyah. veri RGBA.
   * Asıl yazı tipi ölçüldüğünden inceyse (Times) siyah koyu griye çıkar: renksiz koyu ton siyaha oturur
   * (ölçüm: siyah satırların %92'si, orta gri #777777 satırların %17'si oturuyor; mavi %4, kırmızı %0). */
  const GURULTU = 14;
  const SIYAH_PARLAKLIK = 100;
  const SIYAH_RENK_FARKI = 30;
  function metinRengi(veri, en, boy, kutu, kaplama) {
    const pay = (kutu[3] - kutu[1]) * 0.2;
    const x0 = Math.max(0, Math.round(kutu[0] - pay));
    const y0 = Math.max(0, Math.round(kutu[1] - pay));
    const x1 = Math.min(en, Math.round(kutu[2] + pay));
    const y1 = Math.min(boy, Math.round(kutu[3] + pay));
    const px = [];
    for (let y = y0; y < y1; y++) {
      for (let x = x0; x < x1; x++) {
        const i = (y * en + x) * 4;
        px.push([0.299 * veri[i] + 0.587 * veri[i + 1] + 0.114 * veri[i + 2], i]);
      }
    }
    if (!px.length || !(kaplama > 0)) return '#000000';
    px.sort((a, b) => a[0] - b[0]);
    const parlak = px.slice(Math.floor(px.length * 0.6));
    let murekkep = false;
    const renk = [0, 1, 2].map((k) => {
      const z = parlak.map(([, i]) => veri[i + k]).sort((a, b) => a - b)[parlak.length >> 1];
      let eksik = 0;
      for (const [, i] of px) if (z - veri[i + k] > GURULTU) eksik += z - veri[i + k];
      if (eksik) murekkep = true;
      return Math.min(255, Math.max(0, Math.round(z - eksik / kaplama)));
    });
    const parlaklik = 0.299 * renk[0] + 0.587 * renk[1] + 0.114 * renk[2];
    if (parlaklik < SIYAH_PARLAKLIK && Math.max(...renk) - Math.min(...renk) < SIYAH_RENK_FARKI) return '#000000';
    return murekkep ? `#${renk.map((v) => v.toString(16).padStart(2, '0')).join('')}` : '#000000';
  }

  /* Eski satırı kapatacak kutu: satırın kutusu, yüksekliğinin %20'si kadar payla (aksan ve alt
   * uzantı kalmasın), sayfadan taşmaz. oran = sayfanın eni / boyu (yatay pay aynı mutlak ölçüde). */
  function kapatmaKutusu(k, oran) {
    const pay = (k[3] - k[1]) * 0.2;
    const payX = pay / oran;
    return [Math.max(0, k[0] - payX), Math.max(0, k[1] - pay), Math.min(1, k[2] + payX), Math.min(1, k[3] + pay)];
  }

  const disa = { EN_AZ_GUVEN, satirlar, okunan, yonSec, yonYeter, coguOkunamadi, dondur, cizgileriSil, boyutTahmini, metinRengi, kapatmaKutusu };
  if (typeof module !== 'undefined' && module.exports) module.exports = disa;
  else kok.Yazi = disa;
})(typeof window !== 'undefined' ? window : this);
