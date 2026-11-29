"""Kamerayla tarama (1.25): kâğıdın köşelerini bulma (OpenCV) ve taranan sayfalardan PDF (PyMuPDF).

Kullanıcı kararları (29.11.2026, docs/tarama.md): köşeler otomatik bulunur, tarayıcıda elle
düzeltilir; düzleştirme ve görüntü (Belge / Renkli / Siyah-beyaz) tarayıcıda yapılır, buraya
son hâli gelir; her sayfa A4'e (yatay görüntüde yatay A4) oranı korunarak ortalanır.

Fotoğraf da PDF gibi yalnız istek belleğinde işlenir. OpenCV ağır: işlev içinde yüklenir
(cevir.py gibi), ilk köşe bulmada soğuk açılış bedeli var.
"""
import pymupdf as fitz

from pdf_duzenle.motor import AZAMI_RESIM_BAYT, AZAMI_RESIM_PIKSEL, AZAMI_SAYFA, PdfHatasi

A4 = (595.28, 841.89)                 # pt
KOSE_AZAMI_BAYT = 1_500_000           # köşe için küçültülmüş kopya (tarayıcı ~800 piksel gönderir)
KOSE_UZUN_KENAR = 800
_IMZALAR = (b'\x89PNG\r\n\x1a\n', b'\xff\xd8\xff')

# Köşe bulma iki yoldan aday üretir: kenarlar (Canny) ve "kâğıtlık" (parlak, az doygun; Otsu).
# Adayın içi kâğıda ne kadar benziyor (`_puan`) ölçülür. Kenar adayı önce gelir; kâğıtlık adayı
# ancak ondan bu kadar daha kâğıt gibiyse seçilir. Eşik 40 sentetik fotoğraftan (4 zemin)
# seçildi: desenli zeminde kâğıtlık en az 0,14 önde, açık masada yanlış kâğıtlık adayı en çok
# 0,09 önde (ölçüm docs/tarama.md). Gerçek fotoğrafla ölçülmedi.
KAGITLIK_FARKI = 0.12
_EN_AZ_ALAN, _EN_COK_ALAN = 0.12, 0.9


def _sirala(p):
    """Sol üst, sağ üst, sağ alt, sol alt."""
    import numpy as np
    p = np.asarray(p, np.float32)
    toplam = p.sum(1)
    fark = np.diff(p, axis=1).ravel()
    return np.array([p[np.argmin(toplam)], p[np.argmin(fark)], p[np.argmax(toplam)], p[np.argmax(fark)]], np.float32)


def _dortgen(c, alan):
    import cv2
    a = cv2.contourArea(c)
    if a < _EN_AZ_ALAN * alan or a > _EN_COK_ALAN * alan:
        return None
    for e in (0.02, 0.03, 0.04):
        yak = cv2.approxPolyDP(c, e * cv2.arcLength(c, True), True)
        if len(yak) == 4 and cv2.isContourConvex(yak):
            return yak.reshape(4, 2).astype('float32')
    zarf = cv2.convexHull(c)
    for e in (0.02, 0.03, 0.05):
        yak = cv2.approxPolyDP(zarf, e * cv2.arcLength(zarf, True), True)
        if len(yak) == 4:
            return yak.reshape(4, 2).astype('float32')
    return None


def _puan(hsv, p):
    """İç parlak ve az doygun, çevresinden farklı, düzgün olsun; büyük alan biraz yeğlenir."""
    import cv2
    import numpy as np
    h, w = hsv.shape[:2]
    ic = np.zeros((h, w), np.uint8)
    cv2.fillConvexPoly(ic, p.astype(np.int32), 1)
    halka = (cv2.dilate(ic, np.ones((25, 25), np.uint8)) - ic).astype(bool)
    ic_d = cv2.erode(ic, np.ones((15, 15), np.uint8)).astype(bool)
    if ic_d.sum() < 100 or halka.sum() < 100:
        return -1.0
    v = hsv[:, :, 2].astype(np.float32)
    s = hsv[:, :, 1].astype(np.float32)
    ic_v, ic_s, dis_v = np.median(v[ic_d]), np.median(s[ic_d]), np.median(v[halka])
    duzgun = 1 - min(1.0, float(np.std(v[ic_d])) / 64)
    return float((ic_v - ic_s) / 255 + abs(ic_v - dis_v) / 255 + 0.5 * duzgun + 0.3 * ic.sum() / (h * w))


def _sec(kenar, kagit):
    """(puan, dörtgen) çiftleri (yoksa (None, None)): kenar adayı önce; kâğıtlık adayı yalnız kenar
    adayı yoksa ya da ondan KAGITLIK_FARKI'ndan fazla daha kâğıt gibiyse."""
    (kp, kq), (mp, mq) = kenar, kagit
    if kq is None or (mq is not None and mp - kp > KAGITLIK_FARKI):
        return mq
    return kq


