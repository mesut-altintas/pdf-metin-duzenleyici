"""Web katmanı: giriş, CSRF, sınırlar ve iki uç."""
import base64
import io
import json
import re

import pytest

from tests.conftest import TEST_SIFRE
from tests.test_motor import _metin


@pytest.fixture
def app():
    import app as uygulama
    import giris
    giris._denemeler.clear()
    uygulama.app.config.update(TESTING=True, WTF_CSRF_ENABLED=True)
    return uygulama.app


@pytest.fixture
def istemci(app):
    return app.test_client()


def _csrf(istemci, yol='/giris'):
    sayfa = istemci.get(yol).get_data(as_text=True)
    m = re.search(r'name="csrf_token" value="([^"]+)"', sayfa) or re.search(
        r'name="csrf-token" content="([^"]+)"', sayfa)
    return m.group(1)


def _giris(istemci, ad='deneme', sifre=TEST_SIFRE, next_=None):
    yol = '/giris' + (f'?next={next_}' if next_ else '')
    return istemci.post(yol, data={'kullanici': ad, 'sifre': sifre, 'csrf_token': _csrf(istemci)})


def _xhr(istemci):
    return {'X-CSRFToken': _csrf(istemci, '/'), 'X-Requested-With': 'XMLHttpRequest'}


def test_giris_gerekli(istemci):
    r = istemci.get('/')
    assert r.status_code == 302 and '/giris' in r.headers['Location']
    r = istemci.post('/api/analiz', headers={'X-Requested-With': 'XMLHttpRequest'})
    # Oturumsuz XHR: CSRF'ten önce oturum değil CSRF devreye girer; ikisi de reddeder.
    assert r.status_code in (400, 401)


def test_yanlis_ve_dogru_giris(istemci):
    r = _giris(istemci, sifre='yanlis')
    assert r.status_code == 401
    assert 'hatalı' in r.get_data(as_text=True)
    r = _giris(istemci, ad='yok')
    assert r.status_code == 401
    r = _giris(istemci)
    assert r.status_code == 302 and r.headers['Location'] == '/'
    sayfa = istemci.get('/').get_data(as_text=True)
    assert 'PDF seçin' in sayfa and 'editor.js' in sayfa


def test_editor_js_in_aradigi_her_kimlik_sayfada_var(istemci):
    """Sayfa yeniden tasarlanırken betiğin bağlandığı bir öğe düşmesin (1.8)."""
    import pathlib
    import re
    js = (pathlib.Path(__file__).parent.parent / 'public/static/editor.js').read_text()
    kimlikler = set(re.findall(r"\$\('#([\w-]+)'\)", js))
    assert {'birak', 'dosya', 'yukle', 'yukle-durum'} <= kimlikler
    _giris(istemci)
    sayfa = istemci.get('/').get_data(as_text=True)
    eksik = sorted(k for k in kimlikler if f'id="{k}"' not in sayfa)
    assert eksik == []


def test_kullanici_adi_buyuk_kucuk_harf_duyarsiz(istemci):
    assert _giris(istemci, ad='DENEME').status_code == 302


def test_acik_yonlendirme_yok(istemci):
    r = _giris(istemci, next_='//kotu.example.com/x')
    assert r.headers['Location'] == '/'
    istemci.post('/cikis', data={'csrf_token': _csrf(istemci, '/')})
    r = _giris(istemci, next_='https://kotu.example.com')
    assert r.headers['Location'] == '/'


def test_deneme_siniri(istemci):
    for _ in range(5):
        _giris(istemci, sifre='yanlis')
    r = _giris(istemci)   # doğru şifre de 15 dk reddedilir
    assert r.status_code == 429 and '15 dakika' in r.get_data(as_text=True)


def test_listeden_cikarilan_kullanicinin_oturumu_duser(istemci, monkeypatch):
    _giris(istemci)
    assert istemci.get('/').status_code == 200
    monkeypatch.setenv('KULLANICILAR', '')
    assert istemci.get('/').status_code == 302


def test_cikis(istemci):
    _giris(istemci)
    istemci.post('/cikis', data={'csrf_token': _csrf(istemci, '/')})
    assert istemci.get('/').status_code == 302


def test_csrf_olmadan_reddedilir(istemci, ornek):
    _giris(istemci)
    r = istemci.post('/api/analiz', headers={'X-Requested-With': 'XMLHttpRequest'},
                     data={'pdf': (io.BytesIO(ornek('chrome-fatura.pdf')), 'a.pdf')})
    assert r.status_code == 400 and 'süresi' in r.get_json()['hata']


