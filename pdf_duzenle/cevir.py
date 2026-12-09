"""PDF → Word / Excel çevirme. Flask'a bağımlı değildir.

    word(pdf)  -> (docx baytları, uyarılar)
    excel(pdf) -> (xlsx baytları, uyarılar)

Çözümleme pdf2docx (MIT, Artifex) ile: sayfa düzeni, paragraflar, resimler ve tablolar
(çizgili ve çizgisiz). Ölçüm, 26.11.2026: PyMuPDF'in kendi tablo bulucusu çizgisiz
tabloda sözcükleri bölüyor; pdf2docx'inki banka ekstresinde hücre hücre doğru. Bu yüzden
Excel de aynı çözümlemeden yazılır (docs/cevirme.md).

pdf2docx OpenCV ve NumPy'ı da çeker (ağır): yalnız çevirmede, işlev içinde yüklenir;
düzenleyicinin öbür istekleri bu yükü taşımaz.

PDF de çıkan dosya da yalnız istek belleğinde işlenir, diske yazılmaz.
"""
import io
import logging
import re
import time
import unicodedata
from datetime import datetime

from pdf_duzenle import motor

log = logging.getLogger(__name__)

# Bir istekte çözümlemeye ayrılan süre. Vercel işlevi 300 sn'de kesiliyor (vercel.json).
# Ölçüm, 26.11.2026, önizleme (fra1, 1 vCPU): 30 sayfalık ekstre Word'e 61 sn, Excel'e
# 27 sn; Word'de yazım çözümleme kadar sürüyor. Aşılırsa yarım dosya gönderilmez,
# kullanıcıya söylenir.
SURE_BUTCESI = 120.0
AZAMI_HUCRE = 32_767          # Excel hücresinin üst sınırı
SAYFA_ADI = 'Tablolar'

_yuklu = None


def _yukle():
    """pdf2docx'i ilk çevirmede yükler.

    pdf2docx yüklenirken kök kaydediciye `logging.basicConfig(level=INFO)` uyguluyor
    (kök kaydedicide işleyici yoksa). Uygulamanın log düzeyi değişmesin diye
    yükleme anında köke geçici bir boş işleyici konur, sonra kaldırılır.
    """
    global _yuklu
    if _yuklu is None:
        kok = logging.getLogger()
        bos = logging.NullHandler()
        kok.addHandler(bos)
        try:
            from pdf2docx import Converter
            from pdf2docx.common import docx as p2d_docx
        finally:
            kok.removeHandler(bos)
        # pdf2docx bağlantıyı bir w:r içine yazıyor (w:r > w:hyperlink > w:r); OOXML
        # şemasına aykırı (ölçüldü, 0.5.13). Bağlantı paragrafın doğrudan çocuğu olur.
        p2d_docx.add_hyperlink = _baglanti_ekle
        _yazi_yamalari()
        _yuklu = Converter
    return _yuklu


# ---------------------------------------------------------------- yazı ve boşluk yamaları
# Ölçüm, 26.11.2026, Chrome'dan yazdırılmış 22 sayfalık bir web sayfası (docs/cevirme.md):
#  * Sözcük arası boşluk ayrı bir parçada (Chrome / Skia boşluğu ayrı bir Type3 yazı
#    tipinden çiziyor). pdf2docx yalnız boşluk olan parçayı atıyor → "sözcüklerbirbirineyapışık".
#  * Yazı tipleri Type3: MuPDF adlarını "Type3 (9 0 R)" diye veriyor, kalın / eğik bayrağı
#    boş. Word bu adı tanımıyor, Times'a düşüyor; başlıklar kalınlığını kaybediyor. Oysa
#    yazı tipinin tanımında (FontDescriptor) aile ("IBM Plex Sans") ve kalınlık (700) var.
#  * Web yazı tipleri (IBM Plex, Inter, Roboto…) çoğu bilgisayarda yok; Word rastgele bir
#    yazı tipine düşüyor. Yaygın olmayan aile türüne göre Arial / Times New Roman /
#    Courier New'e eşlenir (görünüm her bilgisayarda aynı kalsın).

YAYGIN_YAZI_TIPLERI = {a.lower(): a for a in (
    'Arial', 'Arial Narrow', 'Arial Black', 'Helvetica', 'Helvetica Neue', 'Times New Roman', 'Times',
    'Calibri', 'Calibri Light', 'Cambria', 'Candara', 'Consolas', 'Constantia', 'Corbel', 'Aptos',
    'Courier New', 'Courier', 'Georgia', 'Verdana', 'Tahoma', 'Trebuchet MS', 'Segoe UI',
    'Garamond', 'Book Antiqua', 'Palatino Linotype', 'Century Gothic', 'Lucida Console',
    'Symbol', 'Wingdings')}
_EGIK, _TIRNAKLI, _ESEN, _KALIN = 2, 4, 8, 16        # MuPDF yazı bayrakları (span['flags'])
_TYPE3 = re.compile(r'^Type3 \((\d+) 0 R\)$')
_ALT_KUME = re.compile(r'^[A-Z]{6}\+')


def yazi_tipi_adi(ad, bayrak):
    """Word'e / Excel'e yazılacak yazı tipi: yaygınsa kendisi ("Calibri-Bold", "TimesNewRomanPSMT" de
    tanınır), adı yaygın bir aileyle başlıyorsa o aile ("ArialUnicodeMS" → Arial), değilse türüne
    göre yaygın bir eşi."""
    temiz = _ALT_KUME.sub('', ad or '').strip()
    kok = re.sub(r'(PS)?MT$', '', re.split(r'[-,]', temiz)[0])
    for aday in (temiz, kok, re.sub(r'(?<=[a-z])(?=[A-Z])', ' ', kok)):
        if aday.lower() in YAYGIN_YAZI_TIPLERI:
            return YAYGIN_YAZI_TIPLERI[aday.lower()]
    # Sözcüklerine ayrılmış ad: "ArialUnicodeMS" → Arial, Unicode, MS. Tür sözcükleri de bunlardan
    # aranır: ölçüldü 10.12.2026, "Unicode" içindeki "code" ArialUnicodeMS'li PDF'leri (iText'in sık
    # kullandığı yazı tipi) 1.19'dan beri Courier New'e düşürüyordu.
    sozcukler = re.findall(r'[A-Z]+(?![a-z])|[A-Z]?[a-z]+|\d+', kok)
    for n in range(len(sozcukler) - 1, 0, -1):
        aile = ' '.join(sozcukler[:n]).lower()
        if aile in YAYGIN_YAZI_TIPLERI:
            return YAYGIN_YAZI_TIPLERI[aile]
    kucuk = [s.lower() for s in sozcukler]
    if bayrak & _ESEN or any(s in ('mono', 'courier', 'code') or s.startswith('consol') for s in kucuk):
        return 'Courier New'
    if bayrak & _TIRNAKLI or (any(k in kucuk for k in ('serif', 'times', 'roman', 'georgia', 'garamond'))
                              and 'sans' not in kucuk):
        return 'Times New Roman'
    return 'Arial'


