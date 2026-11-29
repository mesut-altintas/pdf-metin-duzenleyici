"""Vurgu, düz çizgi ve kalem (1.23): kullanıcı kararları ve motorun sözleşmesi (docs/isaret.md)."""
import io
import json
import math
import random
import re
import shutil
import subprocess
import zipfile

import pymupdf as fitz
import pytest

from pdf_duzenle import motor
from tests.conftest import KOK

SATIRLAR = ('Merhaba dunya vurgulanacak metin', 'Ikinci satir burada duruyor', 'Ucuncu satir da var')


def _belge(rot=0, metin_don=0):
    """Üç satır. metin_don: yazı içerikte döndürülür; sayfa aynı açıyla döndürülünce ekranda yatay."""
    doc = fitz.open()
    p = doc.new_page(width=595, height=842)
    for i, t in enumerate(SATIRLAR):
        nokta = (72, 100 + 20 * i) if not metin_don else (100 + 20 * i, 700)
        p.insert_text(nokta, t, fontsize=14, fontname='helv', rotate=metin_don)
    if rot:
        p.set_rotation(rot)
    return doc.tobytes()


def _parca(veri, metin):
    return next(p for p in motor.analiz(veri)['sayfalar'][0]['parcalar'] if p['t'] == metin)


def _ortada(k, oran_x):
    return [k[0] + oran_x * (k[2] - k[0]), (k[1] + k[3]) / 2]


def _vurgu(bas, son, renk='#ffe94d'):
    return {'tur': 'vurgu', 'sayfa': 1, 'bas': bas, 'son': son, 'renk': renk}


def _dortgenler(annot):
    v = annot.vertices
    return [fitz.Quad(v[i:i + 4]) for i in range(0, len(v), 4)]


# ---------------------------------------------------------------- vurgu

def test_vurgu_okur_gibi_satirlara_oturur_ve_pdf_vurgusu_olur():
    """Kullanıcı kararı: PDF vurgusu. Yazı siyah kalır (Multiply), yazdırılır, metin değişmez."""
    veri = _belge()
    bas = _ortada(_parca(veri, SATIRLAR[0])['k'], 0.45)
    son = _ortada(_parca(veri, SATIRLAR[2])['k'], 0.3)
    sonuc, uyarilar = motor.uygula(veri, [], isaretler=[_vurgu(bas, son)])
    assert uyarilar == []
    page = fitz.open(stream=sonuc)[0]
    annots = list(page.annots())
    assert len(annots) == 1
    a = annots[0]
    assert a.type[1] == 'Highlight' and a.blendmode == 'Multiply'
    assert a.flags & fitz.PDF_ANNOT_IS_PRINT
    assert [round(c * 255) for c in a.colors['stroke']] == [0xff, 0xe9, 0x4d]
    metinler = [page.get_textbox(q.rect).strip() for q in _dortgenler(a)]
    assert metinler[0].endswith('vurgulanacak metin') and not metinler[0].startswith('Merhaba')
    assert metinler[1] == SATIRLAR[1]
    assert SATIRLAR[2].startswith(metinler[2]) and metinler[2] != SATIRLAR[2]
    # Sayfa içeriği ve metin aynı; vurgunun altındaki harf siyah kalır.
    assert page.get_text() == fitz.open(stream=veri)[0].get_text()
    pix = page.get_pixmap(dpi=144)
    r = _dortgenler(a)[1].rect
    koyular = [pix.pixel(x, y) for x in range(int(r.x0 * 2), int(r.x1 * 2)) for y in range(int(r.y0 * 2), int(r.y1 * 2))]
    assert min(sum(p) for p in koyular) < 60          # siyah yazı (Multiply); düz örtüde koyu zeytine döner


def test_metin_yoksa_suruklenen_alan_vurgulanir_kucukse_uyari():
    veri = _belge()
    sonuc, uyarilar = motor.uygula(veri, [], isaretler=[_vurgu([0.2, 0.5], [0.6, 0.6])])
    page = fitz.open(stream=sonuc)[0]
    r = _dortgenler(next(page.annots()))[0].rect
    assert abs(r.x0 - 0.2 * 595) < 0.5 and abs(r.y1 - 0.6 * 842) < 0.5 and uyarilar == []
    sonuc, uyarilar = motor.uygula(veri, [], isaretler=[_vurgu([0.2, 0.5], [0.205, 0.6])])
    assert list(fitz.open(stream=sonuc)[0].annots()) == []
    assert uyarilar == ['Sayfa 1: bir vurgu yerleştirilemedi; vurgulanacak metin ya da alan bulunamadı.']