def test_analiz_ve_uret(istemci, ornek):
    _giris(istemci)
    veri = ornek('chrome-fatura.pdf')
    r = istemci.post('/api/analiz', headers=_xhr(istemci),
                     data={'pdf': (io.BytesIO(veri), 'Fatura Ağustos.pdf')})
    assert r.status_code == 200
    parcalar = {p['t']: p for p in r.get_json()['sayfalar'][0]['parcalar']}
    p = parcalar['bağlantıya tıklayın']
    q = parcalar['Not: Ödeme vadesi 30 gündür.']
    duz = [{'id': p['id'], 'eski': p['t'], 'yeni': 'bağlantıya tıklayınız', 'hiza': 'sol',
            'font': 'otomatik', 'sigdir': False},
           {'id': q['id'], 'eski': q['t'], 'yeni': 'Not: Ödeme vadesi 45 gündür.', 'hiza': 'sol',
            'font': 'otomatik', 'sigdir': False}]
    r = istemci.post('/api/uret', headers=_xhr(istemci),
                     data={'pdf': (io.BytesIO(veri), 'Fatura Ağustos.pdf'), 'duzeltmeler': json.dumps(duz)})
    assert r.status_code == 200
    assert r.mimetype == 'application/pdf'
    assert "Fatura%20A%C4%9Fustos-duzenlenmis.pdf" in r.headers['Content-Disposition']
    uyarilar = json.loads(base64.b64decode(r.headers['X-Uyarilar']).decode('utf-8'))
    assert any('çakışıyor' in u for u in uyarilar)
    assert 'Not: Ödeme vadesi 45 gündür.' in _metin(r.data)
    assert r.headers['Cache-Control'] == 'no-store'


def test_motor_hatasi_json_doner(istemci):
    _giris(istemci)
    r = istemci.post('/api/analiz', headers=_xhr(istemci),
                     data={'pdf': (io.BytesIO(b'PDF degil'), 'x.pdf')})
    assert r.status_code == 400 and r.get_json()['hata']
    r = istemci.post('/api/uret', headers=_xhr(istemci),
                     data={'pdf': (io.BytesIO(b'%PDF'), 'x.pdf'), 'duzeltmeler': '{bozuk'})
    assert r.status_code == 400 and 'okunamadı' in r.get_json()['hata']


def test_buyuk_dosya_413(istemci, app):
    _giris(istemci)
    buyuk = b'%PDF-1.4\n' + b'0' * (app.config['MAX_CONTENT_LENGTH'] + 10)
    r = istemci.post('/api/analiz', headers=_xhr(istemci),
                     data={'pdf': (io.BytesIO(buyuk), 'b.pdf')})
    assert r.status_code == 413 and 'MB' in r.get_json()['hata']


def test_vercelde_secret_key_zorunlu(monkeypatch):
    import importlib
    import sys
    monkeypatch.setenv('VERCEL', '1')
    monkeypatch.delenv('SECRET_KEY', raising=False)
    eski = sys.modules.pop('app')
    try:
        with pytest.raises(RuntimeError, match='SECRET_KEY'):
            importlib.import_module('app')
    finally:
        sys.modules['app'] = eski


def test_boyut_sinirlari_vercelin_olculen_sinirinin_altinda():
    """Vercel sınırını aşan istek uygulamaya hiç ulaşmaz; kendi sınırımız ondan küçük olmalı,
    dosya sınırı da form zarfına ve değişiklik listesine pay bırakmalı."""
    from pdf_duzenle import rotalar
    assert rotalar.AZAMI_ISTEK < rotalar.VERCEL_OLCULEN_SINIR
    assert rotalar.AZAMI_DOSYA + 50_000 <= rotalar.AZAMI_ISTEK
    assert rotalar.AZAMI_YANIT < rotalar.VERCEL_OLCULEN_SINIR
    assert rotalar.mb(rotalar.AZAMI_DOSYA) == '4,4'


