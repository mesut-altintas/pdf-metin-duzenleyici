"""Kapatma (1.26): kapatılan alanın altı gerçekten silinir (docs/kapatma.md)."""
import io
import re

import numpy as np
import pymupdf as fitz
import pytest

from pdf_duzenle import motor, tarama


def _taranmis():
    """Bir sayfalık taranmış PDF: satır satır koyu yazılı beyaz görüntü."""
    import cv2
    img = np.full((1414, 1000, 3), 255, np.uint8)
    for i in range(8):
        cv2.putText(img, f'Satir {i + 1}: teslim alinan urun', (60, 200 + i * 80), cv2.FONT_HERSHEY_SIMPLEX, 1.1, (30, 30, 30), 2)
    return tarama.pdf_olustur([cv2.imencode('.png', img)[1].tobytes()])[0]


def _kapat(bas, son, renk='#ffffff'):
    return {'tur': 'kapat', 'sayfa': 1, 'bas': bas, 'son': son, 'renk': renk}


def _resim_pikselleri(veri, kutu_pt):
    """Sayfadaki (tek) resmin, sayfada pt cinsinden verilen kutunun altındaki pikselleri."""
    doc = fitz.open(stream=veri)
    page = doc[0]
    xref = page.get_images()[0][0]
    pix = fitz.Pixmap(doc, xref)
    a = np.frombuffer(pix.samples, np.uint8).reshape(pix.h, pix.w, pix.n)[:, :, :3]
    r = page.get_image_rects(xref)[0]
    sx, sy = pix.w / r.width, pix.h / r.height
    x0, y0, x1, y1 = kutu_pt
    return a[int((y0 - r.y0) * sy):int((y1 - r.y0) * sy), int((x0 - r.x0) * sx):int((x1 - r.x0) * sx)]


def test_taranmis_sayfada_kutunun_alti_gercekten_silinir_ustune_yazilir():
    """Kullanıcı kararı (29.11.2026): yalnız üstünü örtmek değil, silmek. Ölçüm: örtünce altındaki
    resim yazıyı aynen taşıyordu."""
    veri = _taranmis()
    page = fitz.open(stream=veri)[0]
    W, H = page.rect.width, page.rect.height
    kutu = (0.04 * W, 0.12 * H, 0.75 * W, 0.16 * H)                     # ilk satır
    assert (_resim_pikselleri(veri, kutu) < 100).sum() > 1000               # önce yazı var
    ekleme = {'sayfa': 1, 'x': 0.06, 'y': 0.15, 'metin': 'Satir 1: duzeltildi', 'boyut': 14, 'renk': '#000000',
              'font': {'tur': 'standart', 'ad': 'helv', 'bayrak': 0}}
    sonuc, uyarilar = motor.uygula(veri, [], eklemeler=[ekleme],
                                   isaretler=[_kapat([0.04, 0.12], [0.75, 0.16], '#ffeecc')])
    assert uyarilar == []
    assert (_resim_pikselleri(sonuc, kutu) < 100).sum() == 0                # resmin altı silindi
    assert (_resim_pikselleri(sonuc, (0.04 * W, 0.3 * H, 0.75 * W, 0.34 * H)) < 100).sum() > 1000   # öbür satırlar yerinde
    p = fitz.open(stream=sonuc)[0]
    assert 'Satir 1: duzeltildi' in p.get_text()                            # üstüne yazılan metin silinmez
    pix = p.get_pixmap(dpi=72)
    assert pix.pixel(int(0.6 * W), int(0.125 * H)) == (255, 238, 204)      # kutu verilen renkte