def test_donmus_sayfada_vurgu_yazi_yonunde():
    """Döndürülmüş sayfada (yazı ekranda yatay) dörtgenin köşe sırası ekrandaki yönden: yoksa vurgu
    satırın üstüne ve altına taşan bir oval olarak çiziliyordu (ölçüldü 29.11.2026)."""
    veri = _belge(rot=90, metin_don=90)
    k = _parca(veri, SATIRLAR[0])['k']
    sonuc, _ = motor.uygula(veri, [], isaretler=[_vurgu(_ortada(k, 0.5), _ortada(k, 1.0))])
    page = fitz.open(stream=sonuc)[0]
    pix = page.get_pixmap(dpi=72)
    w, h = page.rect.width, page.rect.height
    x = int((k[0] + 0.8 * (k[2] - k[0])) * w)
    ust, alt = int(k[1] * h), int(k[3] * h)
    satirda = [pix.pixel(x, y) for y in range(ust + 1, alt - 1)]
    assert any(p[2] < 120 and p[0] > 200 for p in satirda)            # sarı (mavi kanal düşük)
    assert pix.pixel(x, ust - 6) == (255, 255, 255)                     # satırın üstüne taşmaz
    assert pix.pixel(x, alt + 6) == (255, 255, 255)


def test_var_olan_aciklamalar_ve_duzeltme_ile_birlikte():
    def ciz(doc, page):
        for i, t in enumerate(SATIRLAR):
            page.insert_text((72, 100 + 20 * i), t, fontsize=14, fontname='helv')
        page.add_text_annot((400, 400), 'eski not')
    doc = fitz.open()
    ciz(doc, doc.new_page(width=595, height=842))
    veri = doc.tobytes()
    p = _parca(veri, SATIRLAR[1])
    duzeltme = [{'id': p['id'], 'eski': p['t'], 'yeni': 'Ikinci satir degisti', 'hiza': 'sol', 'font': 'otomatik',
                 'sigdir': False}]
    k = _parca(veri, SATIRLAR[0])['k']
    sonuc, _ = motor.uygula(veri, duzeltme, isaretler=[_vurgu(_ortada(k, 0), _ortada(k, 1))])
    turler = sorted(a.type[1] for a in fitz.open(stream=sonuc)[0].annots())
    assert turler == ['Highlight', 'Text']
    from tests.test_motor import _metin
    assert 'Ikinci satir degisti' in _metin(sonuc)


def test_vurgu_izni_yoksa_hata():
    doc = fitz.open(stream=_belge())
    izin = fitz.PDF_PERM_PRINT | fitz.PDF_PERM_MODIFY | fitz.PDF_PERM_COPY
    veri = doc.tobytes(encryption=fitz.PDF_ENCRYPT_AES_256, owner_pw='sahip', permissions=izin)
    with pytest.raises(motor.PdfHatasi) as e:
        motor.uygula(veri, [], isaretler=[_vurgu([0.2, 0.5], [0.6, 0.6])])
    assert e.value.kod == 'izin'
    # Çizgi açıklama değil, içerik: değiştirme izni yeter.
    motor.uygula(veri, [], isaretler=[{'tur': 'cizgi', 'sayfa': 1, 'noktalar': [[0.1, 0.5], [0.9, 0.5]],
                                       'renk': '#000000', 'kalinlik': 2}])


def test_analiz_ekranda_dikey_yaziyi_isaretler():
    yatay = motor.analiz(_belge(rot=90, metin_don=90))['sayfalar'][0]['parcalar']
    dikey = motor.analiz(_belge(rot=90))['sayfalar'][0]['parcalar']
    assert not any(p.get('dikey') for p in yatay)
    assert all(p.get('dikey') for p in dikey)
    # Ekranda dikey yazıya oturmaz: sürüklenen alan vurgulanır.
    k = dikey[0]['k']
    sonuc, _ = motor.uygula(_belge(rot=90), [], isaretler=[_vurgu([k[0] - 0.01, k[1]], [k[2] + 0.01, k[3]])])
    assert len(_dortgenler(next(fitz.open(stream=sonuc)[0].annots()))) == 1