def test_uret_resim_ekler_form_alanlarindan(istemci, ornek):
    """Arayüzün gönderdiği biçim: `resimler` JSON + her resim `resim_<id>` dosya alanında."""
    import pymupdf as fitz
    from tests.test_motor import _dort_renk_png, _renkler
    _giris(istemci)
    veri = ornek('chrome-fatura.pdf')
    kutu = {'id': 'r1', 'sayfa': 1, 'x': 0.55, 'y': 0.05, 'w': 0.3, 'h': 0.15}
    r = istemci.post('/api/uret', headers=_xhr(istemci), data={
        'pdf': (io.BytesIO(veri), 'f.pdf'), 'duzeltmeler': '[]',
        'resimler': json.dumps([kutu]), 'resim_r1': (io.BytesIO(_dort_renk_png()), 'r1.png')})
    assert r.status_code == 200, r.get_data(as_text=True)[:300]
    assert len(fitz.open(stream=r.data)[0].get_images()) > len(fitz.open(stream=veri)[0].get_images())
    assert _renkler(r.data, (0.55, 0.05, 0.3, 0.15)) == 'KYMS'
    # 1.22: kopya (`dosya`) aynı dosya alanını kullanır; resim bir kez gelir.
    kopya = dict(kutu, id='r2', y=0.5, dosya='r1')
    r = istemci.post('/api/uret', headers=_xhr(istemci), data={
        'pdf': (io.BytesIO(veri), 'f.pdf'), 'duzeltmeler': '[]',
        'resimler': json.dumps([kutu, kopya]), 'resim_r1': (io.BytesIO(_dort_renk_png()), 'r1.png')})
    assert r.status_code == 200, r.get_data(as_text=True)[:300]
    assert _renkler(r.data, (0.55, 0.05, 0.3, 0.15)) == 'KYMS' and _renkler(r.data, (0.55, 0.5, 0.3, 0.15)) == 'KYMS'
    for bozuk in ({'dosya': 'r9'}, {'dosya': '../x'}, {'dosya': 5}):
        r = istemci.post('/api/uret', headers=_xhr(istemci), data={
            'pdf': (io.BytesIO(veri), 'f.pdf'), 'duzeltmeler': '[]',
            'resimler': json.dumps([kutu, dict(kopya, **bozuk)]), 'resim_r1': (io.BytesIO(_dort_renk_png()), 'r1.png')})
        assert r.status_code == 400, bozuk
    # Dosyası gelmeyen resim ve bozuk kimlik reddedilir.
    for alanlar in ({'resimler': json.dumps([kutu])},
                    {'resimler': json.dumps([dict(kutu, id='../x')]), 'resim_../x': (io.BytesIO(b'x'), 'x.png')}):
        r = istemci.post('/api/uret', headers=_xhr(istemci), data={
            'pdf': (io.BytesIO(veri), 'f.pdf'), 'duzeltmeler': '[]', **alanlar})
        assert r.status_code == 400


def test_uret_cizgi_ve_vurgu_ekler(istemci, ornek):
    """1.23: arayüz `isaretler` alanını JSON gönderir; vurgu açıklama, çizgi içerik olur. Bozuğu 400."""
    import pymupdf as fitz
    _giris(istemci)
    veri = ornek('chrome-fatura.pdf')
    isr = [{'tur': 'vurgu', 'sayfa': 1, 'bas': [0.1, 0.5], 'son': [0.5, 0.6], 'renk': '#ffe94d'},
           {'tur': 'kalem', 'sayfa': 1, 'noktalar': [[0.1, 0.8], [0.2, 0.85], [0.3, 0.8]], 'renk': '#16181d',
            'kalinlik': 2}]
    r = istemci.post('/api/uret', headers=_xhr(istemci), data={
        'pdf': (io.BytesIO(veri), 'f.pdf'), 'duzeltmeler': '[]', 'isaretler': json.dumps(isr)})
    assert r.status_code == 200, r.get_data(as_text=True)[:300]
    page = fitz.open(stream=r.data)[0]
    assert [a.type[1] for a in page.annots()] == ['Highlight']
    renkler = {tuple(round(c * 255) for c in d['color']) for d in page.get_drawings() if d.get('color')}
    assert (0x16, 0x18, 0x1d) in renkler
    for bozuk in ('{', json.dumps([dict(isr[1], kalinlik=99)]), json.dumps({'tur': 'vurgu'})):
        r = istemci.post('/api/uret', headers=_xhr(istemci), data={
            'pdf': (io.BytesIO(veri), 'f.pdf'), 'duzeltmeler': '[]', 'isaretler': bozuk})
        assert r.status_code == 400, bozuk


