"""PDF birleştirme (1.24): kullanıcı kararları ve sözleşme (docs/birlestirme.md)."""
import io
import re

import pymupdf as fitz
import pytest
from werkzeug.security import generate_password_hash

from pdf_duzenle import motor


def _pdf(ad, sayfa=1, toc=None, boyut=(595, 842), dondur=0):
    doc = fitz.open()
    for i in range(sayfa):
        p = doc.new_page(width=boyut[0], height=boyut[1])
        p.insert_text((72, 100), f'{ad} sayfa {i + 1}', fontsize=14)
        if dondur:
            p.set_rotation(dondur)
    if toc:
        doc.set_toc(toc)
    return doc.tobytes()


def _ilk_satirlar(veri):
    return [p.get_text().strip().splitlines()[0] for p in fitz.open(stream=veri)]


# ---------------------------------------------------------------- motor

def test_verilen_sirayla_birlesir_sayfa_ozellikleri_ve_yer_imleri_kalir():
    a = _pdf('A', 2, toc=[[1, 'A giriş', 1], [2, 'A ayrıntı', 2]])
    b = _pdf('B', 1, boyut=(612, 792), dondur=90)
    c = _pdf('C', 2, toc=[[1, 'C', 1], [1, 'C son', 2]])
    sonuc, sayfa, uyarilar = motor.birlestir([('a.pdf', a), ('b.pdf', b), ('c.pdf', c)])
    assert (sayfa, uyarilar) == (5, [])
    assert _ilk_satirlar(sonuc) == ['A sayfa 1', 'A sayfa 2', 'B sayfa 1', 'C sayfa 1', 'C sayfa 2']
    doc = fitz.open(stream=sonuc)
    assert [p.rotation for p in doc] == [0, 0, 90, 0, 0]
    assert tuple(doc[2].mediabox[2:]) == (612, 792)
    # insert_pdf yer imlerini taşımıyor (ölçüldü): her dosyanınki kendi sayfasına kaydırılarak eklenir.
    assert doc.get_toc() == [[1, 'A giriş', 1], [2, 'A ayrıntı', 2], [1, 'C', 4], [1, 'C son', 5]]
    # Sıra değişince sonuç da değişir.
    ters, _, _ = motor.birlestir([('c.pdf', c), ('a.pdf', a)])
    assert _ilk_satirlar(ters)[:2] == ['C sayfa 1', 'C sayfa 2']


def test_ayni_dosyalar_ayni_sirayla_ayni_baytlar():
    """Belge hakkı birleşen belgenin parmak iziyle sayılır: aynı dosyaları aynı sırayla yeniden
    birleştirmek aynı belge olmalı (no_new_id olmadan her kayıtta yeni /ID — ölçüldü)."""
    a, b = _pdf('A'), _pdf('B')
    assert motor.birlestir([('a', a), ('b', b)])[0] == motor.birlestir([('a', a), ('b', b)])[0]
    assert motor.birlestir([('a', a), ('b', b)])[0] != motor.birlestir([('b', b), ('a', a)])[0]


def test_form_alani_not_ve_baglanti_tasinir():
    def belge(ad):
        doc = fitz.open()
        for i in range(2):
            doc.new_page().insert_text((72, 100), f'{ad} {i}')
        w = fitz.Widget()
        w.field_name, w.field_type, w.rect, w.field_value = 'ad', fitz.PDF_WIDGET_TYPE_TEXT, fitz.Rect(72, 150, 300, 170), ad
        doc[0].add_widget(w)
        doc[0].add_text_annot((400, 400), f'{ad} notu')
        doc[0].insert_link({'kind': fitz.LINK_GOTO, 'from': fitz.Rect(72, 200, 200, 220), 'page': 1, 'to': fitz.Point(0, 0)})
        return doc.tobytes()
    sonuc, _, _ = motor.birlestir([('a', belge('A')), ('b', belge('B'))])
    doc = fitz.open(stream=sonuc)
    assert sorted(w.field_value for p in doc for w in p.widgets()) == ['A', 'B']     # aynı adlı alan ayrı kalır
    assert [(p.number, a.type[1]) for p in doc for a in p.annots()] == [(0, 'Text'), (2, 'Text')]
    assert [(p.number, l['page']) for p in doc for l in p.get_links()] == [(0, 1), (2, 3)]   # yeni sayfa numarası


