"""Kamerayla tarama (1.25): kullanıcı kararları ve sözleşme (docs/tarama.md)."""
import io
import re

import numpy as np
import pymupdf as fitz
import pytest

from pdf_duzenle import motor, tarama
from tests.conftest import KOK

KOSELER = [[0.22, 0.12], [0.81, 0.18], [0.76, 0.9], [0.18, 0.84]]


def _foto(zemin=(60, 85, 120), koseler=KOSELER, en=1200, boy=900):
    """Masada eğik duran, satır satır yazılı beyaz kâğıt (JPEG)."""
    import cv2
    img = np.zeros((boy, en, 3), np.uint8)
    img[:] = zemin
    kagit = np.full((1100, 780, 3), 235, np.uint8)
    for y in range(120, 1000, 45):
        cv2.line(kagit, (80, y), (700, y), (40, 40, 40), 6)
    M = cv2.getPerspectiveTransform(np.float32([[0, 0], [780, 0], [780, 1100], [0, 1100]]),
                                    np.float32([[x * en, y * boy] for x, y in koseler]))
    maske = cv2.warpPerspective(np.full((1100, 780), 255, np.uint8), M, (en, boy)) > 0
    img[maske] = cv2.warpPerspective(kagit, M, (en, boy))[maske]
    return cv2.imencode('.jpg', img, [cv2.IMWRITE_JPEG_QUALITY, 85])[1].tobytes()


def _resim(en, boy, renk=(200, 30, 30), tur='.jpg'):
    import cv2
    img = np.full((boy, en, 3), renk[::-1], np.uint8)
    return cv2.imencode(tur, img)[1].tobytes()


# ---------------------------------------------------------------- köşe bulma

@pytest.mark.parametrize('zemin', [(60, 85, 120), (128, 128, 128)])
def test_kagidin_koseleri_bulunur(zemin):
    k = tarama.koseleri_bul(_foto(zemin))
    assert k is not None
    hata = max(np.hypot((a - x) * 1200, (b - y) * 900) for (a, b), (x, y) in zip(k, KOSELER)) / 1500
    assert hata < 0.015, (k, hata)          # sol üst, sağ üst, sağ alt, sol alt sırasıyla


def test_kagit_yoksa_none_bozuksa_hata():
    import cv2
    duz = cv2.imencode('.jpg', np.full((600, 800, 3), 120, np.uint8))[1].tobytes()
    assert tarama.koseleri_bul(duz) is None
    for bozuk in (b'GIF89a...', b'\xff\xd8\xff bozuk'):
        with pytest.raises(motor.PdfHatasi) as e:
            tarama.koseleri_bul(bozuk)
        assert e.value.kod == 'resim'
    with pytest.raises(motor.PdfHatasi, match='çok büyük'):
        tarama.koseleri_bul(b'\xff\xd8\xff' + b'0' * tarama.KOSE_AZAMI_BAYT)


def test_kenar_adayi_once_kagitlik_ancak_esigi_asinca():
    """Sentetik ölçüm (docs/tarama.md): desenli zeminde kâğıtlık en az 0,14 önde, açık masada yanlış
    kâğıtlık adayı en çok 0,09 önde. Eşik 0,12 ikisini ayırır."""
    assert tarama.KAGITLIK_FARKI == 0.12
    sec = tarama._sec
    assert sec((1.21, 'kenar'), (1.30, 'kagit')) == 'kenar'      # açık masa: 0,09 önde
    assert sec((1.38, 'kenar'), (1.52, 'kagit')) == 'kagit'      # desenli: 0,14 önde
    assert sec((None, None), (1.0, 'kagit')) == 'kagit'
    assert sec((1.0, 'kenar'), (None, None)) == 'kenar'
    assert sec((None, None), (None, None)) is None


# ---------------------------------------------------------------- PDF

def test_her_sayfa_a4e_orani_korunarak_ortalanir():
    """Kullanıcı kararı (29.11.2026): A4'e sığdır; yatay görüntü yatay A4."""
    dik, yatay, fis = _resim(1000, 1414), _resim(1600, 900), _resim(400, 1600, tur='.png')
    pdf, sayfa = tarama.pdf_olustur([dik, yatay, fis])
    doc = fitz.open(stream=pdf)
    assert sayfa == 3 and doc.page_count == 3
    olcu = [tuple(round(v) for v in p.rect[2:]) for p in doc]
    assert olcu == [(595, 842), (842, 595), (595, 842)]
    for p in doc:
        k = p.get_image_rects(p.get_images()[0][0])[0]
        assert abs((k.x0 + k.x1) / 2 - p.rect.width / 2) < 0.5 and abs((k.y0 + k.y1) / 2 - p.rect.height / 2) < 0.5
        assert abs(k.x0) < 1 or abs(k.y0) < 1                               # bir yönde kenara değer
    k = doc[2].get_image_rects(doc[2].get_images()[0][0])[0]
    assert abs(k.width / k.height - 400 / 1600) < 0.01                      # fiş: oran korunur, yanlar boş