def test_vurgu_ve_cizim_dugmeleri(istemci):
    _giris(istemci)
    sayfa = istemci.get('/').get_data(as_text=True)
    for parca in ('id="vurgu-modu"', 'id="cizim-modu"', 'id="isaret-cubuk"', 'id="isaret-pencere"',
                  'name="cizim-araci" value="cizgi" checked', 'name="cizim-araci" value="kalem"'):
        assert parca in sayfa, parca
    # isaret.js, editor.js'den önce yüklenir (editor.js Isaret'i açılışta kullanır).
    assert sayfa.index('isaret.js') < sayfa.index('editor.js')


def test_cevir_word_ve_excel_dosya_adi_ve_turu(istemci, ornek):
    _giris(istemci)
    veri = ornek('chrome-fatura.pdf')
    beklenen = {'word': ('f.docx', 'wordprocessingml'), 'excel': ('f.xlsx', 'spreadsheetml')}
    for bicim, (ad, tur) in beklenen.items():
        r = istemci.post('/api/cevir', headers=_xhr(istemci), data={
            'pdf': (io.BytesIO(veri), 'f.pdf'), 'bicim': bicim, 'duzeltmeler': '[]'})
        assert r.status_code == 200, r.get_data(as_text=True)[:300]
        assert tur in r.mimetype and f'filename={ad}' in r.headers['Content-Disposition']
        assert r.data[:2] == b'PK'
    r = istemci.post('/api/cevir', headers=_xhr(istemci), data={
        'pdf': (io.BytesIO(veri), 'f.pdf'), 'bicim': 'pptx'})
    assert r.status_code == 400 and 'biçimi' in r.get_json()['hata']


def test_cevir_ekrandaki_degisiklikleri_icerir(istemci, ornek):
    """Kullanıcı kararı (26.11.2026): ekranda ne görünüyorsa o çevrilir."""
    import openpyxl
    from tests.test_motor import _parcalar
    _giris(istemci)
    veri = ornek('chrome-fatura.pdf')
    p = _parcalar(veri)['Işıklı uyarı levhası']
    duzeltme = [{'id': p['id'], 'eski': 'Işıklı uyarı levhası', 'yeni': 'Işıklı uyarı panosu',
                 'hiza': 'sol', 'font': 'otomatik', 'sigdir': False}]
    r = istemci.post('/api/cevir', headers=_xhr(istemci), data={
        'pdf': (io.BytesIO(veri), 'f.pdf'), 'bicim': 'excel', 'duzeltmeler': json.dumps(duzeltme)})
    assert r.status_code == 200, r.get_data(as_text=True)[:300]
    kitap = openpyxl.load_workbook(io.BytesIO(r.data))
    for sekme in ('Belge', 'Tablolar'):
        degerler = {c.value for row in kitap[sekme].iter_rows() for c in row}
        assert 'Işıklı uyarı panosu' in degerler and 'Işıklı uyarı levhası' not in degerler, sekme


def test_cevir_hatasi_json_ile_doner(istemci):
    import pymupdf
    _giris(istemci)
    doc = pymupdf.open()
    doc.new_page()
    r = istemci.post('/api/cevir', headers=_xhr(istemci), data={
        'pdf': (io.BytesIO(doc.tobytes()), 'f.pdf'), 'bicim': 'excel'})
    assert r.status_code == 400 and 'bulunamadı' in r.get_json()['hata']