def _anahtar(doc, xref, ad):
    try:
        tur, deger = doc.xref_get_key(xref, ad)
    except Exception:
        return None
    return None if tur in ('null', None) else deger


def _type3_tanimi(doc, xref):
    """Type3 yazı tipinin FontDescriptor'ından aile adı ve MuPDF bayrakları; okunamazsa None."""
    tanim = _anahtar(doc, xref, 'FontDescriptor')
    if not tanim or not tanim.endswith(' 0 R'):
        return None
    dx = int(tanim.split()[0])
    aile = _anahtar(doc, dx, 'FontFamily') or ''
    ad = (_anahtar(doc, dx, 'FontName') or '').lstrip('/')
    ad = _ALT_KUME.sub('', ad)
    if not aile and not ad:
        return None
    bayrak = 0
    try:
        agirlik = float(_anahtar(doc, dx, 'FontWeight') or 0)
    except ValueError:
        agirlik = 0
    if agirlik >= 600 or re.search(r'(?i)bold|black|heavy|semibold|demibold', ad):
        bayrak |= _KALIN
    try:
        egim = float(_anahtar(doc, dx, 'ItalicAngle') or 0)
    except ValueError:
        egim = 0
    if egim or re.search(r'(?i)italic|oblique', ad):
        bayrak |= _EGIK
    try:
        pdf_bayrak = int(_anahtar(doc, dx, 'Flags') or 0)
    except ValueError:
        pdf_bayrak = 0
    if pdf_bayrak & 1:                  # FixedPitch
        bayrak |= _ESEN
    if pdf_bayrak & 2:                  # Serif
        bayrak |= _TIRNAKLI
    return {'aile': aile or ad.split('-')[0], 'bayrak': bayrak}


def _type3_duzelt(doc, bloklar):
    onbellek = {}
    for b in bloklar:
        for satir in b.get('lines', ()):
            for parca in satir.get('spans', ()):
                m = _TYPE3.match(parca.get('font') or '')
                if not m:
                    continue
                xref = int(m.group(1))
                if xref not in onbellek:
                    onbellek[xref] = _type3_tanimi(doc, xref)
                t = onbellek[xref]
                if t:
                    parca['font'] = t['aile']
                    parca['flags'] = (parca.get('flags') or 0) | t['bayrak']
    return bloklar


def _harfleri_birlestir(bloklar):
    """Ayrışık yazılmış harfi tek harfe birleştirir: "O" + U+0308 → "Ö", "s" + U+0327 → "ş" (NFC).

    Ölçüldü 10.12.2026: kullanıcının bir PDF'inde dört sözcük ayrışık (yapıştırılmış metin olabilir);
    MuPDF işareti ayrı karakter veriyor, Excel ayrı işaret gösteriyor, aranınca bulunmuyordu.
    Ham karakter düzeyinde yapılır: Word de Excel de bu çözümlemeden yazılır."""
    for b in bloklar:
        for satir in b.get('lines', ()):
            onceki = None
            for parca in satir.get('spans', ()):
                kalan = []
                for k in parca.get('chars', ()):
                    c = k.get('c') or ''
                    if c and onceki is not None and all(unicodedata.combining(x) for x in c):
                        onceki['c'] = unicodedata.normalize('NFC', onceki['c'] + c)
                        a, b_ = onceki.get('bbox'), k.get('bbox')
                        if a and b_:
                            onceki['bbox'] = (min(a[0], b_[0]), min(a[1], b_[1]), max(a[2], b_[2]), max(a[3], b_[3]))
                        continue
                    kalan.append(k)
                    if c:
                        onceki = k
                parca['chars'] = kalan
    return bloklar


def _hucre_tasmalari(cv):
    """Tablo hücresine komşu hücreden taşan karakterleri ayıklar.

    Ölçüldü 10.12.2026: miktar "1"in ardındaki boşluk sütun çizgisini 4 pt aşınca pdf2docx satırı
    ("1 $12,500.00") yan hücreye de koyuyordu; fiyat sayı olmuyordu (Word, Tablolar, Belge).
    Karakter, ortası başka bir hücrenin içindeyse o hücreye aittir ve buradan atılır; hiçbir
    hücreye düşmüyorsa (tablonun dışına taşan yazı) yerinde kalır."""
    from pdf2docx.text.TextSpan import TextSpan

    def tablolar(bloklar):
        for b in bloklar:
            if type(b).__name__ == 'TableBlock':
                yield b
                for satir in b:
                    for h in satir:
                        if h is not None and not h.bbox.is_empty:
                            yield from tablolar(h.blocks)

    def icinde(r, x, y, pay=0.5):
        return r[0] - pay <= x <= r[2] + pay and r[1] - pay <= y <= r[3] + pay

    for sayfa in cv.pages:
        if not sayfa.finalized:
            continue
        for bolum in sayfa.sections:
            for sutun in bolum:
                for t in tablolar(sutun.blocks):
                    hucreler = [h for satir in t for h in satir if h is not None and not h.bbox.is_empty]
                    for h in hucreler:
                        kendi = tuple(h.bbox)
                        baskalari = [tuple(o.bbox) for o in hucreler if o is not h]
                        for b in h.blocks:
                            for satir in getattr(b, 'lines', None) or ():
                                degisti = False
                                for p in satir.spans:
                                    if not isinstance(p, TextSpan) or not p.chars:
                                        continue
                                    kalan = []
                                    for k in p.chars:
                                        x, y = (k.bbox[0] + k.bbox[2]) / 2, (k.bbox[1] + k.bbox[3]) / 2
                                        if icinde(kendi, x, y, 0.5) or not any(icinde(o, x, y, 0) for o in baskalari):
                                            kalan.append(k)
                                    if len(kalan) != len(p.chars):
                                        p.chars = kalan
                                        if kalan:
                                            p.update_bbox(p.cal_bbox())
                                        degisti = True
                                if degisti:
                                    kutu = None
                                    for p in satir.spans:
                                        if isinstance(p, TextSpan) and p.chars:
                                            kutu = p.bbox if kutu is None else kutu | p.bbox
                                    if kutu is not None:
                                        satir.update_bbox(kutu)