def koseleri_bul(veri):
    """Fotoğraftaki kâğıdın dört köşesi, fotoğrafa oranla [[x, y], …] (sol üst, sağ üst, sağ alt,
    sol alt) ya da None (bulunamadı: tarayıcı fotoğrafın tamamını seçer, kullanıcı düzeltir)."""
    import cv2
    import numpy as np
    if not isinstance(veri, (bytes, bytearray)) or not bytes(veri).startswith(_IMZALAR):
        raise PdfHatasi('Fotoğraf JPEG ya da PNG olmalı.', kod='resim')
    if len(veri) > KOSE_AZAMI_BAYT:
        raise PdfHatasi('Fotoğraf köşe bulmak için çok büyük.', kod='resim')
    img = cv2.imdecode(np.frombuffer(bytes(veri), np.uint8), cv2.IMREAD_COLOR)
    if img is None or min(img.shape[:2]) < 16:
        raise PdfHatasi('Fotoğraf okunamadı.', kod='resim')
    h, w = img.shape[:2]
    o = min(1.0, KOSE_UZUN_KENAR / max(h, w))
    k = cv2.resize(img, (max(1, round(w * o)), max(1, round(h * o))), interpolation=cv2.INTER_AREA) if o < 1 else img
    alan = k.shape[0] * k.shape[1]
    hsv = cv2.cvtColor(k, cv2.COLOR_BGR2HSV)
    kenar_adaylari, kagit_adaylari = [], []

    # Kenarlar: yazı kapamayla silinir, eşik ortancadan; zayıf karşıtlık için iki sabit eşik daha.
    gri = cv2.cvtColor(k, cv2.COLOR_BGR2GRAY)
    gri = cv2.GaussianBlur(cv2.morphologyEx(gri, cv2.MORPH_CLOSE, np.ones((9, 9), np.uint8)), (5, 5), 0)
    orta = float(np.median(gri))
    for alt, ust in ((0.66 * orta, 1.33 * orta), (10, 40), (5, 20)):
        kenar = cv2.dilate(cv2.Canny(gri, alt, ust), np.ones((3, 3), np.uint8))
        cs, _ = cv2.findContours(kenar, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
        for c in sorted(cs, key=cv2.contourArea, reverse=True)[:5]:
            p = _dortgen(c, alan)
            if p is not None:
                kenar_adaylari.append(p)

    # Kâğıtlık: parlaklık eksi doygunluk, Otsu, kapama / açma.
    kagitlik = cv2.GaussianBlur(cv2.subtract(hsv[:, :, 2], hsv[:, :, 1]), (7, 7), 0)
    _, maske = cv2.threshold(kagitlik, 0, 255, cv2.THRESH_BINARY + cv2.THRESH_OTSU)
    maske = cv2.morphologyEx(maske, cv2.MORPH_CLOSE, np.ones((15, 15), np.uint8))
    maske = cv2.morphologyEx(maske, cv2.MORPH_OPEN, np.ones((9, 9), np.uint8))
    cs, _ = cv2.findContours(maske, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
    for c in sorted(cs, key=cv2.contourArea, reverse=True)[:3]:
        p = _dortgen(c, alan)
        if p is not None:
            kagit_adaylari.append(p)

    def en_iyi(adaylar):
        return max(((_puan(hsv, p), p) for p in adaylar), key=lambda x: x[0]) if adaylar else (None, None)

    secilen = _sec(en_iyi(kenar_adaylari), en_iyi(kagit_adaylari))
    if secilen is None:
        return None
    oran = _sirala(secilen) / [k.shape[1], k.shape[0]]
    return [[round(float(min(max(x, 0.0), 1.0)), 4), round(float(min(max(y, 0.0), 1.0)), 4)] for x, y in oran]


def pdf_olustur(sayfalar):
    """[bayt (JPEG / PNG)] → (PDF, sayfa sayısı). Her görüntü A4'e (yatay görüntüde yatay A4) oranı
    korunarak ortalanır. Aynı sayfalar aynı baytları verir (`no_new_id`): belge hakkında aynı belge."""
    if not isinstance(sayfalar, list) or not sayfalar:
        raise PdfHatasi('Taranmış sayfa gelmedi.', kod='liste')
    if len(sayfalar) > AZAMI_SAYFA:
        raise PdfHatasi(f'Bir seferde en fazla {AZAMI_SAYFA} sayfa taranabilir.', kod='sayfa_siniri')
    doc = fitz.open()
    for i, veri in enumerate(sayfalar, 1):
        if not isinstance(veri, (bytes, bytearray)) or not bytes(veri).startswith(_IMZALAR):
            raise PdfHatasi(f'{i}. sayfanın görüntüsü JPEG ya da PNG değil.', kod='resim')
        if len(veri) > AZAMI_RESIM_BAYT:
            raise PdfHatasi(f'{i}. sayfanın görüntüsü çok büyük.', kod='resim')
        try:
            pix = fitz.Pixmap(bytes(veri))
        except Exception:
            raise PdfHatasi(f'{i}. sayfanın görüntüsü okunamadı.', kod='resim')
        w, h = pix.width, pix.height
        if max(w, h) > AZAMI_RESIM_PIKSEL or min(w, h) < 1:
            raise PdfHatasi(f'{i}. sayfanın görüntü boyutu desteklenmiyor.', kod='resim')
        sw, sh = A4 if h >= w else (A4[1], A4[0])
        olcek = min(sw / w, sh / h)
        kw, kh = w * olcek, h * olcek
        page = doc.new_page(width=sw, height=sh)
        page.insert_image(fitz.Rect((sw - kw) / 2, (sh - kh) / 2, (sw + kw) / 2, (sh + kh) / 2), stream=bytes(veri))
    return doc.tobytes(garbage=3, deflate=True, no_new_id=True), len(sayfalar)