def test_satir_kurali_tarayicidakiyle_ayni():
    """Kural iki dilde yazılı (isaret.js önizleme, motor PDF): aynı rastgele vakalarda aynı sonuç."""
    node = shutil.which('node')
    if not node:
        pytest.skip('node kurulu değil')
    rnd = random.Random(23)
    vakalar = []
    for _ in range(400):
        satirlar = []
        for i in range(rnd.randint(0, 9)):
            y0 = rnd.choice([0.1, 0.13, 0.16, 0.3]) if rnd.random() < 0.5 else rnd.random() * 0.9
            x0 = rnd.random() * 0.8
            satirlar.append({'i': i, 'k': [x0, y0, x0 + 0.01 + rnd.random() * 0.3, y0 + rnd.choice([0.012, 0.02, 0.03])]})
        bas = [rnd.random(), rnd.random() * 0.5]
        son = [rnd.random(), bas[1] if rnd.random() < 0.3 else rnd.random() * 0.5]
        vakalar.append({'bas': bas, 'son': son, 'satirlar': satirlar})
    betik = (f"const I=require({json.dumps(str(KOK / 'public/static/isaret.js'))});"
             "const v=JSON.parse(require('fs').readFileSync(0,'utf8'));"
             "const u=(x)=>x===Infinity?'inf':x===-Infinity?'-inf':x;"
             "console.log(JSON.stringify(v.map((c)=>I.vurguAraliklari(c.bas,c.son,c.satirlar)"
             ".map(({satir,a,b})=>[satir.i,u(a),u(b)]))))")
    r = subprocess.run([node, '-e', betik], input=json.dumps(vakalar), capture_output=True, text=True, timeout=60)
    assert r.returncode == 0, r.stderr
    tarayici = json.loads(r.stdout)
    u = lambda x: 'inf' if x == math.inf else '-inf' if x == -math.inf else x   # noqa: E731
    sunucu = [[[s['i'], u(a), u(b)] for s, a, b in motor._vurgu_araliklari(c['bas'], c['son'], c['satirlar'])]
              for c in vakalar]
    assert sum(1 for x in sunucu if x) > 100           # vakaların çoğu satır seçiyor
    assert sunucu == tarayici


# ---------------------------------------------------------------- düz çizgi ve kalem

def test_cizgi_ve_kalem_sayfaya_kalici_cizilir():
    """Kullanıcı kararı: çizgi ve kalem izi sayfanın parçası (açıklama değil)."""
    veri = _belge()
    sonuc, uyarilar = motor.uygula(veri, [], isaretler=[
        {'tur': 'cizgi', 'sayfa': 1, 'noktalar': [[0.1, 0.5], [0.9, 0.5]], 'renk': '#d32f2f', 'kalinlik': 2},
        {'tur': 'kalem', 'sayfa': 1, 'noktalar': [[0.2, 0.6], [0.3, 0.65], [0.4, 0.6]], 'renk': '#1f49c4', 'kalinlik': 4},
    ])
    page = fitz.open(stream=sonuc)[0]
    assert list(page.annots()) == [] and uyarilar == []
    cizimler = [(tuple(round(c * 255) for c in d['color']), d['width'], len(d['items'])) for d in page.get_drawings()]
    assert ((0xd3, 0x2f, 0x2f), 2.0, 1) in cizimler
    assert ((0x1f, 0x49, 0xc4), 4.0, 2) in cizimler
    assert page.get_text() == fitz.open(stream=veri)[0].get_text()


def test_donmus_sayfada_cizgi_ekrandaki_yerinde():
    veri = _belge(rot=90)
    sonuc, _ = motor.uygula(veri, [], isaretler=[
        {'tur': 'cizgi', 'sayfa': 1, 'noktalar': [[0.1, 0.25], [0.9, 0.25]], 'renk': '#d32f2f', 'kalinlik': 3}])
    page = fitz.open(stream=sonuc)[0]
    pix = page.get_pixmap(dpi=72)
    w, h = page.rect.width, page.rect.height
    assert w > h                                                       # yatay ekran
    assert pix.pixel(int(0.5 * w), int(0.25 * h)) == (211, 47, 47)
    assert pix.pixel(int(0.5 * w), int(0.25 * h) + 8) == (255, 255, 255)


