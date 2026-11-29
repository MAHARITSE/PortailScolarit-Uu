import { DocumentTemplate } from '../types/scolarite';
import {
  DEFAULT_CERTIFICATE_PHRASE,
  getQrPixelSize,
  getResolvedHeaderLines,
} from './database';

export const A4_MM = { width: 210, height: 297 } as const;
export const MM_TO_PX = 3.7795275591;

/**
 * Marge de sécurité verticale (11 mm sous le format A4 physique, soit 286 mm en
 * portrait / 199 mm en paysage) afin d'éliminer toute page blanche après un
 * certificat, y compris avec les marges matérielles d'imprimante ou les
 * arrondis sous-pixel sur Chrome, Android Print Spooler, Safari et Firefox.
 */
export const SHEET_HEIGHT_BUFFER_MM = 11;

export interface CertificatePrintLayoutMetrics {
  orientation: 'portrait' | 'landscape';
  perSheet: 1 | 2;
  sideBySide: boolean;
  sheetWidthMm: number;
  sheetHeightMm: number;
  slotPaddingXMm: number;
  slotPaddingYMm: number;
  slotUsableWidthPx: number;
  slotUsableHeightPx: number;
  estimatedContentHeightPx: number;
  scale: number;
  qrBoost: number;
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

/**
 * Regroupe les enregistrements par feuille A4 :
 * - 1 destinataire  → 1 certificat par feuille A4 (1/A4)
 * - 2+ destinataires → 2 certificats par feuille A4 (2/A4)
 * - `duplicateSame` (impression multiple) → 2 exemplaires identiques du même
 *   certificat par feuille A4, y compris pour un seul destinataire
 *   (souche + exemplaire remis à l'étudiant).
 */
export function buildCertificatePrintSheets<T>(
  records: readonly T[],
  duplicateSame = false
): T[][] {
  if (records.length === 0) return [];
  if (duplicateSame) {
    return records.map((record) => [record, record]);
  }
  if (records.length === 1) return [[records[0]]];
  const sheets: T[][] = [];
  for (let i = 0; i < records.length; i += 2) {
    sheets.push(records.slice(i, i + 2) as T[]);
  }
  return sheets;
}

/**
 * Calcule de manière déterministe la géométrie d'une feuille A4 et l'échelle
 * optimale des certificats (sans dépendre d'une mesure DOM, donc fiable même
 * lorsque le conteneur d'impression est en `hidden print:block` ou sur Android).
 */
export function computeCertificatePrintLayout(
  template: DocumentTemplate,
  recordCount: number
): CertificatePrintLayoutMetrics {
  const duplicateSame = Boolean(template.print?.duplicateSame);
  const perSheet: 1 | 2 = duplicateSame || recordCount !== 1 ? 2 : 1;
  const orientation: 'portrait' | 'landscape' =
    template.print?.orientation === 'landscape' ? 'landscape' : 'portrait';
  const landscape = orientation === 'landscape';
  const sideBySide =
    perSheet === 2 &&
    landscape &&
    template.print?.twoUpLayout === 'side-by-side';

  const sheetWidthMm = landscape ? A4_MM.height : A4_MM.width;
  const sheetHeightMm =
    (landscape ? A4_MM.width : A4_MM.height) - SHEET_HEIGHT_BUFFER_MM;

  const rawMargin = clamp(template.print?.marginMm ?? 12, 0, 30);

  let slotPaddingXMm: number;
  let slotPaddingYMm: number;
  let slotUsableWidthMm: number;
  let slotUsableHeightMm: number;

  if (perSheet === 1) {
    slotPaddingXMm = clamp(rawMargin, 6, 25);
    slotPaddingYMm = clamp(rawMargin, 8, 25);
    slotUsableWidthMm = sheetWidthMm - slotPaddingXMm * 2;
    slotUsableHeightMm = sheetHeightMm - slotPaddingYMm * 2;
  } else if (sideBySide) {
    slotPaddingXMm = clamp(Math.round(rawMargin * 0.75), 5, 14);
    slotPaddingYMm = clamp(rawMargin, 6, 16);
    slotUsableWidthMm = sheetWidthMm / 2 - slotPaddingXMm * 2;
    slotUsableHeightMm = sheetHeightMm - slotPaddingYMm * 2;
  } else {
    // 2 par page empilés (A4 portrait par défaut : deux demi-pages de 210 × 143 mm)
    slotPaddingXMm = clamp(rawMargin, 6, 20);
    slotPaddingYMm = 4.5;
    slotUsableWidthMm = sheetWidthMm - slotPaddingXMm * 2;
    slotUsableHeightMm = sheetHeightMm / 2 - slotPaddingYMm * 2;
  }

  const slotUsableWidthPx = Math.round(slotUsableWidthMm * MM_TO_PX);
  const slotUsableHeightPx = Math.round(slotUsableHeightMm * MM_TO_PX);

  const estimatedContentHeightPx = estimateCompactCertificateHeightPx(
    template,
    slotUsableWidthPx
  );

  if (perSheet === 1) {
    return {
      orientation,
      perSheet,
      sideBySide,
      sheetWidthMm,
      sheetHeightMm,
      slotPaddingXMm,
      slotPaddingYMm,
      slotUsableWidthPx,
      slotUsableHeightPx,
      estimatedContentHeightPx,
      scale: 1,
      qrBoost: 1,
    };
  }

  // Réserve 8 % de marge de confort pour absorber les écarts de métriques de
  // polices entre Android (Roboto / WebView), iOS, macOS et Windows.
  const targetHeightPx = slotUsableHeightPx * 0.92;
  const widthScale = sideBySide
    ? Math.min(0.88, slotUsableWidthPx / 620)
    : Math.min(1, slotUsableWidthPx / 720);
  const heightScale = targetHeightPx / Math.max(1, estimatedContentHeightPx);

  const scale = round2(
    clamp(Math.min(0.88, widthScale, heightScale), 0.42, 0.88)
  );

  const qrBaseSize = Math.max(1, getQrPixelSize(template));
  const minQrBoost = Math.min(1, 68 / qrBaseSize);
  const maxQrBoost = Math.min(1, 88 / qrBaseSize);
  const qrBoost = round2(clamp(scale, minQrBoost, maxQrBoost));

  return {
    orientation,
    perSheet,
    sideBySide,
    sheetWidthMm,
    sheetHeightMm,
    slotPaddingXMm,
    slotPaddingYMm,
    slotUsableWidthPx,
    slotUsableHeightPx,
    estimatedContentHeightPx,
    scale,
    qrBoost,
  };
}

/**
 * Estime la hauteur naturelle (en px à scale = 1, mode `embedded` + `compact`)
 * d'un certificat selon les réglages actifs du modèle.
 */
function estimateCompactCertificateHeightPx(
  template: DocumentTemplate,
  usableWidthPx: number
): number {
  const { blocks, layout, appearance, texts, qr, signature, footer, header } =
    template;
  const baseFont = appearance?.fontSize || 14;
  const bodyStyle = template.body?.style;
  const bodyFont =
    bodyStyle?.fontSize && bodyStyle.fontSize > 0
      ? bodyStyle.fontSize
      : baseFont * 0.98;
  const lineHeight = Math.min(bodyStyle?.lineHeight || 1.5, 1.42);

  // 1. En-tête
  let headerH = 0;
  if (blocks.header) {
    const visibleLines = getResolvedHeaderLines(header).filter(
      (l) => l.text.trim().length > 0
    );
    const linesH =
      visibleLines.reduce(
        (sum, line) => sum + Math.max(8, line.fontSize || 11) * 1.35 + 2,
        0
      ) +
      (footer.showFooter && footer.address && layout.headerLayout !== 'minimal'
        ? 14
        : 0);
    const logoSize =
      header.showLogo && header.logoUrl ? layout.logoSizePx || 80 : 0;

    if (layout.headerLayout === 'centered') {
      headerH = logoSize + linesH + 22;
    } else if (layout.headerLayout === 'minimal') {
      headerH = Math.max(logoSize * 0.65, 34) + 12;
    } else {
      headerH = Math.max(logoSize, linesH) + 14;
    }
  }

  // 2. Référence & matricule
  const refH = blocks.reference ? Math.round(baseFont * 1.35) + 16 : 0;

  // 3. Titre
  const titleH =
    blocks.title && texts.title
      ? Math.round(baseFont * (layout.titleSizeEm || 1.65) * 1.35) + 18
      : 0;

  // 4. Corps (mode phrase ou mode tableau)
  const phraseMode = (template.body?.mode ?? 'phrase') === 'phrase';
  let bodyH = 0;
  if (phraseMode) {
    const rawBody =
      (template.body?.template || '').trim() || DEFAULT_CERTIFICATE_PHRASE;
    const charsPerLine = Math.max(
      36,
      Math.floor(usableWidthPx / Math.max(5.5, bodyFont * 0.54))
    );
    const lines = rawBody.split('\n');
    let totalLines = 0;
    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed) {
        totalLines += 1;
      } else {
        // Facteur 1.25 pour couvrir les noms / mentions longs après substitution
        totalLines += Math.max(1, Math.ceil((trimmed.length * 1.25) / charsPerLine));
      }
    }
    bodyH = Math.max(120, Math.round(totalLines * (bodyFont * lineHeight) + 14));
  } else {
    const activeFields = template.fields.filter((f) => f.enabled).length;
    const activeRows = blocks.academicTable
      ? template.rows.filter((r) => r.enabled).length
      : 0;
    const rowH = Math.round(baseFont * 0.92 * 1.35) + 4;
    bodyH =
      (texts.intro ? 26 : 0) +
      activeFields * rowH +
      28 +
      activeRows * rowH +
      (texts.closing ? 26 : 0) +
      28;
  }

  // 5. Blocs libres personnalisés
  const enabledFreeZones = (layout.freeZones || []).filter(
    (z) => z.enabled && z.text.trim().length > 0
  );
  const freeZonesH = enabledFreeZones.reduce((sum, zone) => {
    const zFont = zone.fontSize || baseFont * 0.86;
    const zLines = Math.max(1, zone.text.split('\n').length);
    return sum + Math.max(24, Math.round(zFont * 1.45 * zLines + 10));
  }, 0);

  // 6. Signature & QR Code
  const qrBaseSize = getQrPixelSize(template);
  const qrH =
    blocks.qr && qr.enabled && qr.position !== 'header'
      ? qrBaseSize + (qr.showLabel && qr.label ? 20 : 0)
      : 0;
  const sigImgH =
    signature.showImage && signature.imageUrl
      ? layout.signatureImageHeightPx || 64
      : 0;
  const sigH = blocks.signature
    ? (signature.showDate ? 22 : 0) + sigImgH + 38
    : 0;
  const sigQrH = qrH > 0 || sigH > 0 ? 24 + Math.max(qrH, sigH) : 0;

  // 7. Pied de page & mention légale
  const footerH = footer.showFooter ? 30 : 0;
  const legalH = blocks.legalMention && texts.legalMention ? 18 : 0;

  return Math.round(
    headerH + refH + titleH + bodyH + freeZonesH + sigQrH + footerH + legalH
  );
}
