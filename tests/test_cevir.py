"""PDF → Word / Excel çevirme (pdf_duzenle/cevir.py)."""
import io
import logging
import re
import sys
import zipfile
from datetime import datetime

import pymupdf as fitz
import pytest

from pdf_duzenle import cevir, motor


def _docx(veri):
    import docx
    return docx.Document(io.BytesIO(veri))


def _belge_xml(veri):
    with zipfile.ZipFile(io.BytesIO(veri)) as z:
        return z.read('word/document.xml').decode('utf-8'), z.read('word/_rels/document.xml.rels').decode('utf-8')


def _xlsx(veri, sekme=cevir.SAYFA_ADI, zengin=False):
    import openpyxl
    return openpyxl.load_workbook(io.BytesIO(veri), rich_text=zengin)[sekme]


def _izgara_pdf(hucreler, sutun_eni=120, satir_boyu=22, x0=50, y0=60, sayfa_sayisi=1, baslik=None):
    """Çizgili (kafes) tablo: her sayfada aynı başlık + `hucreler` satırları."""
    doc = fitz.open()
    for _ in range(sayfa_sayisi):
        page = doc.new_page()
        satirlar = ([baslik] if baslik else []) + hucreler
        n_sut = len(satirlar[0])
        for i, satir in enumerate(satirlar):
            for j, metin in enumerate(satir):
                r = fitz.Rect(x0 + j * sutun_eni, y0 + i * satir_boyu,
                              x0 + (j + 1) * sutun_eni, y0 + (i + 1) * satir_boyu)
                page.draw_rect(r, color=(0, 0, 0), width=0.8)
                page.insert_text((r.x0 + 4, r.y1 - 7), metin, fontsize=9, fontname='helv')
        assert n_sut
    return doc.tobytes()


# ---------------------------------------------------------------- Word

def test_word_fatura_metin_tablo_ve_baglanti(ornek):
    veri, uyarilar = cevir.word(ornek('chrome-fatura.pdf'))
    assert uyarilar == []
    d = _docx(veri)
    metin = '\n'.join(p.text for p in d.paragraphs)
    assert 'SATIŞ FATURASI' in metin
    hucreler = [c.text for t in d.tables for r in t.rows for c in r.cells]
    assert 'Ürün' in hucreler and '1.250,00 TL' in hucreler
    xml, rels = _belge_xml(veri)
    # Bağlantı paragrafın çocuğu olmalı; pdf2docx'in kendi yazımı w:r > w:hyperlink idi.
    assert '<w:hyperlink' in xml and 'bağlantıya tıklayın' in xml
    assert not re.search(r'<w:r>(?:(?!</w:r>).)*<w:hyperlink', xml, re.S)
    assert 'https://example.com/fatura' in rels
    # python-docx şablonunun yazar bilgisi dosyaya geçmez.
    assert d.core_properties.author == '' and 'python-docx' not in (d.core_properties.comments or '')


@pytest.mark.parametrize('adres', ['javascript:alert(1)', 'file:///etc/passwd', 'smb://sunucu/paylasim'])
def test_word_guvensiz_baglanti_tasinmaz_metin_kalir(adres):
    doc = fitz.open()
    page = doc.new_page()
    page.insert_text((72, 100), 'Tiklanacak yazi burada', fontsize=12, fontname='helv')
    page.insert_link({'kind': fitz.LINK_URI, 'from': fitz.Rect(70, 88, 220, 104), 'uri': adres})
    veri, _ = cevir.word(doc.tobytes())
    xml, rels = _belge_xml(veri)
    assert 'Tiklanacak yazi burada' in ''.join(re.findall(r'<w:t[^>]*>([^<]*)</w:t>', xml))
    assert adres not in rels and '<w:hyperlink' not in xml


def test_word_taranmis_belge_uyarir():
    doc = fitz.open()
    page = doc.new_page()
    pix = fitz.Pixmap(fitz.csRGB, fitz.IRect(0, 0, 200, 100), False)
    pix.set_rect(pix.irect, (40, 90, 160))
    page.insert_image(fitz.Rect(72, 72, 472, 272), pixmap=pix)
    veri, uyarilar = cevir.word(doc.tobytes())
    assert any('seçilebilir metin yok' in u for u in uyarilar)
    assert len(_docx(veri).inline_shapes) >= 1 or b'media/' in veri


def test_cozumlenemeyen_sayfa_uyarida_ve_dosyada_yok(monkeypatch, ornek):
    from pdf2docx.page.Page import Page
    asil = Page.parse

    def bozuk(self, **ayar):
        if self.id == 1:
            raise RuntimeError('deneme')
        return asil(self, **ayar)
    monkeypatch.setattr(Page, 'parse', bozuk)
    veri, uyarilar = cevir.word(ornek('chrome-ekstre.pdf'))
    assert uyarilar == ['Şu sayfalar çevrilemedi ve dosyada yok: 2.']
    assert len(_docx(veri).tables) == 2


def test_hicbir_sayfa_cozumlenemezse_hata(monkeypatch, ornek):
    from pdf2docx.page.Page import Page

    def bozuk(self, **ayar):
        raise RuntimeError('deneme')
    monkeypatch.setattr(Page, 'parse', bozuk)
    with pytest.raises(motor.PdfHatasi) as e:
        cevir.word(ornek('chrome-fatura.pdf'))
    assert e.value.kod == 'pdf'


def test_sure_butcesi_asilinca_yarim_dosya_yok(ornek):
    with pytest.raises(motor.PdfHatasi) as e:
        cevir.excel(ornek('chrome-ekstre.pdf'), butce=-1)
    assert e.value.kod == 'sure' and '0/3' in str(e.value)