def _yazi_yamalari():
    from pdf2docx.image.ImageSpan import ImageSpan
    from pdf2docx.page.RawPageFitz import RawPageFitz
    from pdf2docx.text.Spans import Spans
    from pdf2docx.text.TextSpan import TextSpan

    def restore(self, raws):
        # pdf2docx 0.5.13 Spans.restore'un aynısı; yalnız boşluk parçası bir metin parçasının
        # ardındaysa atılmaz (satır başı / sonu boşluğunu satırın strip()'i yine siler).
        for raw_span in raws:
            if 'image' in raw_span:
                span = ImageSpan(raw_span)
            else:
                span = TextSpan(raw_span)
                if not span.text.strip() and not span.style:
                    onceki = self._instances[-1] if self._instances else None
                    if not (span.text and isinstance(onceki, TextSpan)):
                        span = None
            self.append(span)
        return self
    Spans.restore = restore

    asil_metin = RawPageFitz._preprocess_text

    def preprocess_text(self, **ayar):
        return _harfleri_birlestir(_type3_duzelt(self.page_engine.parent, asil_metin(self, **ayar)))
    RawPageFitz._preprocess_text = preprocess_text

    asil_bicim = TextSpan._set_text_format

    def set_text_format(self, docx_run):
        ad = self.font
        self.font = yazi_tipi_adi(ad, self.flags)
        try:
            asil_bicim(self, docx_run)
        finally:
            self.font = ad
    TextSpan._set_text_format = set_text_format


_GUVENLI_BAGLANTI = re.compile(r'(?i)^(https?://|mailto:)')


def _baglanti_ekle(paragraph, url, text):
    """pdf2docx'in `add_hyperlink` yerine. Yalnız http(s) ve e-posta bağlantısı taşınır:
    `file:` / UNC / `javascript:` gibi adresler Word'de tıklanınca zarar verebilir;
    onların metni düz yazı olarak kalır."""
    if not isinstance(url, str) or not _GUVENLI_BAGLANTI.match(url.strip()):
        return paragraph.add_run(text)
    from docx.opc.constants import RELATIONSHIP_TYPE
    from docx.oxml import OxmlElement
    from docx.oxml.ns import qn
    from docx.text.run import Run

    r_id = paragraph.part.relate_to(url.strip(), RELATIONSHIP_TYPE.HYPERLINK, is_external=True)
    baglanti = OxmlElement('w:hyperlink')
    baglanti.set(qn('r:id'), r_id)
    baglanti.set(qn('w:history'), '1')
    r = OxmlElement('w:r')
    rpr = OxmlElement('w:rPr')
    stil = OxmlElement('w:rStyle')
    stil.set(qn('w:val'), 'Hyperlink')
    rpr.append(stil)
    r.append(rpr)
    baglanti.append(r)
    paragraph._p.append(baglanti)
    run = Run(r, paragraph)
    run.text = text
    return run


class _Cozum:
    def __init__(self, cv, uyarilar, metin_var):
        self.cv = cv
        self.uyarilar = uyarilar
        self.metin_var = metin_var

    def sayfalar(self):
        return [p for p in self.cv.pages if p.finalized]


def _cozumle(veri, butce=SURE_BUTCESI):
    """PDF'i açar, denetler ve sayfa sayfa çözümler. Çözümlenemeyen sayfa atlanır ve
    uyarıya yazılır (pdf2docx'in kendi döngüsü bunu sessizce yapıyor)."""
    bas = time.monotonic()
    doc = motor._ac(veri)          # sayfa sınırı, şifre, boş belge
    try:
        if not (doc.permissions & motor.fitz.PDF_PERM_COPY):
            raise motor.PdfHatasi('Bu PDF\'in sahibi içeriğinin kopyalanmasına izin vermiyor.', kod='izin')
        metin_var = any(sayfa.get_text('text').strip() for sayfa in doc)
    finally:
        doc.close()

    Converter = _yukle()
    try:
        cv = Converter(stream=veri)
        ayar = cv.default_settings
        ayar.update(ignore_page_error=False, raw_exceptions=True, multi_processing=False)
        cv.load_pages().parse_document(**ayar)
    except motor.PdfHatasi:
        raise
    except Exception:
        log.exception('çevirme: belge çözümlenemedi')
        raise motor.PdfHatasi('PDF çevrilemedi: belgenin düzeni okunamadı.', kod='pdf')

    uyarilar = []
    atlanan = []
    for sayfa in cv.pages:
        if sayfa.skip_parsing:
            continue
        if time.monotonic() - bas > butce:
            cv.close()
            raise motor.PdfHatasi(f'Belge süre sınırı içinde çevrilemedi ({sayfa.id}/{len(cv.pages)} sayfa '
                                  'çözümlendi). Daha az sayfalı bir parçasıyla deneyin.', kod='sure')
        try:
            sayfa.parse(**ayar)
        except Exception:
            log.warning('çevirme: sayfa %d çözümlenemedi', sayfa.id + 1, exc_info=True)
            atlanan.append(sayfa.id + 1)
    if atlanan and len(atlanan) == len(cv.pages):
        cv.close()
        raise motor.PdfHatasi('PDF çevrilemedi: hiçbir sayfanın düzeni okunamadı.', kod='pdf')
    if atlanan:
        uyarilar.append('Şu sayfalar çevrilemedi ve dosyada yok: ' + ', '.join(map(str, atlanan)) + '.')
    _hucre_tasmalari(cv)
    return _Cozum(cv, uyarilar, metin_var)


# ---------------------------------------------------------------- Word

def word(veri, butce=SURE_BUTCESI):
    cz = _cozumle(veri, butce)
    from docx import Document
    try:
        belge = Document()
        oz = belge.core_properties
        # python-docx şablonunun "python-docx" yazar / açıklama değerleri dosyaya geçmesin.
        oz.author = oz.last_modified_by = oz.comments = oz.title = oz.subject = oz.keywords = ''
        oz.created = oz.modified = datetime.now()
        for sayfa in cz.sayfalar():
            sayfa.make_docx(belge)
        cikti = io.BytesIO()
        belge.save(cikti)
    except Exception:
        log.exception('çevirme: Word dosyası yazılamadı')
        raise motor.PdfHatasi('Word dosyası oluşturulamadı. Beklenmeyen bir hata oldu.', kod='pdf')
    finally:
        cz.cv.close()
    uyarilar = list(cz.uyarilar)
    if not cz.metin_var:
        uyarilar.append('PDF\'te seçilebilir metin yok (taranmış belge olabilir): sayfalar Word\'e '
                        'resim olarak aktarıldı, metin düzenlenemez.')
    return cikti.getvalue(), uyarilar