def test_birlesen_belge_duzenlenebilir(ornek):
    sonuc, _, _ = motor.birlestir([('f', ornek('chrome-fatura.pdf')), ('t', ornek('reportlab-teklif.pdf'))])
    p = next(p for p in motor.analiz(sonuc)['sayfalar'][1]['parcalar'] if p['duzenlenebilir'] and len(p['t']) > 4)
    duzeltilmis, _ = motor.uygula(sonuc, [{'id': p['id'], 'eski': p['t'], 'yeni': p['t'] + ' X', 'hiza': 'sol',
                                           'font': 'otomatik', 'sigdir': False}])
    from tests.test_motor import _metin
    assert p['t'] + ' X' in _metin(duzeltilmis, 1)


def _sifreli(veri, izin, kullanici_pw=''):
    return fitz.open(stream=veri).tobytes(encryption=fitz.PDF_ENCRYPT_AES_256, owner_pw='sahip',
                                          user_pw=kullanici_pw, permissions=izin)


@pytest.mark.parametrize('dosyalar, kod, parca', [
    ([('a.pdf', _pdf('A'))], 'liste', 'en az iki PDF'),
    ([(f'{i}.pdf', _pdf(str(i))) for i in range(motor.AZAMI_BIRLESTIRME + 1)], 'liste', 'en fazla 20 PDF'),
    ([('a.pdf', _pdf('A', 21)), ('b.pdf', _pdf('B', 20))], 'sayfa_siniri', 'Birleşen belge 41 sayfa'),
    ([('a.pdf', _pdf('A')), ('rapor.pdf', b'%PDF bozuk')], 'pdf', '2. dosya (rapor.pdf): Dosya PDF olarak açılamadı'),
    ([('a.pdf', _pdf('A')), ('gizli.pdf', _sifreli(_pdf('G'), -1, 'parola'))], 'sifreli', '2. dosya (gizli.pdf): PDF şifreli'),
    # Sahibi sayfa ekleme / çıkarmayı da değiştirmeyi de yasaklamış: birleşince kilit düşerdi (ölçüldü).
    ([('kilitli.pdf', _sifreli(_pdf('K'), fitz.PDF_PERM_PRINT | fitz.PDF_PERM_COPY)), ('a.pdf', _pdf('A'))],
     'izin', '1. dosya (kilitli.pdf): bu PDF\'in sahibi birleştirilmesine izin vermiyor'),
])
def test_birlestirilemeyen(dosyalar, kod, parca):
    with pytest.raises(motor.PdfHatasi) as e:
        motor.birlestir(dosyalar)
    assert e.value.kod == kod and parca in str(e.value), str(e.value)


def test_sayfa_ekleme_izni_degistirme_izni_olmadan_da_yeter():
    yalniz_birlestirme = _sifreli(_pdf('K'), fitz.PDF_PERM_PRINT | fitz.PDF_PERM_ASSEMBLE)
    sonuc, sayfa, _ = motor.birlestir([('k', yalniz_birlestirme), ('a', _pdf('A'))])
    assert sayfa == 2 and not fitz.open(stream=sonuc).is_encrypted


# ---------------------------------------------------------------- uç

from tests.test_uygulama import _giris, _xhr  # noqa: E402  (aynı giriş yardımcıları)
from tests.test_uygulama import app, istemci   # noqa: E402,F401  (fikstürler)


def _gonder(ist, amac, *dosyalar):
    return ist.post('/api/birlestir', headers=_xhr(ist), data={
        'amac': amac, 'pdf': [(io.BytesIO(v), ad) for ad, v in dosyalar]})