def test_kopyalama_izni_yoksa_cevrilmez(ornek):
    doc = fitz.open(stream=ornek('chrome-fatura.pdf'))
    izin = fitz.PDF_PERM_PRINT | fitz.PDF_PERM_ACCESSIBILITY
    veri = doc.tobytes(encryption=fitz.PDF_ENCRYPT_AES_256, owner_pw='sahip', user_pw='', permissions=izin)
    for islev in (cevir.word, cevir.excel):
        with pytest.raises(motor.PdfHatasi) as e:
            islev(veri)
        assert e.value.kod == 'izin'


def test_sayfa_siniri_ve_sifre_motorla_ayni():
    doc = fitz.open()
    for _ in range(motor.AZAMI_SAYFA + 1):
        doc.new_page()
    with pytest.raises(motor.PdfHatasi) as e:
        cevir.word(doc.tobytes())
    assert e.value.kod == 'sayfa_siniri'
    doc = fitz.open()
    doc.new_page().insert_text((72, 72), 'gizli')
    veri = doc.tobytes(encryption=fitz.PDF_ENCRYPT_AES_256, owner_pw='a', user_pw='b')
    with pytest.raises(motor.PdfHatasi) as e:
        cevir.excel(veri)
    assert e.value.kod == 'sifreli'


def test_yukleme_kok_kaydediciyi_degistirmez(monkeypatch):
    """pdf2docx yüklenirken `logging.basicConfig(level=INFO)` çağırıyor."""
    kok = logging.getLogger()
    monkeypatch.setattr(kok, 'handlers', [])
    monkeypatch.setattr(kok, 'level', logging.WARNING)
    for ad in [m for m in sys.modules if m == 'pdf2docx' or m.startswith('pdf2docx.')]:
        monkeypatch.delitem(sys.modules, ad)
    monkeypatch.setattr(cevir, '_yuklu', None)
    cevir._yukle()
    assert kok.handlers == [] and kok.level == logging.WARNING


# ---------------------------------------------------------------- Excel

def test_excel_ekstre_sayfalari_tek_tabloda_basliksiz_tekrar(ornek):
    veri, uyarilar = cevir.excel(ornek('chrome-ekstre.pdf'))
    assert uyarilar == []
    ws = _xlsx(veri)
    satirlar = [[c.value for c in r] for r in ws.iter_rows()]
    assert satirlar[0] == ['Tarih', 'Açıklama', 'Tutar (TL)', 'Bakiye (TL)']
    assert ws.title == 'Tablolar'
    # 110 hareket, üç sayfaya bölünmüş; başlık yalnız bir kez, araya boş satır girmez.
    assert len(satirlar) == 111
    assert sum(1 for s in satirlar if s[0] == 'Tarih') == 1
    assert satirlar[1][0] == datetime(2025, 10, 1) and ws['A2'].number_format == 'dd.mm.yyyy'
    assert satirlar[1][2] == pytest.approx(-3792.5) and ws['C2'].number_format == '#,##0.00'
    assert all(isinstance(s[3], float) for s in satirlar[1:])
    assert ws['A1'].font.bold and not ws['A2'].font.bold


def test_excel_fatura_tutar_para_birimi_ve_birlesik_hucre(ornek):
    ws = _xlsx(cevir.excel(ornek('chrome-fatura.pdf'))[0])
    satirlar = [[c.value for c in r] for r in ws.iter_rows()]
    # Çerçeveli tek hücreli başlık kutusu tablo sayılmaz; kalem tablosu ilk satırda.
    assert satirlar[0] == ['Ürün', 'Adet', 'Birim fiyat', 'Tutar']
    assert satirlar[1] == ['Güç kaynağı ünitesi', 2, 1250, 2500]
    assert ws['C2'].number_format == '#,##0.00 "TL"' and ws['B2'].number_format == '#,##0'
    assert satirlar[3][0] == 'Genel toplam' and satirlar[3][3] == 3355
    assert 'A4:C4' in {str(r) for r in ws.merged_cells.ranges}


def test_excel_formul_gibi_metin_formul_olmaz():
    veri = _izgara_pdf([['=1+1', '=HYPERLINK("http://x")'], ['a', 'b']], baslik=['Ad', 'Deger'])
    doc = fitz.open(stream=veri)
    doc[0].insert_text((50, 300), '=SUM(A1:A9)', fontsize=10, fontname='helv')     # tablo dışında satır
    xlsx = cevir.excel(doc.tobytes())[0]
    for sekme in (cevir.SAYFA_ADI, cevir.BELGE_ADI):
        ws = _xlsx(xlsx, sekme)
        hucreler = {c.value: c.data_type for r in ws.iter_rows() for c in r if c.value is not None}
        assert hucreler['=1+1'] == 's' and hucreler['=HYPERLINK("http://x")'] == 's'
    assert {c.value: c.data_type for r in _xlsx(xlsx, cevir.BELGE_ADI).iter_rows() for c in r}['=SUM(A1:A9)'] == 's'