# ---------------------------------------------------------------- Excel

def _tablolar(cz):
    """Belge sırasıyla [(sayfa no, sayfadaki sıra, sayfadaki tablo sayısı, TableBlock)].
    Tek satırlı ya da tek sütunlu "tablo" (çerçeveli metin kutusu) alınmaz."""
    sonuc = []
    for sayfa in cz.sayfalar():
        bloklar = [t for bolum in sayfa.sections for sutun in bolum
                   for t in sutun.blocks.table_blocks if t.num_rows >= 2 and t.num_cols >= 2]
        for i, t in enumerate(bloklar):
            sonuc.append((sayfa.id + 1, i, len(bloklar), t))
    return sonuc


def _hucre_metni(hucre):
    if not hucre:
        return None             # birleştirilmiş hücrenin örttüğü yer
    metin = hucre.text or ''
    metin = metin.replace('<image>', '').replace('<NEST TABLE>', '')
    return '\n'.join(s.strip() for s in metin.splitlines() if s.strip())


def _izgara(t):
    """TableBlock → satır listesi; her hücre (metin, (satır, sütun) kaplaması) ya da None."""
    satirlar = []
    for satir in t:
        satirlar.append([(_hucre_metni(h), tuple(h.merged_cells)) if h else None for h in satir])
    return satirlar


def _sutun_sinirlari(t):
    ilk = list(t)[0]
    return [round(h.bbox[0]) for h in ilk if h and h.bbox] + [round(t.bbox[2])]


def _basliklar(satir):
    return [h[0] if h else None for h in satir]


def _grupla(tablolar):
    """Sayfalara bölünmüş aynı tabloyu birleştirir (kullanıcı kararı, 26.11.2026).

    Birleşir: sütun sayısı aynı ve (a) ilk satırı grubun başlığıyla aynı — tekrarlanan
    başlık atlanır — ya da (b) tablo sayfasının ilk tablosu, önceki sayfanın son tablosunun
    devamı ve sütun sınırları 3 pt içinde aynı."""
    gruplar = []
    onceki = None
    for sayfa, sira, adet, t in tablolar:
        izgara = _izgara(t)
        sinir = _sutun_sinirlari(t)
        g = gruplar[-1] if gruplar else None
        if g and onceki and t.num_cols == g['sutun']:
            ayni_baslik = _basliklar(izgara[0]) == g['baslik']
            devam = (sira == 0 and onceki[0] == sayfa - 1 and onceki[1] == onceki[2] - 1
                     and len(sinir) == len(g['sinir'])
                     and all(abs(a - b) <= 3 for a, b in zip(sinir, g['sinir'])))
            if ayni_baslik and onceki[0] != sayfa:
                g['satirlar'].extend(izgara[1:])
                onceki = (sayfa, sira, adet)
                continue
            if devam:
                g['satirlar'].extend(izgara)
                onceki = (sayfa, sira, adet)
                continue
        gruplar.append({'sutun': t.num_cols, 'baslik': _basliklar(izgara[0]), 'sinir': sinir,
                        'satirlar': list(izgara)})
        onceki = (sayfa, sira, adet)
    return gruplar


# Sayı biçimi. Belgede ondalık virgül mü nokta mı kullanıldığı açık örneklerden
# sayılır ("12,50" Türkçe, "12.50" İngilizce); "1.250" gibi iki yana çekilebilen
# değer çoğunluğa göre okunur, eşitlikte Türkçe.
_TR_ACIK = re.compile(r'\d,\d{1,2}(?!\d)|\.\d{3},\d')
_EN_ACIK = re.compile(r'\d\.\d{1,2}(?!\d)|,\d{3}\.\d')
_SAYI = re.compile(
    r'^(?P<isaret>[-−+])?\s*(?P<on>[₺$€])?\s*(?P<govde>\d[\d.,]*)\s*'
    r'(?P<son>TL|₺|TRY|USD|EUR|\$|€)?$')
_YUZDE = re.compile(r'^(?:%\s?(?P<a>[-−]?\d[\d.,]*)|(?P<b>[-−]?\d[\d.,]*)\s?%)$')
_TARIH = re.compile(r'^(\d{1,2})([./])(\d{1,2})\2(\d{4})(?:\s+(\d{1,2}):(\d{2})(?::(\d{2}))?)?$')
_ISO = re.compile(r'^(\d{4})-(\d{2})-(\d{2})$')


def _yerel(metinler):
    tr = en = 0
    for m in metinler:
        if m and not _TARIH.match(m.strip()):       # "01.10.2025" ondalık örneği değil
            tr += len(_TR_ACIK.findall(m))
            en += len(_EN_ACIK.findall(m))
    return 'en' if en > tr else 'tr'


def _govde_sayi(govde, yerel):
    """'1.250,50' → (1250.5, 2). Sayı değilse None."""
    binlik, ondalik = ('.', ',') if yerel == 'tr' else (',', '.')
    b, o = re.escape(binlik), re.escape(ondalik)
    if re.fullmatch(rf'\d{{1,3}}({b}\d{{3}})+({o}\d+)?', govde) or re.fullmatch(rf'\d+({o}\d+)?', govde):
        tam, _, kesir = govde.replace(binlik, '').partition(ondalik)
        if not kesir and (len(tam) > 9 or (len(tam) > 1 and tam.startswith('0'))):
            return None     # kimlik / hesap numarası gibi: metin kalır
        if len(tam) + len(kesir) > 15:
            return None     # Excel 15 haneden sonrasını yuvarlar
        return (float(f'{tam}.{kesir}') if kesir else int(tam)), len(kesir)
    return None


def _ondalik_bicimi(basamak):
    return '#,##0' + ('.' + '0' * basamak if basamak else '')


