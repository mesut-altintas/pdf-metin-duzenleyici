/* PDF Metin Düzenleyici — tarayıcı tarafı.
 *
 * PDF yalnız bu sekmenin belleğinde durur (File nesnesi). Sunucuya iki kez
 * gider: açılırken (sayfa görüntüleri + metin parçaları) ve oluştururken
 * (dosya + değişiklik listesi). Sunucu hiçbir şey saklamaz.
 */
(() => {
  'use strict';

  const $ = (s) => document.querySelector(s);
  const csrf = document.querySelector('meta[name="csrf-token"]').content;
  const yukle = $('#yukle');
  const AZAMI = Number(yukle.dataset.azami);
  const AZAMI_MB = yukle.dataset.azamiMb;
  const ARA_SINIR = 50;

  let dosya = null;              // File
  let dosyaIzi = '';             // SHA-256'nın ilk 16 hanesi (sunucudaki kullanim.parmak_izi ile aynı)
  let sayfaSayisi = 0;
  let parcalar = new Map();      // id -> {id, t, k, font, boyut, sayfa, duzenlenebilir, neden}
  let degisiklik = new Map();    // id -> {yeni, hiza, font, sigdir}
  let eklemeler = new Map();     // e1.. -> {sayfa, x, y, metin, boyut, renk, font:{tur, ad, bayrak}}
  let eklemeSayac = 0;
  let resimler = new Map();      // r1.. -> {sayfa, x, y, w, h, donus, saydamlik, beyaz, kaynak, surum, pisirilmis, imza}
  let resimSayac = 0;
  let seciliResim = null;
  let isaretler = new Map();     // i1.. -> {tur: 'vurgu', sayfa, bas, son, renk} | {tur: 'cizgi'|'kalem', sayfa, noktalar, renk, kalinlik}
  let isaretSayac = 0;
  let isaretModu = null;         // null | 'vurgu' | 'cizgi' | 'kalem' (1.23)
  const ocrSatirlari = new Map(); // o1.. -> {id, sayfa, t, k, taban, boyut, renk, zemin} — tanınan satırlar (1.27)
  let ocrDegisiklik = new Map();  // o1.. -> {yeni, boyut, renk, font}
  let acikOcr = null;
  const sayfaBilgi = new Map();  // sayfa no -> {pt:[gen, yuk], yazi:[...]}
  let belgeFontlari = [];        // [{ad, bayrak}] bütün sayfalardan, en çok kullanılan önce
  const paragraflar = new Map();        // P.. -> {id, t, satir, hiza, k, parcalar, sayfa}
  const parcaPar = new Map();           // parça id -> paragraf id
  let paragrafDegisiklik = new Map();   // P.. -> {yeni, hiza}
  const toplamDegisiklik = () => degisiklik.size + eklemeler.size + paragrafDegisiklik.size + resimler.size
    + isaretler.size + ocrDegisiklik.size;
  const parDuzenleniyor = (id) => parcaPar.has(id) && paragrafDegisiklik.has(parcaPar.get(id));
  const HIZA_ADI = { sol: 'sola dayalı', sag: 'sağa dayalı', orta: 'ortalı', iki: 'iki yana yaslı' };
  let son = null;                // {anahtar, blob, ad, uyarilar}
  let acikId = null;
  let indirildi = true;

  // Dokunmatik cihaz (kaba işaretçi): metin çerçeveleri baştan açık, arama
  // sonucu tek dokunuşla düzenlenir. Dar ekran: yan panel alttan açılır.
  const dokunmatik = window.matchMedia('(pointer: coarse)').matches;
  const darEkran = () => window.matchMedia('(max-width: 900px)').matches;
  let paylasilabilir = false;
  try {
    paylasilabilir = !!(navigator.canShare &&
      navigator.canShare({ files: [new File(['%PDF'], 'a.pdf', { type: 'application/pdf' })] }));
  } catch (_) { paylasilabilir = false; }

  const trKucuk = (s) => s.toLocaleLowerCase('tr');

  function durum(el, metin, hata = false) {
    el.hidden = !metin;
    el.textContent = metin || '';
    el.classList.toggle('hata', !!hata);
  }

  async function istek(url, govde) {
    let yanit;
    try {
      yanit = await fetch(url, {
        method: 'POST',
        body: govde,
        headers: { 'X-CSRFToken': csrf, 'X-Requested-With': 'XMLHttpRequest' },
        credentials: 'same-origin',
      });
    } catch (e) {
      throw new Error('Sunucuya ulaşılamadı. Bağlantınızı denetleyip yeniden deneyin.');
    }
    if (!yanit.ok) {
      let mesaj = `Sunucu hatası (${yanit.status}).`;
      let j = null;
      try {
        j = await yanit.json();
        if (j && j.hata) mesaj = j.hata;
      } catch (_) {
        if (yanit.status === 413) mesaj = `Dosya çok büyük. Üst sınır ${AZAMI_MB} MB.`;
      }
      if (yanit.status === 401) {
        indirildi = true;
        setTimeout(() => { window.location.href = '/giris'; }, 1500);
      }
      const hata = new Error(mesaj);
      if (j && j.kod === 'kota') hata.kota = j.kota;
      throw hata;
    }
    return yanit;
  }

  // Üretim hatası. Kota dolduysa açıklama düğmelerin üstündeki kutuda; burada kısa not
  // (aynı uzun metin iki kez görünmesin). Değişiklikler yerinde kalır.
  function uretimHatasi(d, e, olmayan = 'PDF oluşturulmadı') {
    if (e.kota) {
      kotaGoster(e.kota);
      durum(d, `${olmayan}: bu ayki belge hakkınız doldu.`, true);
    } else {
      durum(d, e.message, true);
    }
  }

  // Aylık belge hakkı (kota.py). k yoksa kotasız: hiçbir şey gösterilmez.
  // Sunucu her üretimde ayrıca denetler; buradaki yalnız bilgi.
  function kotaGoster(k) {
    const not = $('#kota-calisma');
    const uyari = $('#kota-uyari');
    if (!k) { durum(not, ''); durum(uyari, ''); return; }
    if (k.okunamadi) { durum(not, 'Belge hakkınız şu an okunamadı.'); durum(uyari, ''); return; }
    durum(not, `Bu ay ${k.kullanilan} / ${k.sinir} belge`);
    durum(uyari, k.mesaj || '', true);
    // Yükleme sayfasındaki sayı yalnız kotalı kullanıcıda çizilir (isteğe bağlı öğe).
    const ust = document.getElementById('kota-kullanilan');
    if (ust) ust.textContent = k.kullanilan;
  }

  function kotaBaslik(deger) {
    const m = /^(\d+)\/(\d+)$/.exec(deger || '');
    if (m) kotaGoster({ kullanilan: Number(m[1]), sinir: Number(m[2]) });
  }

  // Kullanım ölçümü: indirme ve paylaşma sunucuya uğramaz, buradan bildirilir.
  // Yalnız sayı gider (dosya adı, içerik yok); hata kullanıcıya gösterilmez.
  function olayBildir(tur, ek) {
    try {
      fetch('/api/olay', {
        method: 'POST',
        headers: { 'X-CSRFToken': csrf, 'X-Requested-With': 'XMLHttpRequest', 'Content-Type': 'application/json' },
        body: JSON.stringify(Object.assign({ tur }, ek || {})),
        credentials: 'same-origin',
        keepalive: true,
      }).catch(() => {});
    } catch (_) { /* geç */ }
  }

  // ---------- Dosya seçimi ----------

  const birak = $('#birak');
  const girdi = $('#dosya');
  const yukleDurum = $('#yukle-durum');

  girdi.addEventListener('change', () => {
    const secilen = Array.from(girdi.files || []);
    girdi.value = '';
    dosyalariAl(secilen);
  });
  ['dragenter', 'dragover'].forEach((t) => birak.addEventListener(t, (e) => {
    e.preventDefault(); birak.classList.add('uzerinde');
  }));
  ['dragleave', 'drop'].forEach((t) => birak.addEventListener(t, (e) => {
    e.preventDefault(); birak.classList.remove('uzerinde');
  }));
  birak.addEventListener('drop', (e) => dosyalariAl(e.dataTransfer.files));

  // secenek (1.28): tarama — belge az önce "Kâğıt belge tara"dan çıktı (yan sayfa kendiliğinden çevrilir);
  // dondu — bu açılışta dik çevrilmiş sayfa sayısı.
  async function dosyaAc(f, secenek = {}) {
    if (!/\.pdf$/i.test(f.name) && f.type !== 'application/pdf') {
      durum(yukleDurum, 'Yalnız PDF dosyası seçilebilir.', true);
      return;
    }
    if (f.size > AZAMI) {
      durum(yukleDurum, `Dosya çok büyük. Üst sınır ${AZAMI_MB} MB.`, true);
      olayBildir('buyuk_dosya', { boyut: f.size });
      return;
    }
    durum(yukleDurum, 'PDF açılıyor…');
    birak.style.pointerEvents = 'none';
    try {
      const fd = new FormData();
      fd.append('pdf', f, f.name);
      const j = await (await istek('/api/analiz', fd)).json();
      if (secenek.vazgec && secenek.vazgec()) return false;
      dosya = f;
      eklemeler = new Map();
      resimler = new Map();
      pisirmeOnbelleginiBosalt();
      seciliResim = null;
      resimModuAyarla(false);
      isaretler = new Map();
      isaretModuAyarla(null);
      paragrafDegisiklik = new Map();
      eklemeModuAyarla(false);
      dosyaIzi = await parmakIzi(f);
      geriAl = null;
      $('#bul-geri').hidden = true;
      durum($('#bul-durum'), '');
      sayfaSayisi = j.sayfalar.length;
      degisiklik = new Map();
      son = null;
      durum($('#liste-durum'), '');
      indirildi = true;
      yakinlik = 0;
      yakinlikUygula();
      yanPanel(false);
      ocrDegisiklik = new Map();
      ciz(j);
      kotaGoster(j.kota);
      durum(yukleDurum, '');
      yaziTanimaBaslat(j, secenek);          // taranmış sayfa varsa (1.27)
      return true;
    } catch (e) {
      durum(yukleDurum, e.message, true);
    } finally {
      birak.style.pointerEvents = '';
      girdi.value = '';
    }
  }

  $('#baska-dosya').addEventListener('click', () => {
    if (toplamDegisiklik() && !indirildi &&
        !window.confirm('Yaptığınız değişiklikler kaybolacak. Başka PDF açılsın mı?')) return;
    $('#calisma').hidden = true;
    yukle.hidden = false;
    dosya = null;
    degisiklik = new Map();
    eklemeler = new Map();
    paragrafDegisiklik = new Map();
    isaretler = new Map();
    isaretModuAyarla(null);
    ocrDegisiklik = new Map();
    ocrNesil += 1;                          // süren yazı tanıma bıraksın
    parcalar = new Map();
    indirildi = true;
    girdi.click();
  });

  // ---------- PDF birleştirme (1.24) ----------
  // Birden çok PDF seçilince ya da bırakılınca (liste açıkken her yeni dosya da) birleştirme listesine
  // girer. Sıra yalnız dosya düzeyinde (kullanıcı kararı, docs/birlestirme.md). Sunucu verilen sırayla
  // birleştirir: "Düzenleyicide aç" birleşen belgeyi açar (belge hakkı düzenlenip indirilince sayılır),
  // "Birleştir ve indir" doğrudan indirir (birleşen belge bir belge sayılır).
  const AZAMI_BIRLESTIRME = 20;           // motor.AZAMI_BIRLESTIRME
  let birlesecek = [];                    // File[], birleşme sırasıyla
  let birlestiriliyor = false;
  const pdfMi = (f) => /\.pdf$/i.test(f.name) || f.type === 'application/pdf';
  // 0,1 MB'tan küçük dosya "0,0 MB" görünmesin (boş sanılır).
  const dosyaBoyutu = (n) => (n < 100_000 ? `${Math.max(1, Math.round(n / 1000))} KB` : `${mbYaz(n)} MB`);

  function dosyalariAl(dosyalar) {
    const gelen = Array.from(dosyalar || []);
    if (!gelen.length || birlestiriliyor) return;
    if (gelen.length === 1 && !birlesecek.length) { dosyaAc(gelen[0]); return; }
    const reddedilen = gelen.filter((f) => !pdfMi(f));
    const pdfler = gelen.filter(pdfMi);
    const yer = Math.max(0, AZAMI_BIRLESTIRME - birlesecek.length);
    birlesecek = birlesecek.concat(pdfler.slice(0, yer));
    const notlar = [];
    if (reddedilen.length) notlar.push(`${reddedilen.map((f) => f.name).join(', ')}: PDF değil, listeye alınmadı.`);
    if (pdfler.length > yer) {
      notlar.push(`Bir seferde en çok ${AZAMI_BIRLESTIRME} PDF birleştirilebilir; ${pdfler.length - yer} dosya alınmadı.`);
    }
    durum($('#birlestir-durum'), notlar.join(' '), notlar.length > 0);
    durum(yukleDurum, '');
    birlestirmeyiCiz();
  }

  function birlestirmeyiCiz() {
    $('#birlestir').hidden = birlesecek.length === 0;
    const ol = $('#birlestir-listesi');
    ol.textContent = '';
    const dugme = (metin, is, i, etiket, kapali) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'dugme ikincil kucuk';
      b.textContent = metin;
      b.dataset.is = is;
      b.dataset.i = String(i);
      b.setAttribute('aria-label', etiket);
      b.disabled = kapali || birlestiriliyor;
      return b;
    };
    birlesecek.forEach((f, i) => {
      const li = document.createElement('li');
      const sira = document.createElement('span');
      sira.className = 'sira';
      sira.textContent = `${i + 1}.`;
      const ad = document.createElement('span');
      ad.className = 'ad';
      ad.textContent = f.name;
      ad.title = f.name;
      const boyut = document.createElement('span');
      boyut.className = 'boyut';
      boyut.textContent = dosyaBoyutu(f.size);
      li.append(sira, ad, boyut,
        dugme('↑', 'yukari', i, `${f.name}: yukarı taşı`, i === 0),
        dugme('↓', 'asagi', i, `${f.name}: aşağı taşı`, i === birlesecek.length - 1),
        dugme('✕', 'cikar', i, `${f.name}: listeden çıkar`, false));
      ol.appendChild(li);
    });
    const toplam = birlesecek.reduce((t, f) => t + f.size, 0);
    const asti = toplam > AZAMI;
    const az = birlesecek.length < 2;
    const t = $('#birlestir-toplam');
    t.textContent = az ? 'Birleştirmek için en az iki PDF gerekir.'
      : asti ? `Dosyaların toplamı ${mbYaz(toplam)} MB; en çok ${AZAMI_MB} MB birleştirilebilir. Bir dosyayı çıkarın.`
        : `${birlesecek.length} dosya, toplam ${dosyaBoyutu(toplam)}.`;
    t.classList.toggle('hata', asti);
    $('#birlestir-ac').disabled = az || asti || birlestiriliyor;
    $('#birlestir-indir').disabled = az || asti || birlestiriliyor;
    $('#birlestir-ekle').disabled = birlesecek.length >= AZAMI_BIRLESTIRME || birlestiriliyor;
    $('#birlestir-vazgec').disabled = birlestiriliyor;
  }

  $('#birlestir-listesi').addEventListener('click', (ev) => {
    const b = ev.target.closest('button[data-is]');
    if (!b || birlestiriliyor) return;
    const i = Number(b.dataset.i);
    let odak = null;
    if (b.dataset.is === 'yukari' && i > 0) {
      [birlesecek[i - 1], birlesecek[i]] = [birlesecek[i], birlesecek[i - 1]];
      odak = [i - 1, 'yukari'];
    } else if (b.dataset.is === 'asagi' && i < birlesecek.length - 1) {
      [birlesecek[i], birlesecek[i + 1]] = [birlesecek[i + 1], birlesecek[i]];
      odak = [i + 1, 'asagi'];
    } else if (b.dataset.is === 'cikar') {
      birlesecek.splice(i, 1);
    }
    durum($('#birlestir-durum'), '');
    birlestirmeyiCiz();
    // Klavyeyle taşırken odak taşınan dosyanın düğmesinde kalsın (en üste / alta varınca öbür okta).
    if (odak) {
      const sec = (is) => document.querySelector(`#birlestir-listesi button[data-is="${is}"][data-i="${odak[0]}"]`);
      const hedef = sec(odak[1]);
      (hedef && !hedef.disabled ? hedef : sec(odak[1] === 'yukari' ? 'asagi' : 'yukari'))?.focus();
    }
  });
  $('#birlestir-ekle').addEventListener('click', () => girdi.click());
  $('#birlestir-vazgec').addEventListener('click', () => {
    birlesecek = [];
    durum($('#birlestir-durum'), '');
    birlestirmeyiCiz();
  });

  async function birlestirGonder(amac) {
    const d = $('#birlestir-durum');
    const fd = new FormData();
    fd.append('amac', amac);
    birlesecek.forEach((f) => fd.append('pdf', f, f.name));
    birlestiriliyor = true;
    birlestirmeyiCiz();
    durum(d, 'PDF\'ler birleştiriliyor…');
    try {
      const yanit = await istek('/api/birlestir', fd);
      kotaBaslik(yanit.headers.get('X-Kota'));
      const uyarilar = uyariCoz(yanit.headers.get('X-Uyarilar'));
      const ad = dosyaAdi(yanit, '-birlesik.pdf');
      const blob = await yanit.blob();
      if (amac === 'indir') {
        blobIndir(blob, ad);
        durum(d, [`İndirildi: ${ad}.`].concat(uyarilar).join(' '));
        return;
      }
      durum(d, '');
      await dosyaAc(new File([blob], ad, { type: 'application/pdf' }));
      // Açılamadıysa (hata yükleme kutusunda) liste durur, yeniden denenebilir.
      if (!$('#calisma').hidden) {
        birlesecek = [];
        if (uyarilar.length) uyarilariGoster(uyarilar);
      }
    } catch (e) {
      uretimHatasi(d, e, 'PDF\'ler birleştirilmedi');
    } finally {
      birlestiriliyor = false;
      birlestirmeyiCiz();
    }
  }
  $('#birlestir-ac').addEventListener('click', () => birlestirGonder('ac'));
  $('#birlestir-indir').addEventListener('click', () => birlestirGonder('indir'));

  // ---------- Kamerayla tarama (1.25) ----------
  // Fotoğraf tarayıcıda küçültülür; küçük bir kopyası köşe bulmaya gider (sunucu, yalnız bellekte).
  // Kullanıcı köşeleri düzeltir; düzleştirme ve görüntü seçeneği (Belge / Renkli / Siyah-beyaz)
  // burada (tarama.js), sunucu yalnız sayfaları A4 PDF'e koyar. Akış ve belge hakkı birleştirmedeki
  // gibi (kullanıcı kararları, docs/tarama.md).
  const TARAMA_KAYNAK = 2000;               // fotoğrafın tutulan hâli (uzun kenar, piksel)
  const TARAMA_CIKTI = 1800;                // düzleştirilmiş sayfanın uzun kenarı
  const TARAMA_KOSE = 800;                  // köşe bulmaya giden kopya (tarama.KOSE_UZUN_KENAR)
  const TARAMA_SINIR = Number($('#tarama').dataset.azamiSayfa) || 40;
  let taranan = [];                         // [{id, kaynak, en, boy, koseler, bulundu, donus, cikti, surum}]
  let taramaSayac = 0;
  let taramaModu = 'belge';
  let taramaGonderiliyor = false;
  let acikKose = null;                      // {id, koseler}

  const tuvalden = (c, tur, kalite) => new Promise((coz, red) => c.toBlob(
    (b) => (b ? coz(b) : red(new Error('Görüntü hazırlanamadı.'))), tur, kalite));
  const tuval = (en, boy) => Object.assign(document.createElement('canvas'), { width: en, height: boy });

  async function fotoOku(f) {
    if (!/^image\//.test(f.type) && !/\.(jpe?g|png|heic|heif|webp)$/i.test(f.name)) throw new Error(`${f.name} bir fotoğraf değil.`);
    if (f.size > 40_000_000) throw new Error(`${f.name} çok büyük (en çok 40 MB).`);
    const url = URL.createObjectURL(f);
    let img;
    try {
      img = await resimYukle(url);
    } catch (_) {
      throw new Error(`${f.name} açılamadı. JPEG ya da PNG fotoğraf deneyin.`);
    } finally {
      URL.revokeObjectURL(url);
    }
    const o = Math.min(1, TARAMA_KAYNAK / Math.max(img.naturalWidth, img.naturalHeight));
    const en = Math.max(1, Math.round(img.naturalWidth * o));
    const boy = Math.max(1, Math.round(img.naturalHeight * o));
    const c = tuval(en, boy);
    c.getContext('2d').drawImage(img, 0, 0, en, boy);
    const ok = Math.min(1, TARAMA_KOSE / Math.max(en, boy));
    const k = tuval(Math.max(1, Math.round(en * ok)), Math.max(1, Math.round(boy * ok)));
    k.getContext('2d').drawImage(c, 0, 0, k.width, k.height);
    return { kaynak: await tuvalden(c, 'image/jpeg', 0.92), kucuk: await tuvalden(k, 'image/jpeg', 0.8), en, boy };
  }

  // Bulunamadı ya da istek düştü: null (fotoğrafın tamamı seçili gelir, sayfada "kontrol edin").
  async function koseIste(kucuk) {
    try {
      const fd = new FormData();
      fd.append('resim', kucuk, 'kose.jpg');
      const j = await (await istek('/api/tarama/kose', fd)).json();
      return Array.isArray(j.koseler) && Tarama.gecerliMi(j.koseler) ? j.koseler : null;
    } catch (_) {
      return null;
    }
  }

  async function ciktiUret(t) {
    t.surum += 1;
    const surum = t.surum;
    t.cikti = null;
    taramaCiz();
    await new Promise((coz) => setTimeout(coz, 0));      // "İşleniyor…" çizilsin
    const url = URL.createObjectURL(t.kaynak);
    let img;
    try { img = await resimYukle(url); } finally { URL.revokeObjectURL(url); }
    const c = tuval(t.en, t.boy);
    const ctx = c.getContext('2d');
    ctx.drawImage(img, 0, 0);
    const kose = t.koseler.map(([x, y]) => [x * t.en, y * t.boy]);
    const k = Tarama.icerAl(kose);
    const { en, boy } = Tarama.ciktiBoyutu(k, TARAMA_CIKTI, Tarama.kagitOrani(kose, t.en, t.boy));
    const v = Tarama.duzlestir(ctx.getImageData(0, 0, t.en, t.boy).data, t.en, t.boy, k, en, boy);
    const mod = taramaModu;
    if (mod === 'belge') Tarama.belge(v, en, boy);
    else if (mod === 'sb') Tarama.siyahBeyaz(v, en, boy);
    let son = tuval(en, boy);
    son.getContext('2d').putImageData(new ImageData(v, en, boy), 0, 0);
    if (t.donus) {
      const dik = t.donus === 90 || t.donus === 270;
      const d = tuval(dik ? boy : en, dik ? en : boy);
      const dc = d.getContext('2d');
      dc.translate(d.width / 2, d.height / 2);
      dc.rotate((t.donus * Math.PI) / 180);
      dc.drawImage(son, -en / 2, -boy / 2);
      son = d;
    }
    // Siyah-beyaz PNG'de çok küçük (ölçüldü: ~15 KB), öbürleri JPEG.
    const blob = await tuvalden(son, mod === 'sb' ? 'image/png' : 'image/jpeg', 0.85);
    if (surum !== t.surum || !taranan.includes(t)) return;      // bu arada değişti ya da çıkarıldı
    t.cikti = { blob, url: URL.createObjectURL(blob) };
    taramaCiz();
  }

  function taramayiBirak(t) {
    if (t.cikti) URL.revokeObjectURL(t.cikti.url);
  }

  async function fotolariEkle(dosyalar, duzelt) {
    const d = $('#tarama-durum');
    const notlar = [];
    for (const f of Array.from(dosyalar || [])) {
      if (taranan.length >= TARAMA_SINIR) {
        notlar.push(`Bir seferde en çok ${TARAMA_SINIR} sayfa taranabilir.`);
        break;
      }
      let foto;
      try {
        foto = await fotoOku(f);
      } catch (e) {
        notlar.push(e.message);
        continue;
      }
      taramaSayac += 1;
      const t = { id: `t${taramaSayac}`, kaynak: foto.kaynak, en: foto.en, boy: foto.boy, koseler: Tarama.TAM,
        bulundu: null, donus: 0, cikti: null, surum: 0 };
      taranan.push(t);
      taramaCiz();
      const k = await koseIste(foto.kucuk);
      t.koseler = k || Tarama.TAM;
      t.bulundu = !!k;
      await ciktiUret(t);
      if (duzelt) koseDuzelt(t.id);
    }
    durum(d, notlar.join(' '), notlar.length > 0);
    durum(yukleDurum, '');
    taramaCiz();
  }

  function taramaCiz() {
    $('#tarama').hidden = taranan.length === 0;
    const ol = $('#tarama-listesi');
    ol.textContent = '';
    const dugme = (metin, is, i, etiket, kapali) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'dugme ikincil kucuk';
      b.textContent = metin;
      b.dataset.is = is;
      b.dataset.i = String(i);
      b.setAttribute('aria-label', etiket);
      b.disabled = kapali || taramaGonderiliyor;
      return b;
    };
    taranan.forEach((t, i) => {
      const li = document.createElement('li');
      const kucuk = document.createElement('button');
      kucuk.type = 'button';
      kucuk.className = 'tarama-kucuk';
      kucuk.dataset.is = 'kose';
      kucuk.dataset.i = String(i);
      kucuk.setAttribute('aria-label', `Sayfa ${i + 1}: köşeleri düzelt`);
      kucuk.disabled = taramaGonderiliyor;
      if (t.cikti) {
        const img = document.createElement('img');
        img.src = t.cikti.url;
        img.alt = '';
        kucuk.appendChild(img);
      } else {
        kucuk.textContent = t.bulundu === null ? 'Köşeler aranıyor…' : 'İşleniyor…';
      }
      const ust = document.createElement('div');
      ust.className = 'tarama-ust';
      const ad = document.createElement('strong');
      ad.textContent = `Sayfa ${i + 1}`;
      ust.appendChild(ad);
      if (t.bulundu === false) {
        const u = document.createElement('span');
        u.className = 'uyari-yazi';
        u.textContent = 'köşe bulunamadı';
        ust.appendChild(u);
      }
      const dugmeler = document.createElement('div');
      dugmeler.className = 'tarama-dugmeler';
      dugmeler.append(
        dugme('↑', 'yukari', i, `Sayfa ${i + 1}: yukarı taşı`, i === 0),
        dugme('↓', 'asagi', i, `Sayfa ${i + 1}: aşağı taşı`, i === taranan.length - 1),
        dugme('⟳', 'dondur', i, `Sayfa ${i + 1}: sağa döndür`, !t.cikti),
        dugme('✕', 'cikar', i, `Sayfa ${i + 1}: çıkar`, false));
      li.append(kucuk, ust, dugmeler);
      ol.appendChild(li);
    });
    const hazir = taranan.filter((t) => t.cikti);
    const toplam = hazir.reduce((s, t) => s + t.cikti.blob.size, 0);
    const bekleyen = taranan.length - hazir.length;
    const asti = toplam > AZAMI;
    $('#tarama-toplam').textContent = bekleyen ? `${bekleyen} sayfa hazırlanıyor…`
      : asti ? `Sayfalar toplam ${mbYaz(toplam)} MB; en çok ${AZAMI_MB} MB gönderilebilir. Sayfa çıkarın ya da Siyah-beyaz seçin.`
        : `${taranan.length} sayfa, toplam ${dosyaBoyutu(toplam)}.`;
    $('#tarama-toplam').classList.toggle('hata', asti);
    const kapali = !taranan.length || bekleyen > 0 || asti || taramaGonderiliyor;
    $('#tarama-ac').disabled = kapali;
    $('#tarama-indir').disabled = kapali;
    $('#tara-ekle').disabled = taranan.length >= TARAMA_SINIR || taramaGonderiliyor;
    $('#tara-kamera-dugme').disabled = $('#tara-ekle').disabled;
    $('#tarama-vazgec').disabled = taramaGonderiliyor;
  }

  // Görüntü seçeneği: bütün sayfalara; değişince sayfalar yeniden işlenir.
  (() => {
    const kap = $('#tarama-modu');
    Tarama.MODLAR.forEach((m) => {
      const l = document.createElement('label');
      l.className = 'secim';
      const g = document.createElement('input');
      g.type = 'radio'; g.name = 'tarama-modu'; g.value = m.ad; g.checked = m.ad === taramaModu;
      const s = document.createElement('span');
      s.textContent = m.etiket;
      l.append(g, s);
      kap.appendChild(l);
    });
  })();
  $('#tarama-modu').addEventListener('change', async (ev) => {
    taramaModu = ev.target.value;
    for (const t of taranan.slice()) await ciktiUret(t);
  });

  $('#tara-kamera-dugme').hidden = !dokunmatik;
  $('#tara-ac').addEventListener('click', () => (dokunmatik ? $('#tara-kamera') : $('#tara-dosya')).click());
  $('#tara-kamera-dugme').addEventListener('click', () => $('#tara-kamera').click());
  $('#tara-ekle').addEventListener('click', () => $('#tara-dosya').click());
  // Kamerayla çekilen tek fotoğrafın köşeleri hemen gösterilir; galeriden seçilenler listede düzeltilir.
  ['#tara-kamera', '#tara-dosya'].forEach((sec) => $(sec).addEventListener('change', () => {
    const g = $(sec);
    const secilen = Array.from(g.files || []);
    g.value = '';
    fotolariEkle(secilen, sec === '#tara-kamera' && secilen.length === 1);
  }));

  $('#tarama-listesi').addEventListener('click', async (ev) => {
    const b = ev.target.closest('[data-is]');
    if (!b || taramaGonderiliyor) return;
    const i = Number(b.dataset.i);
    const t = taranan[i];
    if (!t) return;
    if (b.dataset.is === 'kose') { koseDuzelt(t.id); return; }
    if (b.dataset.is === 'yukari' && i > 0) [taranan[i - 1], taranan[i]] = [taranan[i], taranan[i - 1]];
    else if (b.dataset.is === 'asagi' && i < taranan.length - 1) [taranan[i], taranan[i + 1]] = [taranan[i + 1], taranan[i]];
    else if (b.dataset.is === 'cikar') { taranan.splice(i, 1); taramayiBirak(t); }
    else if (b.dataset.is === 'dondur') { t.donus = (t.donus + 90) % 360; await ciktiUret(t); return; }
    durum($('#tarama-durum'), '');
    taramaCiz();
  });
  $('#tarama-vazgec').addEventListener('click', () => {
    taranan.forEach(taramayiBirak);
    taranan = [];
    durum($('#tarama-durum'), '');
    taramaCiz();
  });

  // ----- Köşe penceresi -----
  function koseCiz() {
    const k = acikKose.koseler;
    $('#kose-dortgen').setAttribute('points', k.map(([x, y]) => `${x},${y}`).join(' '));
    document.querySelectorAll('.kose-tutamac').forEach((h) => {
      const [x, y] = k[Number(h.dataset.k)];
      h.style.left = `${x * 100}%`;
      h.style.top = `${y * 100}%`;
    });
  }

  function koseDuzelt(id) {
    const t = taranan.find((x) => x.id === id);
    if (!t) return;
    acikKose = { id, koseler: t.koseler.map((p) => p.slice()), url: URL.createObjectURL(t.kaynak) };
    $('#kose-resim').src = acikKose.url;
    durum($('#kose-hata'), '');
    koseCiz();
    if (!$('#kose-pencere').open) $('#kose-pencere').showModal();
  }

  $('#kose-alan').addEventListener('pointerdown', (ev) => {
    const h = ev.target.closest('.kose-tutamac');
    if (!h || !acikKose || ev.button > 0) return;
    ev.preventDefault();
    h.focus();
    const n = Number(h.dataset.k);
    try { h.setPointerCapture(ev.pointerId); } catch (_) { /* işaretçi artık yok */ }
    const hareket = (m) => {
      const r = $('#kose-resim').getBoundingClientRect();
      acikKose.koseler[n] = [Isaret.kis((m.clientX - r.left) / r.width), Isaret.kis((m.clientY - r.top) / r.height)];
      durum($('#kose-hata'), '');            // eski uyarı yeni konuma ait değil
      koseCiz();
    };
    const birak = () => {
      h.removeEventListener('pointermove', hareket);
      h.removeEventListener('pointerup', birak);
      h.removeEventListener('pointercancel', birak);
    };
    h.addEventListener('pointermove', hareket);
    h.addEventListener('pointerup', birak);
    h.addEventListener('pointercancel', birak);
  });
  $('#kose-alan').addEventListener('keydown', (ev) => {
    const h = ev.target.closest('.kose-tutamac');
    const yon = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[ev.key];
    if (!h || !yon || !acikKose) return;
    ev.preventDefault();
    const adim = ev.shiftKey ? 0.02 : 0.005;
    const p = acikKose.koseler[Number(h.dataset.k)];
    acikKose.koseler[Number(h.dataset.k)] = [Isaret.kis(p[0] + yon[0] * adim), Isaret.kis(p[1] + yon[1] * adim)];
    koseCiz();
  });
  $('#kose-tum').addEventListener('click', () => {
    acikKose.koseler = Tarama.TAM.map((p) => p.slice());
    koseCiz();
  });
  $('#kose-vazgec').addEventListener('click', () => $('#kose-pencere').close());
  $('#kose-form').addEventListener('submit', (ev) => {
    ev.preventDefault();
    if (!Tarama.gecerliMi(acikKose.koseler)) {
      durum($('#kose-hata'), 'Köşeler bir dörtgen oluşturmuyor (çaprazlanmış ya da çok yakın). Kâğıdın köşelerine yerleştirin.', true);
      return;
    }
    const t = taranan.find((x) => x.id === acikKose.id);
    $('#kose-pencere').close();
    if (!t) return;
    t.koseler = acikKose.koseler;
    t.bulundu = true;                        // kullanıcı onayladı
    ciktiUret(t);
  });
  $('#kose-pencere').addEventListener('close', () => {
    if (acikKose) URL.revokeObjectURL(acikKose.url);
    acikKose = null;
    $('#kose-resim').removeAttribute('src');
  });

  async function taramaGonder(amac) {
    const d = $('#tarama-durum');
    const fd = new FormData();
    fd.append('amac', amac);
    taranan.forEach((t, i) => fd.append('sayfa', t.cikti.blob, `s${i + 1}.${t.cikti.blob.type === 'image/png' ? 'png' : 'jpg'}`));
    taramaGonderiliyor = true;
    taramaCiz();
    durum(d, 'PDF hazırlanıyor…');
    try {
      const yanit = await istek('/api/tarama', fd);
      kotaBaslik(yanit.headers.get('X-Kota'));
      const ad = dosyaAdi(yanit, '-tarama.pdf');
      const blob = await yanit.blob();
      if (amac === 'indir') {
        blobIndir(blob, ad);
        durum(d, `İndirildi: ${ad}.`);
        return;
      }
      durum(d, '');
      await dosyaAc(new File([blob], ad, { type: 'application/pdf' }), { tarama: true });
      // Açılamadıysa (hata yükleme kutusunda) sayfalar durur, yeniden denenebilir.
      if (!$('#calisma').hidden) {
        taranan.forEach(taramayiBirak);
        taranan = [];
      }
    } catch (e) {
      uretimHatasi(d, e, 'PDF oluşturulmadı');
    } finally {
      taramaGonderiliyor = false;
      taramaCiz();
    }
  }
  $('#tarama-ac').addEventListener('click', () => taramaGonder('ac'));
  $('#tarama-indir').addEventListener('click', () => taramaGonder('indir'));

  // ---------- Sayfaları çizme ----------

  function ciz(j) {
    const kap = $('#sayfalar');
    kap.textContent = '';
    parcalar = new Map();
    paragraflar.clear();
    parcaPar.clear();
    sayfaBilgi.clear();
    sayfaPikselleri.clear();                  // kapatmanın zemin rengi (1.26)
    ocrSatirlari.clear();                     // tanınan satırlar (1.27); yenisi yaziTanimaBaslat'ta
    ocrNesil += 1;
    ocrDurum('');
    const fontlar = new Map();

    j.sayfalar.forEach((s) => {
      sayfaBilgi.set(s.no, { pt: s.pt, yazi: s.yazi || [] });
      (s.yazi || []).forEach((y) => {
        const v = fontlar.get(y.ad);
        if (v) v.harf += y.harf; else fontlar.set(y.ad, { ad: y.ad, bayrak: y.bayrak, harf: y.harf });
      });
      const sayfa = document.createElement('div');
      sayfa.className = 'sayfa';
      const baslik = document.createElement('div');
      baslik.className = 'sayfa-baslik';
      baslik.textContent = `Sayfa ${s.no}`;
      const ic = document.createElement('div');
      ic.className = 'sayfa-ic';
      ic.dataset.no = String(s.no);
      const img = document.createElement('img');
      img.src = s.resim;
      img.alt = `Sayfa ${s.no}`;
      img.width = s.gen; img.height = s.yuk;
      img.addEventListener('load', olcekGuncelle);
      ic.appendChild(img);

      s.parcalar.forEach((p) => {
        p.sayfa = s.no;
        parcalar.set(p.id, p);
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'parca' + (p.duzenlenebilir ? '' : ' kapali');
        b.dataset.id = p.id;
        b.style.left = `${p.k[0] * 100}%`;
        b.style.top = `${p.k[1] * 100}%`;
        b.style.width = `${(p.k[2] - p.k[0]) * 100}%`;
        b.style.height = `${(p.k[3] - p.k[1]) * 100}%`;
        b.title = p.duzenlenebilir ? p.t : `${p.t}\n(${p.neden})`;
        ic.appendChild(b);
      });

      (s.paragraflar || []).forEach((pp) => {
        pp.sayfa = s.no;
        paragraflar.set(pp.id, pp);
        pp.parcalar.forEach((id) => parcaPar.set(id, pp.id));
        const m = document.createElement('button');
        m.type = 'button';
        m.className = 'paragraf-isaret';
        m.dataset.par = pp.id;
        m.style.left = `${pp.k[0] * 100}%`;
        m.style.top = `${pp.k[1] * 100}%`;
        m.style.width = `${(pp.k[2] - pp.k[0]) * 100}%`;
        m.style.height = `${(pp.k[3] - pp.k[1]) * 100}%`;
        m.title = 'Paragraf düzenleniyor; tıklayınca açılır.';
        ic.appendChild(m);
      });

      sayfa.append(baslik, ic);
      kap.appendChild(sayfa);
    });
    belgeFontlari = Array.from(fontlar.values()).sort((a, b) => b.harf - a.harf);

    $('#dosya-adi').textContent = dosya.name;
    yukle.hidden = true;
    $('#calisma').hidden = false;
    $('#ara').value = '';
    araGuncelle();
    listeGuncelle();
    $('#uyarilar').hidden = true;             // değiştirilebilir metin yoksa durumu #ocr-durum söyler
    window.scrollTo(0, 0);
  }

  $('#sayfalar').addEventListener('click', (e) => {
    if (e.target.closest('.ekleme')) return;          // sürükleme / düzenleme kendi dinleyicisinde
    if (e.target.closest('.resim-ek')) return;        // resmin kendi dinleyicisi var
    // Resmi bırakınca gelen tıklama, işaretçi #sayfalar'a bağlı olduğu için kabın kendisine düşer.
    if (resimDokunusu && e.target === e.currentTarget) { resimDokunusu = false; return; }
    if (isaretModu) return;                           // çizim kendi işaretçi dinleyicisinde (1.23)
    if (resimModu) { resmiYerlestir(e); return; }
    const isaret = e.target.closest('.paragraf-isaret');
    if (isaret && !eklemeModu) { paragrafPenceresi(isaret.dataset.par); return; }
    if (eklemeModu) {
      const ic = e.target.closest('.sayfa-ic');
      if (!ic) return;
      const r = ic.getBoundingClientRect();
      const kis = (v) => Math.min(1, Math.max(0, v));
      eklemePenceresi(null, { sayfa: Number(ic.dataset.no), x: kis((e.clientX - r.left) / r.width), y: kis((e.clientY - r.top) / r.height) });
      return;
    }
    const o = e.target.closest('.parca.ocr');
    if (o) { ocrPenceresi(o.dataset.ocr); return; }
    const b = e.target.closest('.parca');
    if (!b) return;
    const p = parcalar.get(b.dataset.id);
    if (!p) return;
    if (!p.duzenlenebilir) {
      durum($('#islem-durum'), `Bu metin değiştirilemez: ${p.neden}.`, true);
      return;
    }
    pencereAc(p.id);
  });

  // ---------- Düzenleme penceresi ----------

  const pencere = $('#duzenle');
  const yeniGirdi = $('#duzenle-yeni');

  function boyutYaz(n) {
    return (Math.round(n * 10) / 10).toString().replace('.', ',');
  }

  function pencereAc(id) {
    if (parDuzenleniyor(id)) { paragrafPenceresi(parcaPar.get(id)); return; }
    const p = parcalar.get(id);
    const d = degisiklik.get(id);
    acikId = id;
    const pp = parcaPar.has(id) ? paragraflar.get(parcaPar.get(id)) : null;
    const gec = $('#duzenle-paragraf');
    gec.hidden = !pp;
    if (pp) gec.textContent = `Paragrafın tamamını düzenle (${pp.satir} satır)`;
    $('#duzenle-bilgi').textContent = `Sayfa ${p.sayfa} · ${p.font} · ${boyutYaz(p.boyut)} pt`;
    $('#duzenle-asil').textContent = p.t;
    yeniGirdi.value = d ? d.yeni : p.t;
    $('#duzenle-hiza').value = d ? d.hiza : (p.hiza || 'sol');
    $('#duzenle-font').value = d ? d.font : 'otomatik';
    $('#duzenle-sigdir').checked = d ? d.sigdir : false;
    $('#duzenle-kaldir').hidden = !d;
    pencere.showModal();
    yeniGirdi.focus();
    yeniGirdi.select();
  }

  $('#duzenle-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const p = parcalar.get(acikId);
    const yeni = yeniGirdi.value;
    if (yeni === p.t) {
      degisiklik.delete(acikId);
    } else {
      degisiklik.set(acikId, {
        yeni,
        hiza: $('#duzenle-hiza').value,
        font: $('#duzenle-font').value,
        sigdir: $('#duzenle-sigdir').checked,
      });
    }
    pencere.close();
    degisti();
  });
  $('#duzenle-vazgec').addEventListener('click', () => pencere.close());
  $('#duzenle-paragraf').addEventListener('click', () => {
    const pid = parcaPar.get(acikId);
    pencere.close();
    if (pid) paragrafPenceresi(pid);
  });
  $('#duzenle-kaldir').addEventListener('click', () => {
    degisiklik.delete(acikId);
    pencere.close();
    degisti();
  });

  function degisti() {
    indirildi = toplamDegisiklik() === 0;
    durum($('#islem-durum'), '');
    listeGuncelle();
  }

  // ---------- Değişiklik listesi ----------

  function ozetSatiri(p, ekler) {
    const li = document.createElement('li');
    const oz = document.createElement('span');
    oz.className = 'ozet';
    oz.dataset.git = p.id;
    const sno = document.createElement('span');
    sno.className = 'sno';
    sno.textContent = `S${p.sayfa}`;
    oz.appendChild(sno);
    ekler(oz);
    li.appendChild(oz);
    return li;
  }

  function listeGuncelle() {
    const ul = $('#degisiklikler');
    ul.textContent = '';
    document.querySelectorAll('.parca.degisti').forEach((b) => b.classList.remove('degisti'));

    degisiklik.forEach((d, id) => {
      const p = parcalar.get(id);
      const b = document.querySelector(`.parca[data-id="${CSS.escape(id)}"]`);
      if (b) {
        b.classList.add('degisti');
        b.title = `Asıl: ${p.t}\nYeni: ${d.yeni}`;
      }
      const li = ozetSatiri(p, (oz) => {
        const a = document.createElement('span'); a.className = 'asil-m'; a.textContent = p.t;
        const ok = document.createElement('span'); ok.className = 'ok'; ok.textContent = '→';
        const y = document.createElement('span'); y.className = 'yeni-m';
        y.textContent = d.yeni === '' ? '(boş)' : d.yeni;
        oz.append(a, ok, y);
      });
      const kaldir = document.createElement('button');
      kaldir.type = 'button';
      kaldir.className = 'dugme bag';
      kaldir.textContent = 'Kaldır';
      kaldir.dataset.kaldir = id;
      li.appendChild(kaldir);
      ul.appendChild(li);
    });
    // Değişikliği kaldırılan parçanın başlığı asıl metne döner.
    parcalar.forEach((p, id) => {
      if (degisiklik.has(id) || !p.duzenlenebilir) return;
      const b = document.querySelector(`.parca[data-id="${CSS.escape(id)}"]`);
      if (b) b.title = p.t;
    });

    ocrDegisiklik.forEach((d, oid) => {
      const st = ocrSatirlari.get(oid);
      if (!st) return;
      const li = ozetSatiri(st, (oz) => {
        oz.dataset.ocrGit = oid;
        delete oz.dataset.git;
        const a = document.createElement('span'); a.className = 'asil-m'; a.textContent = st.t;
        const ok = document.createElement('span'); ok.className = 'ok'; ok.textContent = '→';
        const y = document.createElement('span'); y.className = 'yeni-m';
        y.textContent = d.yeni.trim() === '' ? '(silindi)' : d.yeni;
        oz.append(a, ok, y);
      });
      const k = document.createElement('button');
      k.type = 'button'; k.className = 'dugme bag'; k.textContent = 'Kaldır'; k.dataset.ocrKaldir = oid;
      li.appendChild(k);
      ul.appendChild(li);
    });
    ocrCiz();

    paragrafDegisiklik.forEach((d, pid) => {
      const pp = paragraflar.get(pid);
      const li = document.createElement('li');
      const oz = document.createElement('span');
      oz.className = 'ozet';
      oz.dataset.parGit = pid;
      const sno = document.createElement('span'); sno.className = 'sno'; sno.textContent = `S${pp.sayfa} ¶`;
      const a = document.createElement('span'); a.className = 'asil-m'; a.textContent = kisa(pp.t);
      const ok = document.createElement('span'); ok.className = 'ok'; ok.textContent = '→';
      const y = document.createElement('span'); y.className = 'yeni-m';
      y.textContent = d.yeni === '' ? '(boş)' : kisa(d.yeni);
      oz.append(sno, a, ok, y);
      const k = document.createElement('button');
      k.type = 'button'; k.className = 'dugme bag'; k.textContent = 'Kaldır'; k.dataset.parKaldir = pid;
      li.append(oz, k);
      ul.appendChild(li);
    });
    document.querySelectorAll('.paragraf-isaret').forEach((m) => {
      m.classList.toggle('gorunur', paragrafDegisiklik.has(m.dataset.par));
    });

    eklemeListesiCiz();
    eklemeleriCiz();
    resimListesiCiz();
    resimleriCiz();
    isaretListesiCiz();
    isaretleriCiz();
    const toplam = toplamDegisiklik();
    $('#sayac').textContent = String(toplam);
    $('#sayac-mobil').textContent = String(toplam);
    $('#bos-not').hidden = toplam > 0;
    $('#indir').disabled = toplam === 0;
    $('#onizle').disabled = toplam === 0;
    $('#paylas').disabled = toplam === 0;
    $('#liste-kaydet').disabled = toplam === 0;
  }

  function parcayaGit(id) {
    const b = document.querySelector(`.parca[data-id="${CSS.escape(id)}"]`);
    if (!b) return;
    b.scrollIntoView({ behavior: 'smooth', block: 'center' });
    b.classList.remove('parla');
    void b.offsetWidth;
    b.classList.add('parla');
  }

  document.querySelector('.yan').addEventListener('click', (e) => {
    const k = e.target.closest('[data-kaldir]');
    if (k) {
      degisiklik.delete(k.dataset.kaldir);
      degisti();
      return;
    }
    const g = e.target.closest('[data-git]');
    if (g) {
      parcayaGit(g.dataset.git);
      if (dokunmatik) {
        yanPanel(false);
        pencereAc(g.dataset.git);
      } else if (e.detail >= 2) {
        pencereAc(g.dataset.git);
      }
    }
  });

  // ---------- Arama, bul ve değiştir ----------
  // Eşleştirme Türkçe kurallarıyla bul.js'de. Arama parçanın şu anki hâlinde
  // yapılır (elle değiştirilmişse yeni metninde). PDF'te parçalara bölünmüş metin
  // (ör. yarısı kalın) tek seferde bulunamaz.

  const ara = $('#ara');
  const yerineGirdi = $('#bul-yerine');
  let degistirModu = false;
  let secilmeyen = new Set();    // değiştirme listesinde işareti kaldırılan parçalar
  let geriAl = null;             // son toplu değiştirmeden önceki hâl: id -> düzeltme | null

  function etkinMetin(p) {
    const d = degisiklik.get(p.id);
    return d ? d.yeni : p.t;
  }

  function aramaDurumu() {
    const sorgu = degistirModu ? ara.value : ara.value.trim();
    const secenek = {
      buyukKucuk: degistirModu && $('#bul-buyuk').checked,
      tamSozcuk: degistirModu && $('#bul-tam').checked,
    };
    const liste = Array.from(parcalar.values()).map((p) => ({
      id: p.id, metin: etkinMetin(p), duzenlenebilir: p.duzenlenebilir && !parDuzenleniyor(p.id),
    }));
    const bulunan = sorgu.trim() ? Bul.eslesmeler(liste, sorgu, degistirModu ? yerineGirdi.value : null, secenek) : [];
    return { sorgu, bulunan };
  }

  function uygulanacak(bulunan) {
    return bulunan.filter((x) => x.duzenlenebilir && !secilmeyen.has(x.id) && x.yeni !== x.metin);
  }

  function araGuncelle() {
    const ul = $('#ara-sonuc');
    const not = $('#ara-not');
    ul.textContent = '';
    document.querySelectorAll('.parca.bulundu').forEach((b) => b.classList.remove('bulundu'));
    const { sorgu, bulunan } = aramaDurumu();
    const uygula = $('#bul-uygula');
    if (!sorgu.trim()) {
      ul.hidden = true; not.hidden = true;
      uygula.disabled = true; uygula.textContent = 'Seçilenleri değiştir';
      return;
    }

    bulunan.forEach((x) => {
      const b = document.querySelector(`.parca[data-id="${CSS.escape(x.id)}"]`);
      if (b) b.classList.add('bulundu');
    });
    bulunan.slice(0, ARA_SINIR).forEach((x) => {
      const p = parcalar.get(x.id);
      const li = ozetSatiri(p, (oz) => {
        const t = document.createElement('span');
        t.textContent = x.metin;
        if (degistirModu) {
          t.className = 'asil-m';
          const ok = document.createElement('span'); ok.className = 'ok'; ok.textContent = '→';
          const y = document.createElement('span');
          y.className = 'yeni-m';
          y.textContent = x.duzenlenebilir ? (x.yeni === '' ? '(boş)' : x.yeni)
            : (p.neden ? `değiştirilemez: ${p.neden}` : 'paragraf olarak düzenleniyor');
          oz.append(t, ok, y);
        } else {
          oz.appendChild(t);
        }
      });
      if (degistirModu) {
        const k = document.createElement('input');
        k.type = 'checkbox';
        k.className = 'bul-sec';
        k.dataset.sec = x.id;
        k.disabled = !x.duzenlenebilir;
        k.checked = x.duzenlenebilir && !secilmeyen.has(x.id);
        k.setAttribute('aria-label', 'Bu eşleşmeyi değiştir');
        li.insertBefore(k, li.firstChild);
      }
      ul.appendChild(li);
    });
    ul.hidden = bulunan.length === 0;
    not.hidden = false;

    const yer = bulunan.reduce((t, x) => t + x.adet, 0);
    const nasil = dokunmatik ? 'Dokununca düzenlenir.' : 'Tıklayınca sayfada gösterilir, çift tıklayınca düzenlenir.';
    if (!bulunan.length) {
      not.textContent = 'Eşleşen metin yok. PDF\'te parçalara bölünmüş metin (ör. yarısı kalın) tek seferde bulunamaz.';
    } else {
      const ozet = `${bulunan.length} metinde ${yer} eşleşme.`;
      const kirp = bulunan.length > ARA_SINIR ? ` İlk ${ARA_SINIR} metin listeleniyor` + (degistirModu ? '; listelenmeyenler de değiştirilir.' : '.') : '';
      not.textContent = `${ozet}${kirp} ${degistirModu ? 'İstemediğiniz eşleşmenin işaretini kaldırın.' : nasil}`;
    }
    const sayi = uygulanacak(bulunan).length;
    uygula.disabled = !degistirModu || sayi === 0;
    uygula.textContent = sayi ? `Seçilenleri değiştir (${sayi})` : 'Seçilenleri değiştir';
  }

  ara.addEventListener('input', () => { secilmeyen = new Set(); araGuncelle(); });
  yerineGirdi.addEventListener('input', araGuncelle);
  $('#bul-buyuk').addEventListener('change', araGuncelle);
  $('#bul-tam').addEventListener('change', araGuncelle);

  $('#degistir-ac').addEventListener('click', () => {
    degistirModu = !degistirModu;
    $('#degistir-alani').hidden = !degistirModu;
    $('#degistir-ac').setAttribute('aria-expanded', degistirModu ? 'true' : 'false');
    $('#degistir-ac').textContent = degistirModu ? 'Yalnız ara' : 'Değiştir…';
    durum($('#bul-durum'), '');
    araGuncelle();
    if (degistirModu) (ara.value ? yerineGirdi : ara).focus();
  });

  $('#ara-sonuc').addEventListener('change', (e) => {
    const k = e.target.closest('[data-sec]');
    if (!k) return;
    if (k.checked) secilmeyen.delete(k.dataset.sec);
    else secilmeyen.add(k.dataset.sec);
    araGuncelle();
  });

  $('#bul-uygula').addEventListener('click', () => {
    const { bulunan } = aramaDurumu();
    const secilen = uygulanacak(bulunan);
    if (!secilen.length) return;
    const onceki = new Map();
    let yer = 0;
    secilen.forEach((x) => {
      const p = parcalar.get(x.id);
      const eski = degisiklik.get(x.id);
      onceki.set(x.id, eski ? Object.assign({}, eski) : null);
      if (x.yeni === p.t) {
        degisiklik.delete(x.id);
      } else {
        degisiklik.set(x.id, {
          yeni: x.yeni,
          hiza: eski ? eski.hiza : (p.hiza || 'sol'),
          font: eski ? eski.font : 'otomatik',
          sigdir: eski ? eski.sigdir : false,
        });
      }
      yer += x.adet;
    });
    geriAl = onceki;
    secilmeyen = new Set();
    degisti();
    araGuncelle();
    $('#bul-geri').hidden = false;
    const bd = $('#bul-durum');
    durum(bd, `${secilen.length} metinde ${yer} yer değiştirildi. Sayfada ve değişiklik listesinde denetleyin.`);
    bd.classList.remove('hata');
    olayBildir('toplu_degistirildi', { duzeltme: secilen.length });
  });

  $('#bul-geri').addEventListener('click', () => {
    if (!geriAl) return;
    geriAl.forEach((d, id) => {
      if (d) degisiklik.set(id, d);
      else degisiklik.delete(id);
    });
    const n = geriAl.size;
    geriAl = null;
    $('#bul-geri').hidden = true;
    degisti();
    araGuncelle();
    durum($('#bul-durum'), `Son toplu değiştirme geri alındı (${n} metin).`);
  });

  // ---------- Oluşturma, indirme, önizleme ----------

  function liste() {
    const l = [];
    degisiklik.forEach((d, id) => {
      l.push({ id, eski: parcalar.get(id).t, yeni: d.yeni, hiza: d.hiza, font: d.font, sigdir: d.sigdir });
    });
    return l;
  }

  function uyarilariGoster(uyarilar) {
    const uy = $('#uyarilar');
    uy.className = 'uyari';
    uy.textContent = '';
    if (!uyarilar || !uyarilar.length) { uy.hidden = true; return; }
    const b = document.createElement('strong');
    b.textContent = 'Dikkat:';
    const ul = document.createElement('ul');
    uyarilar.forEach((m) => { const li = document.createElement('li'); li.textContent = m; ul.appendChild(li); });
    uy.append(b, ul);
    uy.hidden = false;
    if (darEkran()) yanPanel(true);
  }

  function uyariCoz(baslik) {
    if (!baslik) return [];
    try {
      const ikili = atob(baslik);
      const bayt = Uint8Array.from(ikili, (c) => c.charCodeAt(0));
      return JSON.parse(new TextDecoder().decode(bayt));
    } catch (_) {
      return [];
    }
  }

  function dosyaAdi(yanit, yedek) {
    const cd = yanit.headers.get('Content-Disposition') || '';
    const m = cd.match(/filename\*=UTF-8''([^;]+)/i);
    if (m) { try { return decodeURIComponent(m[1]); } catch (_) { /* geç */ } }
    const m2 = cd.match(/filename="?([^";]+)"?/i);
    return m2 ? m2[1] : (dosya ? dosya.name : 'belge.pdf').replace(/\.pdf$/i, '') + (yedek || '-duzenlenmis.pdf');
  }

  function eklemeListesi() {
    return Array.from(eklemeler.values()).concat(ocrUretilenler().ekler).map((e) => ({
      sayfa: e.sayfa, x: e.x, y: e.y, metin: e.metin, boyut: e.boyut, renk: e.renk, font: e.font,
    }));
  }

  function paragrafListesi() {
    return Array.from(paragrafDegisiklik.entries()).map(([id, d]) => ({
      id, eski: paragraflar.get(id).t, yeni: d.yeni, hiza: d.hiza,
    }));
  }

  function anahtarUret() {
    return JSON.stringify({ d: liste(), e: eklemeListesi(), p: paragrafListesi(),
      r: Array.from(resimler.entries()).map(([id, r]) => [id, r.sayfa, r.x, r.y, r.w, r.h, pisirmeAnahtari(r)]),
      i: isaretListesi() });
  }

  // PDF üretimi ve çevirme aynı gövdeyi gönderir: dosya + bütün değişiklikler (pişirilmiş resimler dahil).
  async function govdeHazirla() {
    const fd = new FormData();
    fd.append('pdf', dosya, dosya.name);
    fd.append('duzeltmeler', JSON.stringify(liste()));
    fd.append('eklemeler', JSON.stringify(eklemeListesi()));
    fd.append('paragraflar', JSON.stringify(paragrafListesi()));
    const isaretMetni = JSON.stringify(isaretListesi());       // 1.23: çizgi, kalem, vurgu
    fd.append('isaretler', isaretMetni);
    // Resimler pişirilip (döndürme, beyaz zemin, saydamlık) ayrı dosya alanlarıyla gider.
    // Kopyalar aynı Blob'u paylaşır: dosya bir kez gider, öbürleri `dosya` ile ona bağlanır.
    const meta = [];
    const dosyalar = new Map();             // Blob → ilk resmin kimliği
    let toplam = dosya.size + isaretMetni.length;
    for (const [id, r] of resimler) {
      const pis = await pisir(r);
      let dosyaId = dosyalar.get(pis.blob);
      if (!dosyaId) {
        dosyaId = id;
        dosyalar.set(pis.blob, id);
        toplam += pis.blob.size;
      }
      meta.push(Object.assign({ id, sayfa: r.sayfa, x: r.x, y: r.y, w: r.w, h: r.h },
        dosyaId !== id ? { dosya: dosyaId } : {}, r.imza ? { imza: true } : {}));
    }
    if (toplam > AZAMI) {
      throw new Error(`PDF ile eklenen resim ve çizimler birlikte ${mbYaz(toplam)} MB; sunucuya en çok ${AZAMI_MB} MB `
        + 'gönderilebilir. Resim sayısını azaltın ya da daha küçük resim kullanın.');
    }
    fd.append('resimler', JSON.stringify(meta));
    for (const [b, id] of dosyalar) fd.append(`resim_${id}`, b, `${id}.${b.type === 'image/png' ? 'png' : 'jpg'}`);
    return fd;
  }

  async function olustur() {
    const anahtar = anahtarUret();
    if (son && son.anahtar === anahtar) return son;
    const fd = await govdeHazirla();
    const yanit = await istek('/api/uret', fd);
    kotaBaslik(yanit.headers.get('X-Kota'));
    const blob = await yanit.blob();
    son = { anahtar, blob, ad: dosyaAdi(yanit), uyarilar: uyariCoz(yanit.headers.get('X-Uyarilar')) };
    return son;
  }

  // PDF düğmeleri değişiklik ister; çevirme ve "Başka PDF" istemez.
  const DEGISIKLIK_ISTEYEN = ['#indir', '#onizle', '#paylas'];
  function kilit(acik) {
    [...DEGISIKLIK_ISTEYEN, '#baska-dosya', '#cevir-word', '#cevir-excel'].forEach((s) => {
      $(s).disabled = acik || (DEGISIKLIK_ISTEYEN.includes(s) && toplamDegisiklik() === 0);
    });
  }

  function blobIndir(blob, ad) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = ad;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60000);
  }

  function indir(s) {
    blobIndir(s.blob, s.ad);
    indirildi = true;
    olayBildir('indirildi', { duzeltme: degisiklik.size });
  }

  // ---------- Word / Excel'e çevirme ----------
  // Ekrandaki değişiklikler dahil (sunucu önce işler, sonra çevirir). Aylık belge hakkından
  // sayılır; aynı belge ayda bir kez. Uzun belgede bir iki dakika sürebilir (sunucu ölçümü:
  // 30 sayfalık tablo dolu ekstre Word'e ~1 dk).
  const CEVIRME = {
    word: { ad: 'Word', uzanti: '.docx' },
    excel: { ad: 'Excel', uzanti: '.xlsx' },
  };

  // Çevirme sürerken ekranda bir şey kımıldamalı: düğmede dönen simge, kayan çubuk, saniye
  // sayacı. Sunucu ilerleme bildirmez; yüzde gösterilmez (yalnız işin sürdüğü bilinir).
  // UZUN_SURE_SN'den sonra süre notu ve "sayfayı kapatmayın" eklenir.
  const UZUN_SURE_SN = 20;
  let cevriliyor = false;
  const sureYaz = (sn) => `${Math.floor(sn / 60)}:${String(sn % 60).padStart(2, '0')}`;
  function ilerlemeBaslat(dugme, c) {
    const kutu = $('#cevir-ilerleme');
    const sure = $('#cevir-sure');
    const uzun = $('#cevir-uzun');
    const asilYazi = dugme.textContent;
    const baslangic = Date.now();
    cevriliyor = true;
    dugme.classList.add('calisiyor');
    dugme.textContent = 'Çevriliyor…';
    $('#cevir-mesaj').textContent = `${c.ad} dosyası hazırlanıyor`;
    sure.textContent = `· ${sureYaz(0)}`;
    uzun.hidden = true;
    kutu.hidden = false;
    const zamanlayici = setInterval(() => {
      const sn = Math.floor((Date.now() - baslangic) / 1000);
      sure.textContent = `· ${sureYaz(sn)}`;
      if (uzun.hidden && sn >= UZUN_SURE_SN) {
        const belge = sayfaSayisi > 1 ? `${sayfaSayisi} sayfalık belgede çevirme` : 'Çevirme';
        uzun.textContent = `${belge} bir iki dakika sürebilir. Sayfayı kapatmayın.`;
        uzun.hidden = false;
      }
    }, 1000);
    return () => {
      clearInterval(zamanlayici);
      cevriliyor = false;
      dugme.classList.remove('calisiyor');
      dugme.textContent = asilYazi;
      kutu.hidden = true;
    };
  }

  document.querySelectorAll('#cevir-word, #cevir-excel').forEach((dugme) => {
    dugme.addEventListener('click', async () => {
      const bicim = dugme.dataset.bicim;
      const c = CEVIRME[bicim];
      const d = $('#islem-durum');
      kilit(true);
      durum(d, '');
      const bitir = ilerlemeBaslat(dugme, c);
      try {
        const fd = await govdeHazirla();
        fd.append('bicim', bicim);
        const yanit = await istek('/api/cevir', fd);
        kotaBaslik(yanit.headers.get('X-Kota'));
        const ad = dosyaAdi(yanit, c.uzanti);
        const uyarilar = uyariCoz(yanit.headers.get('X-Uyarilar'));
        blobIndir(await yanit.blob(), ad);
        uyarilariGoster(uyarilar);
        // Ölçüldü: vurgu Word'e (29.11.2026) ve Excel'e (09.12.2026) renkli zemin olarak geçer. Word'e
        // çizgi ve kalem izi geçmez; Excel'e kalem izi ve eğik çizgi resim olarak geçer, yatay ve dikey
        // çizgi geçmez (pdf2docx onları tablo çizgisi sayıp resme çevirmiyor).
        const ml = Array.from(isaretler.values());
        const not = bicim === 'word' && ml.some((m) => m.tur !== 'vurgu') ? '. Çizgiler Word dosyasına aktarılmaz.'
          : bicim === 'excel' && ml.some((m) => m.tur === 'cizgi') ? '. Yatay ve dikey çizgiler Excel dosyasına aktarılmaz.' : '';
        durum(d, `İndirildi: ${ad}${not}`);
      } catch (e) {
        uretimHatasi(d, e, `${c.ad} dosyası oluşturulmadı`);
      } finally {
        bitir();
        kilit(false);
      }
    });
  });

  $('#indir').addEventListener('click', async () => {
    const d = $('#islem-durum');
    kilit(true);
    durum(d, 'PDF oluşturuluyor…');
    try {
      const s = await olustur();
      uyarilariGoster(s.uyarilar);
      indir(s);
      durum(d, `İndirildi: ${s.ad}`);
    } catch (e) {
      uretimHatasi(d, e);
    } finally {
      kilit(false);
    }
  });

  const onizleme = $('#onizleme');
  $('#onizle').addEventListener('click', async () => {
    const d = $('#islem-durum');
    kilit(true);
    durum(d, 'Önizleme hazırlanıyor…');
    try {
      const s = await olustur();
      uyarilariGoster(s.uyarilar);
      const fd = new FormData();
      fd.append('pdf', new File([s.blob], s.ad, { type: 'application/pdf' }), s.ad);
      fd.append('yalniz_resim', '1');
      const j = await (await istek('/api/analiz', fd)).json();
      const kap = $('#onizleme-sayfalar');
      kap.textContent = '';
      j.sayfalar.forEach((sy) => {
        const img = document.createElement('img');
        img.src = sy.resim;
        img.alt = `Sayfa ${sy.no}`;
        img.width = sy.gen; img.height = sy.yuk;
        kap.appendChild(img);
      });
      durum(d, '');
      onizleme.showModal();
    } catch (e) {
      uretimHatasi(d, e);
    } finally {
      kilit(false);
    }
  });
  $('#onizleme-kapat').addEventListener('click', () => onizleme.close());
  $('#onizleme-paylas').addEventListener('click', () => { if (son) paylas(son); });
  $('#onizleme-indir').addEventListener('click', () => {
    if (son) { indir(son); durum($('#islem-durum'), `İndirildi: ${son.ad}`); }
    onizleme.close();
  });

  // ---------- Yakınlaştırma ----------

  const YAKINLIK = [1, 1.5, 2, 3];
  let yakinlik = 0;

  function yakinlikUygula() {
    const kap = $('#sayfalar');
    // Görünen yerin ortası yakınlaştırmadan sonra da ortada kalsın.
    const yatay = kap.scrollWidth ? (kap.scrollLeft + kap.clientWidth / 2) / kap.scrollWidth : 0.5;
    const ust = kap.getBoundingClientRect().top + window.scrollY;
    const dikey = kap.scrollHeight ? (window.scrollY + window.innerHeight / 2 - ust) / kap.scrollHeight : 0;
    kap.style.setProperty('--yakinlik', String(YAKINLIK[yakinlik]));
    olcekGuncelle();
    $('#yakin-oran').textContent = `%${Math.round(YAKINLIK[yakinlik] * 100)}`;
    $('#yakin-azalt').disabled = yakinlik === 0;
    $('#yakin-artir').disabled = yakinlik === YAKINLIK.length - 1;
    kap.scrollLeft = yatay * kap.scrollWidth - kap.clientWidth / 2;
    if (dikey > 0) window.scrollTo(0, ust + dikey * kap.scrollHeight - window.innerHeight / 2);
  }
  $('#yakin-azalt').addEventListener('click', () => { if (yakinlik > 0) { yakinlik -= 1; yakinlikUygula(); } });
  $('#yakin-artir').addEventListener('click', () => { if (yakinlik < YAKINLIK.length - 1) { yakinlik += 1; yakinlikUygula(); } });

  const cizgi = $('#cizgileri-goster');
  cizgi.checked = dokunmatik;
  function cizgiUygula() { $('#sayfalar').classList.toggle('cizgili', cizgi.checked); }
  cizgi.addEventListener('change', cizgiUygula);
  cizgiUygula();
  yakinlikUygula();

  // ---------- Dar ekranda alttan açılan panel ----------

  function yanPanel(acik) {
    $('#yan').classList.toggle('acik', acik);
    $('#yan-ac').setAttribute('aria-expanded', acik ? 'true' : 'false');
  }
  $('#yan-ac').addEventListener('click', () => yanPanel(!$('#yan').classList.contains('acik')));

  // ---------- Paylaş (telefonda dosyayı Dosyalar'a, WhatsApp'a, e-postaya) ----------

  async function paylas(s) {
    try {
      await navigator.share({ files: [new File([s.blob], s.ad, { type: 'application/pdf' })], title: s.ad });
      indirildi = true;
      olayBildir('paylasildi', { duzeltme: degisiklik.size });
      durum($('#islem-durum'), `Paylaşıldı: ${s.ad}`);
    } catch (e) {
      if (e && e.name === 'AbortError') return;
      durum($('#islem-durum'), 'Paylaşılamadı. "PDF\'i oluştur ve indir" ile indirin.', true);
    }
  }

  if (paylasilabilir) {
    $('#paylas').hidden = false;
    $('#onizleme-paylas').hidden = false;
  }
  $('#paylas').addEventListener('click', async () => {
    const d = $('#islem-durum');
    const anahtar = anahtarUret();
    if (son && son.anahtar === anahtar) {
      // Dosya hazır: paylaşım aynı dokunuşta açılmalı (tarayıcı kuralı).
      paylas(son);
      return;
    }
    kilit(true);
    durum(d, 'PDF oluşturuluyor…');
    try {
      const s = await olustur();
      uyarilariGoster(s.uyarilar);
      durum(d, 'Hazır. Paylaşmak için "Paylaş"a yeniden dokunun.');
    } catch (e) {
      uretimHatasi(d, e);
    } finally {
      kilit(false);
    }
  });

  // ---------- Değişiklik listesini kaydet / yükle ----------

  async function parmakIzi(f) {
    try {
      const ozet = await crypto.subtle.digest('SHA-256', await f.arrayBuffer());
      return Array.from(new Uint8Array(ozet)).map((b) => b.toString(16).padStart(2, '0')).join('').slice(0, 16);
    } catch (_) {
      return '';   // güvenli olmayan bağlamda subtle yok; eşleştirme metinle yine çalışır
    }
  }

  const SURUM = (document.querySelector('meta[name="uygulama-surumu"]') || {}).content || '';

  $('#liste-kaydet').addEventListener('click', () => {
    if (!toplamDegisiklik()) return;
    const veri = DegisiklikListesi.olustur({
      dosyaAdi: dosya.name, parmakIzi: dosyaIzi, sayfaSayisi, uygulamaSurumu: SURUM,
      parcalar, degisiklik, paragraflar, paragrafDegisiklik, resimler,
      // Tanınan satır değişiklikleri (1.27) listede kapatma + eklenen metin olarak durur.
      eklemeler: new Map([...eklemeler, ...ocrUretilenler().ekler.map((e, i) => [`ocr-e${i}`, e])]),
      isaretler: new Map([...isaretler, ...ocrUretilenler().kapatlar.map((m, i) => [`ocr-k${i}`, m])]),
      zaman: new Date().toISOString(),
    });
    const blob = new Blob([JSON.stringify(veri, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = dosya.name.replace(/\.pdf$/i, '') + '-degisiklikler.json';
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60000);
    const ekNot = (eklemeler.size ? `, ${eklemeler.size} eklenen metin` : '')
      + (paragrafDegisiklik.size ? `, ${paragrafDegisiklik.size} paragraf` : '')
      + (resimler.size ? `, ${resimler.size} resim` : '')
      + (isaretler.size ? `, ${isaretler.size} çizgi, vurgu ve kapatma` : '');
    durum($('#liste-durum'), `Liste kaydedildi: ${degisiklik.size} değişiklik${ekNot}. Aynı şablondaki bir PDF'e "Liste yükle" ile uygulayabilirsiniz.`);
    $('#liste-durum').classList.remove('hata');
    olayBildir('liste_kaydedildi', { duzeltme: toplamDegisiklik() });
  });

  $('#liste-yukle').addEventListener('click', () => $('#liste-dosya').click());

  $('#liste-dosya').addEventListener('change', async () => {
    const girdi = $('#liste-dosya');
    const f = girdi.files && girdi.files[0];
    girdi.value = '';
    if (!f) return;
    const kutu = $('#liste-durum');
    let sonuc;
    try {
      if (f.size > 30_000_000) throw new Error('Dosya bir değişiklik listesi için çok büyük.');   // resimler base64 içinde
      let veri;
      try { veri = JSON.parse(await f.text()); } catch (_) { throw new Error('Bu dosya bir değişiklik listesi değil.'); }
      sonuc = DegisiklikListesi.dogrula(veri);
      if (sonuc.hata) throw new Error(sonuc.hata);
    } catch (e) {
      kutu.hidden = false;
      kutu.className = 'uyari hata';
      kutu.textContent = e.message;
      if (darEkran()) yanPanel(true);
      return;
    }

    const { eslesen, bulunamayan } = DegisiklikListesi.eslestir(sonuc.liste, Array.from(parcalar.values()));
    let uygulanan = 0;
    let ustuneYazilan = 0;
    let baskaSayfada = 0;
    eslesen.forEach((x) => {
      const p = parcalar.get(x.id);
      if (x.yeni === p.t) return;      // değişiklik gerekmiyor
      if (degisiklik.has(x.id)) ustuneYazilan += 1;
      if (x.yol === 'baska_sayfa') baskaSayfada += 1;
      degisiklik.set(x.id, { yeni: x.yeni, hiza: x.hiza, font: x.font, sigdir: x.sigdir });
      uygulanan += 1;
    });
    let parSayisi = 0;
    const parSonuc = DegisiklikListesi.eslestirParagraf(sonuc.paragraflar, Array.from(paragraflar.values()));
    parSonuc.eslesen.forEach((x) => {
      paragraflar.get(x.id).parcalar.forEach((id) => degisiklik.delete(id));
      paragrafDegisiklik.set(x.id, { yeni: x.yeni, hiza: x.hiza });
      parSayisi += 1;
    });
    parSonuc.bulunamayan.forEach((x) => bulunamayan.push(Object.assign({}, x, { paragraf: true })));
    let eklenen = 0;
    sonuc.eklemeler.forEach((e) => {
      if (e.sayfa > sayfaSayisi) {
        bulunamayan.push({ sayfa: e.sayfa, eski: '', yeni: e.metin, neden: 'bu dosyada o sayfa yok', ekleme: true });
        return;
      }
      eklemeSayac += 1;
      eklemeler.set(`e${eklemeSayac}`, Object.assign({}, e, { font: Object.assign({}, e.font) }));
      eklenen += 1;
    });
    let resimSayisi = 0;
    sonuc.resimler.forEach((r) => {
      if (r.sayfa > sayfaSayisi) {
        bulunamayan.push({ sayfa: r.sayfa, eski: '', yeni: 'resim', neden: 'bu dosyada o sayfa yok', ekleme: true });
        return;
      }
      const yeniKaynak = !Array.from(resimler.values()).some((x) => x.kaynak === r.kaynak);
      const engel = eklemeEngeli(yeniKaynak);
      if (engel) {
        bulunamayan.push({ sayfa: r.sayfa, eski: '', yeni: r.imza ? 'imza' : 'resim', neden: engel.replace(/\.$/, '').toLocaleLowerCase('tr'), ekleme: true });
        return;
      }
      resimSayac += 1;
      resimler.set(`r${resimSayac}`, Object.assign({}, r, { surum: 1 }));
      resimSayisi += 1;
    });
    let isaretSayisi = 0;
    sonuc.isaretler.forEach((m) => {
      const ad = ISARET_ADI[m.tur].toLocaleLowerCase('tr');
      const neden = m.sayfa > sayfaSayisi ? 'bu dosyada o sayfa yok'
        : isaretEngeli(m.noktalar ? m.noktalar.length : 0).replace(/\.$/, '').toLocaleLowerCase('tr');
      if (neden) {
        bulunamayan.push({ sayfa: m.sayfa, eski: '', yeni: ad, neden, ekleme: true });
        return;
      }
      isaretSayac += 1;
      isaretler.set(`i${isaretSayac}`, m);
      isaretSayisi += 1;
    });
    degisti();

    kutu.hidden = false;
    kutu.className = bulunamayan.length ? 'uyari' : 'uyari basari';
    kutu.textContent = '';
    const baslik = document.createElement('strong');
    baslik.textContent = `${uygulanan} değişiklik` + (parSayisi ? `, ${parSayisi} paragraf` : '')
      + (eklenen ? `, ${eklenen} eklenen metin` : '') + (resimSayisi ? `, ${resimSayisi} resim` : '')
      + (isaretSayisi ? `, ${isaretSayisi} çizgi, vurgu ve kapatma` : '') + ' yüklendi.';
    kutu.appendChild(baslik);
    const notlar = [];
    if (sonuc.dosya.parmak_izi && dosyaIzi && sonuc.dosya.parmak_izi !== dosyaIzi) {
      notlar.push(`Liste başka bir dosyadan kaydedilmiş${sonuc.dosya.ad ? ` (${sonuc.dosya.ad})` : ''}; metinlere göre eşleştirildi. Sayfada denetleyin.`);
    }
    if (baskaSayfada) notlar.push(`${baskaSayfada} tanesi listedekinden farklı bir sayfada bulundu.`);
    if (ustuneYazilan) notlar.push(`${ustuneYazilan} tanesi yaptığınız bir değişikliğin üstüne yazıldı.`);
    if (eslesen.length > uygulanan) notlar.push(`${eslesen.length - uygulanan} tanesi bu dosyada zaten yeni hâlindeydi.`);
    notlar.forEach((n) => { const p = document.createElement('p'); p.textContent = n; kutu.appendChild(p); });
    if (bulunamayan.length) {
      const p = document.createElement('p');
      p.textContent = `${bulunamayan.length} tanesi uygulanamadı:`;
      const ul = document.createElement('ul');
      bulunamayan.slice(0, 20).forEach((x) => {
        const li = document.createElement('li');
        li.textContent = x.ekleme
          ? `S${x.sayfa}: eklenen “${kisa(x.yeni.trim())}” (${x.neden})`
          : `S${x.sayfa}${x.paragraf ? ' ¶' : ''}: “${kisa(x.eski.trim())}” → “${kisa(x.yeni.trim())}” (${x.neden})`;
        ul.appendChild(li);
      });
      kutu.append(p, ul);
      if (bulunamayan.length > 20) {
        const k = document.createElement('p');
        k.textContent = `İlk 20 tanesi gösteriliyor; toplam ${bulunamayan.length}.`;
        kutu.appendChild(k);
      }
    }
    if (darEkran()) yanPanel(true);
    olayBildir('liste_yuklendi', { duzeltme: uygulanan + eklenen + parSayisi });
  });

  // ---------- Paragraf düzenleme ----------
  // Motor satırları paragrafın genişliğine yeniden dizer (pdf_duzenle/motor.py).

  let acikPar = null;

  function kisa(t, n = 60) {
    const s = t.replace(/\s+/g, ' ').trim();
    return s.length > n ? `${s.slice(0, n - 1)}…` : s;
  }

  function paragrafPenceresi(pid) {
    const pp = paragraflar.get(pid);
    if (!pp) return;
    acikPar = pid;
    const d = paragrafDegisiklik.get(pid);
    $('#paragraf-metin').value = d ? d.yeni : pp.t;
    $('#paragraf-hiza').value = d ? d.hiza : pp.hiza;
    $('#paragraf-bilgi').textContent = `Sayfa ${pp.sayfa} · ${pp.satir} satır · asıl hizalama: ${HIZA_ADI[pp.hiza]}`;
    const satirDuzeltme = pp.parcalar.filter((id) => degisiklik.has(id)).length;
    const not = $('#paragraf-not');
    not.hidden = !satirDuzeltme;
    not.textContent = satirDuzeltme
      ? `Bu paragrafta ${satirDuzeltme} satır değişikliği var; paragrafı değiştirirseniz onların yerini paragraf değişikliği alır.`
      : '';
    $('#paragraf-kaldir').hidden = !d;
    $('#paragraf-pencere').showModal();
    $('#paragraf-metin').focus();
  }

  $('#paragraf-form').addEventListener('submit', (ev) => {
    ev.preventDefault();
    const pp = paragraflar.get(acikPar);
    const yeni = $('#paragraf-metin').value.split(/\s+/).filter(Boolean).join(' ');
    const hiza = $('#paragraf-hiza').value;
    if (yeni === pp.t && hiza === pp.hiza) {
      paragrafDegisiklik.delete(acikPar);
    } else {
      pp.parcalar.forEach((id) => degisiklik.delete(id));
      paragrafDegisiklik.set(acikPar, { yeni, hiza });
    }
    $('#paragraf-pencere').close();
    degisti();
  });
  $('#paragraf-vazgec').addEventListener('click', () => $('#paragraf-pencere').close());
  $('#paragraf-kaldir').addEventListener('click', () => {
    paragrafDegisiklik.delete(acikPar);
    $('#paragraf-pencere').close();
    degisti();
  });

  $('#degisiklikler').addEventListener('click', (ev) => {
    const k = ev.target.closest('[data-par-kaldir]');
    if (k) { paragrafDegisiklik.delete(k.dataset.parKaldir); degisti(); return; }
    const g = ev.target.closest('[data-par-git]');
    if (!g) return;
    const m = document.querySelector(`.paragraf-isaret[data-par="${CSS.escape(g.dataset.parGit)}"]`);
    if (m) {
      m.scrollIntoView({ behavior: 'smooth', block: 'center' });
      m.classList.remove('parla'); void m.offsetWidth; m.classList.add('parla');
    }
    if (dokunmatik || ev.detail >= 2) { yanPanel(false); paragrafPenceresi(g.dataset.parGit); }
  });

  // ---------- Yeni metin ekleme ----------
  // Nokta sayfa görüntüsünde oran (sol üst 0,0); y yazının taban çizgisi.
  // Sayfadaki önizleme tarayıcının yazı tipiyle yaklaşık; asıl görünüm Önizle'de.

  const STANDART = [
    ['helv', 'Helvetica'], ['hebo', 'Helvetica Kalın'], ['heit', 'Helvetica Eğik'], ['hebi', 'Helvetica Kalın Eğik'],
    ['tiro', 'Times'], ['tibo', 'Times Kalın'], ['tiit', 'Times Eğik'], ['tibi', 'Times Kalın Eğik'],
    ['cour', 'Courier'], ['cobo', 'Courier Kalın'], ['coit', 'Courier Eğik'], ['cobi', 'Courier Kalın Eğik'],
  ];
  let eklemeModu = false;
  let acikEkleme = null;
  let yeniKonum = null;

  function eklemeModuAyarla(acik) {
    if (acik && resimModu) resimModuAyarla(false);
    if (acik && isaretModu) isaretModuAyarla(null);
    eklemeModu = acik;
    $('#sayfalar').classList.toggle('ekleme-modu', acik);
    const d = $('#ekle-modu');
    d.setAttribute('aria-pressed', acik ? 'true' : 'false');
    d.classList.toggle('birincil', acik);
    d.classList.toggle('ikincil', !acik);
    $('#ekle-ipucu').hidden = !acik;
  }
  $('#ekle-modu').addEventListener('click', () => eklemeModuAyarla(!eklemeModu));

  function olcekGuncelle() {
    document.querySelectorAll('.sayfa-ic').forEach((ic) => {
      const bilgi = sayfaBilgi.get(Number(ic.dataset.no));
      const img = ic.querySelector('img');
      if (bilgi && bilgi.pt && img && img.clientWidth) ic.style.setProperty('--olcek', String(img.clientWidth / bilgi.pt[0]));
    });
  }
  window.addEventListener('resize', olcekGuncelle);

  function fontAnahtari(f) { return `${f.tur === 'standart' ? 's' : 'b'}:${f.ad}`; }

  function fontSecenekleriniDoldur(secili) {
    const sec = $('#ekle-font');
    sec.textContent = '';
    if (belgeFontlari.length) {
      const g = document.createElement('optgroup');
      g.label = 'Bu belgede kullanılan';
      belgeFontlari.forEach((f) => {
        const o = document.createElement('option');
        o.value = fontAnahtari({ tur: 'belge', ad: f.ad });
        o.textContent = f.ad;
        g.appendChild(o);
      });
      sec.appendChild(g);
    }
    const g = document.createElement('optgroup');
    g.label = 'Standart';
    STANDART.forEach(([kod, ad]) => {
      const o = document.createElement('option');
      o.value = `s:${kod}`;
      o.textContent = ad;
      g.appendChild(o);
    });
    sec.appendChild(g);
    sec.value = secili;
    if (!sec.value) sec.value = 's:helv';
  }

  function seciliFont() {
    const v = $('#ekle-font').value;
    if (v.startsWith('s:')) return { tur: 'standart', ad: v.slice(2), bayrak: 0 };
    const ad = v.slice(2);
    const f = belgeFontlari.find((x) => x.ad === ad);
    return { tur: 'belge', ad, bayrak: f ? f.bayrak : 0 };
  }

  function eklemePenceresi(id, konum) {
    acikOcr = null;
    $('#ekle-sil').textContent = 'Sil';
    acikEkleme = id;
    yeniKonum = konum || null;
    const e = id ? eklemeler.get(id) : null;
    const sayfaNo = e ? e.sayfa : konum.sayfa;
    const bilgi = sayfaBilgi.get(sayfaNo) || { yazi: [] };
    const ilk = bilgi.yazi[0] || belgeFontlari[0];
    if (e) {
      fontSecenekleriniDoldur(fontAnahtari(e.font));
      $('#ekle-metin').value = e.metin;
      $('#ekle-boyut').value = String(e.boyut);
      $('#ekle-renk').value = e.renk;
    } else {
      fontSecenekleriniDoldur(ilk ? fontAnahtari({ tur: 'belge', ad: ilk.ad }) : 's:helv');
      $('#ekle-metin').value = '';
      // Kapatılan alana yazılıyorsa (taranmış sayfada yazı tipi yok) boyut kutunun yüksekliğinden (1.26).
      const kutu = kapatAltinda(konum);
      $('#ekle-boyut').value = String(kutu ? Isaret.kutuYaziBoyu((kutu[3] - kutu[1]) * sayfaOlcusu(sayfaNo).h)
        : (ilk && ilk.boyut ? ilk.boyut : 12));
      $('#ekle-renk').value = ilk && ilk.renk ? ilk.renk : '#000000';
    }
    $('#ekle-baslik').textContent = e ? 'Eklenen metni düzenle' : 'Metin ekle';
    $('#ekle-sil').hidden = !e;
    $('#ekle-bilgi').textContent = `Sayfa ${sayfaNo}. Yazı tıklanan noktadan başlar; sayfada sürükleyerek taşıyabilirsiniz.`;
    durum($('#ekle-hata'), '');
    $('#ekle-pencere').showModal();
    $('#ekle-metin').focus();
  }

  $('#ekle-form').addEventListener('submit', (ev) => {
    ev.preventDefault();
    const metin = $('#ekle-metin').value.replace(/\r\n?/g, '\n');
    const boyut = Number(String($('#ekle-boyut').value).replace(',', '.'));
    if (acikOcr) { ocrKaydet(metin, boyut); return; }     // tanınan satır (1.27); boş = satırı sil
    if (!metin.trim()) { durum($('#ekle-hata'), 'Metin yazın.', true); return; }
    if (!(boyut >= 4 && boyut <= 200)) { durum($('#ekle-hata'), 'Boyut 4 ile 200 pt arasında olmalı.', true); return; }
    const veri = { metin, boyut, renk: $('#ekle-renk').value.toLowerCase(), font: seciliFont() };
    if (acikEkleme) {
      Object.assign(eklemeler.get(acikEkleme), veri);
    } else {
      eklemeSayac += 1;
      eklemeler.set(`e${eklemeSayac}`, Object.assign({ sayfa: yeniKonum.sayfa, x: yeniKonum.x, y: yeniKonum.y }, veri));
      eklemeModuAyarla(false);
    }
    $('#ekle-pencere').close();
    degisti();
  });
  $('#ekle-vazgec').addEventListener('click', () => $('#ekle-pencere').close());
  $('#ekle-sil').addEventListener('click', () => {
    if (acikOcr) ocrDegisiklik.delete(acikOcr);
    if (acikEkleme) eklemeler.delete(acikEkleme);
    $('#ekle-pencere').close();
    degisti();
  });

  function cssFont(f) {
    const ad = f.ad.toLowerCase();
    let aile = 'Helvetica, Arial, sans-serif';
    let kalin = false;
    let egik = false;
    if (f.tur === 'standart') {
      if (ad.startsWith('ti')) aile = '"Times New Roman", Times, serif';
      if (ad.startsWith('co')) aile = '"Courier New", Courier, monospace';
      kalin = ['hebo', 'hebi', 'tibo', 'tibi', 'cobo', 'cobi'].includes(ad);
      egik = ['heit', 'hebi', 'tiit', 'tibi', 'coit', 'cobi'].includes(ad);
    } else {
      const b = f.bayrak || 0;
      if (b & 8 || /courier|mono|consol/.test(ad)) aile = '"Courier New", Courier, monospace';
      else if (b & 4 || /times|georgia|serif|roman|garamond|cambria|book/.test(ad)) aile = 'Georgia, "Times New Roman", serif';
      kalin = !!(b & 16) || /bold|black|heavy/.test(ad);
      egik = !!(b & 2) || /italic|oblique/.test(ad);
    }
    return { aile, kalin, egik };
  }

  function eklemeleriCiz() {
    document.querySelectorAll('.ekleme').forEach((el) => el.remove());
    eklemeler.forEach((e, id) => {
      const ic = document.querySelector(`.sayfa-ic[data-no="${e.sayfa}"]`);
      if (!ic) return;
      const el = document.createElement('div');
      el.className = 'ekleme';
      el.dataset.ek = id;
      el.tabIndex = 0;
      el.setAttribute('role', 'button');
      el.title = 'Sürükleyerek taşıyın; tıklayınca düzenlenir.';
      el.textContent = e.metin;
      const f = cssFont(e.font);
      el.style.left = `${e.x * 100}%`;
      el.style.top = `${e.y * 100}%`;
      el.style.fontSize = `calc(var(--olcek, 1) * ${e.boyut}px)`;
      el.style.fontFamily = f.aile;
      el.style.fontWeight = f.kalin ? '700' : '400';
      el.style.fontStyle = f.egik ? 'italic' : 'normal';
      el.style.color = e.renk;
      ic.appendChild(el);
    });
    olcekGuncelle();
  }

  function eklemeListesiCiz() {
    const ul = $('#eklemeler');
    ul.textContent = '';
    $('#ekleme-baslik').hidden = eklemeler.size === 0;
    eklemeler.forEach((e, id) => {
      const li = document.createElement('li');
      const oz = document.createElement('span');
      oz.className = 'ozet';
      oz.dataset.ekGit = id;
      const sno = document.createElement('span');
      sno.className = 'sno';
      sno.textContent = `S${e.sayfa}`;
      const t = document.createElement('span');
      t.className = 'yeni-m';
      const ilkSatir = e.metin.split('\n')[0];
      t.textContent = `＋ ${ilkSatir}${e.metin.includes('\n') ? ' …' : ''}`;
      oz.append(sno, t);
      const k = document.createElement('button');
      k.type = 'button';
      k.className = 'dugme bag';
      k.textContent = 'Kaldır';
      k.dataset.ekKaldir = id;
      li.append(oz, k);
      ul.appendChild(li);
    });
  }

  $('#eklemeler').addEventListener('click', (ev) => {
    const k = ev.target.closest('[data-ek-kaldir]');
    if (k) { eklemeler.delete(k.dataset.ekKaldir); degisti(); return; }
    const g = ev.target.closest('[data-ek-git]');
    if (!g) return;
    const el = document.querySelector(`.ekleme[data-ek="${CSS.escape(g.dataset.ekGit)}"]`);
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'center' });
      el.classList.remove('parla'); void el.offsetWidth; el.classList.add('parla');
    }
    if (dokunmatik || ev.detail >= 2) { yanPanel(false); eklemePenceresi(g.dataset.ekGit); }
  });

  // Sürükle-bırak (fare ve dokunma): 4 pikselden az hareket tıklama sayılır.
  $('#sayfalar').addEventListener('pointerdown', (ev) => {
    const el = ev.target.closest('.ekleme');
    if (!el || ev.button > 0) return;
    ev.preventDefault();
    const id = el.dataset.ek;
    const e = eklemeler.get(id);
    const r = el.parentElement.getBoundingClientRect();
    const bas = { cx: ev.clientX, cy: ev.clientY, x: e.x, y: e.y };
    let tasindi = false;
    el.setPointerCapture(ev.pointerId);
    const kis = (v) => Math.min(1, Math.max(0, v));
    const hareket = (m) => {
      const dx = m.clientX - bas.cx;
      const dy = m.clientY - bas.cy;
      if (!tasindi && Math.hypot(dx, dy) < 4) return;
      tasindi = true;
      e.x = kis(bas.x + dx / r.width);
      e.y = kis(bas.y + dy / r.height);
      el.style.left = `${e.x * 100}%`;
      el.style.top = `${e.y * 100}%`;
    };
    const birak = () => {
      el.removeEventListener('pointermove', hareket);
      el.removeEventListener('pointerup', birak);
      el.removeEventListener('pointercancel', birak);
      if (tasindi) degisti();
      else eklemePenceresi(id);
    };
    el.addEventListener('pointermove', hareket);
    el.addEventListener('pointerup', birak);
    el.addEventListener('pointercancel', birak);
  });
  $('#sayfalar').addEventListener('keydown', (ev) => {
    const el = ev.target.closest('.ekleme');
    if (el && (ev.key === 'Enter' || ev.key === ' ')) { ev.preventDefault(); eklemePenceresi(el.dataset.ek); }
  });

  // ---------- Resim ekleme (1.17) ----------
  // Asıl resim tarayıcıda en çok 1600 piksele küçültülür (kaynak). Döndürme, beyaz zemini
  // kaldırma ve saydamlık PDF'e gidecek resme burada işlenir ("pişirme"); ekranda da aynı
  // pişmiş resim görünür. Kutu sayfa oranıyla tutulur (resim.js); sunucu resmi kutuya oturtur.
  const AZAMI_RESIM = 20;                  // farklı resim (motor.AZAMI_RESIM ile aynı)
  const AZAMI_YERLESIM = 200;              // sayfalara konan resim + imza, kopyalar dahil (motor ile aynı)
  const RESIM_EN_BUYUK = 1600;
  const RESIM_AZAMI_BAYT = 2_800_000;      // motor.AZAMI_RESIM_BAYT (3 MB) altında
  let resimModu = false;
  let bekleyenKaynak = null;               // yerleştirilmeyi bekleyen yeni resim
  let degistirilecek = null;               // "Resmi değiştir" ile değişecek resmin kimliği
  let acikResim = null;

  const mbYaz = (n) => (n / 1e6).toFixed(1).replace('.', ',');
  const ayarAnahtari = (r) => `${r.donus}|${r.beyaz ? 1 : 0}|${r.saydamlik}`;
  const pisirmeAnahtari = (r) => `${r.surum}|${ayarAnahtari(r)}`;

  // Kopyalar (aynı resim ya da imza başka sayfalarda) aynı kaynağı paylaşır: farklı resim
  // sayısı kaynaktan sayılır, sınır ona; ayrıca bütün yerleşimlere üst sınır.
  const farkliResimSayisi = () => new Set(Array.from(resimler.values(), (r) => r.kaynak)).size;
  function eklemeEngeli(yeniKaynak = true) {
    if (yeniKaynak && farkliResimSayisi() >= AZAMI_RESIM) return `En çok ${AZAMI_RESIM} farklı resim ve imza eklenebilir.`;
    if (resimler.size >= AZAMI_YERLESIM) return `Bir belgeye en çok ${AZAMI_YERLESIM} resim ve imza konabilir.`;
    return '';
  }

  // Yerleştirme kipi: `tur` 'resim' ya da 'imza' — basılı görünen düğme ve ipucu ondan.
  function resimModuAyarla(acik, tur = 'resim') {
    if (acik && eklemeModu) eklemeModuAyarla(false);
    if (acik && isaretModu) isaretModuAyarla(null);
    resimModu = acik;
    $('#sayfalar').classList.toggle('resim-modu', acik);
    const ipucu = $('#resim-ipucu');
    ipucu.hidden = !acik;
    ipucu.textContent = tur === 'imza' ? 'İmzanın konacağı yere tıklayın.' : 'Resmin konacağı yere tıklayın.';
    for (const [sec, t] of [['#resim-ekle', 'resim'], ['#imza-ekle', 'imza']]) {
      const basili = acik && tur === t;
      const d = $(sec);
      d.setAttribute('aria-pressed', basili ? 'true' : 'false');
      d.classList.toggle('birincil', basili);
      d.classList.toggle('ikincil', !basili);
    }
    if (!acik) bekleyenKaynak = null;
  }

  function resimYukle(src) {
    return new Promise((coz, red) => {
      const img = new Image();
      img.onload = () => coz(img);
      img.onerror = () => red(new Error('Resim okunamadı.'));
      img.src = src;
    });
  }

  /* Seçilen dosya → küçültülmüş kaynak (data: adresi). Saydamlığı olan resim PNG kalır. */
  async function resmiOku(f) {
    if (!/^image\/(png|jpeg)$/.test(f.type)) throw new Error('Yalnız PNG ya da JPEG resim eklenebilir.');
    if (f.size > 25_000_000) throw new Error('Resim çok büyük (en çok 25 MB).');
    const url = URL.createObjectURL(f);
    try {
      const img = await resimYukle(url);
      const olcek = Math.min(1, RESIM_EN_BUYUK / Math.max(img.naturalWidth, img.naturalHeight));
      const c = document.createElement('canvas');
      c.width = Math.max(1, Math.round(img.naturalWidth * olcek));
      c.height = Math.max(1, Math.round(img.naturalHeight * olcek));
      const ctx = c.getContext('2d');
      ctx.drawImage(img, 0, 0, c.width, c.height);
      const alfa = f.type === 'image/png' && ResimGeo.alfaVar(ctx.getImageData(0, 0, c.width, c.height).data);
      return { kaynak: c.toDataURL(alfa ? 'image/png' : 'image/jpeg', 0.92), gen: c.width, yuk: c.height };
    } finally {
      URL.revokeObjectURL(url);
    }
  }

  /* Ayarların işlendiği resim (Blob + gösterim adresi). Önbellek kaynak + ayar başına ortak:
   * kopyalar bir kez pişer ve aynı Blob'u paylaşır (sunucuya da bir kez gider). Belge
   * değişince boşaltılır. Sunucu sınırını aşarsa küçültülerek yeniden pişirilir. */
  const pisirmeOnbellegi = new Map();     // kaynak → Map(ayar → Promise<{blob, url}>)
  function pisirmeOnbelleginiBosalt() {
    pisirmeOnbellegi.forEach((ayarlar) => ayarlar.forEach((s) => s.then((p) => URL.revokeObjectURL(p.url), () => {})));
    pisirmeOnbellegi.clear();
  }
  async function pisir(r) {
    let ayarlar = pisirmeOnbellegi.get(r.kaynak);
    if (!ayarlar) { ayarlar = new Map(); pisirmeOnbellegi.set(r.kaynak, ayarlar); }
    const anahtar = ayarAnahtari(r);
    if (!ayarlar.has(anahtar)) {
      ayarlar.set(anahtar, pisirHesapla(r).catch((e) => { ayarlar.delete(anahtar); throw e; }));
    }
    r.pisirilmis = await ayarlar.get(anahtar);
    return r.pisirilmis;
  }
  async function pisirHesapla(r) {
    const img = await resimYukle(r.kaynak);
    const kaynakPng = r.kaynak.startsWith('data:image/png');
    for (let olcek = 1; ; olcek *= 0.75) {
      const gw = Math.max(1, Math.round(img.naturalWidth * olcek));
      const gh = Math.max(1, Math.round(img.naturalHeight * olcek));
      const dik = r.donus === 90 || r.donus === 270;
      const c = document.createElement('canvas');
      c.width = dik ? gh : gw;
      c.height = dik ? gw : gh;
      const ctx = c.getContext('2d');
      ctx.translate(c.width / 2, c.height / 2);
      ctx.rotate((r.donus * Math.PI) / 180);
      ctx.drawImage(img, -gw / 2, -gh / 2, gw, gh);
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      let alfa = false;
      if (r.beyaz || r.saydamlik < 1 || kaynakPng) {
        const v = ctx.getImageData(0, 0, c.width, c.height);
        if (r.beyaz) ResimGeo.beyaziKaldir(v.data);
        ResimGeo.saydamlikUygula(v.data, r.saydamlik);
        ctx.putImageData(v, 0, 0);
        alfa = ResimGeo.alfaVar(v.data);
      }
      const blob = await new Promise((coz) => c.toBlob(coz, alfa ? 'image/png' : 'image/jpeg', 0.9));
      if (!blob) throw new Error('Resim hazırlanamadı.');
      if (blob.size <= RESIM_AZAMI_BAYT) return { blob, url: URL.createObjectURL(blob) };
      if (olcek < 0.2) throw new Error('Resim çok büyük; daha küçük bir resim seçin.');
    }
  }

  function sayfaOrani(sayfa) {
    const ic = document.querySelector(`.sayfa-ic[data-no="${sayfa}"]`);
    const r = ic && ic.getBoundingClientRect();
    return r && r.height ? r.width / r.height : 1;
  }

  function kutuyuUygula(el, r) {
    el.style.left = `${r.x * 100}%`;
    el.style.top = `${r.y * 100}%`;
    el.style.width = `${r.w * 100}%`;
    el.style.height = `${r.h * 100}%`;
  }

  const TUTAMACLAR = ResimGeo.KOSELER.concat(ResimGeo.KENARLAR);

  function resimleriCiz() {
    document.querySelectorAll('.resim-ek').forEach((el) => el.remove());
    resimler.forEach((r, id) => {
      const ic = document.querySelector(`.sayfa-ic[data-no="${r.sayfa}"]`);
      if (!ic) return;
      const el = document.createElement('div');
      el.className = 'resim-ek' + (id === seciliResim ? ' secili' : '');
      el.dataset.rs = id;
      el.tabIndex = 0;
      el.setAttribute('role', 'button');
      el.setAttribute('aria-label', `Eklenen ${r.imza ? 'imza' : 'resim'}: sürükleyerek taşıyın, tıklayınca ayarları açılır`);
      kutuyuUygula(el, r);
      const img = document.createElement('img');
      img.alt = '';
      img.draggable = false;
      el.appendChild(img);
      TUTAMACLAR.forEach((t) => {
        const h = document.createElement('span');
        h.className = `tutamac t-${t}`;
        h.dataset.t = t;
        el.appendChild(h);
      });
      ic.appendChild(el);
      const anahtar = pisirmeAnahtari(r);
      pisir(r).then((pis) => { if (pisirmeAnahtari(r) === anahtar) img.src = pis.url; })
        .catch((e) => durum($('#islem-durum'), e.message, true));
    });
  }

  function resimSec(id) {
    seciliResim = id;
    document.querySelectorAll('.resim-ek').forEach((el) => el.classList.toggle('secili', el.dataset.rs === id));
  }

  function resimListesiCiz() {
    const ul = $('#resim-listesi');
    ul.textContent = '';
    $('#resim-baslik').hidden = resimler.size === 0;
    resimler.forEach((r, id) => {
      const li = document.createElement('li');
      const oz = document.createElement('span');
      oz.className = 'ozet';
      oz.dataset.rsGit = id;
      const sno = document.createElement('span');
      sno.className = 'sno';
      sno.textContent = `S${r.sayfa}`;
      const t = document.createElement('span');
      t.className = 'yeni-m';
      const ayar = [r.donus ? `${r.donus}°` : '', r.beyaz ? 'zemin kaldırıldı' : '',
        r.saydamlik < 1 ? `saydamlık %${Math.round((1 - r.saydamlik) * 100)}` : ''].filter(Boolean).join(', ');
      t.textContent = `＋ ${r.imza ? 'İmza' : 'Resim'}${ayar ? ` (${ayar})` : ''}`;
      oz.append(sno, t);
      const k = document.createElement('button');
      k.type = 'button';
      k.className = 'dugme bag';
      k.textContent = 'Kaldır';
      k.dataset.rsKaldir = id;
      li.append(oz, k);
      ul.appendChild(li);
    });
  }

  $('#resim-listesi').addEventListener('click', (ev) => {
    const k = ev.target.closest('[data-rs-kaldir]');
    if (k) { resimKaldir(k.dataset.rsKaldir); return; }
    const g = ev.target.closest('[data-rs-git]');
    if (!g) return;
    const el = document.querySelector(`.resim-ek[data-rs="${CSS.escape(g.dataset.rsGit)}"]`);
    if (el) {
      resimSec(g.dataset.rsGit);
      el.scrollIntoView({ behavior: 'smooth', block: 'center' });
      el.classList.remove('parla'); void el.offsetWidth; el.classList.add('parla');
    }
    if (dokunmatik || ev.detail >= 2) { yanPanel(false); resimPenceresi(g.dataset.rsGit); }
  });

  function resimKaldir(id) {
    resimler.delete(id);                     // pişmiş hâli kopyalar paylaşır; belge değişince bırakılır
    if (seciliResim === id) seciliResim = null;
    degisti();
  }

  $('#resim-ekle').addEventListener('click', () => {
    if (resimModu) {
      const imzaBekliyordu = !!(bekleyenKaynak && bekleyenKaynak.imza);
      resimModuAyarla(false);
      if (!imzaBekliyordu) return;           // ikinci tıklama yerleştirmeden vazgeçer
    }
    const engel = eklemeEngeli();
    if (engel) { durum($('#islem-durum'), engel, true); return; }
    degistirilecek = null;
    $('#resim-dosya').click();
  });

  $('#resim-dosya').addEventListener('change', async () => {
    const girdi = $('#resim-dosya');
    const f = girdi.files && girdi.files[0];
    girdi.value = '';
    if (!f) return;
    let yeni;
    try {
      yeni = await resmiOku(f);
    } catch (e) {
      durum(degistirilecek ? $('#resim-hata') : $('#islem-durum'), e.message, true);
      return;
    }
    if (degistirilecek && resimler.has(degistirilecek)) {
      // Aynı yerde, aynı ende; boy yeni resmin oranından. Döndürme sıfırlanır.
      const r = resimler.get(degistirilecek);
      const oranWH = sayfaOrani(r.sayfa);
      const merkezY = r.y + r.h / 2;
      let h = r.w * (yeni.yuk / yeni.gen) * oranWH;
      let w = r.w;
      if (h > 1) { w /= h; h = 1; }
      Object.assign(r, ResimGeo.tasi({ x: r.x, y: merkezY - h / 2, w, h }, 0, 0),
        { kaynak: yeni.kaynak, surum: r.surum + 1, donus: 0 });
      degistirilecek = null;
      resimDegisti(r);
      return;
    }
    resimModuAyarla(true);
    bekleyenKaynak = yeni;
    if (darEkran()) yanPanel(false);
  });

  function resmiYerlestir(e) {
    const ic = e.target.closest('.sayfa-ic');
    if (!ic || !bekleyenKaynak) return;
    const rr = ic.getBoundingClientRect();
    const kutu = ResimGeo.yerlestir((e.clientX - rr.left) / rr.width, (e.clientY - rr.top) / rr.height,
      bekleyenKaynak.gen, bekleyenKaynak.yuk, rr.width, rr.height, bekleyenKaynak.en);
    resimSayac += 1;
    const id = `r${resimSayac}`;
    resimler.set(id, Object.assign({ sayfa: Number(ic.dataset.no), donus: 0, saydamlik: 1, beyaz: false,
      kaynak: bekleyenKaynak.kaynak, surum: 1 }, bekleyenKaynak.imza ? { imza: true } : {}, kutu));
    resimModuAyarla(false);
    seciliResim = id;
    degisti();
  }

  // Sayfanın gerçek boyu (pt); bütün sayfalar ekranda aynı ende çizildiği için boy oranı buradan.
  function sayfaOlcusu(no) {
    const b = sayfaBilgi.get(no);
    if (b && b.pt) return { w: b.pt[0], h: b.pt[1] };
    const ic = document.querySelector(`.sayfa-ic[data-no="${no}"]`);
    const r = ic && ic.getBoundingClientRect();
    return r && r.width ? { w: r.width, h: r.height } : { w: 1, h: 1 };
  }

  function sayfaAltinda(x, y) {
    for (const ic of document.querySelectorAll('.sayfa-ic')) {
      const r = ic.getBoundingClientRect();
      if (x >= r.left && x <= r.right && y >= r.top && y <= r.bottom) return ic;
    }
    return null;
  }

  // Sürükleyerek taşıma ve tutamaçla boyutlandırma (fare ve dokunma); 4 pikselden az hareket tıklamadır.
  // Taşırken başka sayfanın üstüne gelinirse resim o sayfaya geçer (gerçek boyu korunur). İşaretçi
  // #sayfalar'a bağlanır: resim sayfa değiştirince bağ kopmasın. Ekranın kenarına yaklaşınca sayfa kayar.
  // Bağ #sayfalar'da olduğu için bırakınca gelen tıklama da oraya düşer: `resimDokunusu` onu yutar.
  let resimDokunusu = false;
  const KAYMA_KENARI = 48;
  $('#sayfalar').addEventListener('pointerdown', (ev) => {
    const el = ev.target.closest('.resim-ek');
    resimDokunusu = !!el;
    if (!el) { if (seciliResim && !ev.target.closest('.tutamac')) resimSec(null); return; }
    if (ev.button > 0) return;
    ev.preventDefault();
    const id = el.dataset.rs;
    const r = resimler.get(id);
    if (!r) return;
    resimSec(id);
    const tut = ev.target.closest('.tutamac');
    const kap = $('#sayfalar');
    const sayfaR = el.parentElement.getBoundingClientRect();
    const elR = el.getBoundingClientRect();
    const bas = { cx: ev.clientX, cy: ev.clientY, kutu: { x: r.x, y: r.y, w: r.w, h: r.h },
      tx: ev.clientX - elR.left, ty: ev.clientY - elR.top };
    let oynadi = false;
    let son = null;
    let kayma = 0;
    try { kap.setPointerCapture(ev.pointerId); } catch (_) { /* işaretçi artık yok */ }

    const uygula = (m) => {
      if (tut) {
        const dx = (m.clientX - bas.cx) / sayfaR.width;
        const dy = (m.clientY - bas.cy) / sayfaR.height;
        Object.assign(r, ResimGeo.boyutla(bas.kutu, tut.dataset.t, dx, dy));
      } else {
        const ic = sayfaAltinda(m.clientX, m.clientY) || el.parentElement;
        if (ic !== el.parentElement) {
          const eskiR = el.getBoundingClientRect();
          Object.assign(r, ResimGeo.baskaSayfaya(r, sayfaOlcusu(r.sayfa), sayfaOlcusu(Number(ic.dataset.no))));
          r.sayfa = Number(ic.dataset.no);
          ic.appendChild(el);
          // Ekrandaki boy değiştiyse tutulan nokta resmin aynı yerinde kalsın.
          const ir = ic.getBoundingClientRect();
          if (eskiR.width) bas.tx *= (r.w * ir.width) / eskiR.width;
          if (eskiR.height) bas.ty *= (r.h * ir.height) / eskiR.height;
        }
        const ir = ic.getBoundingClientRect();
        Object.assign(r, ResimGeo.tasi({ x: (m.clientX - bas.tx - ir.left) / ir.width,
          y: (m.clientY - bas.ty - ir.top) / ir.height, w: r.w, h: r.h }, 0, 0));
      }
      kutuyuUygula(el, r);
    };

    // Ekranın üst ya da alt kenarında (telefonda alttaki panelin üstünde) sayfa kendiliğinden kayar.
    const kaydir = () => {
      kayma = 0;
      if (!son || tut) return;
      const ust = KAYMA_KENARI;
      const alt = (darEkran() ? $('#yan').getBoundingClientRect().top : window.innerHeight) - KAYMA_KENARI;
      const hiz = son.clientY < ust ? (son.clientY - ust) / 3 : son.clientY > alt ? (son.clientY - alt) / 3 : 0;
      if (!hiz) return;
      const once = window.scrollY;
      window.scrollBy(0, Math.max(-24, Math.min(24, hiz)));
      if (window.scrollY === once) return;
      uygula(son);
      kayma = requestAnimationFrame(kaydir);
    };

    const hareket = (m) => {
      if (m.pointerId !== ev.pointerId) return;
      if (!oynadi && Math.hypot(m.clientX - bas.cx, m.clientY - bas.cy) < 4) return;
      oynadi = true;
      son = { clientX: m.clientX, clientY: m.clientY };
      uygula(son);
      if (!kayma) kayma = requestAnimationFrame(kaydir);
    };
    const birak = (m) => {
      if (m.pointerId !== ev.pointerId) return;
      cancelAnimationFrame(kayma);
      kayma = 0;
      kap.removeEventListener('pointermove', hareket);
      kap.removeEventListener('pointerup', birak);
      kap.removeEventListener('pointercancel', birak);
      if (oynadi) degisti();
      else if (!tut) resimPenceresi(id);
    };
    kap.addEventListener('pointermove', hareket);
    kap.addEventListener('pointerup', birak);
    kap.addEventListener('pointercancel', birak);
  });

  // Klavye: Enter ayarları açar, Delete kaldırır, ok tuşları taşır (Shift ile daha çok).
  $('#sayfalar').addEventListener('keydown', (ev) => {
    const el = ev.target.closest('.resim-ek');
    if (!el) return;
    const id = el.dataset.rs;
    const r = resimler.get(id);
    if (!r) return;
    if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); resimPenceresi(id); return; }
    if (ev.key === 'Delete' || ev.key === 'Backspace') { ev.preventDefault(); resimKaldir(id); return; }
    const adim = ev.shiftKey ? 0.02 : 0.005;
    const yon = { ArrowLeft: [-adim, 0], ArrowRight: [adim, 0], ArrowUp: [0, -adim], ArrowDown: [0, adim] }[ev.key];
    if (!yon) return;
    ev.preventDefault();
    Object.assign(r, ResimGeo.tasi(r, yon[0], yon[1]));
    kutuyuUygula(el, r);
    degisti();
    const yeniEl = document.querySelector(`.resim-ek[data-rs="${CSS.escape(id)}"]`);
    if (yeniEl) yeniEl.focus();
  });

  // ---------- Resim penceresi ----------
  function saydamlikYaz() {
    $('#resim-saydamlik-deger').textContent = `%${$('#resim-saydamlik').value}`;
  }

  function onizlemeGuncelle(r) {
    const img = $('#resim-onizleme');
    const anahtar = pisirmeAnahtari(r);
    pisir(r).then((pis) => { if (pisirmeAnahtari(r) === anahtar) img.src = pis.url; })
      .catch((e) => durum($('#resim-hata'), e.message, true));
  }

  function resimDegisti(r) {
    if (acikResim && resimler.get(acikResim) === r) onizlemeGuncelle(r);
    degisti();
  }

  function resimPenceresi(id) {
    const r = resimler.get(id);
    if (!r) return;
    acikResim = id;
    resimSec(id);
    durum($('#resim-hata'), '');
    sayfaSecimiDoldur(r);
    $('#resim-kopya').open = false;
    durum($('#kopya-durum'), '');
    hepsiniKaldirGuncelle(r);
    // İmzanın zemini zaten saydam; değiştirmek için kaldırıp yeniden eklenir.
    $('#resim-pencere-baslik').textContent = r.imza ? 'İmza' : 'Resim';
    $('#resim-beyaz-satir').hidden = !!r.imza;
    $('#resim-degistir').hidden = !!r.imza;
    $('#resim-saydamlik').value = String(Math.round((1 - r.saydamlik) * 100));
    saydamlikYaz();
    $('#resim-beyaz').checked = r.beyaz;
    $('#resim-onizleme').removeAttribute('src');
    onizlemeGuncelle(r);
    $('#resim-pencere').showModal();
  }

  function acikDondur(ileri) {
    const r = resimler.get(acikResim);
    if (!r) return;
    r.donus = (r.donus + (ileri ? 90 : 270)) % 360;
    Object.assign(r, ResimGeo.dondur(r, sayfaOrani(r.sayfa)));
    resimDegisti(r);
  }
  $('#resim-saga').addEventListener('click', () => acikDondur(true));
  $('#resim-sola').addEventListener('click', () => acikDondur(false));
  $('#resim-saydamlik').addEventListener('input', saydamlikYaz);
  $('#resim-saydamlik').addEventListener('change', () => {
    const r = resimler.get(acikResim);
    if (!r) return;
    r.saydamlik = Math.max(0.1, 1 - Number($('#resim-saydamlik').value) / 100);
    resimDegisti(r);
  });
  $('#resim-beyaz').addEventListener('change', () => {
    const r = resimler.get(acikResim);
    if (!r) return;
    r.beyaz = $('#resim-beyaz').checked;
    resimDegisti(r);
  });
  $('#resim-degistir').addEventListener('click', () => {
    degistirilecek = acikResim;
    durum($('#resim-hata'), '');
    $('#resim-dosya').click();
  });
  $('#resim-kaldir').addEventListener('click', () => {
    const id = acikResim;
    $('#resim-pencere').close();
    resimKaldir(id);
  });
  $('#resim-form').addEventListener('submit', (ev) => { ev.preventDefault(); $('#resim-pencere').close(); });

  // ---------- Sayfa seçimi ve başka sayfalara kopyalama ----------
  // Kopya aynı kaynağı paylaşan ayrı bir resimdir: tek tek taşınır, kaldırılır. Gerçek boy korunur.
  function sayfaSecimiDoldur(r) {
    const sec = $('#resim-sayfa');
    sec.textContent = '';
    for (let n = 1; n <= sayfaSayisi; n++) {
      const o = document.createElement('option');
      o.value = String(n);
      o.textContent = String(n);
      sec.appendChild(o);
    }
    sec.value = String(r.sayfa);
    sec.disabled = sayfaSayisi < 2;
    $('#resim-bilgi').textContent = `/ ${sayfaSayisi}`;
    $('#resim-kopya').hidden = sayfaSayisi < 2;
  }

  const kopyalari = (r) => Array.from(resimler.entries()).filter(([, x]) => x.kaynak === r.kaynak).map(([id]) => id);

  function hepsiniKaldirGuncelle(r) {
    const n = kopyalari(r).length;
    const d = $('#resim-hepsini-kaldir');
    d.hidden = n < 2;
    d.textContent = `Bütün sayfalardan kaldır (${n})`;
  }

  $('#resim-sayfa').addEventListener('change', () => {
    const r = resimler.get(acikResim);
    const hedef = Number($('#resim-sayfa').value);
    if (!r || !hedef || hedef === r.sayfa) return;
    Object.assign(r, ResimGeo.baskaSayfaya(r, sayfaOlcusu(r.sayfa), sayfaOlcusu(hedef)), { sayfa: hedef });
    degisti();
    const el = document.querySelector(`.resim-ek[data-rs="${CSS.escape(acikResim)}"]`);
    if (el) el.scrollIntoView({ block: 'center' });
  });

  $('#kopya-sayfalar').addEventListener('focus', () => {
    document.querySelector('input[name="kopya-kapsam"][value="secili"]').checked = true;
  });

  $('#kopya-ekle').addEventListener('click', () => {
    const r = resimler.get(acikResim);
    if (!r) return;
    let hedefler;
    if (document.querySelector('input[name="kopya-kapsam"]:checked').value === 'hepsi') {
      hedefler = Array.from({ length: sayfaSayisi }, (_, i) => i + 1);
    } else {
      const a = ResimGeo.sayfaAraligi($('#kopya-sayfalar').value, sayfaSayisi);
      if (a.hata) { durum($('#kopya-durum'), a.hata, true); return; }
      hedefler = a.sayfalar;
    }
    const dolu = new Set(kopyalari(r).map((id) => resimler.get(id).sayfa));
    const yeni = hedefler.filter((n) => !dolu.has(n));
    const yer = AZAMI_YERLESIM - resimler.size;
    if (yeni.length > yer) {
      durum($('#kopya-durum'), `Bir belgeye en çok ${AZAMI_YERLESIM} resim ve imza konabilir; ${yer} yer kaldı.`, true);
      return;
    }
    const kaynakOlcu = sayfaOlcusu(r.sayfa);
    for (const n of yeni) {
      resimSayac += 1;
      resimler.set(`r${resimSayac}`, Object.assign({}, r, ResimGeo.baskaSayfaya(r, kaynakOlcu, sayfaOlcusu(n)), { sayfa: n }));
    }
    degisti();
    const atlanan = hedefler.length - yeni.length;
    durum($('#kopya-durum'), yeni.length
      ? `${yeni.length} sayfaya eklendi.${atlanan ? ` ${atlanan} sayfada zaten vardı.` : ''}`
      : 'Seçilen sayfaların hepsinde zaten var.');
    hepsiniKaldirGuncelle(r);
  });

  $('#resim-hepsini-kaldir').addEventListener('click', () => {
    const r = resimler.get(acikResim);
    if (!r) return;
    const idler = kopyalari(r);
    $('#resim-pencere').close();
    idler.forEach((id) => resimler.delete(id));
    if (idler.includes(seciliResim)) seciliResim = null;
    degisti();
  });
  $('#resim-pencere').addEventListener('close', () => { acikResim = null; });

  // ---------- İmza (1.21) ----------
  // Çizilen ya da fotoğraftan alınan imza saydam zeminli PNG olur ve sayfaya resim olarak girer
  // (taşıma, boyutlandırma, döndürme resimle aynı; saf işlevler imza.js). "Bu cihazda hatırla"
  // kapalı gelir; işaretlenirse imza yalnız bu tarayıcıda, kullanıcı adına ayrı anahtarla durur.
  const IMZA_ANAHTAR = `pdfed-imza:${$('#calisma').dataset.kullanici || ''}`;
  const imzaTuval = $('#imza-tuval');
  let imzaCizgiler = [];         // [{noktalar: [{x, y, g}]}] — CSS pikseli, g kalınlık
  let imzaCizgi = null;          // çizilmekte olan: {id, kalem, son: {x, y, t}, noktalar}
  let imzaOlcek = 1;             // tuval pikseli / CSS pikseli
  let imzaAlanEni = 0;
  let imzaSekme = 'ciz';
  let fotoImza = null;           // {kaynak, gen, yuk, en}
  const IMZA_FOTO_EN_BUYUK = 1000;

  function imzaRengi() {
    const s = document.querySelector('input[name="imza-renk"]:checked');
    return (ImzaCiz.RENKLER.find((r) => r.ad === (s && s.value)) || ImzaCiz.RENKLER[0]).deger;
  }

  function kayitliImza() {
    try {
      const v = JSON.parse(window.localStorage.getItem(IMZA_ANAHTAR) || 'null');
      return v && typeof v.kaynak === 'string' && v.kaynak.startsWith('data:image/png;base64,')
        && v.gen > 0 && v.yuk > 0 ? v : null;
    } catch (_) { return null; }
  }
  function imzaHatirla(s) {
    try {
      window.localStorage.setItem(IMZA_ANAHTAR, JSON.stringify({ kaynak: s.kaynak, gen: s.gen, yuk: s.yuk, en: s.en }));
      return true;
    } catch (_) { return false; }
  }
  function imzaUnut() {
    try { window.localStorage.removeItem(IMZA_ANAHTAR); } catch (_) { /* özel pencere */ }
  }

  // Çizim: ardışık noktalar orta noktalarından eğriyle birleşir (köşeli görünmez).
  function kalemHazirla(ctx, renk) {
    ctx.strokeStyle = renk;
    ctx.fillStyle = renk;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
  }
  function noktaCiz(ctx, p) {
    ctx.beginPath();
    ctx.arc(p.x, p.y, p.g / 2, 0, 2 * Math.PI);
    ctx.fill();
  }
  function parcaCiz(ctx, n, i) {
    const a = n[i - 1];
    const b = n[i];
    const bas = i === 1 ? a : { x: (n[i - 2].x + a.x) / 2, y: (n[i - 2].y + a.y) / 2 };
    ctx.lineWidth = (a.g + b.g) / 2;
    ctx.beginPath();
    ctx.moveTo(bas.x, bas.y);
    ctx.quadraticCurveTo(a.x, a.y, (a.x + b.x) / 2, (a.y + b.y) / 2);
    ctx.stroke();
  }
  function kuyrukCiz(ctx, n) {
    const a = n[n.length - 2];
    const b = n[n.length - 1];
    ctx.lineWidth = b.g;
    ctx.beginPath();
    ctx.moveTo((a.x + b.x) / 2, (a.y + b.y) / 2);
    ctx.lineTo(b.x, b.y);
    ctx.stroke();
  }
  function cizgileriCiz(ctx, cizgiler, renk) {
    kalemHazirla(ctx, renk);
    for (const c of cizgiler) {
      const n = c.noktalar;
      if (n.length === 1) { noktaCiz(ctx, n[0]); continue; }
      for (let i = 1; i < n.length; i++) parcaCiz(ctx, n, i);
      kuyrukCiz(ctx, n);
    }
  }

  function imzaDugmeleri() {
    const var_ = imzaCizgiler.length > 0;
    $('#imza-geri').disabled = !var_;
    $('#imza-temizle').disabled = !var_;
    $('#imza-yer-tutucu').hidden = var_;
    $('#imza-tamam').disabled = imzaSekme === 'ciz' ? !ImzaCiz.cizimVar(imzaCizgiler) : !fotoImza;
  }

  function tuvaliYenile() {
    const ctx = imzaTuval.getContext('2d');
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, imzaTuval.width, imzaTuval.height);
    ctx.setTransform(imzaOlcek, 0, 0, imzaOlcek, 0, 0);
    cizgileriCiz(ctx, imzaCizgiler, imzaRengi());
    imzaDugmeleri();
  }

  // Tuvalin pikselleri ekrandaki boyuna (ve ekranın piksel yoğunluğuna) göre kurulur;
  // pencere daralıp genişlerse çizim yeni ene ölçeklenir.
  function tuvalHazirla() {
    const gen = imzaTuval.clientWidth;
    const yuk = imzaTuval.clientHeight;
    if (!gen || !yuk) return;
    if (imzaAlanEni && imzaAlanEni !== gen) {
      const f = gen / imzaAlanEni;
      imzaCizgiler.forEach((c) => c.noktalar.forEach((p) => {
        p.x *= f; p.y = Math.min(yuk, p.y * f); p.g *= f;
      }));
    }
    imzaAlanEni = gen;
    imzaOlcek = Math.max(1, window.devicePixelRatio || 1);
    imzaTuval.width = Math.round(gen * imzaOlcek);
    imzaTuval.height = Math.round(yuk * imzaOlcek);
    tuvaliYenile();
  }

  function tuvalNoktasi(ev) {
    const r = imzaTuval.getBoundingClientRect();
    return { x: Math.min(r.width, Math.max(0, ev.clientX - r.left)), y: Math.min(r.height, Math.max(0, ev.clientY - r.top)) };
  }

  // Fare, parmak ve kalem: hızlı çizgi incelir; kalemde (stylus) basınç kullanılır.
  imzaTuval.addEventListener('pointerdown', (ev) => {
    if (ev.button > 0 || imzaCizgi) return;
    ev.preventDefault();
    try { imzaTuval.setPointerCapture(ev.pointerId); } catch (_) { /* işaretçi artık yok: alan dışına taşmaz */ }
    const p = tuvalNoktasi(ev);
    const kalem = ev.pointerType === 'pen' && ev.pressure > 0;
    const g = kalem ? ImzaCiz.basinctan(ev.pressure) : ImzaCiz.kalinlik(0.5, null);
    imzaCizgi = { id: ev.pointerId, kalem, son: { x: p.x, y: p.y, t: ev.timeStamp }, noktalar: [{ x: p.x, y: p.y, g }] };
    imzaCizgiler.push({ noktalar: imzaCizgi.noktalar });
    const ctx = imzaTuval.getContext('2d');
    kalemHazirla(ctx, imzaRengi());
    noktaCiz(ctx, imzaCizgi.noktalar[0]);
    imzaDugmeleri();
  });
  imzaTuval.addEventListener('pointermove', (ev) => {
    if (!imzaCizgi || ev.pointerId !== imzaCizgi.id) return;
    const bircok = typeof ev.getCoalescedEvents === 'function' ? ev.getCoalescedEvents() : [];
    const ctx = imzaTuval.getContext('2d');
    kalemHazirla(ctx, imzaRengi());
    for (const o of (bircok.length ? bircok : [ev])) {
      const p = tuvalNoktasi(o);
      const s = imzaCizgi.son;
      const yol = Math.hypot(p.x - s.x, p.y - s.y);
      if (yol < 1.5) continue;
      const n = imzaCizgi.noktalar;
      const g = imzaCizgi.kalem && o.pressure > 0 ? ImzaCiz.basinctan(o.pressure)
        : ImzaCiz.kalinlik(yol / Math.max(1, o.timeStamp - s.t), n[n.length - 1].g);
      n.push({ x: p.x, y: p.y, g });
      imzaCizgi.son = { x: p.x, y: p.y, t: o.timeStamp };
      parcaCiz(ctx, n, n.length - 1);
    }
  });
  function cizgiBitir(ev) {
    if (!imzaCizgi || ev.pointerId !== imzaCizgi.id) return;
    const n = imzaCizgi.noktalar;
    if (n.length > 1) {
      const ctx = imzaTuval.getContext('2d');
      kalemHazirla(ctx, imzaRengi());
      kuyrukCiz(ctx, n);
    }
    imzaCizgi = null;
    imzaDugmeleri();
  }
  imzaTuval.addEventListener('pointerup', cizgiBitir);
  imzaTuval.addEventListener('pointercancel', cizgiBitir);

  $('#imza-geri').addEventListener('click', () => { imzaCizgiler.pop(); tuvaliYenile(); });
  $('#imza-temizle').addEventListener('click', () => { imzaCizgiler = []; tuvaliYenile(); });
  document.querySelectorAll('input[name="imza-renk"]').forEach((r) => r.addEventListener('change', tuvaliYenile));
  window.addEventListener('resize', () => { if ($('#imza-pencere').open && imzaSekme === 'ciz') tuvalHazirla(); });

  // Çizim kırpılır, en çok 3 kat (1600 piksele kadar) keskinlikte saydam PNG olur.
  function cizimdenImza() {
    if (!ImzaCiz.cizimVar(imzaCizgiler)) return null;
    const kutu = ImzaCiz.cizgiKutusu(imzaCizgiler, 4);
    const s = Math.min(3, RESIM_EN_BUYUK / Math.max(kutu.w, kutu.h));
    const c = document.createElement('canvas');
    c.width = Math.max(1, Math.ceil(kutu.w * s));
    c.height = Math.max(1, Math.ceil(kutu.h * s));
    const ctx = c.getContext('2d');
    ctx.setTransform(s, 0, 0, s, -kutu.x * s, -kutu.y * s);
    cizgileriCiz(ctx, imzaCizgiler, imzaRengi());
    return { kaynak: c.toDataURL('image/png'), gen: c.width, yuk: c.height, en: ImzaCiz.sayfaEni(kutu.w, imzaAlanEni) };
  }

  // Fotoğraf: kâğıt zemini düzlenip saydam yapılır, mürekkebin çevresine kırpılır.
  async function fotodanImza(f) {
    const okunan = await resmiOku(f);
    const img = await resimYukle(okunan.kaynak);
    const c = document.createElement('canvas');
    c.width = img.naturalWidth;
    c.height = img.naturalHeight;
    const ctx = c.getContext('2d');
    ctx.drawImage(img, 0, 0);
    const v = ctx.getImageData(0, 0, c.width, c.height);
    ImzaCiz.zeminiDuzle(v.data, c.width, c.height);
    ImzaCiz.murekkebiAyir(v.data);
    const k = ImzaCiz.murekkepKutusu(v.data, c.width, c.height);
    if (!k) throw new Error('Fotoğrafta koyu bir iz bulunamadı. Beyaz kâğıda koyu kalemle atılmış imzayı yakından çekin.');
    ctx.putImageData(v, 0, 0);
    const p = ImzaCiz.payEkle(k, Math.round(Math.max(k.w, k.h) * 0.04), c.width, c.height);
    // İmzaya 1000 piksel yeter (sayfada ~6 cm); küçük dosya tarayıcıda da saklanabilir.
    const olcek = Math.min(1, IMZA_FOTO_EN_BUYUK / Math.max(p.w, p.h));
    const kes = document.createElement('canvas');
    kes.width = Math.max(1, Math.round(p.w * olcek));
    kes.height = Math.max(1, Math.round(p.h * olcek));
    kes.getContext('2d').drawImage(c, p.x, p.y, p.w, p.h, 0, 0, kes.width, kes.height);
    return { kaynak: kes.toDataURL('image/png'), gen: kes.width, yuk: kes.height, en: 0.25 };
  }

  function imzaSekmeSec(sekme, odak = false) {
    imzaSekme = sekme;
    document.querySelectorAll('#imza-pencere [role="tab"]').forEach((t) => {
      const secili = t.dataset.sekme === sekme;
      t.setAttribute('aria-selected', secili ? 'true' : 'false');
      t.tabIndex = secili ? 0 : -1;
      if (secili && odak) t.focus();
    });
    $('#imza-ciz').hidden = sekme !== 'ciz';
    $('#imza-foto').hidden = sekme !== 'foto';
    durum($('#imza-hata'), '');
    if (sekme === 'ciz') tuvalHazirla();
    imzaDugmeleri();
  }
  const imzaSekmeleri = document.querySelector('#imza-pencere .sekmeler');
  imzaSekmeleri.addEventListener('click', (ev) => {
    const t = ev.target.closest('[role="tab"]');
    if (t) imzaSekmeSec(t.dataset.sekme);
  });
  imzaSekmeleri.addEventListener('keydown', (ev) => {
    if (ev.key !== 'ArrowLeft' && ev.key !== 'ArrowRight') return;
    ev.preventDefault();
    imzaSekmeSec(imzaSekme === 'ciz' ? 'foto' : 'ciz', true);
  });

  function imzaPenceresi() {
    imzaCizgiler = [];
    imzaCizgi = null;
    imzaAlanEni = 0;
    fotoImza = null;
    $('#imza-hatirla').checked = false;
    $('#imza-foto-kutu').hidden = true;
    $('#imza-foto-resim').removeAttribute('src');
    const k = kayitliImza();
    $('#imza-kayitli').hidden = !k;
    if (k) $('#imza-kayitli-resim').src = k.kaynak;
    $('#imza-pencere').showModal();
    imzaSekmeSec('ciz');              // tuvalin boyu pencere açıldıktan sonra okunur
  }

  function imzaYerlestir(s) {
    const engel = eklemeEngeli(!Array.from(resimler.values()).some((x) => x.kaynak === s.kaynak));
    if (engel) { durum($('#islem-durum'), engel, true); return; }
    resimModuAyarla(true, 'imza');
    bekleyenKaynak = { kaynak: s.kaynak, gen: s.gen, yuk: s.yuk, en: s.en, imza: true };
    if (darEkran()) yanPanel(false);
  }

  $('#imza-ekle').addEventListener('click', () => {
    if (resimModu) {
      const imzaBekliyordu = !!(bekleyenKaynak && bekleyenKaynak.imza);
      resimModuAyarla(false);
      if (imzaBekliyordu) return;            // ikinci tıklama yerleştirmeden vazgeçer
    }
    // Farklı resim sınırı yerleştirirken denetlenir: kayıtlı imza zaten konmuşsa yeni sayılmaz.
    const engel = eklemeEngeli(false);
    if (engel) { durum($('#islem-durum'), engel, true); return; }
    imzaPenceresi();
  });

  $('#imza-foto-sec').addEventListener('click', () => $('#imza-foto-dosya').click());
  $('#imza-foto-dosya').addEventListener('change', async () => {
    const girdi = $('#imza-foto-dosya');
    const f = girdi.files && girdi.files[0];
    girdi.value = '';
    if (!f) return;
    durum($('#imza-hata'), '');
    fotoImza = null;
    $('#imza-foto-kutu').hidden = true;
    imzaDugmeleri();
    try {
      fotoImza = await fotodanImza(f);
    } catch (e) {
      durum($('#imza-hata'), e.message, true);
      return;
    }
    $('#imza-foto-resim').src = fotoImza.kaynak;
    $('#imza-foto-kutu').hidden = false;
    imzaDugmeleri();
  });

  $('#imza-kayitli-kullan').addEventListener('click', () => {
    const k = kayitliImza();
    $('#imza-pencere').close();
    if (k) imzaYerlestir(k);
  });
  $('#imza-kayitli-sil').addEventListener('click', () => {
    imzaUnut();
    $('#imza-kayitli').hidden = true;
  });
  $('#imza-vazgec').addEventListener('click', () => $('#imza-pencere').close());
  $('#imza-form').addEventListener('submit', (ev) => {
    ev.preventDefault();
    const s = imzaSekme === 'ciz' ? cizimdenImza() : fotoImza;
    if (!s) return;
    const hatirla = $('#imza-hatirla').checked;
    $('#imza-pencere').close();
    if (hatirla && !imzaHatirla(s)) {
      durum($('#islem-durum'), 'İmza bu tarayıcıda saklanamadı; bu belgeye yine eklenebilir.', true);
    }
    imzaYerlestir(s);
  });

  // ---------- Vurgu, düz çizgi ve kalem (1.23) ----------
  // Kullanıcı kararları (29.11.2026, docs/isaret.md): vurgu PDF vurgu açıklaması olur, sunucu onu
  // metnin harflerine oturtur; düz çizgi ve kalem izi sayfaya kalıcı çizilir. Saf işlevler
  // isaret.js'de. Kipteyken sayfaya dokunmak çizer (sayfadaki metin, resim tıklanmaz); telefonda
  // sayfa iki parmakla kaydırılır. Kip kendiliğinden kapanmaz: Bitti, Esc ya da düğmeye yeniden basmak.
  const AZAMI_ISARET = 300;              // motor.AZAMI_ISARET
  const AZAMI_NOKTA = 2000;              // motor.AZAMI_NOKTA (bir kalem izi)
  const AZAMI_TOPLAM_NOKTA = 20000;      // motor.AZAMI_TOPLAM_NOKTA
  const KALEM_TOLERANS = 0.3;            // pt; kalem izi bu kadar sapmayla sadeleşir
  const SVG_NS = 'http://www.w3.org/2000/svg';
  const ISARET_ADI = { vurgu: 'Vurgu', cizgi: 'Düz çizgi', kalem: 'Kalem', kapat: 'Kapatma' };
  const IPUCU = {
    vurgu: 'Vurgulanacak metnin üstünden sürükleyin; yazı olmayan yerde dikdörtgen vurgulanır. Var olan vurguya tıklayınca rengini değiştirir ya da kaldırırsınız.',
    cizgi: 'Çizginin başından sonuna sürükleyin; yataya ya da dikeye yakınsa düzelir. Var olan çizgiyi sürükleyerek taşır, tıklayınca ayarlarını açarsınız.',
    kalem: 'Sayfada serbestçe çizin. Var olan çizime tıklayınca rengini, kalınlığını değiştirir ya da kaldırırsınız.',
    kapat: 'Kapatılacak alanı sürükleyin: altındaki yazı ve görüntü PDF\'ten gerçekten silinir. Sonra "Metin ekle" ile üstüne yazabilirsiniz. Var olan kutuya tıklayınca rengini değiştirir ya da kaldırırsınız.',
  };
  // Dar ekranda çubuk yapışkan araç çubuğunun içinde: kısa tutulur, sayfaya yer kalsın.
  const IPUCU_KISA = {
    vurgu: 'Metnin üstünden sürükleyin.',
    cizgi: 'Sürükleyerek çizin; çizgiyi sürükleyip taşıyın.',
    kalem: 'Parmağınızla çizin.',
    kapat: 'Kapatılacak alanı sürükleyin; altı silinir.',
  };
  const isaretAyar = {
    vurguRenk: Isaret.VURGU_RENKLERI[0].deger,
    cizgiRenk: Isaret.CIZGI_RENKLERI[0].deger,
    kalinlik: Isaret.KALINLIKLAR[1].deger,
    arac: 'cizgi',
    kapatRenk: Isaret.KAPAT_RENKLERI[0].deger,      // 'zemin' ya da '#rrggbb'
  };
  let seciliIsaret = null;
  let acikIsaret = null;
  let cizim = null;                      // sürmekte olan çizim ya da taşıma
  const parmaklar = new Map();           // pointerId → {x, y}; ikinci parmak çizmeyi bırakıp kaydırır

  const paletAdi = (deger) => {
    const r = Isaret.VURGU_RENKLERI.concat(Isaret.CIZGI_RENKLERI, Isaret.KAPAT_RENKLERI).find((x) => x.deger === deger);
    return r ? r.etiket.toLocaleLowerCase('tr') : deger;
  };
  const isaretRengiAdi = (m) => (m.tur === 'kapat' && m.zemin ? 'zemin rengi' : paletAdi(m.renk));
  const kutuMu = (tur) => tur === 'vurgu' || tur === 'kapat';     // iki noktalı (bas, son) işaretler

  // Kapatmanın zemin rengi: sayfa görüntüsünden (sunucunun çizdiği), kutunun hemen çevresi.
  const sayfaPikselleri = new Map();     // sayfa no → {veri, en, boy}; belge değişince ciz() boşaltır
  function sayfaGoruntusu(sayfa) {
    let s = sayfaPikselleri.get(sayfa);
    if (!s) {
      const img = document.querySelector(`.sayfa-ic[data-no="${sayfa}"] img`);
      if (!img || !img.naturalWidth) return null;
      const c = Object.assign(document.createElement('canvas'), { width: img.naturalWidth, height: img.naturalHeight });
      const ctx = c.getContext('2d');
      ctx.drawImage(img, 0, 0);
      s = { veri: ctx.getImageData(0, 0, c.width, c.height).data, en: c.width, boy: c.height };
      sayfaPikselleri.set(sayfa, s);
    }
    return s;
  }
  function zeminRengiBul(sayfa, bas, son) {
    const s = sayfaGoruntusu(sayfa);
    if (!s) return '#ffffff';
    return Isaret.zeminRengi(s.veri, s.en, s.boy, [Math.min(bas[0], son[0]) * s.en, Math.min(bas[1], son[1]) * s.boy,
      Math.max(bas[0], son[0]) * s.en, Math.max(bas[1], son[1]) * s.boy]);
  }
  const kapatRengi = (secim, sayfa, bas, son) => (secim === 'zemin' ? zeminRengiBul(sayfa, bas, son) : secim);
  const kalinlikAdi = (d) => {
    const k = Isaret.KALINLIKLAR.find((x) => x.deger === d);
    return k ? k.etiket.toLocaleLowerCase('tr') : `${d} pt`;
  };
  const toplamNokta = () => Array.from(isaretler.values()).reduce((t, m) => t + (m.noktalar ? m.noktalar.length : 0), 0);

  function isaretEngeli(nokta = 0) {
    if (isaretler.size >= AZAMI_ISARET) return `Bir belgeye en çok ${AZAMI_ISARET} çizgi, vurgu ve kapatma konabilir.`;
    if (toplamNokta() + nokta > AZAMI_TOPLAM_NOKTA) return 'Çizimler çok uzun; yenisi için birkaçını kaldırın.';
    return '';
  }

  function isaretListesi() {
    const y = Isaret.yuvarla;
    return Array.from(isaretler.values()).map((m) => (kutuMu(m.tur)
      ? Object.assign({ tur: m.tur, sayfa: m.sayfa, bas: m.bas.map(y), son: m.son.map(y), renk: m.renk }, m.zemin ? { zemin: true } : {})
      : { tur: m.tur, sayfa: m.sayfa, noktalar: m.noktalar.map(([a, b]) => [y(a), y(b)]), renk: m.renk, kalinlik: m.kalinlik }))
      .concat(ocrUretilenler().kapatlar.map((m) => Object.assign({}, m, { bas: m.bas.map(y), son: m.son.map(y) })));
  }

  // Renk ve kalınlık seçenekleri isaret.js'deki listelerden (kip çubuğu ve ayar penceresi aynı yoldan).
  function renkSecenekleri(kap, ad, palet, secili) {
    kap.textContent = '';
    palet.forEach((r) => {
      const l = document.createElement('label');
      l.className = 'renk';
      const g = document.createElement('input');
      g.type = 'radio'; g.name = ad; g.value = r.deger; g.checked = r.deger === secili;
      const o = document.createElement('span');
      o.className = r.deger === 'zemin' ? 'renk-ornek renk-zemin' : 'renk-ornek';
      if (r.deger !== 'zemin') o.style.background = r.deger;
      o.setAttribute('aria-hidden', 'true');
      l.append(g, o, secenekAdi(r.etiket));
      kap.appendChild(l);
    });
  }
  // Dar ekranda yalnız örnek görünür; ad ekran okuyucuya kalır (editor.css .secenek-ad).
  function secenekAdi(metin) {
    const s = document.createElement('span');
    s.className = 'secenek-ad';
    s.textContent = metin;
    return s;
  }
  function kalinlikSecenekleri(kap, ad, secili) {
    kap.textContent = '';
    Isaret.KALINLIKLAR.forEach((k) => {
      const l = document.createElement('label');
      l.className = 'kalinlik';
      const g = document.createElement('input');
      g.type = 'radio'; g.name = ad; g.value = String(k.deger); g.checked = k.deger === secili;
      const o = document.createElement('span');
      o.className = 'kalinlik-ornek'; o.style.setProperty('--k', `${Math.max(1, k.deger)}px`); o.setAttribute('aria-hidden', 'true');
      l.append(g, o, secenekAdi(k.etiket));
      kap.appendChild(l);
    });
  }

  function isaretModuAyarla(tur) {
    if (tur && eklemeModu) eklemeModuAyarla(false);
    if (tur && resimModu) resimModuAyarla(false);
    cizimIptal();
    parmaklar.clear();
    isaretModu = tur;
    $('#sayfalar').classList.toggle('isaret-modu', !!tur);
    [['#vurgu-modu', tur === 'vurgu'], ['#cizim-modu', tur === 'cizgi' || tur === 'kalem'], ['#kapat-modu', tur === 'kapat']]
      .forEach(([sec, basili]) => {
      const d = $(sec);
      d.setAttribute('aria-pressed', basili ? 'true' : 'false');
      d.classList.toggle('birincil', basili);
      d.classList.toggle('ikincil', !basili);
    });
    $('#isaret-cubuk').hidden = !tur;
    if (!tur) return;
    const cizim = tur === 'cizgi' || tur === 'kalem';
    $('#cizim-araci').hidden = !cizim;
    $('#isaret-kalinlik').hidden = !cizim;
    const [palet, secili] = tur === 'vurgu' ? [Isaret.VURGU_RENKLERI, isaretAyar.vurguRenk]
      : tur === 'kapat' ? [Isaret.KAPAT_RENKLERI, isaretAyar.kapatRenk] : [Isaret.CIZGI_RENKLERI, isaretAyar.cizgiRenk];
    renkSecenekleri($('#isaret-renkler'), 'isaret-renk', palet, secili);
    kalinlikSecenekleri($('#isaret-kalinlik'), 'isaret-kalinlik', isaretAyar.kalinlik);
    if (cizim) {
      isaretAyar.arac = tur;
      document.querySelector(`input[name="cizim-araci"][value="${tur}"]`).checked = true;
    }
    $('#isaret-ipucu').textContent = darEkran() ? `${IPUCU_KISA[tur]} Sayfayı iki parmakla kaydırın.`
      : `${IPUCU[tur]} ${dokunmatik ? 'Sayfayı iki parmakla kaydırın.' : 'Bitirince Esc.'}`;
    if (darEkran()) yanPanel(false);
  }

  $('#vurgu-modu').addEventListener('click', () => isaretModuAyarla(isaretModu === 'vurgu' ? null : 'vurgu'));
  $('#kapat-modu').addEventListener('click', () => isaretModuAyarla(isaretModu === 'kapat' ? null : 'kapat'));
  $('#cizim-modu').addEventListener('click', () => {
    isaretModuAyarla(isaretModu === 'cizgi' || isaretModu === 'kalem' ? null : isaretAyar.arac);
  });
  $('#isaret-bitti').addEventListener('click', () => isaretModuAyarla(null));
  $('#cizim-araci').addEventListener('change', (ev) => { if (ev.target.name === 'cizim-araci') isaretModuAyarla(ev.target.value); });
  $('#isaret-renkler').addEventListener('change', (ev) => {
    if (isaretModu === 'vurgu') isaretAyar.vurguRenk = ev.target.value;
    else if (isaretModu === 'kapat') isaretAyar.kapatRenk = ev.target.value;
    else isaretAyar.cizgiRenk = ev.target.value;
  });
  $('#isaret-kalinlik').addEventListener('change', (ev) => { isaretAyar.kalinlik = Number(ev.target.value); });

  function sonIsaretiGeriAl() {
    const son = Array.from(isaretler.keys()).pop();
    if (!son) return;
    isaretler.delete(son);
    if (seciliIsaret === son) seciliIsaret = null;
    degisti();
  }
  $('#isaret-geri').addEventListener('click', sonIsaretiGeriAl);

  document.addEventListener('keydown', (ev) => {
    if (!isaretModu || document.querySelector('dialog[open]')) return;
    if (ev.key === 'Escape') { isaretModuAyarla(null); return; }
    if ((ev.ctrlKey || ev.metaKey) && !ev.shiftKey && ev.key.toLowerCase() === 'z'
        && !(ev.target.closest && ev.target.closest('input, textarea, select'))) {
      ev.preventDefault();
      sonIsaretiGeriAl();
    }
  });

  // ----- Çizim (sayfada) -----
  const sayfaParcalari = (no) => Array.from(parcalar.values()).filter((p) => p.sayfa === no);
  const vurguKutulari = (m) => Isaret.vurguKutulari(m.bas, m.son, sayfaParcalari(m.sayfa)).kutular;

  function sayfaNoktasi(ic, x, y) {
    const r = ic.getBoundingClientRect();
    return [Isaret.kis((x - r.left) / r.width), Isaret.kis((y - r.top) / r.height)];
  }

  // Noktadaki işaret (en son eklenen önce). Çizgide dokunma payı ekranda en az 8 piksel.
  function isaretBul(ic, x, y, turler) {
    const no = Number(ic.dataset.no);
    const r = ic.getBoundingClientRect();
    const n = sayfaNoktasi(ic, x, y);
    const pikselPt = r.width / sayfaOlcusu(no).w;
    for (const id of Array.from(isaretler.keys()).reverse()) {
      const m = isaretler.get(id);
      if (m.sayfa !== no || !turler.includes(m.tur)) continue;
      if (m.tur === 'vurgu') {
        if (vurguKutulari(m).some((k) => n[0] >= k[0] && n[0] <= k[2] && n[1] >= k[1] && n[1] <= k[3])) return id;
      } else if (m.tur === 'kapat') {
        const k = kapatKutusu(m);
        if (n[0] >= k[0] && n[0] <= k[2] && n[1] >= k[1] && n[1] <= k[3]) return id;
      } else if (Isaret.uzaklik(n, m.noktalar, r.width, r.height) <= Math.max(8, (m.kalinlik * pikselPt) / 2 + 6)) {
        return id;
      }
    }
    return null;
  }

  function katman(ic) {
    let svg = ic.querySelector(':scope > svg.isaret-katman');
    if (!svg) {
      svg = document.createElementNS(SVG_NS, 'svg');
      svg.setAttribute('class', 'isaret-katman');
      svg.setAttribute('viewBox', '0 0 1 1');
      svg.setAttribute('preserveAspectRatio', 'none');
      svg.setAttribute('aria-hidden', 'true');
      ic.appendChild(svg);
    }
    return svg;
  }

  // Kalınlık pt; ekranda sayfanın ölçeğiyle (--olcek = piksel / pt) çizilir.
  function cizgiOgesi(svg, m, ek = 0) {
    const pl = document.createElementNS(SVG_NS, 'polyline');
    pl.setAttribute('points', m.noktalar.map(([x, y]) => `${x},${y}`).join(' '));
    pl.setAttribute('fill', 'none');
    pl.setAttribute('stroke', m.renk);
    pl.setAttribute('stroke-linecap', 'round');
    pl.setAttribute('stroke-linejoin', 'round');
    pl.setAttribute('vector-effect', 'non-scaling-stroke');
    pl.style.strokeWidth = `calc(var(--olcek, 1) * ${m.kalinlik}px + ${ek}px)`;
    svg.appendChild(pl);
    return pl;
  }

  function vurguOgeleri(ic, kutular, renk) {
    return kutular.map((k) => {
      const el = document.createElement('div');
      el.className = 'vurgu-ek';
      el.style.left = `${k[0] * 100}%`;
      el.style.top = `${k[1] * 100}%`;
      el.style.width = `${(k[2] - k[0]) * 100}%`;
      el.style.height = `${(k[3] - k[1]) * 100}%`;
      el.style.background = renk;
      ic.appendChild(el);
      return el;
    });
  }

  const kapatKutusu = (m) => [Math.min(m.bas[0], m.son[0]), Math.min(m.bas[1], m.son[1]),
    Math.max(m.bas[0], m.son[0]), Math.max(m.bas[1], m.son[1])];

  // Noktanın içinde kaldığı kapatma kutusu (en son eklenen önce) ya da null; konum {sayfa, x, y} oran.
  function kapatAltinda(konum) {
    for (const m of Array.from(isaretler.values()).reverse()) {
      if (m.tur !== 'kapat' || m.sayfa !== konum.sayfa) continue;
      const k = kapatKutusu(m);
      if (konum.x >= k[0] && konum.x <= k[2] && konum.y >= k[1] && konum.y <= k[3]) return k;
    }
    return null;
  }

  // Kapatma kutusu: opak, sayfanın görüntüsünün ve metin çerçevelerinin üstünde, eklenen metnin altında
  // (PDF'te de kapatma eklemelerden önce yazılır).
  function kapatOgesi(ic, k, renk) {
    const el = document.createElement('div');
    el.className = 'kapat-ek';
    el.style.left = `${k[0] * 100}%`;
    el.style.top = `${k[1] * 100}%`;
    el.style.width = `${(k[2] - k[0]) * 100}%`;
    el.style.height = `${(k[3] - k[1]) * 100}%`;
    el.style.background = renk;
    ic.appendChild(el);
    return el;
  }

  // Kapatmalar en altta, sonra çizgiler, vurgular üstte (PDF'teki sırayla).
  function isaretleriCiz() {
    document.querySelectorAll('.isaret-katman, .vurgu-ek, .kapat-ek').forEach((el) => el.remove());
    const ic = (m) => document.querySelector(`.sayfa-ic[data-no="${m.sayfa}"]`);
    isaretler.forEach((m, id) => {
      if (m.tur !== 'kapat' || !ic(m)) return;
      const el = kapatOgesi(ic(m), kapatKutusu(m), m.renk);
      el.dataset.is = id;
      el.classList.toggle('secili', id === seciliIsaret);
    });
    isaretler.forEach((m, id) => {
      if (kutuMu(m.tur) || !ic(m)) return;
      const svg = katman(ic(m));
      if (id === seciliIsaret) cizgiOgesi(svg, m, 8).classList.add('secim-izi');
      cizgiOgesi(svg, m).dataset.is = id;
    });
    isaretler.forEach((m, id) => {
      if (m.tur !== 'vurgu' || !ic(m)) return;
      vurguOgeleri(ic(m), vurguKutulari(m), m.renk).forEach((el) => {
        el.dataset.is = id;
        el.classList.toggle('secili', id === seciliIsaret);
      });
    });
  }

  function onizlemeyiKaldir() { document.querySelectorAll('.isaret-onizleme').forEach((el) => el.remove()); }

  function onizlemeCiz(c) {
    onizlemeyiKaldir();
    if (c.tur === 'vurgu') {
      const { kutular } = Isaret.vurguKutulari(c.bas, c.son, sayfaParcalari(c.sayfa));
      vurguOgeleri(c.ic, kutular, isaretAyar.vurguRenk).forEach((el) => el.classList.add('isaret-onizleme'));
      return;
    }
    if (c.tur === 'kapat') {
      const k = kapatKutusu(c);
      kapatOgesi(c.ic, k, kapatRengi(isaretAyar.kapatRenk, c.sayfa, c.bas, c.son)).classList.add('isaret-onizleme');
      return;
    }
    const noktalar = c.tur === 'cizgi' ? [c.bas, c.son] : c.noktalar;
    cizgiOgesi(katman(c.ic), { noktalar, renk: isaretAyar.cizgiRenk, kalinlik: isaretAyar.kalinlik })
      .classList.add('isaret-onizleme');
  }

  function cizimIptal() {
    if (!cizim) return;
    if (cizim.tasinan && isaretler.has(cizim.tasinan)) isaretler.get(cizim.tasinan).noktalar = cizim.asil;
    cizim = null;
    onizlemeyiKaldir();
    isaretleriCiz();
  }

  const ortaNokta = () => {
    const d = Array.from(parmaklar.values());
    return { x: d.reduce((t, p) => t + p.x, 0) / d.length, y: d.reduce((t, p) => t + p.y, 0) / d.length };
  };

  $('#sayfalar').addEventListener('pointerdown', (ev) => {
    if (!isaretModu) return;
    parmaklar.set(ev.pointerId, { x: ev.clientX, y: ev.clientY });
    if (parmaklar.size > 1) { cizimIptal(); return; }        // ikinci parmak: kaydırma
    const ic = ev.target.closest('.sayfa-ic');
    if (!ic || ev.button > 0) return;
    ev.preventDefault();
    try { $('#sayfalar').setPointerCapture(ev.pointerId); } catch (_) { /* işaretçi artık yok */ }
    const n = sayfaNoktasi(ic, ev.clientX, ev.clientY);
    const tasinan = isaretModu === 'cizgi' ? isaretBul(ic, ev.clientX, ev.clientY, ['cizgi', 'kalem']) : null;
    cizim = {
      pointerId: ev.pointerId, ic, sayfa: Number(ic.dataset.no), tur: isaretModu, cx: ev.clientX, cy: ev.clientY,
      bas: n, son: n, noktalar: [n], oynadi: false, tasinan, asil: tasinan ? isaretler.get(tasinan).noktalar : null,
    };
  });

  $('#sayfalar').addEventListener('pointermove', (ev) => {
    if (!isaretModu || !parmaklar.has(ev.pointerId)) return;
    if (parmaklar.size > 1) {
      const once = ortaNokta();
      parmaklar.set(ev.pointerId, { x: ev.clientX, y: ev.clientY });
      const sonra = ortaNokta();
      $('#sayfalar').scrollLeft -= sonra.x - once.x;
      window.scrollBy(0, once.y - sonra.y);
      return;
    }
    parmaklar.set(ev.pointerId, { x: ev.clientX, y: ev.clientY });
    const c = cizim;
    if (!c || ev.pointerId !== c.pointerId) return;
    if (!c.oynadi && Math.hypot(ev.clientX - c.cx, ev.clientY - c.cy) < 4) return;
    c.oynadi = true;
    const n = sayfaNoktasi(c.ic, ev.clientX, ev.clientY);
    if (c.tasinan) {
      const m = isaretler.get(c.tasinan);
      m.noktalar = Isaret.kaydir(c.asil, n[0] - c.bas[0], n[1] - c.bas[1]);
      c.ic.querySelectorAll(`polyline[data-is="${c.tasinan}"], polyline.secim-izi`).forEach((pl) => {
        pl.setAttribute('points', m.noktalar.map(([x, y]) => `${x},${y}`).join(' '));
      });
      return;
    }
    if (c.tur === 'kalem') {
      const olaylar = ev.getCoalescedEvents ? ev.getCoalescedEvents() : [];
      const r = c.ic.getBoundingClientRect();
      (olaylar.length ? olaylar : [ev]).forEach((o) => {
        const p = sayfaNoktasi(c.ic, o.clientX, o.clientY);
        const s = c.noktalar[c.noktalar.length - 1];
        if (Math.hypot((p[0] - s[0]) * r.width, (p[1] - s[1]) * r.height) >= 1) c.noktalar.push(p);
      });
    } else if (c.tur === 'cizgi') {
      const { w, h } = sayfaOlcusu(c.sayfa);
      c.son = Isaret.duzelt(c.bas, n, w, h);
    } else {
      c.son = n;
    }
    onizlemeCiz(c);
  });

  function cizimBitir(ev) {
    parmaklar.delete(ev.pointerId);
    const c = cizim;
    if (!c || ev.pointerId !== c.pointerId) return;
    if (ev.type === 'pointercancel') { cizimIptal(); return; }
    cizim = null;
    onizlemeyiKaldir();
    if (!c.oynadi) {
      const id = isaretBul(c.ic, ev.clientX, ev.clientY, kutuMu(c.tur) ? [c.tur] : ['cizgi', 'kalem']);
      if (id) isaretPenceresi(id);
      else if (c.tur === 'vurgu') durum($('#islem-durum'), 'Vurgulamak için metnin üstünden sürükleyin.');
      return;
    }
    if (c.tasinan) { degisti(); return; }
    const { w, h } = sayfaOlcusu(c.sayfa);
    let yeni;
    if (c.tur === 'vurgu') {
      if (!Isaret.vurguKutulari(c.bas, c.son, sayfaParcalari(c.sayfa)).kutular.length) {
        durum($('#islem-durum'), 'Burada vurgulanacak metin yok. Boş bir yeri vurgulamak için daha geniş bir alan sürükleyin.');
        return;
      }
      yeni = { tur: 'vurgu', sayfa: c.sayfa, bas: c.bas, son: c.son, renk: isaretAyar.vurguRenk };
    } else if (c.tur === 'kapat') {
      const k = kapatKutusu(c);
      if (k[2] - k[0] < Isaret.ALAN_EN_AZ[1] || k[3] - k[1] < Isaret.ALAN_EN_AZ[1]) return;      // dokunma ya da çizgi
      yeni = Object.assign({ tur: 'kapat', sayfa: c.sayfa, bas: c.bas, son: c.son,
        renk: kapatRengi(isaretAyar.kapatRenk, c.sayfa, c.bas, c.son) }, isaretAyar.kapatRenk === 'zemin' ? { zemin: true } : {});
    } else {
      let noktalar = c.tur === 'cizgi' ? [c.bas, c.son] : c.noktalar;
      const uzunluk = Math.max(...noktalar.map(([x, y]) => Math.hypot((x - c.bas[0]) * w, (y - c.bas[1]) * h)));
      if (uzunluk < 2) return;                              // 2 pt'den kısa: yanlışlıkla dokunma
      if (c.tur === 'kalem') {
        let tolerans = KALEM_TOLERANS;
        noktalar = Isaret.sadelestir(c.noktalar, tolerans, w, h);
        while (noktalar.length > AZAMI_NOKTA) {
          tolerans *= 2;
          noktalar = Isaret.sadelestir(c.noktalar, tolerans, w, h);
        }
      }
      yeni = { tur: c.tur, sayfa: c.sayfa, noktalar, renk: isaretAyar.cizgiRenk, kalinlik: isaretAyar.kalinlik };
    }
    const engel = isaretEngeli(yeni.noktalar ? yeni.noktalar.length : 0);
    if (engel) { durum($('#islem-durum'), engel, true); return; }
    isaretSayac += 1;
    isaretler.set(`i${isaretSayac}`, yeni);
    degisti();
  }
  $('#sayfalar').addEventListener('pointerup', cizimBitir);
  $('#sayfalar').addEventListener('pointercancel', cizimBitir);
  // Sayfanın dışında kalkan parmak da unutulmalı; yoksa sonraki tek parmak kaydırma sanılır.
  ['pointerup', 'pointercancel'].forEach((t) => window.addEventListener(t, (ev) => parmaklar.delete(ev.pointerId)));

  // ----- Liste ve ayar penceresi -----
  function isaretListesiCiz() {
    const ul = $('#isaret-listesi');
    ul.textContent = '';
    $('#isaret-baslik').hidden = isaretler.size === 0;
    $('#isaret-geri').disabled = isaretler.size === 0;
    isaretler.forEach((m, id) => {
      const li = document.createElement('li');
      const oz = document.createElement('span');
      oz.className = 'ozet';
      oz.dataset.isGit = id;
      const sno = document.createElement('span');
      sno.className = 'sno';
      sno.textContent = `S${m.sayfa}`;
      const t = document.createElement('span');
      t.className = 'yeni-m';
      t.textContent = `＋ ${ISARET_ADI[m.tur]} (${isaretRengiAdi(m)}${m.kalinlik ? `, ${kalinlikAdi(m.kalinlik)}` : ''})`;
      oz.append(sno, t);
      const k = document.createElement('button');
      k.type = 'button';
      k.className = 'dugme bag';
      k.textContent = 'Kaldır';
      k.dataset.isKaldir = id;
      li.append(oz, k);
      ul.appendChild(li);
    });
  }

  $('#isaret-listesi').addEventListener('click', (ev) => {
    const k = ev.target.closest('[data-is-kaldir]');
    if (k) {
      isaretler.delete(k.dataset.isKaldir);
      if (seciliIsaret === k.dataset.isKaldir) seciliIsaret = null;
      degisti();
      return;
    }
    const g = ev.target.closest('[data-is-git]');
    if (!g) return;
    seciliIsaret = g.dataset.isGit;
    isaretleriCiz();
    const el = document.querySelector(`[data-is="${CSS.escape(g.dataset.isGit)}"]`);
    if (el) el.scrollIntoView({ behavior: 'smooth', block: 'center' });
    if (dokunmatik || ev.detail >= 2) { yanPanel(false); isaretPenceresi(g.dataset.isGit); }
  });

  function isaretPenceresi(id) {
    const m = isaretler.get(id);
    if (!m) return;
    acikIsaret = id;
    seciliIsaret = id;
    isaretleriCiz();
    const cizim = m.tur === 'cizgi' || m.tur === 'kalem';
    $('#isaret-pencere-baslik').textContent = ISARET_ADI[m.tur];
    $('#isaret-pencere-bilgi').textContent = {
      vurgu: `Sayfa ${m.sayfa}. PDF'e vurgu olarak eklenir: yazı okunur kalır, PDF okuyucularında vurgu olarak görünür.`,
      kapat: `Sayfa ${m.sayfa}. Kutunun altındaki yazı ve görüntü PDF'ten silinir, geri getirilemez. Üstüne "Metin ekle" ile yazabilirsiniz.`,
    }[m.tur] || `Sayfa ${m.sayfa}. Sayfaya kalıcı çizilir.`;
    const [palet, secili] = m.tur === 'vurgu' ? [Isaret.VURGU_RENKLERI, m.renk]
      : m.tur === 'kapat' ? [Isaret.KAPAT_RENKLERI, m.zemin ? 'zemin' : m.renk] : [Isaret.CIZGI_RENKLERI, m.renk];
    renkSecenekleri($('#isaret-p-renkler'), 'isaret-p-renk', palet, secili);
    $('#isaret-p-kalinlik-alan').hidden = !cizim;
    if (cizim) kalinlikSecenekleri($('#isaret-p-kalinlik'), 'isaret-p-kalinlik', m.kalinlik);
    $('#isaret-pencere').showModal();
  }

  $('#isaret-p-renkler').addEventListener('change', (ev) => {
    const m = isaretler.get(acikIsaret);
    if (!m) return;
    if (m.tur === 'kapat') {
      m.zemin = ev.target.value === 'zemin';
      m.renk = kapatRengi(ev.target.value, m.sayfa, m.bas, m.son);
    } else {
      m.renk = ev.target.value;
    }
    degisti();
  });
  $('#isaret-p-kalinlik').addEventListener('change', (ev) => {
    const m = isaretler.get(acikIsaret);
    if (m) { m.kalinlik = Number(ev.target.value); degisti(); }
  });
  $('#isaret-kaldir').addEventListener('click', () => {
    const id = acikIsaret;
    $('#isaret-pencere').close();
    isaretler.delete(id);
    degisti();
  });
  $('#isaret-form').addEventListener('submit', (ev) => { ev.preventDefault(); $('#isaret-pencere').close(); });
  $('#isaret-pencere').addEventListener('close', () => {
    acikIsaret = null;
    seciliIsaret = null;
    isaretleriCiz();
  });

  // ---------- Yazı tanıma (1.27) ----------
  // Kullanıcı kararları (30.11.2026, docs/yazi-tanima.md): düzenlenebilir yazısı olmayan sayfa açılınca
  // yazı kendiliğinden tanınır (tarayıcıda, tesseract.js; dosyalar bizim sunucudan, public/static/ocr/);
  // PDF'e metin katmanı eklenmez; Kullanım'da "yazı tanındı" sayfa sayısıyla. Tanınan satıra tıklayınca
  // değiştirilir: eskisi zemin rengiyle kapatılır (1.26 kapatma), yenisi aynı yere, aynı enle yazılır.
  // Ölçüm: sunucunun çizdiği 110 dpi sayfa, beyazlatılıp 2 kat büyütülünce Türkçe yazı %0,8 hatayla.
  // 1.28: tanımadan önce tablo çizgileri silinir (yalnız tanınan kopyada); az şey okunduysa öbür yönler
  // denenir. Yan ya da baş aşağı sayfa: "Kâğıt belge tara"dan gelen belgede kendiliğinden dik çevrilir,
  // başka PDF'te sorulur (kullanıcı kararı, 30.11.2026). Çevirme sunucuda (/api/dondur), belge yeniden açılır.
  const OCR_YOLU = new URL('ocr/', document.querySelector('script[src*="yazi.js"]').src).href;
  const OCR_BUYUTME = 2;
  let ocrNesil = 0;                          // yeni belge açılınca süren tanıma bırakılır
  let ocrSayac = 0;
  let tesseractYukleniyor = null;

  function tesseractYukle() {
    if (window.Tesseract) return Promise.resolve();
    if (!tesseractYukleniyor) {
      tesseractYukleniyor = new Promise((coz, red) => {
        const s = document.createElement('script');
        s.src = `${OCR_YOLU}tesseract.min.js`;
        s.onload = coz;
        s.onerror = () => { tesseractYukleniyor = null; red(new Error('Yazı tanıma yüklenemedi.')); };
        document.head.appendChild(s);
      });
    }
    return tesseractYukleniyor;
  }

  function ocrDurum(metin, hata = false) {
    const uy = $('#ocr-durum');
    uy.hidden = !metin;
    uy.className = hata ? 'uyari hata' : 'uyari';
    uy.textContent = metin || '';
  }

  const resmiBekle = (img) => (img.complete && img.naturalWidth ? Promise.resolve()
    : new Promise((coz) => { img.addEventListener('load', coz, { once: true }); img.addEventListener('error', coz, { once: true }); }));

  // Yazı tipinin 1 pt'deki eni (tarayıcının yazı tipiyle; Arial / Times New Roman, PDF'teki Helvetica /
  // Times ile aynı ölçülerde).
  const olcumTuvali = document.createElement('canvas').getContext('2d');
  function birimEn(metin, font) {
    const f = cssFont(font);
    olcumTuvali.font = `${f.egik ? 'italic ' : ''}${f.kalin ? 'bold ' : ''}100px ${f.aile}`;
    return olcumTuvali.measureText(metin).width / 100;
  }
  const OCR_FONT = { tur: 'standart', ad: 'helv', bayrak: 0 };

  // Aynı metin aynı boyda, tam siyah basılsa sayfa görüntüsünde kaç piksel kaplar (Yazi.metinRengi).
  function kaplamaOlc(metin, font, boyPx) {
    const f = cssFont(font);
    const stil = `${f.egik ? 'italic ' : ''}${f.kalin ? 'bold ' : ''}${boyPx}px ${f.aile}`;
    olcumTuvali.font = stil;
    const en = Math.min(4000, Math.ceil(olcumTuvali.measureText(metin).width + boyPx));
    const boy = Math.ceil(boyPx * 2);
    if (!(en > 0 && boy > 0)) return 0;
    const c = Object.assign(document.createElement('canvas'), { width: en, height: boy }).getContext('2d', { willReadFrequently: true });
    c.font = stil;
    c.fillText(metin, boyPx / 2, boyPx * 1.4);
    const v = c.getImageData(0, 0, en, boy).data;
    let t = 0;
    for (let i = 3; i < v.length; i += 4) t += v[i];
    return t / 255;
  }

  // Sunucuda çevirir, dönen PDF'i yeniden açar. donusler: {sayfa no: saat yönünde derece}
  async function sayfalariDondur(donusler, secenek) {
    const n = Object.keys(donusler).length;
    const nesil = ocrNesil;
    const f = dosya;
    ocrDurum(n > 1 ? `${n} sayfa dik çevriliyor…` : 'Sayfa dik çevriliyor…');
    try {
      const fd = new FormData();
      fd.append('pdf', f, f.name);
      fd.append('donusler', JSON.stringify(donusler));
      const blob = await (await istek('/api/dondur', fd)).blob();
      // Çevrilirken başka belge açıldıysa bırakılır; kendiliğinden çevirmede kullanıcı bir değişikliğe
      // başladıysa belge yeniden açılmaz (değişiklik silinirdi), sorulur.
      const basladi = () => !secenek.onayli && (toplamDegisiklik() > 0 || !!document.querySelector('dialog[open]'));
      if (nesil !== ocrNesil) return;
      const acildi = !basladi() && await dosyaAc(new File([blob], f.name, { type: 'application/pdf' }),
        { dondu: n, sayilan: secenek.sayilan, vazgec: () => nesil !== ocrNesil || basladi() });
      if (acildi || nesil !== ocrNesil) return;
      if (basladi()) yanSayfaSor(donusler, secenek);
      else ocrDurum($('#yukle-durum').textContent || 'Sayfa çevrilemedi.', true);
    } catch (e) {
      if (nesil === ocrNesil) ocrDurum(`Sayfa çevrilemedi (${e.message}).`, true);
    }
  }

  // "Sayfa 2, 5 yan duruyor" + düğme. Çevirmek belgeyi yeniden açar: değişiklik varsa sorulur.
  // ek: öbür sayfalar için söylenecekler (okumaIletisi); sayilan: Kullanım'a bildirilmiş tanınan sayfa.
  function yanSayfaSor(donusler, { ek, sayilan }) {
    const nolar = Object.keys(donusler);
    ocrDurum(`Sayfa ${nolar.join(', ')} yan ya da baş aşağı duruyor; yazısı bu yüzden okunmadı. `
      + `Çevrilirse indirilen PDF'te de dik çıkar.${ek ? ` ${ek}` : ''}`);
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'dugme ikincil yon-dugme';
    b.id = 'yan-dondur';
    b.textContent = nolar.length > 1 ? `${nolar.length} sayfayı döndür` : 'Sayfayı döndür';
    b.addEventListener('click', () => {
      if (toplamDegisiklik() && !window.confirm('Belge yeniden açılacak; yaptığınız değişiklikler kaybolacak. Çevrilsin mi?')) return;
      b.disabled = true;
      sayfalariDondur(donusler, { onayli: true, ek, sayilan });
    });
    $('#ocr-durum').appendChild(b);
  }

  // Okunan, çoğu okunamayan, okunamayan ve yazı bulunmayan sayfalar için cümleler (yan duranlar dışında).
  // sonuclar: [{no, satir, durum}]; tek: belge bir taranmış sayfa (numara yazılmaz).
  function okumaIletisi(sonuclar, tek) {
    const ileti = [];
    const satirSayisi = sonuclar.reduce((t, s) => t + s.satir, 0);
    const nolar = (d) => sonuclar.filter((s) => s.durum === d).map((s) => s.no);
    if (satirSayisi) {
      ileti.push(`Taranmış ${sonuclar.filter((s) => s.satir).length} sayfada ${satirSayisi} satır tanındı; değiştirmek için satıra ${dokunmatik ? 'dokunun' : 'tıklayın'} (asıl yazı tipi korunamaz).`);
    }
    const de = (liste, ne) => { if (liste.length) ileti.push(tek ? `${ne[0].toLocaleUpperCase('tr')}${ne.slice(1)}` : `Sayfa ${liste.join(', ')}: ${ne}`); };
    de(nolar('eksik'), 'yazının çoğu okunamadı.');
    de(nolar('okunamadi'), 'yazı okunamadı.');
    de(nolar('bos'), 'yazı bulunamadı.');
    if (sonuclar.some((s) => s.durum === 'eksik' || s.durum === 'okunamadi')) {
      ileti.push('Kâğıttan çektiyseniz daha yakından, net ve gölgesiz yeniden çekin; ya da "Kapat" ve "Metin ekle" ile düzeltin.');
    }
    return ileti.join(' ');
  }

  async function yaziTanimaBaslat(j, secenek) {
    const sayfalar = j.sayfalar.filter((s) => !s.parcalar.some((p) => p.duzenlenebilir)).map((s) => s.no);
    if (!sayfalar.length) return;
    const nesil = ocrNesil;
    const gecerli = () => nesil === ocrNesil;
    ocrDurum(`Taranmış ${sayfalar.length > 1 ? 'sayfalardaki' : 'sayfadaki'} yazı tanınıyor… (ilk seferde dosyaları iner)`);
    let isci = null;
    const yan = {};                           // sayfa no → dik çevirmek için gereken dönüş
    const sonuclar = [];                      // öbür sayfalar: {no, satir, durum}
    try {
      await tesseractYukle();
      isci = await Tesseract.createWorker('tur', 1, {
        workerPath: `${OCR_YOLU}worker.min.js`, corePath: OCR_YOLU, langPath: OCR_YOLU.replace(/\/$/, ''), gzip: true,
      });
      for (let i = 0; i < sayfalar.length; i++) {
        if (!gecerli()) return;
        ocrDurum(sayfalar.length > 1 ? `Taranmış sayfalardaki yazı tanınıyor… ${i + 1} / ${sayfalar.length} sayfa`
          : 'Taranmış sayfadaki yazı tanınıyor…');
        const s = await sayfaTani(isci, sayfalar[i], gecerli);
        if (s.don) yan[sayfalar[i]] = s.don;
        else sonuclar.push({ no: sayfalar[i], satir: s.satir, durum: s.durum });
      }
      if (!gecerli()) return;
      const yanSayisi = Object.keys(yan).length;
      const ek = okumaIletisi(sonuclar, sayfalar.length === 1);
      const taninan = sonuclar.filter((s) => s.satir).length;
      // Taramadan gelen belge kendiliğinden çevrilir; kullanıcı bu arada bir şeye başladıysa ya da belge
      // bir kez çevrildiyse sorulur.
      if (yanSayisi && secenek.tarama && !toplamDegisiklik() && !document.querySelector('dialog[open]')) {
        isci.terminate();                      // yeniden açılan belge kendi tanıyıcısını kurar
        isci = null;
        await sayfalariDondur(yan, { ek, sayilan: 0 });
        return;
      }
      const yeni = taninan - (secenek.sayilan || 0);        // sorulup çevrildiyse öncekiler yeniden sayılmaz
      if (yeni > 0) olayBildir('yazi_tanindi', { sayfa: yeni });
      if (yanSayisi) { yanSayfaSor(yan, { ek, sayilan: taninan }); return; }
      ocrDurum(`${secenek.dondu ? `Yan duran ${secenek.dondu > 1 ? `${secenek.dondu} sayfa` : 'sayfa'} dik çevrildi. ` : ''}${ek}`);
    } catch (e) {
      if (gecerli()) ocrDurum(`Yazı tanınamadı (${e && e.message ? e.message : 'bilinmeyen hata'}). "Kapat" ve "Metin ekle" ile düzeltebilirsiniz.`, true);
    } finally {
      if (isci) isci.terminate();
    }
  }

  // Bir sayfanın görüntüsü: beyazlatılıp (Belge; ışık dengesizliği tanımayı bozuyordu) büyütülür, tanınır,
  // satırlar tıklanabilir olur. → {satir: tıklanabilir satır, don: sayfa yansa dik çevirecek dönüş,
  // durum: tamam | eksik (çoğu okunamadı) | okunamadi | bos (yazı yok)}. Yan sayfanın satırı çizilmez
  // (yanlış yönde okunan anlamsızdır).
  async function sayfaTani(isci, no, gecerli) {
    const ic = document.querySelector(`.sayfa-ic[data-no="${no}"]`);
    const img = ic && ic.querySelector('img');
    const bos = { satir: 0, don: 0, durum: 'okunamadi' };
    if (!img) return bos;
    await resmiBekle(img);
    const en = img.naturalWidth * OCR_BUYUTME;
    const boy = img.naturalHeight * OCR_BUYUTME;
    const c = Object.assign(document.createElement('canvas'), { width: en, height: boy });
    const ctx = c.getContext('2d');
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(img, 0, 0, en, boy);
    const v = ctx.getImageData(0, 0, en, boy);
    Tarama.belge(v.data, en, boy);
    Yazi.cizgileriSil(v.data, en, boy);
    ctx.putImageData(v, 0, 0);
    const { data } = await isci.recognize(c, {}, { blocks: true });
    if (!gecerli()) return bos;
    const ilk = Yazi.okunan(data.blocks);
    const denemeler = [{ don: 0, saglam: ilk.saglam }];
    // Baş aşağı sayfa en ucuzu (aynı ölçü), sonra iki yan. Biri yeterince okununca durulur.
    for (const don of [180, 90, 270]) {
      if (Yazi.yonYeter(denemeler)) break;
      const d = Yazi.dondur(v.data, en, boy, don);
      const t = Object.assign(document.createElement('canvas'), { width: d.en, height: d.boy });
      t.getContext('2d').putImageData(new ImageData(d.v, d.en, d.boy), 0, 0);
      const s = await isci.recognize(t, {}, { blocks: true });
      if (!gecerli()) return bos;
      denemeler.push({ don, saglam: Yazi.okunan(s.data.blocks).saglam });
    }
    const don = Yazi.yonSec(denemeler);
    if (don) return { satir: 0, don, durum: 'yan' };
    const g = sayfaGoruntusu(no);
    const { w: wPt, h: hPt } = sayfaOlcusu(no);
    const satirlar = Yazi.satirlar(data.blocks, en, boy);
    for (const s of satirlar) {
      ocrSayac += 1;
      const id = `o${ocrSayac}`;
      const kutuPx = g ? [s.k[0] * g.en, s.k[1] * g.boy, s.k[2] * g.en, s.k[3] * g.boy] : null;
      const boyut = Yazi.boyutTahmini((s.k[2] - s.k[0]) * wPt, birimEn(s.t, OCR_FONT), (s.k[3] - s.k[1]) * hPt);
      const st = {
        id, sayfa: no, t: s.t, k: s.k, taban: s.taban, boyut,
        renk: g ? Yazi.metinRengi(g.veri, g.en, g.boy, kutuPx, kaplamaOlc(s.t, OCR_FONT, (boyut * g.en) / wPt)) : '#000000',
        zemin: g ? Isaret.zeminRengi(g.veri, g.en, g.boy, kutuPx) : '#ffffff',
      };
      ocrSatirlari.set(id, st);
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'parca ocr';
      b.dataset.ocr = id;
      b.style.left = `${s.k[0] * 100}%`;
      b.style.top = `${s.k[1] * 100}%`;
      b.style.width = `${(s.k[2] - s.k[0]) * 100}%`;
      b.style.height = `${(s.k[3] - s.k[1]) * 100}%`;
      b.title = `${s.t}\n(taranmış yazı: tıklayınca değiştirilir)`;
      ic.appendChild(b);
    }
    listeGuncelle();
    const sonuc = !ilk.toplam ? 'bos' : !satirlar.length ? 'okunamadi' : Yazi.coguOkunamadi(ilk) ? 'eksik' : 'tamam';
    return { satir: satirlar.length, don: 0, durum: sonuc };
  }

  function ocrPenceresi(id) {
    const st = ocrSatirlari.get(id);
    if (!st) return;
    const d = ocrDegisiklik.get(id);
    acikEkleme = null;
    yeniKonum = null;
    acikOcr = id;
    fontSecenekleriniDoldur(fontAnahtari(d ? d.font : OCR_FONT));
    $('#ekle-metin').value = d ? d.yeni : st.t;
    $('#ekle-boyut').value = String(d ? d.boyut : st.boyut);
    $('#ekle-renk').value = d ? d.renk : st.renk;
    $('#ekle-baslik').textContent = 'Taranmış satırı değiştir';
    $('#ekle-sil').hidden = !d;
    $('#ekle-sil').textContent = 'Değişikliği kaldır';
    $('#ekle-bilgi').textContent = `Sayfa ${st.sayfa}. Tanınan: “${st.t}”. Eski satır zemin rengiyle kapatılır, yazdığınız `
      + 'aynı yere yazılır; asıl yazı tipi korunamaz. Tanınan metni denetleyin; boş bırakırsanız satır silinir.';
    durum($('#ekle-hata'), '');
    $('#ekle-pencere').showModal();
    $('#ekle-metin').focus();
  }

  function ocrKaydet(metin, boyut) {
    const st = ocrSatirlari.get(acikOcr);
    if (!st) { $('#ekle-pencere').close(); return; }
    if (!(boyut >= 4 && boyut <= 200)) { durum($('#ekle-hata'), 'Boyut 4 ile 200 pt arasında olmalı.', true); return; }
    const yeni = metin.replace(/\s+/g, ' ').trim();
    if (yeni === st.t) {
      ocrDegisiklik.delete(acikOcr);                   // değişmedi
    } else {
      if (!ocrDegisiklik.has(acikOcr)
          && (eklemeler.size + ocrDegisiklik.size >= 200 || isaretler.size + ocrDegisiklik.size >= AZAMI_ISARET)) {
        durum($('#ekle-hata'), 'Bir belgede bu kadar çok değişiklik yapılamaz; birkaçını kaldırın.', true);
        return;
      }
      ocrDegisiklik.set(acikOcr, { yeni, boyut, renk: $('#ekle-renk').value.toLowerCase(), font: seciliFont() });
    }
    $('#ekle-pencere').close();
    degisti();
  }

  // Sunucuya giden hâli: her değişiklik bir kapatma (zemin rengi) + boş değilse aynı yere eklenen metin.
  function ocrUretilenler() {
    const ekler = [];
    const kapatlar = [];
    ocrDegisiklik.forEach((d, id) => {
      const st = ocrSatirlari.get(id);
      if (!st) return;
      const { w, h } = sayfaOlcusu(st.sayfa);
      const k = Yazi.kapatmaKutusu(st.k, w / h);
      kapatlar.push({ tur: 'kapat', sayfa: st.sayfa, bas: [k[0], k[1]], son: [k[2], k[3]], renk: st.zemin });
      if (d.yeni) ekler.push({ sayfa: st.sayfa, x: st.k[0], y: st.taban, metin: d.yeni, boyut: d.boyut, renk: d.renk, font: d.font });
    });
    return { ekler, kapatlar };
  }

  // Ekranda önizleme: eski satır zemin rengiyle örtülür, yeni yazı tarayıcının yazı tipiyle (yaklaşık).
  function ocrCiz() {
    document.querySelectorAll('.ocr-ortu, .ocr-yazi').forEach((el) => el.remove());
    document.querySelectorAll('.parca.ocr').forEach((b) => b.classList.toggle('degisti', ocrDegisiklik.has(b.dataset.ocr)));
    ocrDegisiklik.forEach((d, id) => {
      const st = ocrSatirlari.get(id);
      const ic = st && document.querySelector(`.sayfa-ic[data-no="${st.sayfa}"]`);
      if (!ic) return;
      const { w, h } = sayfaOlcusu(st.sayfa);
      const k = Yazi.kapatmaKutusu(st.k, w / h);
      const ortu = document.createElement('div');
      ortu.className = 'ocr-ortu';
      Object.assign(ortu.style, { left: `${k[0] * 100}%`, top: `${k[1] * 100}%`, width: `${(k[2] - k[0]) * 100}%`,
        height: `${(k[3] - k[1]) * 100}%`, background: st.zemin });
      ic.appendChild(ortu);
      if (!d.yeni) return;
      const f = cssFont(d.font);
      const y = document.createElement('div');
      y.className = 'ocr-yazi';
      y.textContent = d.yeni;
      Object.assign(y.style, { left: `${st.k[0] * 100}%`, top: `${st.taban * 100}%`, fontSize: `calc(var(--olcek, 1) * ${d.boyut}px)`,
        fontFamily: f.aile, fontWeight: f.kalin ? '700' : '400', fontStyle: f.egik ? 'italic' : 'normal', color: d.renk });
      ic.appendChild(y);
    });
  }

  $('#degisiklikler').addEventListener('click', (ev) => {
    const k = ev.target.closest('[data-ocr-kaldir]');
    if (k) { ocrDegisiklik.delete(k.dataset.ocrKaldir); degisti(); return; }
    const g = ev.target.closest('[data-ocr-git]');
    if (!g) return;
    const b = document.querySelector(`.parca.ocr[data-ocr="${CSS.escape(g.dataset.ocrGit)}"]`);
    if (b) {
      b.scrollIntoView({ behavior: 'smooth', block: 'center' });
      b.classList.remove('parla'); void b.offsetWidth; b.classList.add('parla');
    }
    if (dokunmatik || ev.detail >= 2) { yanPanel(false); ocrPenceresi(g.dataset.ocrGit); }
  });

  // Çevirme sürerken de sorulur: sunucu işi bitirirse hak sayılır ama dosya inmez.
  window.addEventListener('beforeunload', (e) => {
    if (cevriliyor || (toplamDegisiklik() && !indirildi)) { e.preventDefault(); e.returnValue = ''; }
  });
})();