def test_excel_farkli_tablolar_ayri_kalir_ayni_baslik_birlesir():
    baslik = ['Kod', 'Tutar']
    veri = _izgara_pdf([['A1', '10,00'], ['A2', '20,00']], baslik=baslik, sayfa_sayisi=2)
    ws = _xlsx(cevir.excel(veri)[0])
    satirlar = [[c.value for c in r] for r in ws.iter_rows()]
    assert satirlar == [['Kod', 'Tutar'], ['A1', 10], ['A2', 20], ['A1', 10], ['A2', 20]]
    # Başlığı ve sütun sayısı farklı ikinci tablo ayrı kalır, araya bir boş satır.
    doc = fitz.open(stream=_izgara_pdf([['x', '1']], baslik=['Ad', 'Sayi']))
    doc.insert_pdf(fitz.open(stream=_izgara_pdf([['p', 'q', 'r']], baslik=['K', 'L', 'M'])))
    ws = _xlsx(cevir.excel(doc.tobytes())[0])
    satirlar = [[c.value for c in r] for r in ws.iter_rows()]
    assert satirlar == [['Ad', 'Sayi', None], ['x', 1, None], [None, None, None], ['K', 'L', 'M'],
                        ['p', 'q', 'r']]


def test_excel_tablosuz_belgede_yalniz_belge_sekmesi(ornek):
    """1.30'dan önce tablosuz belge hata veriyordu (kod tablo_yok, canlıda 26.11.2026'da bir kez)."""
    import openpyxl
    veri, uyarilar = cevir.excel(ornek('chrome-paragraf.pdf'))
    kitap = openpyxl.load_workbook(io.BytesIO(veri))
    assert kitap.sheetnames == [cevir.BELGE_ADI] and uyarilar == []
    metinler = [c.value for r in kitap[cevir.BELGE_ADI].iter_rows() for c in r if isinstance(c.value, str)]
    pdf_satirlari = [s.strip() for s in fitz.open(stream=ornek('chrome-paragraf.pdf'))[0].get_text().splitlines()
                     if s.strip()]
    assert metinler[0] == pdf_satirlari[0] and len(metinler) >= 5


def test_excel_bos_belge_hata():
    doc = fitz.open()
    doc.new_page()
    with pytest.raises(motor.PdfHatasi) as e:
        cevir.excel(doc.tobytes())
    assert e.value.kod == 'icerik_yok' and 'bulunamadı' in str(e.value)


# ---------------------------------------------------------------- Excel: bütün belge (1.30)

def _renkli_png(en=120, boy=80, saydam=False):
    """Düz renk geçişli PNG (sıkışır); saydam=True ise alfa kanallı."""
    n = 4 if saydam else 3
    ornekler = bytearray()
    for y in range(boy):
        for x in range(en):
            ornekler += bytes((x * 2 % 256, y * 3 % 256, 120)) + (bytes((200,)) if saydam else b'')
    px = fitz.Pixmap(fitz.csRGB, en, boy, bytes(ornekler), saydam)
    return px.tobytes('png')


def _gurultu_jpeg(en, boy, tohum=1):
    """Sıkışmayan (gürültü) fotoğraf: boyut sınırı denemeleri için."""
    import random
    r = random.Random(tohum)
    px = fitz.Pixmap(fitz.csRGB, en, boy, bytes(r.getrandbits(8) for _ in range(en * boy * 3)), False)
    return px.tobytes('jpeg', jpg_quality=80)


RESIM_KUTUSU = fitz.Rect(300, 420, 450, 520)


def _belge_pdf():
    """İki sayfa: başlık, kalın etiket + düz değer satırı, çizgili tablo, resim; 2. sayfada metin,
    tek başına bir tutar ve altında, tutarın ortasından başlayan bir satır."""
    doc = fitz.open()
    p = doc.new_page()                                  # A4: 595 x 842
    p.insert_text((50, 60), 'Rapor Basligi', fontsize=16, fontname='hebo')
    p.insert_text((50, 100), 'Toplam:', fontsize=10, fontname='hebo')
    p.insert_text((50 + fitz.get_text_length('Toplam: ', 'hebo', 10), 100), '1.250,00 TL', fontsize=10, fontname='helv')
    for i, satir in enumerate([['Kod', 'Tutar'], ['A1', '10,00'], ['A2', '20,00']]):
        for j, metin in enumerate(satir):
            r = fitz.Rect(50 + j * 120, 150 + i * 22, 50 + (j + 1) * 120, 150 + (i + 1) * 22)
            p.draw_rect(r, color=(0, 0, 0), width=0.8)
            p.insert_text((r.x0 + 4, r.y1 - 7), metin, fontsize=9, fontname='helv')
    p.insert_image(RESIM_KUTUSU, stream=_renkli_png())
    p = doc.new_page()
    p.insert_text((50, 80), 'Ikinci sayfa', fontsize=12, fontname='helv')
    p.insert_text((400, 120), '3.400,50', fontsize=10, fontname='helv')
    p.insert_text((420, 200), 'Not', fontsize=10, fontname='helv')     # tutarın içinden sütun sınırı geçer
    return doc.tobytes()


def _sutun_pt(en):
    """Excel sütun eni (karakter) → pt; Excel'in kendi çevirmesi (varsayılan yazı tipi 7 px)."""
    px = round(en * 12) if en < 1 else int(((256 * en + int(128 / 7)) / 256) * 7)
    return px * 72 / 96