def deger(metin, yerel='tr'):
    """Hücre metni → (değer, Excel sayı biçimi). Sayı / tarih / yüzde değilse (metin, None)."""
    if metin is None:
        return None, None
    m = metin.strip()
    if not m or '\n' in m:
        return metin, None
    t = _TARIH.match(m)
    if t and (t.group(2) == '.' or yerel == 'tr'):
        try:
            gun, ay, yil = int(t.group(1)), int(t.group(3)), int(t.group(4))
            if t.group(5):
                return (datetime(yil, ay, gun, int(t.group(5)), int(t.group(6)), int(t.group(7) or 0)),
                        'dd.mm.yyyy hh:mm')
            return datetime(yil, ay, gun), 'dd.mm.yyyy'
        except ValueError:
            return metin, None
    t = _ISO.match(m)
    if t:
        try:
            return datetime(int(t.group(1)), int(t.group(2)), int(t.group(3))), 'yyyy-mm-dd'
        except ValueError:
            return metin, None
    y = _YUZDE.match(m)
    if y:
        ham = (y.group('a') or y.group('b')).replace('−', '-')
        eksi = ham.startswith('-')
        s = _govde_sayi(ham.lstrip('-'), yerel)
        if s:
            v, basamak = s
            return (-v if eksi else v) / 100, '0' + ('.' + '0' * basamak if basamak else '') + '%'
        return metin, None
    parantez = m.startswith('(') and m.endswith(')')
    if parantez:
        m = m[1:-1].strip()
    s = _SAYI.match(m)
    if not s or (s.group('on') and s.group('son')):
        return metin, None
    sayi = _govde_sayi(s.group('govde'), yerel)
    if sayi is None:
        return metin, None
    v, basamak = sayi
    if s.group('isaret') in ('-', '−') or parantez:
        v = -v
    bicim = _ondalik_bicimi(basamak)
    if s.group('son'):
        bicim += f' "{s.group("son")}"'
    elif s.group('on'):
        bicim = f'"{s.group("on")}"' + bicim
    return v, bicim


def _temiz(metin):
    """Excel hücresine yazılabilir metin: yasak denetim karakterleri atılır, hücre sınırında kesilir."""
    from openpyxl.cell.cell import ILLEGAL_CHARACTERS_RE
    return ILLEGAL_CHARACTERS_RE.sub('', metin)[:AZAMI_HUCRE]


def _tablolar_sayfasi(kitap, gruplar):
    """"Tablolar" sekmesi (1.18 düzeni): sayfalara bölünmüş aynı tablo tek tabloda, gerçek sayı / tarih."""
    from openpyxl.styles import Alignment, Font
    from openpyxl.utils import get_column_letter

    yerel = _yerel(h[0] for g in gruplar for s in g['satirlar'] for h in s if h)
    sayfa = kitap.create_sheet(SAYFA_ADI)
    kalin = Font(bold=True)
    sar = Alignment(wrap_text=True, vertical='top')
    genislik = {}
    satir_no = 1
    for g in gruplar:
        for i, satir in enumerate(g['satirlar']):
            for j, h in enumerate(satir):
                if h is None:
                    continue
                metin, (n_satir, n_sutun) = h
                if metin:
                    metin = _temiz(metin)
                v, bicim = deger(metin, yerel) if metin else (None, None)
                hucre = sayfa.cell(row=satir_no, column=j + 1)
                hucre.value = v
                if isinstance(v, str):
                    hucre.data_type = 's'       # "=" ile başlayan metin formül olmasın
                    if '\n' in v:
                        hucre.alignment = sar
                if bicim:
                    hucre.number_format = bicim
                if i == 0:
                    hucre.font = kalin
                if n_satir > 1 or n_sutun > 1:
                    sayfa.merge_cells(start_row=satir_no, start_column=j + 1,
                                      end_row=satir_no + n_satir - 1, end_column=j + n_sutun)
                elif metin:
                    uzun = max(len(s) for s in metin.split('\n'))
                    genislik[j] = max(genislik.get(j, 0), uzun)
            satir_no += 1
        satir_no += 1           # tablolar arasında bir boş satır
    for j, n in genislik.items():
        sayfa.column_dimensions[get_column_letter(j + 1)].width = min(60, max(8, n * 1.15 + 2))


# ---------------------------------------------------------------- Excel: bütün belge (1.30)
# Kullanıcı kararı, 09.12.2026: Excel'e bütün belge aktarılır — metin, tablo ve resimler
# sayfadaki yerlerinde, bütün sayfalar tek "Belge" sekmesinde alt alta. Tablo varsa 1.18'in
# birleşik tabloları ikinci "Tablolar" sekmesinde kalır (docs/cevirme.md).
#
# Yerleşim: satır ve sütun sınırları sayfadaki öğelerin konumlarından (pt). Sütunlar bütün
# belgede ortak, satırlar sayfa sayfa; her PDF sayfasının sonunda yazdırma sayfa sonu.
#  * Tablo hücresi ızgaraya oturur, birden çok satır / sütun kaplıyorsa birleştirilir;
#    kenar çizgisi ve zemin rengi PDF'teki gibi.
#  * Metin satırı, başladığı sütunda ve alt kenarının düştüğü satırdaki hücreye (alta
#    yaslı) yazılır; sağdaki boş hücrelere taşar. Yan yana iki satırın alt kenarları satır
#    boyunun üçte birinden yakınsa tek satır sınırında buluşur (yoksa ince satır metni keser).
#  * Sayı / tarih olarak okunan satır (deger) Excel'de taşmaz ("####"); satırın PDF'teki
#    sağ kenarına kadar birleştirilir.
#  * Resim hücreye bağlıdır; hücre içi kayıklığı ve boyutu pt'den.
# Çizgiyle (vektörle) çizilmiş dikdörtgen, çizgi ve zeminler tablo dışında aktarılmaz;
# eğrili çizimleri (logo, grafik) pdf2docx zaten resme çeviriyor.

BELGE_ADI = 'Belge'
PAY = 2.5                       # pt: bu kadar yakın sınırlar tek sınır sayılır
SATIR_BULUSMA = 1 / 3           # yan yana metin satırlarının alt kenarı: satır boyunun oranı
AZAMI_SATIR_PT = 400.0          # Excel satır yüksekliği en çok 409 pt; uzun boşluk bölünür
AZAMI_SUTUN_ENI = 255           # Excel sütun eni sınırı (karakter)
EMU = 12_700                    # 1 pt
# Resimler görünecekleri boyuta göre bu çözünürlüğe küçültülür. Dosya sunucunun gönderebileceği
# boyutu aşarsa (azami) bir sonraki değerle yeniden yazılır; çözümleme yinelenmez.
RESIM_DPI = (200, 150, 100, 72)
JPEG_KALITE = 85
_PNG_KUCUK = 30_000             # bundan küçük PNG olduğu gibi kalır (logo, çizim)

_resim_sinifi = None


def _xl_resim(bayt, bicim, en, boy):
    """openpyxl'in resim nesnesi, Pillow'suz. openpyxl Pillow'u yalnız biçimi ve boyutu okumak
    için çağırıyor; ikisi de PyMuPDF'ten biliniyor (Pillow paketi bu yüzden eklenmedi)."""
    global _resim_sinifi
    if _resim_sinifi is None:
        from openpyxl.drawing.image import Image

        class _Resim(Image):
            def __init__(self, bayt, bicim, en, boy):     # super().__init__ Pillow ister; çağrılmaz
                self.ref = None
                self._bayt = bayt
                self.format = bicim
                self.width, self.height = en, boy

            def _data(self):
                return self._bayt
        _resim_sinifi = _Resim
    return _resim_sinifi(bayt, bicim, en, boy)


