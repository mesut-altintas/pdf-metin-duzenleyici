"""Sayfa döndürme (1.28): yan ya da baş aşağı taranmış sayfa dik çevrilir (docs/yazi-tanima.md)."""
import io
import json

import numpy as np
import pymupdf as fitz
import pytest

from pdf_duzenle import motor, tarama
from tests.test_uygulama import _giris, _xhr       # noqa: F401
from tests.test_uygulama import app, istemci       # noqa: F401


def _goruntu():
    """Yönü belli sayfa: sol üstte kırmızı, sağ üstte mavi kare."""
    img = np.full((1414, 1000, 3), 255, np.uint8)
    img[60:260, 60:260] = (0, 0, 220)
    img[60:260, 740:940] = (220, 0, 0)
    return img


def _pdf(ceyrek=0, n=1):
    """ceyrek: görüntü saat yönünde kaç çeyrek dönük çekilmiş."""
    import cv2
    img = np.rot90(_goruntu(), -ceyrek)
    png = cv2.imencode('.png', img)[1].tobytes()
    return tarama.pdf_olustur([png] * n)[0]


def _ekran(veri, no=1):
    pix = fitz.open(stream=veri)[no - 1].get_pixmap(dpi=36)
    return np.frombuffer(pix.samples, np.uint8).reshape(pix.h, pix.w, pix.n).astype(int)


def _dik_mi(veri, no=1):
    a = _ekran(veri, no)
    h, w = a.shape[:2]
    sol, sag = a[int(h * .11), int(w * .16)], a[int(h * .11), int(w * .84)]
    return h > w and sol[0] > 180 and sol[2] < 60 and sag[2] > 180 and sag[0] < 60


@pytest.mark.parametrize('ceyrek, donus', [(1, 270), (2, 180), (3, 90)])
def test_yan_ve_bas_asagi_sayfa_ekranda_dik_olur(ceyrek, donus):
    veri = _pdf(ceyrek)
    assert not _dik_mi(veri)
    assert _dik_mi(motor.dondur(veri, {1: donus}))


def test_dondurulen_sayfaya_ustune_yazilir_ve_kapatilir():
    """Düzenleyici çevrilen sayfayı yeniden açar: kapatma ve metin ekrandaki yere gelmeli."""
    veri = motor.dondur(_pdf(1), {1: 270})
    ekleme = {'sayfa': 1, 'x': 0.3, 'y': 0.5, 'metin': 'Yeni satir', 'boyut': 20, 'renk': '#000000',
              'font': {'tur': 'standart', 'ad': 'helv', 'bayrak': 0}}
    kapat = {'tur': 'kapat', 'sayfa': 1, 'bas': [0.04, 0.03], 'son': [0.28, 0.2], 'renk': '#ffffff'}     # kırmızı kare
    sonuc, _ = motor.uygula(veri, [], eklemeler=[ekleme], isaretler=[kapat])
    a = _ekran(sonuc)
    h, w = a.shape[:2]
    assert a[int(h * .11), int(w * .16)].min() > 240                    # kırmızı kapandı
    assert a[int(h * .11), int(w * .84)][2] > 180                       # mavi duruyor
    p = motor.analiz(sonuc)['sayfalar'][0]['parcalar']
    assert [x['t'] for x in p] == ['Yeni satir'] and 'dikey' not in p[0]
    assert abs(p[0]['k'][0] - 0.3) < 0.01 and p[0]['k'][1] < 0.5 < p[0]['k'][3] + 0.01


def test_yalniz_istenen_sayfa_doner_var_olan_donus_ustune_eklenir_icerik_ayni():
    doc = fitz.open(stream=_pdf(n=3))
    doc[2].set_rotation(90)
    veri = doc.tobytes()
    sonuc = motor.dondur(veri, {'2': 90, '3': 270})
    yeni = fitz.open(stream=sonuc)
    assert [p.rotation for p in yeni] == [0, 90, 0]
    for a, b in zip(fitz.open(stream=veri), yeni):
        assert a.read_contents() == b.read_contents()
    assert motor.dondur(veri, {'2': 90, '3': 270}) == sonuc              # aynı bayt: belge hakkında bir kez


@pytest.mark.parametrize('bozuk', [None, {}, [], {'0': 90}, {'2': 90}, {'1': 45}, {'1': 0}, {'1': 360}, {'1': '90'},
                                   {'1': 90.0}, {'1': True}, {'x': 90}, {'-1': 90}, {'1': [90]}, {'1': None}])