def _resim_yerleri(veri, ws):
    """Gömülü resimlerin sekmedeki yeri ve boyutu, pt: [(x0, y0, en, boy, dosya uzantısı)]."""
    from openpyxl.utils import get_column_letter
    z = zipfile.ZipFile(io.BytesIO(veri))
    xml = z.read('xl/drawings/drawing1.xml').decode()
    # openpyxl öneksiz yazar (Excel "xdr:" önekiyle); ikisi de okunur.
    baglar = {}
    for iliski in re.findall(r'<Relationship [^>]*/>', z.read('xl/drawings/_rels/drawing1.xml.rels').decode()):
        baglar[re.search(r'Id="([^"]+)"', iliski).group(1)] = re.search(r'Target="([^"]+)"', iliski).group(1)
    sonuc = []
    x_ = r'(?:xdr:)?'
    for a in re.findall(rf'<{x_}oneCellAnchor>(.*?)</{x_}oneCellAnchor>', xml, re.S):
        c, coff, r, roff = (int(v) for v in re.search(
            rf'<{x_}col>(\d+)</{x_}col><{x_}colOff>(\d+)</{x_}colOff><{x_}row>(\d+)</{x_}row>'
            rf'<{x_}rowOff>(\d+)</{x_}rowOff>', a).groups())
        cx, cy = (int(v) for v in re.search(rf'<{x_}ext cx="(\d+)" cy="(\d+)"', a).groups())
        x = sum(_sutun_pt(ws.column_dimensions[get_column_letter(i)].width) for i in range(1, c + 1))
        y = sum(ws.row_dimensions[i].height for i in range(1, r + 1))
        dosya = baglar[re.search(r'r:embed="(rId\d+)"', a).group(1)]
        sonuc.append((x + coff / 12700, y + roff / 12700, cx / 12700, cy / 12700, dosya.rsplit('.', 1)[1]))
    return sonuc


def test_excel_belge_sayfalar_alt_alta_sirayla_ve_sayfa_sonu():
    import openpyxl
    veri, uyarilar = cevir.excel(_belge_pdf())
    kitap = openpyxl.load_workbook(io.BytesIO(veri))
    assert kitap.sheetnames == [cevir.BELGE_ADI, cevir.SAYFA_ADI] and uyarilar == []
    ws = kitap[cevir.BELGE_ADI]
    satir = {c.value: c.row for r in ws.iter_rows() for c in r if c.value is not None}
    assert satir['Rapor Basligi'] < satir['Kod'] < satir['A1'] < satir['A2'] < satir['Ikinci sayfa']
    # 1. sayfanın satırları sayfanın boyunu doldurur, sayfa sonu oradadır; 2. sayfa altında başlar.
    kesme = [b.id for b in ws.row_breaks.brk]
    assert len(kesme) == 1 and kesme[0] < satir['Ikinci sayfa']
    assert sum(ws.row_dimensions[i].height for i in range(1, kesme[0] + 1)) == pytest.approx(842, abs=0.5)
    # 2. sayfadaki metin, kendi sayfasındaki yerine göre (alt kenarı y≈83) oturur.
    ikinci = sum(ws.row_dimensions[i].height for i in range(kesme[0] + 1, satir['Ikinci sayfa'] + 1))
    assert 80 <= ikinci <= 88
    assert not ws.sheet_view.showGridLines
    # 2. sayfadaki ~640 pt'lik alt boşluk Excel'in satır sınırını (409 pt) aşmaz, bölünür.
    assert max(ws.row_dimensions[i].height for i in range(1, ws.max_row + 1)) <= 409


def test_excel_yan_yana_kayik_satirlar_ayni_satirda_metin_kesilmez():
    """Yan yana iki satırın alt kenarı 3 pt kayık: ayrı satır sınırı olsa sağdaki metin 3 pt'lik
    satıra düşer, Excel'de kesilir."""
    doc = fitz.open()
    p = doc.new_page()
    p.insert_text((50, 100), 'Sol etiket', fontsize=10, fontname='helv')
    p.insert_text((300, 103), 'Sag deger', fontsize=10, fontname='helv')
    ws = _xlsx(cevir.excel(doc.tobytes())[0], cevir.BELGE_ADI)
    h = {c.value: c for r in ws.iter_rows() for c in r if c.value is not None}
    assert h['Sol etiket'].row == h['Sag deger'].row
    assert ws.row_dimensions[h['Sag deger'].row].height >= 10


def test_excel_ayni_yere_dusen_metin_kaybolmaz():
    """Üst üste binen iki satır (olmaması beklenir): ikincisi sağdaki boş hücreye, yer yoksa
    dolu hücrenin metnine eklenir; metin düşmez."""
    import openpyxl
    stil = ('Arial', 10.0, False, False, '000000')
    kutu = (50.0, 90.0, 120.0, 102.0)
    sayfa = {'en': 595.0, 'boy': 842.0, 'tablolar': [], 'resimler': [],
             'satirlar': [(kutu, [(f'metin {i}', stil)]) for i in range(6)]}
    ws = openpyxl.Workbook().active
    cevir._belge_sayfasi(ws, [sayfa], 'tr', 200)
    hepsi = ' '.join(str(c.value) for r in ws.iter_rows() for c in r if c.value is not None)
    assert all(f'metin {i}' in hepsi for i in range(6))


def test_excel_belge_tablo_izgarada_kenarli_tutar_sayi():
    ws = _xlsx(cevir.excel(_belge_pdf())[0], cevir.BELGE_ADI)
    hucre = {c.value: c for r in ws.iter_rows() for c in r if c.value is not None}
    assert hucre[10].row == hucre['A1'].row and hucre[10].column == hucre['Kod'].column + 1
    assert hucre[10].number_format == '#,##0.00' and hucre[20].row == hucre['A2'].row
    for h in (hucre['Kod'], hucre[10], hucre['A2']):
        assert h.border.top.style and h.border.bottom.style and h.border.left.style and h.border.right.style