def test_ayni_sayfalar_ayni_baytlar_ve_sinirlar():
    a, b = _resim(300, 400), _resim(300, 400, renk=(10, 10, 200))
    assert tarama.pdf_olustur([a, b])[0] == tarama.pdf_olustur([a, b])[0]
    assert tarama.pdf_olustur([a, b])[0] != tarama.pdf_olustur([b, a])[0]
    for sayfalar, kod, parca in (
            ([], 'liste', 'gelmedi'),
            ([a] * (motor.AZAMI_SAYFA + 1), 'sayfa_siniri', f'en fazla {motor.AZAMI_SAYFA} sayfa'),
            ([a, b'%PDF-1.7'], 'resim', '2. sayfanın görüntüsü JPEG ya da PNG değil'),
            ([a, b'\xff\xd8\xff bozuk'], 'resim', '2. sayfanın görüntüsü okunamadı'),
            ([b'\xff\xd8\xff' + b'0' * motor.AZAMI_RESIM_BAYT], 'resim', 'çok büyük')):
        with pytest.raises(motor.PdfHatasi) as e:
            tarama.pdf_olustur(sayfalar)
        assert e.value.kod == kod and parca in str(e.value), str(e.value)


# ---------------------------------------------------------------- uçlar

from tests.test_uygulama import _giris, _xhr  # noqa: E402
from tests.test_uygulama import app, istemci   # noqa: E402,F401


def test_kose_ucu(istemci):
    _giris(istemci)
    r = istemci.post('/api/tarama/kose', headers=_xhr(istemci), data={'resim': (io.BytesIO(_foto()), 'k.jpg')})
    assert r.status_code == 200 and len(r.get_json()['koseler']) == 4
    r = istemci.post('/api/tarama/kose', headers=_xhr(istemci), data={'resim': (io.BytesIO(b'GIF89a'), 'k.gif')})
    assert r.status_code == 400
    assert istemci.post('/api/tarama/kose', headers=_xhr(istemci), data={}).status_code == 400


def test_tarama_ucu_pdf_dondurur(istemci):
    _giris(istemci)
    r = istemci.post('/api/tarama', headers=_xhr(istemci), data={
        'amac': 'ac', 'sayfa': [(io.BytesIO(_resim(300, 400)), 's1.jpg'), (io.BytesIO(_resim(500, 300)), 's2.jpg')]})
    assert r.status_code == 200, r.get_data(as_text=True)[:300]
    assert r.mimetype == 'application/pdf' and fitz.open(stream=r.data).page_count == 2
    assert re.search(r'filename="?tarama-\d{4}-\d{2}-\d{2}\.pdf', r.headers['Content-Disposition'])
    for amac, sayfalar in (('baska', [_resim(300, 400)]), ('ac', []), ('ac', [b'bozuk'])):
        r = istemci.post('/api/tarama', headers=_xhr(istemci), data={
            'amac': amac, 'sayfa': [(io.BytesIO(s), 's.jpg') for s in sayfalar]})
        assert r.status_code == 400, amac


def test_editor_tarama_girisi(istemci):
    _giris(istemci)
    sayfa = istemci.get('/').get_data(as_text=True)
    assert re.search(r'<input type="file" id="tara-kamera" accept="image/\*" capture="environment"', sayfa)
    assert re.search(r'<input type="file" id="tara-dosya" accept="image/\*" multiple', sayfa)
    for parca in ('id="tara-ac"', 'Kâğıt belge tara', 'id="tarama"', 'id="kose-pencere"', 'id="tarama-ac"', 'id="tarama-indir"'):
        assert parca in sayfa, parca
    assert sayfa.index('imza.js') < sayfa.index('tarama.js') < sayfa.index('editor.js')   # tarama.js zemin düzlemeyi imza.js'ten alır


# ---------------------------------------------------------------- belge hakkı ve kullanım (PostgreSQL)

from tests.test_birlestirme import kotali, _sayilan  # noqa: E402,F401


def test_taranan_belge_birlestirmedeki_gibi_sayilir(kotali):
    """Kullanıcı kararı (29.11.2026): indirmek 1 belge, düzenleyicide açmak saymaz; aynı sayfalar aynı belge."""
    import kullanicilar as vt
    from tests.test_kota import _xhr as kxhr
    sayfalar = lambda: [(io.BytesIO(_resim(300, 400)), 's1.jpg'), (io.BytesIO(_resim(500, 300)), 's2.jpg')]  # noqa: E731
    r = kotali.post('/api/tarama', headers=kxhr(kotali), data={'amac': 'ac', 'sayfa': sayfalar()})
    assert r.status_code == 200 and 'X-Kota' not in r.headers and _sayilan() == 0
    r = kotali.post('/api/tarama', headers=kxhr(kotali), data={'amac': 'indir', 'sayfa': sayfalar()})
    assert r.status_code == 200 and r.headers['X-Kota'] == '1/3'
    r = kotali.post('/api/tarama', headers=kxhr(kotali), data={'amac': 'indir', 'sayfa': sayfalar()})
    assert r.headers['X-Kota'] == '1/3'
    son = vt.sorgu("SELECT tur, basarili, sayfa FROM kullanim_olayi ORDER BY id DESC LIMIT 1")[0]
    assert (son['tur'], son['basarili'], son['sayfa']) == ('tarandi', True, 2)


def test_editor_sayfa_orani_kullanicinin_koselerinden():
    """1.29: oran içeri alınmamış köşelerden, fotoğrafın ölçüsüyle hesaplanır ve çıktı ölçüsüne verilir.
    Davranış tarayıcıda denendi; burada bağlantının kopmadığı aranır (hesap tests/js/tarama.test.cjs)."""
    js = (KOK / 'public' / 'static' / 'editor.js').read_text()
    uret = js[js.index('async function ciktiUret('):]
    uret = uret[:uret.index('\n  }\n')]
    assert 'Tarama.ciktiBoyutu(k, TARAMA_CIKTI, Tarama.kagitOrani(kose, t.en, t.boy))' in uret
    assert 'Tarama.icerAl(kose)' in uret and js.count('Tarama.ciktiBoyutu(') == 1