def test_bozuk_liste_reddedilir(bozuk):
    with pytest.raises(motor.PdfHatasi) as e:
        motor.dondur(_pdf(), bozuk)
    assert e.value.kod == 'liste'


def _kilitli(izin):
    return fitz.open(stream=_pdf(1)).tobytes(encryption=fitz.PDF_ENCRYPT_AES_256, owner_pw='s', user_pw='', permissions=izin)


def test_izin_vermeyen_pdf_reddedilir_kilit_korunur():
    with pytest.raises(motor.PdfHatasi) as e:
        motor.dondur(_kilitli(fitz.PDF_PERM_PRINT | fitz.PDF_PERM_COPY), {1: 270})
    assert e.value.kod == 'izin'
    for izin in (fitz.PDF_PERM_MODIFY, fitz.PDF_PERM_ASSEMBLE):          # ikisinden biri yeter
        sonuc = motor.dondur(_kilitli(izin), {1: 270})
        assert _dik_mi(sonuc)
        doc = fitz.open(stream=sonuc)
        assert doc.permissions & izin and not doc.permissions & fitz.PDF_PERM_COPY      # kısıtı aynen duruyor


# ---------------------------------------------------------------- uç, kullanım

def _gonder(ist, veri, donusler, baslik):
    return ist.post('/api/dondur', headers=baslik, data={
        'pdf': (io.BytesIO(veri), 'Teslim Tutanağı.pdf'), 'donusler': donusler if isinstance(donusler, str) else json.dumps(donusler)})


def test_uc(istemci):
    assert _gonder(istemci, _pdf(1), {'1': 270}, {}).status_code in (302, 400, 401, 403)          # girişsiz
    _giris(istemci)
    r = _gonder(istemci, _pdf(1), {'1': 270}, _xhr(istemci))
    assert r.status_code == 200 and r.mimetype == 'application/pdf' and _dik_mi(r.data)
    for bozuk in ('{"1": 45}', '[]', '7', 'null', '{bozuk', ''):
        r = _gonder(istemci, _pdf(1), bozuk, _xhr(istemci))
        assert r.status_code == 400 and 'sayfa' in r.get_json()['hata'], bozuk
    r = istemci.post('/api/dondur', headers=_xhr(istemci), data={'donusler': '{"1": 90}'})
    assert r.status_code == 400


from tests.test_birlestirme import kotali, _sayilan  # noqa: E402,F401


def test_dondurme_belge_hakkindan_sayilmaz_kullanimda_gorunur(kotali):
    import kullanicilar as vt
    from tests.test_kota import _xhr as kxhr
    r = _gonder(kotali, _pdf(1, n=2), {'1': 270, '2': 270}, kxhr(kotali))
    assert r.status_code == 200 and 'X-Kota' not in r.headers and _sayilan() == 0
    assert _gonder(kotali, _pdf(1), {'5': 90}, kxhr(kotali)).status_code == 400
    son = vt.sorgu("SELECT tur, sayfa, basarili, hata FROM kullanim_olayi ORDER BY id DESC LIMIT 2")
    assert [(s['tur'], s['sayfa'], s['basarili'], s['hata']) for s in son] == [
        ('donduruldu', 1, False, 'liste'), ('donduruldu', 2, True, None)]
    # Çevrilen belge düzenlenip indirilince bir belge; aynı sayfa yeniden taranıp çevrilince de aynı belge.
    for _ in range(2):
        veri = _gonder(kotali, _pdf(1), {'1': 270}, kxhr(kotali)).data
        ek = [{'sayfa': 1, 'x': 0.3, 'y': 0.5, 'metin': 'A', 'boyut': 12, 'renk': '#000000', 'font': {'tur': 'standart', 'ad': 'helv', 'bayrak': 0}}]
        r = kotali.post('/api/uret', headers=kxhr(kotali), data={'pdf': (io.BytesIO(veri), 'a.pdf'), 'duzeltmeler': '[]', 'eklemeler': json.dumps(ek)})
        assert r.status_code == 200 and r.headers['X-Kota'] == '1/3', r.get_data(as_text=True)[:200]


def test_kullanim_sayfasinda_adi_yazar():
    import kullanim
    assert kullanim.TURLER['donduruldu'] == 'Sayfa döndürdü' and 'donduruldu' not in kullanim.ISTEMCI_TURLERI
