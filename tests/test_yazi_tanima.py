"""Yazı tanıma (1.27): dosyalar, sayfa ve kullanım kaydı. Tanımanın kendisi tarayıcıda (tesseract.js);
Türkçe doğruluk ölçümü docs/yazi-tanima.md, saf işlevler tests/js/yazi.test.cjs."""
import io
import re

import pytest

from tests.conftest import KOK
from tests.test_uygulama import _giris, _xhr  # noqa: F401
from tests.test_uygulama import app, istemci   # noqa: F401

OCR = KOK / 'public' / 'static' / 'ocr'
# tesseract.js 7 çekirdeği cihaza göre seçer (src/worker-script/browser/getCore.js): yalnız LSTM
# kullanıldığı için bu üçü; biri eksikse o cihazda tanıma 404 ile durur.
CEKIRDEKLER = ('tesseract-core-relaxedsimd-lstm.wasm.js', 'tesseract-core-simd-lstm.wasm.js',
               'tesseract-core-lstm.wasm.js')


def test_motor_dosyalari_lisanslariyla_yerinde():
    for ad in ('tesseract.min.js', 'worker.min.js', 'tur.traineddata.gz', *CEKIRDEKLER,
               'LICENSE-tesseract.js.md', 'LICENSE-tesseract.js-core', 'README.md'):
        assert (OCR / ad).is_file(), ad
    assert '"7.0.0"' in (OCR / 'tesseract.min.js').read_text(errors='ignore')      # README'deki sürüm
    assert 'Apache License' in (OCR / 'LICENSE-tesseract.js.md').read_text()
    beni_oku = (OCR / 'README.md').read_text()
    assert all(s in beni_oku for s in ('7.0.0', 'Apache-2.0', 'tur.traineddata.gz'))
    assert (OCR / 'tur.traineddata.gz').read_bytes()[:2] == b'\x1f\x8b'


def test_dosyalar_sunulur_dil_verisi_iki_bicimde_de_calisir(istemci):
    """Dil verisi .gz. Sunucu `Content-Encoding: gzip` derse (yerel Flask diyor, ölçüldü) tarayıcı
    aktarırken açar; motor gzip imzasına bakıp yalnız sıkıştırılmışsa çözdüğü için iki durumda da
    çalışır. Bu güvence motorun kendi dosyasında: başka sürüm konunca bu denetim aranır."""
    for ad in ('tesseract.min.js', 'worker.min.js', *CEKIRDEKLER):
        r = istemci.get(f'/static/ocr/{ad}')
        assert r.status_code == 200 and 'javascript' in r.mimetype, ad
        r.close()
    r = istemci.get('/static/ocr/tur.traineddata.gz')
    assert r.status_code == 200 and r.data[:2] == b'\x1f\x8b'
    isci = (OCR / 'worker.min.js').read_text(errors='ignore')
    assert re.search(r'31===\w+\[0\]&&139===\w+\[1\]', isci)          # isGzip (worker-script/index.js)


def test_editor_betik_sirasi(istemci):
    """yazi.js satırları çıkarır; editor.js açılışta onu, beyazlatma için Tarama'yı (tarama.js, o da
    imza.js'i), zemin rengi için Isaret'i kullanır."""
    _giris(istemci)
    sayfa = istemci.get('/').get_data(as_text=True)
    sira = [sayfa.index(f'<script src="/static/{ad}.js') for ad in ('imza', 'isaret', 'tarama', 'yazi', 'editor')]
    assert sira == sorted(sira)


def test_durum_iletisi_telefonda_kapali_panelin_disinda(istemci):
    """1.28: ileti ve "Sayfayı döndür" sayfaların üstünde. 1.27'de yan paneldeydi; panel telefonda kapalı
    durduğu için ileti telefonda hiç görünmüyordu (tarayıcıda ölçüldü)."""
    _giris(istemci)
    sayfa = istemci.get('/').get_data(as_text=True)
    assert sayfa.index('id="ocr-durum"') < sayfa.index('id="sayfalar"') < sayfa.index('id="yan"')
    js = (KOK / 'public' / 'static' / 'editor.js').read_text()
    govde = js[js.index('function ocrDurum('):]
    assert "$('#ocr-durum')" in govde[:govde.index('\n  }\n')]


def test_editor_taramada_kendisi_cevirir_baska_pdfte_sorar():
    """Kullanıcı kararı (30.11.2026). Davranış tarayıcıda denendi; burada bağlantının kopmadığı aranır."""
    js = (KOK / 'public' / 'static' / 'editor.js').read_text()
    tarama = js[js.index('async function taramaGonder('):]
    assert '{ tarama: true }' in tarama[:tarama.index('\n  }\n')] and js.count('{ tarama: true }') == 1
    tani = js[js.index('async function yaziTanimaBaslat('):]
    tani = tani[:tani.index('\n  }\n')]
    assert 'secenek.tarama && !toplamDegisiklik()' in tani and 'yanSayfaSor(yan' in tani
    sayfa = js[js.index('async function sayfaTani('):]
    sayfa = sayfa[:sayfa.index('\n  }\n')]
    assert sayfa.index('Tarama.belge(') < sayfa.index('Yazi.cizgileriSil(') < sayfa.index('isci.recognize(')
    assert sayfa.index('Yazi.yonSec(denemeler)') < sayfa.index('Yazi.satirlar(')       # yan sayfanın satırı çizilmez
    assert '{ dondu: n, sayilan: secenek.sayilan, vazgec:' in js                          # yeniden açılışta tarama: true yok


def test_yazi_tanima_kullanimda_gorunur(vt_db):
    """Kullanıcı kararı (30.11.2026): Yönetim > Kullanım'da tanınan sayfa sayısı; yazının kendisi gelmez."""
    import app as uygulama
    import giris
    import kullanicilar as vt
    from tests.test_kullanim import _giris as kgiris, _xhr as kxhr
    giris._denemeler.clear()
    uygulama.app.config.update(TESTING=True, WTF_CSRF_ENABLED=True)
    ist = kgiris(uygulama.app)
    for sayfa in (3, 2):
        r = ist.post('/api/olay', headers=dict(kxhr(ist), **{'Content-Type': 'application/json'}),
                     data=f'{{"tur": "yazi_tanindi", "sayfa": {sayfa}, "metin": "gönderilmemeli"}}')
        assert r.status_code == 204
    son = vt.sorgu("SELECT tur, sayfa, basarili FROM kullanim_olayi ORDER BY id DESC LIMIT 1")[0]
    assert (son['tur'], son['sayfa'], son['basarili']) == ('yazi_tanindi', 2, True)
    sayfa = ist.get('/yonetim/kullanim').get_data(as_text=True)
    deger = {e: d for d, e in re.findall(r'<span class="deger">(\d+)</span><span class="etiket">([^<]+)</span>', sayfa)}
    assert deger['Yazısı tanınan sayfa'] == '5'
    assert '<th>Yazı tanınan</th>' in sayfa and 'Yazı tanıdı' in sayfa and 'gönderilmemeli' not in sayfa


def test_aydinlatma_metni_tanimanin_tarayicida_oldugunu_soyler(istemci):
    metin = istemci.get('/gizlilik').get_data(as_text=True)
    assert 'Taranmış sayfadaki yazı tarayıcınızda tanınır' in metin and 'sunucuya gönderilmez' in metin