def test_yazili_sayfada_kutudaki_sozcuk_silinir_kenara_degen_bildirilir():
    doc = fitz.open()
    page = doc.new_page()
    page.insert_text((72, 100), 'Fatura No: EKS2025 Tarih: 14.11.2025', fontsize=14)
    page.insert_text((72, 140), 'Musteri: Ornek Sirketi', fontsize=14)
    veri = doc.tobytes()
    r = page.search_for('EKS2025')[0]
    W, H = page.rect.width, page.rect.height
    tam = _kapat([(r.x0 - 1) / W, (r.y0 - 1) / H], [(r.x1 + 1) / W, (r.y1 + 1) / H], '#000000')
    sonuc, uyarilar = motor.uygula(veri, [], isaretler=[tam])
    metin = fitz.open(stream=sonuc)[0].get_text()
    assert 'EKS2025' not in metin and 'Tarih: 14.11.2025' in metin and 'Musteri: Ornek Sirketi' in metin
    assert uyarilar == []
    # Kutu sözcüğün yarısını açıkta bırakıyor: harf kutusu değen harf de silinir (ölçüldü), uyarı sözcüğü adlandırır.
    yarim = _kapat([(r.x0 + 4) / W, r.y0 / H], [(r.x1 - 4) / W, r.y1 / H])
    sonuc, uyarilar = motor.uygula(veri, [], isaretler=[yarim])
    assert 'EKS2025' not in fitz.open(stream=sonuc)[0].get_text()
    assert uyarilar == ['Sayfa 1: kapatılan alanın kenarına değen sözcükler bütünüyle silindi (“EKS2025”); '
                        'önizlemede denetleyin.']


def test_donmus_sayfada_ekrandaki_yer_kapatilir():
    doc = fitz.open()
    page = doc.new_page()
    page.insert_text((100, 700), 'Kapatilacak satir burada', fontsize=14, rotate=90)
    page.insert_text((140, 700), 'Kalacak satir burada', fontsize=14, rotate=90)
    page.set_rotation(90)
    veri = doc.tobytes()
    p = motor.analiz(veri)['sayfalar'][0]['parcalar']
    k = next(x['k'] for x in p if x['t'].startswith('Kapatilacak'))
    sonuc, _ = motor.uygula(veri, [], isaretler=[_kapat([k[0] - 0.01, k[1] - 0.005], [k[2] + 0.01, k[3] + 0.005])])
    metin = fitz.open(stream=sonuc)[0].get_text()
    assert 'Kapatilacak' not in metin and 'Kalacak satir burada' in metin


def test_tamamen_ortulen_cizim_silinir_kismen_ortulen_kalir_notlar_durur():
    doc = fitz.open()
    page = doc.new_page()
    page.insert_text((72, 300), 'yazi', fontsize=12)
    page.draw_line((100, 100), (140, 100), color=(1, 0, 0), width=2)      # tamamen kutuda
    page.draw_line((100, 150), (500, 150), color=(0, 0, 1), width=2)      # kutudan taşıyor
    # Kutunun üstündeki not ve bağlantı: karartma onları da siliyor (ölçüldü), motor yerine koyar
    # (metin düzeltmedeki kural, docs/kapatma.md "bilerek bırakılan").
    page.add_text_annot((120, 120), 'eski not')
    page.insert_link({'kind': fitz.LINK_URI, 'from': fitz.Rect(90, 95, 190, 115), 'uri': 'https://ornek.test'})
    veri = doc.tobytes()
    W, H = page.rect.width, page.rect.height
    sonuc, _ = motor.uygula(veri, [], isaretler=[_kapat([80 / W, 90 / H], [200 / W, 160 / H])])
    out = fitz.open(stream=sonuc)[0]
    renkler = sorted(tuple(round(c) for c in d['color']) for d in out.get_drawings() if d.get('color'))
    assert (1, 0, 0) not in renkler and (0, 0, 1) in renkler
    assert [a.type[1] for a in out.annots()] == ['Text']
    assert [l.get('uri') for l in out.get_links()] == ['https://ornek.test']


def test_kapatmanin_ustune_konan_vurgu_ve_cizgi_kalir():
    veri = _taranmis()
    sonuc, _ = motor.uygula(veri, [], isaretler=[
        _kapat([0.04, 0.12], [0.75, 0.16]),
        {'tur': 'cizgi', 'sayfa': 1, 'noktalar': [[0.05, 0.14], [0.7, 0.14]], 'renk': '#d32f2f', 'kalinlik': 2},
        {'tur': 'vurgu', 'sayfa': 1, 'bas': [0.05, 0.125], 'son': [0.7, 0.155], 'renk': '#ffe94d'}])
    out = fitz.open(stream=sonuc)[0]
    assert [a.type[1] for a in out.annots()] == ['Highlight']
    assert any(tuple(round(c * 255) for c in d['color']) == (0xd3, 0x2f, 0x2f) for d in out.get_drawings() if d.get('color'))


