import * as XLSX from 'xlsx';
import { EnrichedInscription } from '../types/scolarite';

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder('utf-8');

/** Résout SheetJS CFB de manière compatible Vite ESM (xlsx.mjs) et Node CJS (xlsx.js). */
function getSheetJsCfb(): typeof XLSX.CFB {
  const mod = XLSX as unknown as {
    CFB?: typeof XLSX.CFB;
    default?: { CFB?: typeof XLSX.CFB };
  };
  const cfb = mod.CFB ?? mod.default?.CFB;
  if (!cfb) {
    throw new Error('Module SheetJS CFB indisponible');
  }
  return cfb;
}

interface ParsedImagePayload {
  bytes: Uint8Array;
  ext: 'jpg' | 'png' | 'webp' | 'gif';
  mime: string;
}

function base64ToBytes(b64: string): Uint8Array {
  const clean = b64.replace(/\s+/g, '');
  const bin = atob(clean);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    out[i] = bin.charCodeAt(i);
  }
  return out;
}

function bytesToBase64(bytes: Uint8Array): string {
  const CHUNK = 0x2000;
  const parts: string[] = [];
  for (let i = 0; i < bytes.length; i += CHUNK) {
    const slice = bytes.subarray(i, Math.min(i + CHUNK, bytes.length));
    parts.push(String.fromCharCode(...slice));
  }
  return btoa(parts.join(''));
}

function parseDataUrlImage(dataUrl?: string): ParsedImagePayload | null {
  if (!dataUrl) return null;
  const match = /^data:(image\/[a-z0-9.+-]+);base64,(.+)$/i.exec(dataUrl.trim());
  if (!match) return null;
  const mime = match[1].toLowerCase();
  let ext: ParsedImagePayload['ext'] = 'jpg';
  if (mime.includes('png')) ext = 'png';
  else if (mime.includes('webp')) ext = 'webp';
  else if (mime.includes('gif')) ext = 'gif';
  else ext = 'jpg';

  try {
    const bytes = base64ToBytes(match[2]);
    if (bytes.length === 0) return null;
    return { bytes, ext, mime };
  } catch {
    return null;
  }
}

function mimeFromExtension(filePath: string): string {
  const lower = filePath.toLowerCase();
  if (lower.endsWith('.png')) return 'image/png';
  if (lower.endsWith('.webp')) return 'image/webp';
  if (lower.endsWith('.gif')) return 'image/gif';
  if (lower.endsWith('.bmp')) return 'image/bmp';
  return 'image/jpeg';
}