def test_cevir_excel_yanit_sinirinda_resimler_kucultulur(istemci, monkeypatch):
    """Uç, Excel'e yanıt sınırını verir: aşan dosya 413 değil, küçültülmüş resimlerle döner."""
    from pdf_duzenle import cevir, rotalar
    from tests.test_cevir import _fotografli_pdf
    _giris(istemci)
    veri = _fotografli_pdf()
    tam, _ = cevir.excel(veri)
    monkeypatch.setattr(rotalar, 'AZAMI_YANIT', len(tam) // 2)
    r = istemci.post('/api/cevir', headers=_xhr(istemci), data={
        'pdf': (io.BytesIO(veri), 'f.pdf'), 'bicim': 'excel', 'duzeltmeler': '[]'})
    assert r.status_code == 200, r.get_data(as_text=True)[:300]
    uyarilar = json.loads(base64.b64decode(r.headers['X-Uyarilar']).decode('utf-8'))
    assert len(r.data) < len(tam) and any('küçültüldü' in u for u in uyarilar)


def test_duzenleyicide_cevirme_dugmeleri(istemci):
    _giris(istemci)
    sayfa = istemci.get('/').get_data(as_text=True)
    assert 'id="cevir-word" data-bicim="word"' in sayfa and 'id="cevir-excel" data-bicim="excel"' in sayfa
    assert "Word / Excel'e çevir" in sayfa


def _atalar(sayfa, kimlik):
    """`kimlik`li öğenin (açılış etiketi) atalarının id'leri ve kendi öznitelikleri."""
    from html.parser import HTMLParser

    bos = {'br', 'img', 'input', 'meta', 'link', 'hr', 'source', 'wbr'}

    class Ayristirici(HTMLParser):
        yigin, bulunan = [], None

        def handle_starttag(self, etiket, oz):
            oz = dict(oz)
            if oz.get('id') == kimlik and self.bulunan is None:
                self.bulunan = ([o for _, o in self.yigin if o], oz)
            if etiket not in bos:
                self.yigin.append((etiket, oz.get('id')))

        def handle_endtag(self, etiket):
            for i in range(len(self.yigin) - 1, -1, -1):
                if self.yigin[i][0] == etiket:
                    del self.yigin[i:]
                    break

    a = Ayristirici()
    a.feed(sayfa)
    assert a.bulunan, kimlik
    return a.bulunan


def test_cevirme_gostergesi_gizli_baslar_ve_kapali_panelde_de_gorunur(istemci):
    """Çevirme sürerken çubuk ve süre görünmeli: telefonda kapanan panelin (yan-govde)
    içinde olursa kullanıcı panel kapalıyken hiçbir şey görmez. Düğmelerle aynı yerde."""
    _giris(istemci)
    sayfa = istemci.get('/').get_data(as_text=True)
    atalar, oz = _atalar(sayfa, 'cevir-ilerleme')
    assert 'hidden' in oz and oz.get('role') == 'status'
    assert 'yan' in atalar and 'yan-govde' not in atalar
    assert 'yan-govde' not in _atalar(sayfa, 'cevir-word')[0]
    # Saniye sayacı ekran okuyucuya her saniye okunmasın.
    assert _atalar(sayfa, 'cevir-sure')[1].get('aria-hidden') == 'true'


def test_imza_penceresi_kullanici_kararlariyla(istemci):
    """Kullanıcı kararları (29.11.2026): "Bu cihazda hatırla" kapalı gelir; renkler siyah,
    lacivert, mavi (siyah seçili). İmzanın e-imza olmadığı pencerede yazar."""
    from html.parser import HTMLParser
    _giris(istemci)
    sayfa = istemci.get('/').get_data(as_text=True)

    class Girdiler(HTMLParser):
        hepsi = []

        def handle_starttag(self, etiket, oz):
            if etiket == 'input':
                self.hepsi.append(dict(oz))

    g = Girdiler()
    g.hepsi = []
    g.feed(sayfa)
    hatirla = [o for o in g.hepsi if o.get('id') == 'imza-hatirla']
    assert len(hatirla) == 1 and hatirla[0].get('type') == 'checkbox' and 'checked' not in hatirla[0]
    renkler = [o for o in g.hepsi if o.get('name') == 'imza-renk']
    assert [o['value'] for o in renkler] == ['siyah', 'lacivert', 'mavi']
    assert ['checked' in o for o in renkler] == [True, False, False]
    assert 'e-imza (güvenli elektronik imza) yerine geçmez' in sayfa
    assert 'id="imza-ekle"' in sayfa and 'data-kullanici="deneme"' in sayfa
    # imza.js, editor.js'den önce yüklenir (editor.js ImzaCiz'i açılışta kullanır).
    assert sayfa.index('imza.js') < sayfa.index('editor.js')
    # Pencere kendi formunda; Tamam (gönder) düğmesi çizim olmadan kapalı.
    atalar, oz = _atalar(sayfa, 'imza-tamam')
    assert 'imza-form' in atalar and oz.get('type') == 'submit' and 'disabled' in oz


def test_kosullar_ve_aydinlatma_imzayi_anlatir(istemci):
    kosul = istemci.get('/kosullar').get_data(as_text=True)
    assert '5070 sayılı Elektronik İmza Kanunu' in kosul and 'başkasının imzasını' in kosul
    aydinlatma = istemci.get('/gizlilik').get_data(as_text=True)
    assert 'Bu cihazda hatırla' in aydinlatma and 'sunucuya gönderilmez' in aydinlatma