def _resim_hazirla(bayt, en_pt, boy_pt, dpi):
    """Gömülecek resim → (bayt, biçim, en px, boy px); okunamazsa None.

    pdf2docx her resmi PNG veriyor: fotoğraf PNG'de JPEG'in birkaç katı. Görüneceği boyutta
    `dpi`'den büyükse küçültülür; saydamlığı olmayan büyük resim JPEG olur (küçükse)."""
    fitz = motor.fitz
    try:
        px = fitz.Pixmap(bayt)
        hedef_en = max(1, round(en_pt * dpi / 72))
        hedef_boy = max(1, round(boy_pt * dpi / 72))
        if px.width > hedef_en * 1.15 and px.height > hedef_boy * 1.15:
            px = fitz.Pixmap(px, hedef_en, hedef_boy, None)
        if px.colorspace and px.colorspace.n not in (1, 3):
            px = fitz.Pixmap(fitz.csRGB, px)            # CMYK vb.
        png = px.tobytes('png')
        if px.alpha or len(png) <= _PNG_KUCUK:
            return png, 'png', px.width, px.height
        jpg = px.tobytes('jpeg', jpg_quality=JPEG_KALITE)
        if len(jpg) < len(png):
            return jpg, 'jpeg', px.width, px.height
        return png, 'png', px.width, px.height
    except Exception:
        log.warning('çevirme: resim Excel\'e hazırlanamadı', exc_info=True)
        return None


def _renk(deger_):
    return '%06X' % ((deger_ or 0) & 0xFFFFFF)


def _stil(parca):
    """TextSpan → (yazı tipi, boy, kalın, eğik, renk)."""
    boy = round((parca.size or 10) * 2) / 2
    return (yazi_tipi_adi(parca.font, parca.flags or 0), max(1.0, boy), bool((parca.flags or 0) & _KALIN),
            bool((parca.flags or 0) & _EGIK), _renk(parca.color))


def _sayfa_ogeleri(sayfa):
    """Çözümlenmiş sayfa → düz veri (pdf2docx nesneleri belge kapanınca tutulmaz):
    {'en', 'boy', 'satirlar': [(bbox, parçalar)], 'tablolar': [[hücre]], 'resimler': [(bbox, bayt)]}.
    Parçalar: [(metin, stil)]. Hücre: {'bbox', 'satirlar': [parçalar], 'kenar': (üst, sağ, alt, sol)
    [(kalınlık, renk)], 'zemin', 'yatay'}."""
    from pdf2docx.image.ImageSpan import ImageSpan
    from pdf2docx.text.TextSpan import TextSpan

    satirlar, tablolar, resimler = [], [], []

    def resim_ekle(nesne):
        if getattr(nesne, 'image', None):
            resimler.append((tuple(nesne.bbox), nesne.image))

    def parcalar(satir):
        return [(p.text, _stil(p)) for p in satir.spans if isinstance(p, TextSpan) and p.text]

    def hucre_satirlari(bloklar):
        """Hücredeki metin, görünen satır satır (iç içe tablonun hücreleri de birer satır). Aynı
        hizadaki satır parçaları (ör. düzenlenen sözcük ayrı satır nesnesi olur) tek satırda birleşir."""
        sonuc = []
        for b in bloklar:
            if type(b).__name__ == 'TableBlock':
                for satir in b:
                    for h in satir:
                        if h is not None and not h.bbox.is_empty:
                            sonuc.extend(hucre_satirlari(h.blocks))
                continue
            if not getattr(b, 'lines', None):
                continue
            for hiza in b.lines.group_by_physical_rows():
                birlesik, onceki = [], None
                for satir in sorted(hiza, key=lambda s: s.bbox[0]):
                    p = parcalar(satir)
                    if not p:
                        continue
                    if (birlesik and satir.bbox[0] - onceki.bbox[2] > 1
                            and not birlesik[-1][0][-1:].isspace() and not p[0][0][:1].isspace()):
                        birlesik.append((' ', birlesik[-1][1]))
                    birlesik.extend(p)
                    onceki = satir
                sonuc.append(birlesik)
        return sonuc

    def gez(bloklar, tablo_ici):
        for b in bloklar:
            ad = type(b).__name__
            if ad == 'TableBlock':
                hucreler = []
                for satir in b:
                    for h in satir:
                        if h is None or h.bbox.is_empty:
                            continue            # birleştirilmiş hücrenin örttüğü yer
                        hiza = getattr(h.blocks[0], 'alignment', None) if len(h.blocks) else None
                        hucreler.append({
                            'bbox': tuple(h.bbox), 'satirlar': hucre_satirlari(h.blocks),
                            'kenar': tuple(zip(h.border_width, (_renk(r) for r in h.border_color))),
                            'zemin': None if h.bg_color is None else _renk(h.bg_color),
                            # pdf2docx'in bulduğu paragraf hizası; tek satırda karar veremezse genel
                            'yatay': {'LEFT': 'left', 'CENTER': 'center', 'RIGHT': 'right',
                                      'JUSTIFY': 'left'}.get(getattr(hiza, 'name', '')),
                        })
                        gez(h.blocks, True)     # hücredeki resimler (metni hücre metninde)
                if hucreler:
                    tablolar.append(hucreler)
                continue
            if ad == 'ImageBlock':
                resim_ekle(b)
                continue
            for satir in getattr(b, 'lines', ()):
                for p in satir.spans:
                    if isinstance(p, ImageSpan):
                        resim_ekle(p)
                p = parcalar(satir)
                if not tablo_ici and ''.join(m for m, _ in p).strip():
                    satirlar.append((tuple(satir.bbox), p))

    for bolum in sayfa.sections:
        for sutun in bolum:
            gez(sutun.blocks, False)
    for resim in sayfa.float_images:
        resim_ekle(resim)
    return {'en': sayfa.width, 'boy': sayfa.height, 'satirlar': satirlar, 'tablolar': tablolar,
            'resimler': resimler}


def _kume(degerler):
    """Sıralı sınırlar; birbirine PAY'dan yakın değerler ilk değerde birleşir."""
    sonuc = []
    for v in sorted(degerler):
        if not sonuc or v - sonuc[-1] > PAY:
            sonuc.append(v)
    return sonuc