def test_excel_belge_karisik_bicimli_satir_zengin_metin():
    from openpyxl.cell.rich_text import CellRichText
    ws = _xlsx(cevir.excel(_belge_pdf())[0], cevir.BELGE_ADI, zengin=True)
    zengin = [c.value for r in ws.iter_rows() for c in r if isinstance(c.value, CellRichText)]
    assert len(zengin) == 1 and str(zengin[0]) == 'Toplam: 1.250,00 TL'
    kalin = [(b.text, bool(b.font.b)) for b in zengin[0]]
    assert kalin[0] == ('Toplam:', True) and kalin[-1][1] is False and kalin[-1][0].endswith('1.250,00 TL')
    # Tek biçimli satırın yazı tipi hücrede.
    baslik = next(c for r in ws.iter_rows() for c in r if c.value == 'Rapor Basligi')
    assert baslik.font.b and baslik.font.sz == 16


def test_excel_belge_tek_basina_tutar_sayi_ve_tasmasin_diye_birlesik():
    ws = _xlsx(cevir.excel(_belge_pdf())[0], cevir.BELGE_ADI)
    h = next(c for r in ws.iter_rows() for c in r if c.value == pytest.approx(3400.5))
    assert h.number_format == '#,##0.00'
    aralik = next(m for m in ws.merged_cells.ranges if m.min_row == h.row and m.min_col == h.column)
    from openpyxl.utils import get_column_letter
    en = sum(_sutun_pt(ws.column_dimensions[get_column_letter(i)].width) for i in range(aralik.min_col, aralik.max_col + 1))
    assert en >= fitz.get_text_length('3.400,50', 'helv', 10)


def test_excel_belge_resim_pdfteki_yerinde_ve_boyunda():
    veri = cevir.excel(_belge_pdf())[0]
    ws = _xlsx(veri, cevir.BELGE_ADI)
    (x, y, en, boy, uzanti), = _resim_yerleri(veri, ws)
    assert x == pytest.approx(RESIM_KUTUSU.x0, abs=1.5) and y == pytest.approx(RESIM_KUTUSU.y0, abs=1)
    assert en == pytest.approx(RESIM_KUTUSU.width, abs=0.1) and boy == pytest.approx(RESIM_KUTUSU.height, abs=0.1)
    assert uzanti == 'png'


def test_excel_fatura_kutusu_satir_satir_kalin_etiketli(ornek):
    """Çerçeveli kutu (tek hücreli tablo): üç satırı ayrı satır, etiketleri kalın, zemini PDF'teki gibi."""
    from openpyxl.cell.rich_text import CellRichText
    ws = _xlsx(cevir.excel(ornek('chrome-fatura.pdf'))[0], cevir.BELGE_ADI, zengin=True)
    kutu = next(c for r in ws.iter_rows() for c in r if isinstance(c.value, CellRichText) and 'Fatura No' in str(c.value))
    satirlar = str(kutu.value).split('\n')
    assert len(satirlar) == 3 and satirlar[0].startswith('Fatura No:') and satirlar[1].startswith('Müşteri:')
    assert [b.font.b for b in kutu.value[:2]] == [True, False]
    assert kutu.fill.fill_type == 'solid' and kutu.alignment.wrap_text
    tutar = next(c for r in ws.iter_rows() for c in r if c.value == 3355)
    assert tutar.alignment.horizontal == 'right' and tutar.number_format == '#,##0.00 "TL"'


def test_excel_ekstre_belgede_butun_hareketler_sirayla(ornek):
    ws = _xlsx(cevir.excel(ornek('chrome-ekstre.pdf'))[0], cevir.BELGE_ADI)
    tarihler = [c.value for r in ws.iter_rows() for c in r if isinstance(c.value, datetime)]
    assert len(tarihler) == 110 and tarihler == sorted(tarihler)
    assert len(ws.row_breaks.brk) == len(fitz.open(stream=ornek('chrome-ekstre.pdf'))) - 1


def test_excel_taranmis_belge_resim_olarak_uyarir():
    doc = fitz.open()
    p = doc.new_page()
    p.insert_image(p.rect, stream=_renkli_png(300, 420))
    veri, uyarilar = cevir.excel(doc.tobytes())
    assert any('seçilebilir metin yok' in u and 'resim olarak' in u for u in uyarilar)
    ws = _xlsx(veri, cevir.BELGE_ADI)
    assert len(_resim_yerleri(veri, ws)) == 1
    assert not any(c.value is not None for r in ws.iter_rows() for c in r)


def _medya_boyu(veri):
    with zipfile.ZipFile(io.BytesIO(veri)) as z:
        return sum(i.file_size for i in z.infolist() if i.filename.startswith('xl/media/'))


def _fotografli_pdf():
    doc = fitz.open()
    p = doc.new_page()
    p.insert_text((50, 50), 'Fotograf', fontsize=12, fontname='helv')
    p.insert_image(fitz.Rect(50, 70, 545, 790), stream=_gurultu_jpeg(700, 1000))
    return doc.tobytes()