def test_uc_birlestirir_ad_ve_sira(istemci):
    _giris(istemci)
    r = _gonder(istemci, 'ac', ('Teklif 2026.pdf', _pdf('A', 2)), ('ek.pdf', _pdf('B')))
    assert r.status_code == 200, r.get_data(as_text=True)[:300]
    assert r.mimetype == 'application/pdf'
    assert 'filename="Teklif 2026-birlesik.pdf"' in r.headers['Content-Disposition']   # ilk dosyanın adından
    assert _ilk_satirlar(r.data) == ['A sayfa 1', 'A sayfa 2', 'B sayfa 1']
    assert 'X-Kota' not in r.headers                     # test kullanıcısı kotasız
    for amac, dosyalar, kod in (('baska', [('a', _pdf('A')), ('b', _pdf('B'))], 400),
                                ('ac', [('a', _pdf('A'))], 400),
                                ('ac', [('a', _pdf('A')), ('b', b'')], 400)):
        assert _gonder(istemci, amac, *dosyalar).status_code == kod, amac


def test_editor_birden_cok_pdf_secer(istemci):
    _giris(istemci)
    sayfa = istemci.get('/').get_data(as_text=True)
    assert re.search(r'<input type="file" id="dosya"[^>]*\bmultiple\b', sayfa)
    for parca in ('id="birlestir"', 'id="birlestir-ac"', 'id="birlestir-indir"', 'Birden çok PDF seçerseniz birleştirilir'):
        assert parca in sayfa, parca


# ---------------------------------------------------------------- belge hakkı ve kullanım (PostgreSQL)

@pytest.fixture
def kotali(vt_db, monkeypatch):
    import app as uygulama
    import giris
    import kullanicilar as vt
    giris._denemeler.clear()
    monkeypatch.delenv('KOTA_KAPALI', raising=False)
    uygulama.app.config.update(TESTING=True, WTF_CSRF_ENABLED=True)
    vt.ekle('ayse', '', generate_password_hash('ayse-sifre-123'), False, False, 'deneme')
    ist = uygulama.app.test_client()
    from tests.test_kota import _csrf
    assert ist.post('/giris', data={'kullanici': 'ayse', 'sifre': 'ayse-sifre-123',
                                    'csrf_token': _csrf(ist)}).status_code == 302
    return ist


def _sayilan():
    import kullanicilar as vt
    return vt.sorgu('SELECT coalesce(sum(belge), 0) AS n FROM kota_sayaci')[0]['n']


def test_birlesen_belge_tek_belge_sayilir(kotali):
    """Kullanıcı kararı (29.11.2026): birleştirip indirmek 1 belge; düzenleyicide açmak saymaz,
    açıp düzenleyip indirmek o belgeyi bir kez sayar; aynı dosyalar aynı sırayla aynı belge."""
    from tests.test_kota import _xhr as kxhr
    a, b = ('a.pdf', _pdf('A')), ('b.pdf', _pdf('B'))
    r = kotali.post('/api/birlestir', headers=kxhr(kotali), data={'amac': 'ac', 'pdf': [(io.BytesIO(v), n) for n, v in (a, b)]})
    assert r.status_code == 200 and 'X-Kota' not in r.headers and _sayilan() == 0
    birlesik = r.data
    # Açılan belge düzenlenip üretilince bir kez sayılır …
    r = kotali.post('/api/uret', headers=kxhr(kotali), data={
        'pdf': (io.BytesIO(birlesik), 'a-birlesik.pdf'), 'duzeltmeler': '[]',
        'isaretler': '[{"tur": "cizgi", "sayfa": 1, "noktalar": [[0.1, 0.5], [0.9, 0.5]], "renk": "#000000", "kalinlik": 1}]'})
    assert r.status_code == 200 and r.headers['X-Kota'] == '1/3'
    # … aynı dosyaları aynı sırayla birleştirip indirmek aynı belgedir.
    r = kotali.post('/api/birlestir', headers=kxhr(kotali), data={'amac': 'indir', 'pdf': [(io.BytesIO(v), n) for n, v in (a, b)]})
    assert r.status_code == 200 and r.headers['X-Kota'] == '1/3' and r.data == birlesik
    # Sıra değişince başka belge.
    r = kotali.post('/api/birlestir', headers=kxhr(kotali), data={'amac': 'indir', 'pdf': [(io.BytesIO(v), n) for n, v in (b, a)]})
    assert r.status_code == 200 and r.headers['X-Kota'] == '2/3'
    c = ('c.pdf', _pdf('C'))
    assert kotali.post('/api/birlestir', headers=kxhr(kotali), data={
        'amac': 'indir', 'pdf': [(io.BytesIO(v), n) for n, v in (a, c)]}).headers['X-Kota'] == '3/3'
    # Dolu kotada yeni birleşen belge indirilmez; düzenleyicide açmak yine olur (sayılmaz).
    r = kotali.post('/api/birlestir', headers=kxhr(kotali), data={'amac': 'indir', 'pdf': [(io.BytesIO(v), n) for n, v in (c, a)]})
    assert r.status_code == 403 and r.get_json()['kod'] == 'kota' and r.mimetype != 'application/pdf'
    assert kotali.post('/api/birlestir', headers=kxhr(kotali), data={
        'amac': 'ac', 'pdf': [(io.BytesIO(v), n) for n, v in (c, a)]}).status_code == 200
    assert _sayilan() == 3