def test_silinemeyen_yazi_pdf_uretmez(monkeypatch):
    """Söz verilen silme denetlenir: karartma uygulanmazsa (taklit) kutudaki yazı kalır, PDF üretilmez."""
    doc = fitz.open()
    page = doc.new_page()
    page.insert_text((72, 100), 'GIZLI 12345', fontsize=14)
    veri = doc.tobytes()
    r = page.search_for('GIZLI 12345')[0]
    W, H = page.rect.width, page.rect.height
    monkeypatch.setattr(fitz.Page, 'apply_redactions', lambda self, *a, **k: True)
    with pytest.raises(motor.PdfHatasi) as e:
        motor.uygula(veri, [], isaretler=[_kapat([(r.x0 - 2) / W, (r.y0 - 2) / H], [(r.x1 + 2) / W, (r.y1 + 2) / H])])
    assert e.value.kod == 'denetim' and 'silinemedi' in str(e.value)


@pytest.mark.parametrize('bozuk', [
    _kapat([0.1, 0.1], [0.1005, 0.5]),                 # çizgi kadar ince
    _kapat([0.1, 0.1], [0.5]),
    dict(_kapat([0.1, 0.1], [0.5, 0.5]), renk='beyaz'),
])
def test_bozuk_kapatma_reddedilir(bozuk):
    with pytest.raises(motor.PdfHatasi) as e:
        motor._dogrula_isaret([bozuk])
    assert e.value.kod == 'liste'


# ---------------------------------------------------------------- uç, sayfa, kullanım

from tests.test_uygulama import _giris, _xhr  # noqa: E402
from tests.test_uygulama import app, istemci   # noqa: E402,F401


def test_uc_ve_dugme(istemci):
    _giris(istemci)
    assert 'id="kapat-modu"' in istemci.get('/').get_data(as_text=True)
    r = istemci.post('/api/uret', headers=_xhr(istemci), data={
        'pdf': (io.BytesIO(_taranmis()), 'f.pdf'), 'duzeltmeler': '[]',
        'isaretler': '[{"tur": "kapat", "sayfa": 1, "bas": [0.04, 0.12], "son": [0.75, 0.16], "renk": "#ffffff", "zemin": true}]'})
    assert r.status_code == 200, r.get_data(as_text=True)[:300]


def test_kapatma_kullanimda_ayri_sayilir(app, vt_db):
    """Kullanıcı kararı (29.11.2026): Yönetim > Kullanım'da "Kapatma"."""
    import kullanicilar as vt
    from tests.test_kullanim import _giris as kgiris, _xhr as kxhr
    ist = kgiris(app)
    r = ist.post('/api/uret', headers=kxhr(ist), data={
        'pdf': (io.BytesIO(_taranmis()), 'f.pdf'), 'duzeltmeler': '[]',
        'isaretler': '[{"tur": "kapat", "sayfa": 1, "bas": [0.04, 0.12], "son": [0.75, 0.16], "renk": "#ffffff"},'
                     ' {"tur": "kapat", "sayfa": 1, "bas": [0.04, 0.3], "son": [0.75, 0.34], "renk": "#000000"}]'})
    assert r.status_code == 200, r.get_data(as_text=True)[:300]
    son = vt.sorgu("SELECT tur, kapat, cizgi, vurgu FROM kullanim_olayi ORDER BY id DESC LIMIT 1")[0]
    assert (son['tur'], son['kapat'], son['cizgi'], son['vurgu']) == ('uretildi', 2, 0, 0)
    sayfa = ist.get('/yonetim/kullanim').get_data(as_text=True)
    deger = {e: d for d, e in re.findall(r'<span class="deger">(\d+)</span><span class="etiket">([^<]+)</span>', sayfa)}
    assert deger['Kapatma'] == '2' and '<th>Kapatma</th>' in sayfa and '2 kapatma' in sayfa