function escapeXmlAttr(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function toUint8Array(content: unknown): Uint8Array {
  if (content instanceof Uint8Array) return content;
  if (Array.isArray(content)) return new Uint8Array(content);
  return new Uint8Array(0);
}

function resolveRelativeZipPath(baseFile: string, target: string): string {
  if (target.startsWith('/')) {
    return target.replace(/^\/+/, '');
  }
  const baseParts = baseFile.replace(/^\/+/, '').split('/');
  baseParts.pop(); // remove filename
  for (const seg of target.split('/')) {
    if (!seg || seg === '.') continue;
    if (seg === '..') {
      baseParts.pop();
    } else {
      baseParts.push(seg);
    }
  }
  return baseParts.join('/');
}

function readCfbText(cfb: unknown, zipPath: string): string | null {
  const normalized = zipPath.startsWith('/') ? zipPath : `/${zipPath}`;
  const entry = getSheetJsCfb().find(cfb, normalized);
  if (!entry || !entry.content) return null;
  return textDecoder.decode(toUint8Array(entry.content));
}

function writeCfbText(cfb: unknown, zipPath: string, text: string): void {
  const CFB = getSheetJsCfb();
  const normalized = zipPath.startsWith('/') ? zipPath : `/${zipPath}`;
  const bytes = textEncoder.encode(text);
  const existing = CFB.find(cfb, normalized);
  if (existing) {
    existing.content = bytes;
    existing.size = bytes.length;
  } else {
    CFB.utils.cfb_add(cfb, normalized, bytes);
  }
}

/**
 * Construit un classeur Excel (.xlsx) complet contenant la colonne « Photo »
 * en première colonne (A) avec les photos d'identité réellement intégrées dans
 * les cellules via OOXML (`xl/media/*` + `xl/drawings/drawing1.xml`),
 * compatible Microsoft Excel, LibreOffice Calc et réimportation dans l'application.
 */
export function buildStudentsExcelBuffer(
  rows: EnrichedInscription[],
  formatDate: (iso: string) => string,
  includePhotos = true
): Uint8Array {
  const exportRows = rows.map((r) => {
    const base = {
      'N° de référence': r.reference,
      'N° inscription pédagogique': r.numInscriptionPedagogique,
      'N° inscription administrative': r.numInscription,
      Nom: r.nom,
      Prénom: r.prenom,
      'Date de naissance': formatDate(r.dateNaissance),
      'Lieu de naissance': r.lieuNaissance,
      Sexe: r.sexe,
      CIN: r.numeroCin,
      'Date de délivrance': formatDate(r.dateCin),
      'Lieu de délivrance': r.lieuDelivrance,
      Téléphone: r.telephone,
      'Adresse exacte': r.adresse,
      'E-mail': r.email,
      'Nom de Père': r.nomPere,
      'Nom de Mère': r.nomMere,
      Nationalité: r.nationalite,
      'Faculté/Institut': r.faculte,
      Domaine: r.domaine,
      Mention: r.mention,
      Parcours: r.parcours === '— Aucun —' ? '' : r.parcours,
      Grade: r.grade,
      Niveau: r.niveau,
      'Année Universitaire': r.annee,
    };
    return includePhotos ? { Photo: '', ...base } : base;
  });

  const ws = XLSX.utils.json_to_sheet(exportRows);

  // Largeurs de colonnes lisibles (colonne A = Photo ~80 px si incluse)
  const baseCols = [
    { wch: 18 }, // N° de référence
    { wch: 22 }, // N° inscription pédagogique
    { wch: 20 }, // N° inscription administrative
    { wch: 20 }, // Nom
    { wch: 24 }, // Prénom
    { wch: 16 }, // Date de naissance
    { wch: 18 }, // Lieu de naissance
    { wch: 8 },  // Sexe
    { wch: 16 }, // CIN
    { wch: 16 }, // Date de délivrance
    { wch: 18 }, // Lieu de délivrance
    { wch: 16 }, // Téléphone
    { wch: 28 }, // Adresse exacte
    { wch: 28 }, // E-mail
    { wch: 22 }, // Nom de Père
    { wch: 22 }, // Nom de Mère
    { wch: 14 }, // Nationalité
    { wch: 36 }, // Faculté/Institut
    { wch: 26 }, // Domaine
    { wch: 24 }, // Mention
    { wch: 26 }, // Parcours
    { wch: 10 }, // Grade
    { wch: 10 }, // Niveau
    { wch: 16 }, // Année Universitaire
  ];
  ws['!cols'] = includePhotos ? [{ wch: 11 }, ...baseCols] : baseCols;

  // Prépare les photos à ancrer et ajuste la hauteur des lignes qui en contiennent
  const parsedPhotos: Array<{
    rowIndexZeroBased: number;
    studentLabel: string;
    dataUrl: string;
    payload: ParsedImagePayload;
  }> = [];

  const rowHeights: Array<{ hpt: number }> = [{ hpt: 24 }]; // En-tête
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i];
    const parsed = includePhotos ? parseDataUrlImage(r.photo) : null;
    if (parsed && r.photo) {
      parsedPhotos.push({
        rowIndexZeroBased: i + 1, // Ligne 0 = en-tête, ligne 1 = 1er étudiant (A2)
        studentLabel: `${r.nom} ${r.prenom}`.trim() || `Etudiant ${r.idEtudiant}`,
        dataUrl: r.photo.trim(),
        payload: parsed,
      });
      rowHeights.push({ hpt: 64 }); // ~85 px : laisse un cadre confortable autour de la photo 3:4
    } else {
      rowHeights.push({ hpt: 22 });
    }
  }
  ws['!rows'] = rowHeights;

  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'Etudiants');
  const rawXlsx = XLSX.write(wb, {
    type: 'array',
    bookType: 'xlsx',
    compression: true,
  }) as ArrayBuffer;
  const baseBytes = new Uint8Array(rawXlsx);

  // Aucune photo à injecter : retourne directement le classeur valide avec colonne Photo
  if (parsedPhotos.length === 0) {
    return baseBytes;
  }

  const CFB = getSheetJsCfb();
  const cfb = CFB.read(baseBytes, { type: 'array' });

  // Déduplique les médias identiques (ex. étudiant en double filière)
  const mediaByDataUrl = new Map<
    string,
    { rId: string; mediaFileName: string; ext: ParsedImagePayload['ext'] }
  >();
  let nextMediaNum = 1;
  let hasWebp = false;

  const drawingRelsEntries: string[] = [];
  const anchorsXml: string[] = [];

  // Dimensions EMU pour une photo 3:4 centrée dans la cellule A (col=0, hpt=64 ≈ 812800 EMU)
  // Largeur photo ≈ 57 px (542925 EMU), hauteur ≈ 75 px (714375 EMU)
  const COL_INDEX = 0;
  const FROM_COL_OFF = 95250; // ~10 px marge gauche
  const FROM_ROW_OFF = 47625; // ~5 px marge haute
  const TO_COL_OFF = 638175;  // ~67 px (largeur 57 px)
  const TO_ROW_OFF = 762000;  // ~80 px (hauteur 75 px)
  const EXT_CX = TO_COL_OFF - FROM_COL_OFF;
  const EXT_CY = TO_ROW_OFF - FROM_ROW_OFF;

  for (let idx = 0; idx < parsedPhotos.length; idx++) {
    const item = parsedPhotos[idx];
    let media = mediaByDataUrl.get(item.dataUrl);
    if (!media) {
      const num = nextMediaNum++;
      const rId = `rId${num}`;
      const mediaFileName = `image${num}.${item.payload.ext}`;
      if (item.payload.ext === 'webp') hasWebp = true;
      CFB.utils.cfb_add(cfb, `/xl/media/${mediaFileName}`, item.payload.bytes);
      drawingRelsEntries.push(
        `<Relationship Id="${rId}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="../media/${mediaFileName}"/>`
      );
      media = { rId, mediaFileName, ext: item.payload.ext };
      mediaByDataUrl.set(item.dataUrl, media);
    }

    const picId = idx + 1;
    const descr = escapeXmlAttr(`Photo ${item.studentLabel}`);
    anchorsXml.push(
      `<xdr:twoCellAnchor editAs="twoCell">` +
        `<xdr:from><xdr:col>${COL_INDEX}</xdr:col><xdr:colOff>${FROM_COL_OFF}</xdr:colOff><xdr:row>${item.rowIndexZeroBased}</xdr:row><xdr:rowOff>${FROM_ROW_OFF}</xdr:rowOff></xdr:from>` +
        `<xdr:to><xdr:col>${COL_INDEX}</xdr:col><xdr:colOff>${TO_COL_OFF}</xdr:colOff><xdr:row>${item.rowIndexZeroBased}</xdr:row><xdr:rowOff>${TO_ROW_OFF}</xdr:rowOff></xdr:to>` +
        `<xdr:pic>` +
          `<xdr:nvPicPr>` +
            `<xdr:cNvPr id="${picId}" name="Photo_${picId}" descr="${descr}"/>` +
            `<xdr:cNvPicPr><a:picLocks noChangeAspect="1"/></xdr:cNvPicPr>` +
          `</xdr:nvPicPr>` +
          `<xdr:blipFill>` +
            `<a:blip r:embed="${media.rId}"/>` +
            `<a:stretch><a:fillRect/></a:stretch>` +
          `</xdr:blipFill>` +
          `<xdr:spPr>` +
            `<a:xfrm><a:off x="0" y="0"/><a:ext cx="${EXT_CX}" cy="${EXT_CY}"/></a:xfrm>` +
            `<a:prstGeom prst="rect"><a:avLst/></a:prstGeom>` +
          `</xdr:spPr>` +
        `</xdr:pic>` +
        `<xdr:clientData/>` +
      `</xdr:twoCellAnchor>`
    );
  }

  // 1. /xl/drawings/drawing1.xml
  const drawingXml =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<xdr:wsDr xmlns:xdr="http://schemas.openxmlformats.org/drawingml/2006/spreadsheetDrawing" ` +
    `xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" ` +
    `xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">` +
    anchorsXml.join('') +
    `</xdr:wsDr>`;
  writeCfbText(cfb, '/xl/drawings/drawing1.xml', drawingXml);

  // 2. /xl/drawings/_rels/drawing1.xml.rels
  const drawingRelsXml =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
    drawingRelsEntries.join('') +
    `</Relationships>`;
  writeCfbText(cfb, '/xl/drawings/_rels/drawing1.xml.rels', drawingRelsXml);

  // 3. /xl/worksheets/_rels/sheet1.xml.rels
  const existingSheetRels = readCfbText(cfb, '/xl/worksheets/_rels/sheet1.xml.rels');
  let drawingRelId = 'rId1';
  if (existingSheetRels) {
    const usedIds = new Set<number>();
    const idRe = /Id="rId(\d+)"/g;
    let m: RegExpExecArray | null;
    while ((m = idRe.exec(existingSheetRels)) !== null) {
      usedIds.add(Number(m[1]));
    }
    let candidate = 1;
    while (usedIds.has(candidate)) candidate++;
    drawingRelId = `rId${candidate}`;
    const updatedRels = existingSheetRels.replace(
      '</Relationships>',
      `<Relationship Id="${drawingRelId}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/drawing" Target="../drawings/drawing1.xml"/></Relationships>`
    );
    writeCfbText(cfb, '/xl/worksheets/_rels/sheet1.xml.rels', updatedRels);
  } else {
    const sheetRelsXml =
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
      `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
      `<Relationship Id="${drawingRelId}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/drawing" Target="../drawings/drawing1.xml"/>` +
      `</Relationships>`;
    writeCfbText(cfb, '/xl/worksheets/_rels/sheet1.xml.rels', sheetRelsXml);
  }

  // 4. /xl/worksheets/sheet1.xml : insère <drawing r:id="..."/> selon l'ordre strict ECMA-376
  //    et aligne verticalement au centre toutes les cellules (xl/styles.xml)
  const stylesXml = readCfbText(cfb, '/xl/styles.xml');
  let centeredStyleIndex: number | null = null;
  if (stylesXml) {
    const cellXfsMatch = stylesXml.match(/<cellXfs\s+count="(\d+)">([\s\S]*?)<\/cellXfs>/);
    if (cellXfsMatch) {
      const currentCount = Number(cellXfsMatch[1]);
      centeredStyleIndex = currentCount;
      const newXf =
        '<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0" applyAlignment="1">' +
        '<alignment vertical="center"/>' +
        '</xf>';
      const updatedStylesXml = stylesXml.replace(
        cellXfsMatch[0],
        `<cellXfs count="${currentCount + 1}">${cellXfsMatch[2]}${newXf}</cellXfs>`
      );
      writeCfbText(cfb, '/xl/styles.xml', updatedStylesXml);
    }
  }

  const sheetXml = readCfbText(cfb, '/xl/worksheets/sheet1.xml');
  if (sheetXml) {
    const drawingTag = `<drawing r:id="${drawingRelId}"/>`;
    let updatedSheetXml: string;
    if (sheetXml.includes('<legacyDrawing')) {
      updatedSheetXml = sheetXml.replace('<legacyDrawing', `${drawingTag}<legacyDrawing`);
    } else if (sheetXml.includes('<extLst')) {
      updatedSheetXml = sheetXml.replace('<extLst', `${drawingTag}<extLst`);
    } else {
      updatedSheetXml = sheetXml.replace('</worksheet>', `${drawingTag}</worksheet>`);
    }
    if (centeredStyleIndex !== null) {
      const styleIdx = centeredStyleIndex;
      updatedSheetXml = updatedSheetXml.replace(
        /<c(\s[^>]*?)>/g,
        (_full, attrs: string) => {
          if (/\bs="\d+"/.test(attrs)) {
            return `<c${attrs.replace(/\bs="\d+"/, `s="${styleIdx}"`)}>`;
          }
          return `<c s="${styleIdx}"${attrs}>`;
        }
      );
    }
    writeCfbText(cfb, '/xl/worksheets/sheet1.xml', updatedSheetXml);
  }

  // 5. /[Content_Types].xml : déclare drawing1.xml (et webp si présent)
  const contentTypesXml = readCfbText(cfb, '/[Content_Types].xml');
  if (contentTypesXml) {
    let updatedCt = contentTypesXml;
    if (hasWebp && !/Extension="webp"/i.test(updatedCt)) {
      updatedCt = updatedCt.replace(
        '</Types>',
        '<Default Extension="webp" ContentType="image/webp"/></Types>'
      );
    }
    if (!updatedCt.includes('/xl/drawings/drawing1.xml')) {
      updatedCt = updatedCt.replace(
        '</Types>',
        '<Override PartName="/xl/drawings/drawing1.xml" ContentType="application/vnd.openxmlformats-officedocument.drawing+xml"/></Types>'
      );
    }
    writeCfbText(cfb, '/[Content_Types].xml', updatedCt);
  }

  const out = CFB.write(cfb, {
    fileType: 'zip',
    type: 'array',
    compression: true,
  });
  return new Uint8Array(out);
}

/**
 * Extrait les photos intégrées dans une feuille Excel (.xlsx) sous forme de
 * Map<indiceDeLigne0Based, dataUrl> afin que la réimportation d'un export Excel
 * préserve automatiquement les photos des étudiants.
 */
export function extractExcelSheetPhotos(
  buffer: ArrayBuffer,
  sheetName?: string
): Map<number, string> {
  const photosByRow = new Map<number, string>();
  try {
    const CFB = getSheetJsCfb();
    const cfb = CFB.read(new Uint8Array(buffer), { type: 'array' });
    const workbookXml = readCfbText(cfb, '/xl/workbook.xml');
    const workbookRelsXml = readCfbText(cfb, '/xl/_rels/workbook.xml.rels');
    if (!workbookXml || !workbookRelsXml) return photosByRow;

    // 1. Résout le chemin de la feuille cible (ex. xl/worksheets/sheet1.xml)
    const wbRels = new Map<string, string>();
    const relTagRe = /<Relationship\b[^>]*>/gi;
    let relMatch: RegExpExecArray | null;
    while ((relMatch = relTagRe.exec(workbookRelsXml)) !== null) {
      const tag = relMatch[0];
      const idM = /\bId="([^"]+)"/.exec(tag);
      const targetM = /\bTarget="([^"]+)"/.exec(tag);
      if (idM && targetM) {
        wbRels.set(idM[1], targetM[1]);
      }
    }

    let sheetPath = 'xl/worksheets/sheet1.xml';
    const sheetTagRe = /<sheet\b[^>]*>/gi;
    let firstSheetPath: string | null = null;
    let matchedSheetPath: string | null = null;
    let shMatch: RegExpExecArray | null;
    while ((shMatch = sheetTagRe.exec(workbookXml)) !== null) {
      const tag = shMatch[0];
      const nameM = /\bname="([^"]+)"/.exec(tag);
      const rIdM = /\br:id="([^"]+)"/.exec(tag);
      if (!rIdM) continue;
      const target = wbRels.get(rIdM[1]);
      if (!target) continue;
      const resolved = resolveRelativeZipPath('xl/workbook.xml', target);
      if (!firstSheetPath) firstSheetPath = resolved;
      if (sheetName && nameM && nameM[1] === sheetName) {
        matchedSheetPath = resolved;
        break;
      }
    }
    sheetPath = matchedSheetPath ?? firstSheetPath ?? sheetPath;

    // 2. Trouve le fichier drawing lié à la feuille
    const sheetDir = sheetPath.slice(0, sheetPath.lastIndexOf('/'));
    const sheetFile = sheetPath.slice(sheetPath.lastIndexOf('/') + 1);
    const sheetRelsPath = `${sheetDir}/_rels/${sheetFile}.rels`;
    const sheetRelsXml = readCfbText(cfb, sheetRelsPath);
    if (!sheetRelsXml) return photosByRow;

    const drawingPaths: string[] = [];
    relTagRe.lastIndex = 0;
    while ((relMatch = relTagRe.exec(sheetRelsXml)) !== null) {
      const tag = relMatch[0];
      if (!/relationships\/drawing"/i.test(tag)) continue;
      const targetM = /\bTarget="([^"]+)"/.exec(tag);
      if (targetM) {
        drawingPaths.push(resolveRelativeZipPath(sheetPath, targetM[1]));
      }
    }
    if (drawingPaths.length === 0) return photosByRow;

    // 3. Parse chaque drawing XML et associe chaque ancre (row 0-based) à son média
    const anchorRe =
      /<(?:[a-z0-9_]+:)?(?:twoCellAnchor|oneCellAnchor)\b[\s\S]*?<\/(?:[a-z0-9_]+:)?(?:twoCellAnchor|oneCellAnchor)>/gi;

    for (const drawingPath of drawingPaths) {
      const drawingXml = readCfbText(cfb, drawingPath);
      if (!drawingXml) continue;

      const drawDir = drawingPath.slice(0, drawingPath.lastIndexOf('/'));
      const drawFile = drawingPath.slice(drawingPath.lastIndexOf('/') + 1);
      const drawRelsPath = `${drawDir}/_rels/${drawFile}.rels`;
      const drawRelsXml = readCfbText(cfb, drawRelsPath);
      if (!drawRelsXml) continue;

      const imageRelTargets = new Map<string, string>();
      relTagRe.lastIndex = 0;
      while ((relMatch = relTagRe.exec(drawRelsXml)) !== null) {
        const tag = relMatch[0];
        if (!/relationships\/image"/i.test(tag)) continue;
        const idM = /\bId="([^"]+)"/.exec(tag);
        const targetM = /\bTarget="([^"]+)"/.exec(tag);
        if (idM && targetM) {
          imageRelTargets.set(idM[1], resolveRelativeZipPath(drawingPath, targetM[1]));
        }
      }

      const dataUrlCache = new Map<string, string>();
      anchorRe.lastIndex = 0;
      let anchorMatch: RegExpExecArray | null;
      while ((anchorMatch = anchorRe.exec(drawingXml)) !== null) {
        const block = anchorMatch[0];
        const fromBlock = /<(?:[a-z0-9_]+:)?from\b[^>]*>([\s\S]*?)<\/(?:[a-z0-9_]+:)?from>/i.exec(
          block
        );
        if (!fromBlock) continue;
        const rowM = /<(?:[a-z0-9_]+:)?row\b[^>]*>\s*(\d+)\s*<\/(?:[a-z0-9_]+:)?row>/i.exec(
          fromBlock[1]
        );
        const embedM = /\br:embed="([^"]+)"/i.exec(block);
        if (!rowM || !embedM) continue;

        const rowIndex = Number(rowM[1]);
        const mediaPath = imageRelTargets.get(embedM[1]);
        if (!mediaPath || Number.isNaN(rowIndex)) continue;

        let dataUrl = dataUrlCache.get(mediaPath);
        if (!dataUrl) {
          const mediaEntry = CFB.find(cfb, `/${mediaPath}`);
          if (!mediaEntry || !mediaEntry.content) continue;
          const bytes = toUint8Array(mediaEntry.content);
          if (bytes.length === 0) continue;
          dataUrl = `data:${mimeFromExtension(mediaPath)};base64,${bytesToBase64(bytes)}`;
          dataUrlCache.set(mediaPath, dataUrl);
        }

        if (!photosByRow.has(rowIndex)) {
          photosByRow.set(rowIndex, dataUrl);
        }
      }
    }
  } catch {
    // Fichier .xls binaire ancien ou sans dessins : retourne simplement une map vide
  }
  return photosByRow;
}