def test_birlestirme_kullanimda_ayri_gorunur(kotali):
    """Kullanıcı kararı (29.11.2026): "Birleştirilen" kutusu, olayda dosya ve sayfa sayısı."""
    import kullanicilar as vt
    from tests.test_kota import _xhr as kxhr
    r = kotali.post('/api/birlestir', headers=kxhr(kotali), data={
        'amac': 'ac', 'pdf': [(io.BytesIO(_pdf(n, 2)), f'{n}.pdf') for n in 'ABC']})
    assert r.status_code == 200
    son = vt.sorgu("SELECT tur, basarili, dosya, sayfa FROM kullanim_olayi ORDER BY id DESC LIMIT 1")[0]
    assert (son['tur'], son['basarili'], son['dosya'], son['sayfa']) == ('birlestirildi', True, 3, 6)
    kotali.post('/api/birlestir', headers=kxhr(kotali), data={
        'amac': 'ac', 'pdf': [(io.BytesIO(_pdf('A')), 'a.pdf'), (io.BytesIO(b'%PDF bozuk'), 'b.pdf')]})
    son = vt.sorgu("SELECT tur, basarili, hata, dosya FROM kullanim_olayi ORDER BY id DESC LIMIT 1")[0]
    assert (son['tur'], son['basarili'], son['hata'], son['dosya']) == ('birlestirildi', False, 'pdf', 2)


def test_sinir_ayni_anda_dolarsa_dosya_gonderilmez(kotali, monkeypatch):
    """Ortak `_kota_say` (1.24'te `/api/uret` ile birleştirmeye ayrıldı): kota.say None dönerse
    (sınır bu istekle aynı anda doldu, kota.py) iki uç da dosyayı göndermez, 403 döner."""
    import kota
    from tests.test_kota import _xhr as kxhr
    monkeypatch.setattr(kota, 'say', lambda kd, izi: None)
    r = kotali.post('/api/birlestir', headers=kxhr(kotali), data={
        'amac': 'indir', 'pdf': [(io.BytesIO(_pdf('A')), 'a.pdf'), (io.BytesIO(_pdf('B')), 'b.pdf')]})
    assert r.status_code == 403 and r.get_json()['kod'] == 'kota' and r.get_json()['kota']['kullanilan'] == 3
    r = kotali.post('/api/uret', headers=kxhr(kotali), data={
        'pdf': (io.BytesIO(_pdf('A')), 'a.pdf'), 'duzeltmeler': '[]',
        'isaretler': '[{"tur": "cizgi", "sayfa": 1, "noktalar": [[0.1, 0.5], [0.9, 0.5]], "renk": "#000000", "kalinlik": 1}]'})
    assert r.status_code == 403 and r.get_json()['kod'] == 'kota'