def test_vurgu_worde_renkli_zemin_olarak_gecer_cizgi_gecmez():
    """Arayüzdeki "Çizgiler Word dosyasına aktarılmaz" notunun dayanağı (ölçüldü 29.11.2026). pdf2docx
    saf sarı sözcük vurgusunu Word vurgusuna, öbür renkleri ve tam satırı aynı renkte gölgelendirmeye
    çeviriyor; ikisi de Word'de renkli zemin."""
    from pdf_duzenle import cevir
    veri = _belge()
    k = _parca(veri, SATIRLAR[0])['k']
    sonuc, _ = motor.uygula(veri, [], isaretler=[
        _vurgu(_ortada(k, 0), _ortada(k, 1)),
        {'tur': 'cizgi', 'sayfa': 1, 'noktalar': [[0.1, 0.5], [0.9, 0.5]], 'renk': '#d32f2f', 'kalinlik': 2}])
    docx, _ = cevir.word(sonuc)
    xml = zipfile.ZipFile(io.BytesIO(docx)).read('word/document.xml').decode()
    assert re.search(r'<w:shd [^>]*w:fill="ffe[0-9a-f]4[0-9a-f]"', xml)        # #ffe94d ± yuvarlama
    for cizim in ('<w:drawing', '<v:line', '<v:shape', '<wp:anchor', 'D32F2F', 'd32f2f'):
        assert cizim not in xml


# ---------------------------------------------------------------- doğrulama

IYI_CIZGI = {'tur': 'cizgi', 'sayfa': 1, 'noktalar': [[0.1, 0.5], [0.9, 0.5]], 'renk': '#000000', 'kalinlik': 2}


@pytest.mark.parametrize('bozuk', [
    'liste değil',
    [dict(IYI_CIZGI, tur='ok')],
    [dict(IYI_CIZGI, sayfa=0)],
    [dict(IYI_CIZGI, sayfa=True)],
    [dict(IYI_CIZGI, renk='kirmizi')],
    [dict(IYI_CIZGI, noktalar=[[0.1, 0.5], [0.9, 0.5], [0.5, 0.5]])],   # düz çizgi iki nokta
    [dict(IYI_CIZGI, tur='kalem', noktalar=[[0.1, 0.5]])],
    [dict(IYI_CIZGI, noktalar=[[0.1, 0.5], [1.1, 0.5]])],
    [dict(IYI_CIZGI, noktalar=[[0.1, 0.5], [0.9, float('nan')]])],
    [dict(IYI_CIZGI, kalinlik=0.4)],
    [dict(IYI_CIZGI, kalinlik=12.5)],
    [dict(IYI_CIZGI, kalinlik='2')],
    [{'tur': 'vurgu', 'sayfa': 1, 'bas': [0.1, 0.1], 'son': [0.2], 'renk': '#000000'}],
])
def test_bozuk_isaret_reddedilir(bozuk):
    with pytest.raises(motor.PdfHatasi) as e:
        motor._dogrula_isaret(bozuk)
    assert e.value.kod == 'liste'


def test_isaret_sinirlari():
    assert len(motor._dogrula_isaret([IYI_CIZGI] * motor.AZAMI_ISARET)) == motor.AZAMI_ISARET
    with pytest.raises(motor.PdfHatasi, match='en fazla 300 çizgi, vurgu ve kapatma'):
        motor._dogrula_isaret([IYI_CIZGI] * (motor.AZAMI_ISARET + 1))
    uzun = dict(IYI_CIZGI, tur='kalem', noktalar=[[i / 3000, 0.5] for i in range(motor.AZAMI_NOKTA + 1)])
    with pytest.raises(motor.PdfHatasi, match='kalem izi çok uzun'):
        motor._dogrula_isaret([uzun])
    tam = dict(uzun, noktalar=uzun['noktalar'][:motor.AZAMI_NOKTA])
    assert motor._dogrula_isaret([tam] * 10)
    with pytest.raises(motor.PdfHatasi, match='çok fazla nokta'):
        motor._dogrula_isaret([tam] * 10 + [IYI_CIZGI])
    with pytest.raises(motor.PdfHatasi) as e:
        motor.uygula(_belge(), [], isaretler=[dict(IYI_CIZGI, sayfa=2)])
    assert e.value.kod == 'eslesmedi'