def test_excel_fotograf_jpeg_ve_sinir_asilinca_kucultulur():
    veri = _fotografli_pdf()
    tam, uyari = cevir.excel(veri)
    assert uyari == []
    assert _resim_yerleri(tam, _xlsx(tam, cevir.BELGE_ADI))[0][4] in ('jpeg', 'jpg')
    kucuk, uyari = cevir.excel(veri, azami=len(tam) // 2)    # dosya her yazımda birkaç bayt oynuyor
    assert len(kucuk) < len(tam) and any('küçültüldü' in u for u in uyari)
    # Yer ve boyut değişmez; yalnız çözünürlük.
    assert _resim_yerleri(kucuk, _xlsx(kucuk, cevir.BELGE_ADI))[0][:4] == pytest.approx(
        _resim_yerleri(tam, _xlsx(tam, cevir.BELGE_ADI))[0][:4])
    # Hiç sığmıyorsa en küçük çözünürlükle döner (sınırı uç söyler, 413). Dosyanın kendisi değil
    # gömülü resim karşılaştırılır: kitabın kayıt saati yüzünden aynı içerik 1 bayt oynayabiliyor.
    en_kucuk, uyari = cevir.excel(veri, azami=1)
    assert _medya_boyu(en_kucuk) <= _medya_boyu(kucuk) < _medya_boyu(tam)
    assert any('küçültüldü' in u for u in uyari)


def test_excel_saydam_resim_png_kalir():
    doc = fitz.open()
    p = doc.new_page()
    p.insert_text((50, 50), 'Logo', fontsize=12, fontname='helv')
    p.insert_image(fitz.Rect(50, 70, 250, 200), stream=_renkli_png(400, 260, saydam=True))
    veri = cevir.excel(doc.tobytes())[0]
    assert _resim_yerleri(veri, _xlsx(veri, cevir.BELGE_ADI))[0][4] == 'png'


@pytest.mark.parametrize('metin, yerel, beklenen, bicim', [
    ('1.250,00 TL', 'tr', 1250.0, '#,##0.00 "TL"'),
    ('-3.792,50', 'tr', -3792.5, '#,##0.00'),
    ('−12,5', 'tr', -12.5, '#,##0.0'),
    ('(1.000,00)', 'tr', -1000.0, '#,##0.00'),
    ('₺85,50', 'tr', 85.5, '"₺"#,##0.00'),
    ('1.250', 'tr', 1250, '#,##0'),
    ('1.250', 'en', 1.25, '#,##0.000'),
    ('1,250.75', 'en', 1250.75, '#,##0.00'),
    ('$1,250.75', 'en', 1250.75, '"$"#,##0.00'),
    ('42', 'tr', 42, '#,##0'),
    ('%18', 'tr', 0.18, '0%'),
    ('%18,5', 'tr', 0.185, '0.0%'),
    ('20%', 'en', 0.2, '0%'),
    ('01.10.2025', 'tr', datetime(2025, 10, 1), 'dd.mm.yyyy'),
    ('01.10.2025 14:30', 'tr', datetime(2025, 10, 1, 14, 30), 'dd.mm.yyyy hh:mm'),
    ('2025-10-01', 'tr', datetime(2025, 10, 1), 'yyyy-mm-dd'),
])
def test_deger_sayi_tarih_yuzde(metin, yerel, beklenen, bicim):
    v, b = cevir.deger(metin, yerel)
    if beklenen is None:
        assert (v, b) == (metin, None)
    else:
        assert v == pytest.approx(beklenen) if isinstance(beklenen, float) else v == beklenen
        assert b == bicim


@pytest.mark.parametrize('metin', [
    '1234567890',               # VKN: kimlik numarası sayı olmaz
    '0012',                     # baştaki sıfır kaybolmasın
    'TR12 0001 2345',           # IBAN parçası
    '31.02.2025',               # geçersiz tarih
    '01/10/2025',               # İngilizce belgede ay / gün belirsiz (aşağıda en ile)
    '12,50 TL ₺',
    'Adet 2',
    '1.2.3',
    '1234567890123456,5',       # 15 haneden uzun
])
def test_deger_metin_kalanlar(metin):
    assert cevir.deger(metin, 'en' if '/' in metin else 'tr') == (metin, None)


def test_yerel_cogunluktan_tarih_sayilmaz():
    assert cevir._yerel(['1.250,00', '85,50', '01.10.2025', '01.11.2025', '02.11.2025']) == 'tr'
    assert cevir._yerel(['1,250.00', '85.50', '3.25']) == 'en'
    assert cevir._yerel(['01.10.2025', '02.10.2025']) == 'tr'


# ---------------------------------------------------------------- yazı ve boşluk (Chrome PDF'leri)

def _bosluk_ayri_pdf():
    """Chrome / Skia gibi: sözcükler bir yazı tipinden, aradaki boşluk başka bir yazı tipinden
    çizilir; MuPDF boşluğu ayrı bir parça (span) olarak verir."""
    doc = fitz.open()
    page = doc.new_page()
    x = 72
    for i, sozcuk in enumerate(['Bir', 'iki', 'uc', 'dort']):
        if i:
            page.insert_text((x, 100), ' ', fontname='cour', fontsize=12)
            x += fitz.get_text_length(' ', fontname='cour', fontsize=12)
        page.insert_text((x, 100), sozcuk, fontname='helv', fontsize=12)
        x += fitz.get_text_length(sozcuk, fontname='helv', fontsize=12)
    return doc.tobytes()


def test_word_ayri_parcadaki_sozcuk_boslugu_korunur():
    veri = _bosluk_ayri_pdf()
    satir = fitz.open(stream=veri)[0].get_text('rawdict')['blocks'][0]['lines'][0]
    assert [''.join(c['c'] for c in s['chars']) for s in satir['spans']][:3] == ['Bir', ' ', 'iki']
    metin = ' | '.join(p.text for p in _docx(cevir.word(veri)[0]).paragraphs if p.text.strip())
    assert 'Bir iki uc dort' in metin


def _type3_pdf():
    """İki Type3 yazı tipli sayfa: tanımlarında aile, kalınlık ve eğim yazılı (Chrome böyle yazar)."""
    def yazi_tipi(no, tanim_no):
        return (f'{no} 0 obj <</Type/Font/Subtype/Type3/FontBBox[0 0 500 700]'
                f'/FontMatrix[0.001 0 0 0.001 0 0]/CharProcs<</H 9 0 R/e 9 0 R/l 9 0 R/o 9 0 R>>'
                f'/Encoding<</Type/Encoding/Differences[72/H 101/e 108/l 111/o]>>/FirstChar 72'
                f'/LastChar 111/Widths[{" ".join(["500"] * 40)}]/FontDescriptor {tanim_no} 0 R'
                f'/Resources<<>>>> endobj\n')
    icerik = b'BT /F1 24 Tf 72 700 Td (Hello) Tj ET BT /F2 12 Tf 72 600 Td (Hello) Tj ET'
    cizim = b'500 0 0 0 450 700 d1 0 0 450 700 re f'
    ham = (b'%PDF-1.4\n1 0 obj <</Type/Catalog/Pages 2 0 R>> endobj\n'
           b'2 0 obj <</Type/Pages/Kids[3 0 R]/Count 1>> endobj\n'
           b'3 0 obj <</Type/Page/Parent 2 0 R/MediaBox[0 0 595 842]'
           b'/Resources<</Font<</F1 5 0 R/F2 6 0 R>>>>/Contents 4 0 R>> endobj\n'
           + b'4 0 obj <</Length %d>> stream\n' % len(icerik) + icerik + b'\nendstream endobj\n'
           + yazi_tipi(5, 7).encode() + yazi_tipi(6, 8).encode()
           + b'7 0 obj <</Type/FontDescriptor/FontFamily(Inter)/FontName/ABCDEF+Inter-Bold'
             b'/FontWeight 700/Flags 32/ItalicAngle 0/FontBBox[0 0 500 700]>> endobj\n'
           + b'8 0 obj <</Type/FontDescriptor/FontFamily(Merriweather)/FontName/GHIJKL+Merriweather-Italic'
             b'/FontWeight 400/Flags 34/ItalicAngle -12/FontBBox[0 0 500 700]>> endobj\n'
           + b'9 0 obj <</Length %d>> stream\n' % len(cizim) + cizim + b'\nendstream endobj\ntrailer <</Root 1 0 R>>\n%%EOF\n')
    return fitz.open(stream=ham).tobytes()       # MuPDF xref tablosunu kurar


def test_word_type3_yazi_tipinin_ailesi_ve_kalinligi_tanimindan():
    veri = _type3_pdf()
    parcalar = [s for b in fitz.open(stream=veri)[0].get_text('dict')['blocks'] for l in b['lines'] for s in l['spans']]
    assert [s['font'][:5] for s in parcalar] == ['Type3', 'Type3'] and all(s['flags'] & 16 == 0 for s in parcalar)
    d = _docx(cevir.word(veri)[0])
    kosular = [r for p in d.paragraphs for r in p.runs if r.text.strip()]
    assert [(r.text, r.font.name, bool(r.bold), bool(r.italic)) for r in kosular] == [
        ('Hello', 'Arial', True, False), ('Hello', 'Times New Roman', False, True)]


@pytest.mark.parametrize('ad, bayrak, beklenen', [
    ('Calibri-Bold', 16, 'Calibri'),
    ('TimesNewRomanPSMT', 0, 'Times New Roman'),
    ('ArialMT', 0, 'Arial'),
    ('ABCDEF+Helvetica-Oblique', 2, 'Helvetica'),
    ('Segoe UI', 0, 'Segoe UI'),
    ('TrebuchetMS-Bold', 16, 'Trebuchet MS'),
    ('CenturyGothic', 0, 'Century Gothic'),
    ('IBM Plex Sans', 0, 'Arial'),           # web yazı tipi: çoğu bilgisayarda yok
    ('IBM Plex Mono', 0, 'Courier New'),
    ('Merriweather', 4, 'Times New Roman'),
    ('Roboto Slab', 4, 'Times New Roman'),
    ('PT Sans', 0, 'Arial'),
    ('', 0, 'Arial'),
    # iText'in sık kullandığı ArialUnicodeMS: "Unicode" içindeki "code" Courier New'e düşürüyordu (1.19–1.30).
    ('OMERTA+ArialUnicodeMS', 4, 'Arial'),
    ('ArialUnicodeMS', 0, 'Arial'),
    ('HelveticaNeue-Light', 0, 'Helvetica Neue'),
    ('ArialNarrow-Bold', 16, 'Arial Narrow'),
    ('SourceCodePro-Regular', 0, 'Courier New'),
    ('FiraCode', 0, 'Courier New'),
    ('DejaVuSansMono', 0, 'Courier New'),
    ('UnicodeSans', 0, 'Arial'),
])
def test_yazi_tipi_adi_yaygin_ya_da_turune_gore_esi(ad, bayrak, beklenen):
    assert cevir.yazi_tipi_adi(ad, bayrak) == beklenen


def test_excel_metnin_altindaki_resim_de_gelir():
    """Üstüne metin binen resmi (kaşe, filigran) pdf2docx "yüzen" resim olarak ayrı tutuyor."""
    doc = fitz.open()
    p = doc.new_page()
    p.insert_image(fitz.Rect(50, 100, 250, 200), stream=_renkli_png())
    p.insert_text((60, 150), 'Kase ustunde yazi', fontsize=12, fontname='helv')
    p.insert_text((60, 300), 'Alt satir', fontsize=12, fontname='helv')
    veri = cevir.excel(doc.tobytes())[0]
    ws = _xlsx(veri, cevir.BELGE_ADI)
    (x, y, en, boy, _), = _resim_yerleri(veri, ws)
    assert (x, y, en, boy) == pytest.approx((75, 100, 150, 100), abs=1.5)   # oranı korunur, kutuda ortalı
    assert 'Kase ustunde yazi' in {c.value for r in ws.iter_rows() for c in r}


# ---------------------------------------------------------------- ayrışık harf, taşan karakter (1.31)

def _metin_word(veri):
    return ''.join(p.text for p in _docx(veri).paragraphs) + ''.join(
        c.text for t in _docx(veri).tables for r in t.rows for c in r.cells)


def test_ayrisik_harf_tek_harfe_birlesir_word_ve_excel():
    """Ölçüldü 10.12.2026: kullanıcının bir PDF'inde "O" + U+0308 gibi ayrışık harfler; Excel işareti ayrı
    gösteriyordu, aramada bulunmuyordu. MuPDF ayrışık yazılmış metni ayrışık verir (htmlbox da öyle yazar)."""
    import unicodedata
    ayrisik = 'O\u0308rnek go\u0308ru\u0308s\u0327 ve o\u0308lc\u0327u\u0308m'
    doc = fitz.open()
    p = doc.new_page()
    p.insert_htmlbox(fitz.Rect(50, 50, 500, 100), ayrisik)
    veri = doc.tobytes()
    assert sum(map(unicodedata.combining, fitz.open(stream=veri)[0].get_text())) > 0   # kaynak gerçekten ayrışık
    beklenen = unicodedata.normalize('NFC', ayrisik)
    hucreler = [c.value for r in _xlsx(cevir.excel(veri)[0], cevir.BELGE_ADI).iter_rows() for c in r if c.value]
    assert hucreler == [beklenen]
    word = _metin_word(cevir.word(veri)[0])
    assert beklenen in word and not any(unicodedata.combining(ch) for ch in word)


def _tasan_bosluklu_tablo():
    """iText gibi: miktar ve fiyat tek metin nesnesinde, aradaki boşluk (TJ) sütun çizgisinin üstünde.
    MuPDF ikisini boşluklu tek satır veriyor; pdf2docx o satırı fiyat hücresine de koyuyordu."""
    doc = fitz.open()
    p = doc.new_page()
    sinir = 170.0
    p.insert_text((0, 0), ' ', fontsize=1, fontname='helv')          # yazı tipini sayfaya kaydeder
    ek = []
    for i, satir in enumerate([['Miktar', 'Fiyat'], ['10', '$20,000.00'], ['1', '$12,500.00']]):
        y = 150 + (i + 1) * 22 - 7
        for j in range(2):
            p.draw_rect(fitz.Rect(50 + j * 120, 150 + i * 22, 50 + (j + 1) * 120, 150 + (i + 1) * 22),
                        color=(0, 0, 0), width=0.8)
        x0 = sinir - 3.8 - fitz.get_text_length(satir[0], 'helv', 10)
        ek.append(f'BT /helv 10 Tf 1 0 0 1 {x0:.2f} {842 - y:.2f} Tm [({satir[0]}) -600 ({satir[1]})] TJ ET')
    xref = p.get_contents()[-1]
    doc.update_stream(xref, doc.xref_stream(xref) + ('\n' + '\n'.join(ek)).encode())
    return doc.tobytes()


def test_komsu_hucreye_tasan_karakter_o_hucreye_yazilmaz():
    veri = _tasan_bosluklu_tablo()
    xlsx = cevir.excel(veri)[0]
    assert [[c.value for c in r] for r in _xlsx(xlsx).iter_rows()] == [
        ['Miktar', 'Fiyat'], [10, 20000], [1, 12500]]
    belge = [c.value for r in _xlsx(xlsx, cevir.BELGE_ADI).iter_rows() for c in r if c.value is not None]
    assert belge == ['Miktar', 'Fiyat', 10, 20000, 1, 12500]
    hucreler = [c.text.strip() for t in _docx(cevir.word(veri)[0]).tables for r in t.rows for c in r.cells]
    assert hucreler == ['Miktar', 'Fiyat', '10', '$20,000.00', '1', '$12,500.00']


def test_hicbir_hucreye_dusmeyen_karakter_atilmaz():
    """Ortası başka bir hücrede olan karakter atılır; hiçbir hücreye düşmeyen (tablonun dışı) kalır.
    pdf2docx tablo dışına taşan yazıyı hücreye zaten koymuyor (ölçüldü 10.12.2026); kural bu yüzden
    gerçek çözümleme nesnesine elle eklenen karakterle sınanır."""
    from pdf2docx.text.Char import Char
    from pdf2docx.text.TextSpan import TextSpan
    cz = cevir._cozumle(_tasan_bosluklu_tablo())
    try:
        tablo = next(b for s in cz.sayfalar() for bl in s.sections for st in bl for b in st.blocks
                     if type(b).__name__ == 'TableBlock')
        fiyat = list(tablo)[2][1]                                   # son satırın Fiyat hücresi
        parca = next(p for b in fiyat.blocks for l in b.lines for p in l.spans if isinstance(p, TextSpan) and p.chars)
        y0, y1 = parca.chars[0].bbox[1], parca.chars[0].bbox[3]
        parca.chars.append(Char({'c': 'X', 'bbox': (300, y0, 305, y1)}))     # tablonun sağında (sınır 290)
        parca.chars.append(Char({'c': 'Y', 'bbox': (100, y0, 105, y1)}))     # Miktar hücresinin içinde
        cevir._hucre_tasmalari(cz.cv)
        assert parca.text.endswith('X') and 'Y' not in parca.text
    finally:
        cz.cv.close()