def _sira(sinirlar, v):
    """`v`'nin kümelendiği sınırın sırası (_kume'nin verdiği listede)."""
    from bisect import bisect_left
    return min(bisect_left(sinirlar, v - PAY), len(sinirlar) - 1)


def _satir_sinirlari(sayfa):
    """Sayfanın satır sınırları (pt) ve her metin satırının oturduğu sınır."""
    from bisect import bisect_left
    ys = _kume([0.0, sayfa['boy']] + [v for t in sayfa['tablolar'] for h in t for v in (h['bbox'][1], h['bbox'][3])])
    alt = {}
    for i, (bbox, _) in sorted(enumerate(sayfa['satirlar']), key=lambda x: x[1][0][3]):
        y1 = bbox[3]
        pay = max(PAY, (bbox[3] - bbox[1]) * SATIR_BULUSMA)
        k = bisect_left(ys, y1)
        yakin = min((ys[j] for j in (k - 1, k) if 0 <= j < len(ys)), key=lambda b: abs(b - y1))
        if abs(yakin - y1) <= pay:
            alt[i] = yakin
        else:
            ys.insert(k, y1)
            alt[i] = y1
    # Excel satırı en çok 409 pt: uzun boşluk eşit parçalara bölünür (metin alttaki parçada kalır).
    bolunmus = [ys[0]]
    for y in ys[1:]:
        onceki = bolunmus[-1]
        n = int((y - onceki) // AZAMI_SATIR_PT) + 1
        bolunmus.extend(onceki + (y - onceki) * k / n for k in range(1, n))
        bolunmus.append(y)          # sınırın kendisi (metnin oturduğu sınır aranır)
    return bolunmus, alt


def _sutun_eni(pt):
    """pt → Excel sütun eni. Dosyadaki en, varsayılan yazı tipinin rakam enine (Calibri 11, 96 dpi'de
    7 px) bölünmüş piksel; 5 px'lik dolgu bu sayının içinde (ECMA-376 §18.3.1.13). 1'den küçük
    en 12 px'lik birimle çizilir."""
    px = pt * 96 / 72
    return min(AZAMI_SUTUN_ENI, round(px / 12, 2) if px < 7 else round(px / 7, 2))


def _belge_sayfasi(ws, sayfalar, yerel, dpi):
    """Bütün sayfalar tek sekmede alt alta. Kaç resim gömüldüğünü döndürür."""
    from bisect import bisect_right

    from openpyxl.cell.cell import MergedCell
    from openpyxl.cell.rich_text import CellRichText, TextBlock
    from openpyxl.cell.text import InlineFont
    from openpyxl.drawing.spreadsheet_drawing import AnchorMarker, OneCellAnchor
    from openpyxl.drawing.xdr import XDRPositiveSize2D
    from openpyxl.styles import Alignment, Border, Font, PatternFill, Side
    from openpyxl.utils import get_column_letter
    from openpyxl.worksheet.pagebreak import Break

    xs = _kume([0.0] + [s['en'] for s in sayfalar]
               + [b[0] for s in sayfalar for b, _ in s['satirlar']]
               + [v for s in sayfalar for t in s['tablolar'] for h in t for v in (h['bbox'][0], h['bbox'][2])])
    for i in range(1, len(xs)):
        ws.column_dimensions[get_column_letter(i)].width = _sutun_eni(xs[i] - xs[i - 1])
    ws.sheet_view.showGridLines = False
    ws.sheet_properties.pageSetUpPr.fitToPage = True
    ws.page_setup.fitToWidth = 1
    ws.page_setup.fitToHeight = 0

    yazilan = {}            # (satır, sütun) → hücrenin özgün metni (çakışmada eklemek için)
    gomulen = 0

    def font(stil):
        if not stil:
            return Font(name='Arial', size=10)
        ad, boy, kalin, egik, renk = stil
        return Font(name=ad, size=boy, bold=kalin, italic=egik, color=renk)

    def bos(r, c):
        h = ws.cell(row=r, column=c)
        return not isinstance(h, MergedCell) and h.value is None

    def hucre_bul(r, c):
        """(r, c) doluysa sağdaki ilk boş hücre (en çok üç adım); yoksa None."""
        for cc in range(c, c + 4):
            if bos(r, cc):
                return ws.cell(row=r, column=cc)
        return None

    def yaz(r, c, metin, stil, bicimli=True):
        """Metni hücreye yazar; sayı / tarih değeri ve sayı biçimi `deger`den."""
        h = hucre_bul(r, c)
        if h is None:
            # Üst üste binen metin (olmaması beklenir): kaybolmasın, dolu hücrenin metnine eklenir.
            log.info('çevirme: Excel hücresi dolu, metin eklendi (%d, %d)', r, c)
            for (rr, cc), eski in yazilan.items():
                if rr == r and cc >= c - 3 and cc <= c:
                    h = ws.cell(row=rr, column=cc)
                    h.value = _temiz(f'{eski} {metin}')
                    h.data_type = 's'
                    h.number_format = 'General'
                    yazilan[(rr, cc)] = h.value
                    return None
            return None
        v, bicim = deger(metin, yerel) if bicimli else (metin, None)
        h.value = v
        if isinstance(v, str):
            h.data_type = 's'           # "=" ile başlayan metin formül olmasın
        if bicim:
            h.number_format = bicim
        h.font = font(stil)
        yazilan[(h.row, h.column)] = metin
        return h

    def icerik(r, c, satirlar):
        """Satır satır parçalar → hücre. Tek biçimli tek satır `deger`den (sayı / tarih olabilir);
        birden çok biçim (ör. kalın etiket + düz değer) zengin metin olur. Boşsa None."""
        duz = _temiz('\n'.join(t for t in (''.join(m for m, _ in s).strip() for s in satirlar) if t))
        if not duz:
            return None
        stiller = [st for s in satirlar for m, st in s if m.strip()]
        if len(set(stiller)) == 1:
            return yaz(r, c, duz, stiller[0], bicimli='\n' not in duz)
        h = hucre_bul(r, c)
        if h is None:
            return yaz(r, c, duz, None, bicimli=False)      # dolu hücrenin metnine eklenir
        bloklar = []
        for s in satirlar:
            satir = [[m, st] for m, st in s if m]
            if not ''.join(m for m, _ in satir).strip():
                continue
            satir[0][0] = satir[0][0].lstrip()
            satir[-1][0] = satir[-1][0].rstrip()
            if bloklar:
                bloklar[-1][0] += '\n'
            for m, st in satir:
                if bloklar and bloklar[-1][1] == st:
                    bloklar[-1][0] += m
                else:
                    bloklar.append([m, st])
        h.value = CellRichText([TextBlock(InlineFont(rFont=st[0], sz=st[1], b=st[2], i=st[3], color=st[4]),
                                          _temiz(m)) for m, st in bloklar if m])
        h.font = font(stiller[0])
        yazilan[(h.row, h.column)] = duz
        return h

    def kenarlar(h):
        ust, sag, alt, sol = (Side(style='medium' if k > 1.6 else 'thin', color=r) if k > 0 else Side()
                              for k, r in h['kenar'])
        return ust, sag, alt, sol

    satir0 = 0              # önceki sayfaların satır sayısı
    for sayfa in sayfalar:
        ys, alt = _satir_sinirlari(sayfa)
        for i in range(1, len(ys)):
            ws.row_dimensions[satir0 + i].height = round(max(0.75, ys[i] - ys[i - 1]), 2)

        for tablo in sayfa['tablolar']:
            for h in tablo:
                x0, y0, x1, y1 = h['bbox']
                r0, r1 = satir0 + _sira(ys, y0) + 1, satir0 + max(_sira(ys, y0) + 1, _sira(ys, y1))
                c0, c1 = _sira(xs, x0) + 1, max(_sira(xs, x0) + 1, _sira(xs, x1))
                if not all(bos(r, c) for r in range(r0, r1 + 1) for c in range(c0, c1 + 1)):
                    log.info('çevirme: tablo hücresi dolu bir yere düşüyor (%d, %d)', r0, c0)
                    icerik(r0, c0, h['satirlar'])
                    continue
                hc = icerik(r0, c0, h['satirlar']) or ws.cell(row=r0, column=c0)
                hc.alignment = Alignment(horizontal=h['yatay'], vertical='center', wrap_text=True)
                if r1 > r0 or c1 > c0:
                    ws.merge_cells(start_row=r0, start_column=c0, end_row=r1, end_column=c1)
                ust, sag, alt_, sol = kenarlar(h)
                zemin = PatternFill('solid', fgColor=h['zemin']) if h['zemin'] else None
                for r in range(r0, r1 + 1):
                    for c in range(c0, c1 + 1):
                        k = ws.cell(row=r, column=c)
                        k.border = Border(top=ust if r == r0 else Side(), bottom=alt_ if r == r1 else Side(),
                                          left=sol if c == c0 else Side(), right=sag if c == c1 else Side())
                        if zemin:
                            k.fill = zemin

        for i, (bbox, parcalar) in enumerate(sayfa['satirlar']):
            r = satir0 + max(1, ys.index(alt[i]))
            c = _sira(xs, bbox[0]) + 1
            h = icerik(r, c, [parcalar])
            if h is None:
                continue
            h.alignment = Alignment(vertical='bottom')
            if isinstance(h.value, (int, float, datetime)):
                # Sayı / tarih taşmaz: PDF'teki sağ kenarına kadar birleştirilir.
                c1 = max(h.column, _sira(xs, bbox[2]))
                if c1 > h.column and all(bos(r, cc) for cc in range(h.column + 1, c1 + 1)):
                    ws.merge_cells(start_row=r, start_column=h.column, end_row=r, end_column=c1)
                h.alignment = Alignment(horizontal='left', vertical='bottom')

        for (x0, y0, x1, y1), bayt in sayfa['resimler']:
            x0, y0 = max(0.0, x0), max(0.0, y0)
            if x1 - x0 < 1 or y1 - y0 < 1:
                continue
            hazir = _resim_hazirla(bayt, x1 - x0, y1 - y0, dpi)
            if not hazir:
                continue
            c = max(0, bisect_right(xs, x0) - 1)
            r = max(0, bisect_right(ys, y0) - 1)
            img = _xl_resim(*hazir)
            img.anchor = OneCellAnchor(
                _from=AnchorMarker(col=c, colOff=round((x0 - xs[c]) * EMU), row=satir0 + r,
                                   rowOff=round((y0 - ys[r]) * EMU)),
                ext=XDRPositiveSize2D(round((x1 - x0) * EMU), round((y1 - y0) * EMU)))
            ws.add_image(img)
            gomulen += 1

        satir0 += len(ys) - 1
        if sayfa is not sayfalar[-1]:
            ws.row_breaks.append(Break(id=satir0))
    return gomulen


def excel(veri, butce=SURE_BUTCESI, azami=None):
    """PDF → xlsx: "Belge" sekmesi (bütün belge) + tablo varsa "Tablolar" sekmesi.
    `azami`: dosya bundan büyükse resimler daha düşük çözünürlükle yeniden yazılır."""
    cz = _cozumle(veri, butce)
    try:
        sayfalar = [_sayfa_ogeleri(s) for s in cz.sayfalar()]
        gruplar = _grupla(_tablolar(cz))
    finally:
        cz.cv.close()
    if not any(s['satirlar'] or s['tablolar'] or s['resimler'] for s in sayfalar):
        raise motor.PdfHatasi('Bu PDF\'te Excel\'e aktarılacak metin, tablo ya da resim bulunamadı.',
                              kod='icerik_yok')
    from openpyxl import Workbook

    yerel = _yerel([''.join(m for m, _ in p) for s in sayfalar for _, p in s['satirlar']]
                   + [''.join(m for m, _ in p) for s in sayfalar for t in s['tablolar'] for h in t
                      for p in h['satirlar']])
    resim_var = any(s['resimler'] for s in sayfalar)
    for n, dpi in enumerate(RESIM_DPI):
        kitap = Workbook()
        kitap.properties.creator = ''
        ws = kitap.active
        ws.title = BELGE_ADI
        _belge_sayfasi(ws, sayfalar, yerel, dpi)
        if gruplar:
            _tablolar_sayfasi(kitap, gruplar)
        cikti = io.BytesIO()
        kitap.save(cikti)
        sonuc = cikti.getvalue()
        if azami is None or len(sonuc) <= azami or not resim_var or n == len(RESIM_DPI) - 1:
            break
        log.info('çevirme: Excel %d bayt, resimler %d dpi ile yeniden yazılıyor', len(sonuc), RESIM_DPI[n + 1])
    uyarilar = list(cz.uyarilar)
    if n:
        uyarilar.append('Excel dosyası sunucunun gönderebileceği boyuta sığsın diye resimler küçültüldü.')
    if not cz.metin_var:
        uyarilar.append('PDF\'te seçilebilir metin yok (taranmış belge olabilir): sayfalar Excel\'e '
                        'resim olarak aktarıldı.')
    return sonuc, uyarilar
