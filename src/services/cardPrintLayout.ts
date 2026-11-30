import {
  CardPerSheetCount,
  CardPrintMode,
  CardSheetGrid,
  CardSheetLayout,
  DocumentTemplate,
} from '../types/scolarite';
import { A4_MM, SHEET_HEIGHT_BUFFER_MM } from './certificatePrintLayout';

/** Dimensions physiques d'une carte étudiant au format CR80. */
export const CARD_MM = { width: 85.6, height: 54 } as const;

/** Nombre de cartes par feuille A4 proposés dans l'interface. */
export const CARD_PER_SHEET_OPTIONS: CardPerSheetCount[] = [2, 4, 5, 6, 8, 10];

/** Écart horizontal entre deux cartes d'une même planche (mm). */
const CARD_GAP_X_MM = 5;
/** Écart vertical entre deux rangées de cartes (mm). */
const CARD_GAP_Y_MM = 5;
/** Marge d'impression minimale garantie sur une planche (mm). */
const MIN_SHEET_MARGIN_MM = 5;
/**
 * Tolérance de sécurité d'impression (mm).
 *
 * Les dimensions sont calculées en millimètres puis rendues par le navigateur,
 * qui les arrondit au pixel (et l'imprimante applique sa propre zone non
 * imprimable). Avec une marge résiduelle quasi nulle, la dernière rangée peut
 * basculer sur une seconde page : la feuille semble alors n'en contenir que 4
 * au lieu de 5. On réserve donc une petite réserve pour que la dernière
 * rangée tienne toujours.
 */
const PRINT_SAFETY_MM = 2;

export interface CardSheetMetrics {
  /** Mode choisi : planche de plusieurs cartes, ou paire recto/verso seule */
  sheetLayout: CardSheetLayout;
  /** Nombre de cartes (recto ou verso) imprimées par feuille A4 */
  perSheet: CardPerSheetCount;
  columns: number;
  rows: number;
  gapXMm: number;
  gapYMm: number;
  sheetWidthMm: number;
  sheetHeightMm: number;
  /** Décalage du bloc de cartes dans la feuille (centrage) */
  paddingXMm: number;
  paddingYMm: number;
  /**
   * Facteur d'échelle appliqué aux cartes (1 = taille réelle CR80). Il n'est
   * réduit que si les cartes ne tiennent pas autrement sur la feuille.
   */
  scale: number;
  /** Taille réelle d'une carte sur la feuille, en millimètres */
  cardWidthMm: number;
  cardHeightMm: number;
}

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

/**
 * Arrondi vers le bas à 0,01 mm.
 *
 * Utilisé pour les marges (padding) : arrondir au plus proche pouvait produire
 * 6,88 mm au lieu de 6,872 mm, soit un dépassement de 0,02 mm — assez pour
 * faire déborder la dernière rangée sur une seconde page. Arrondir vers le bas
 * garantit que le bloc reste toujours contenu dans la feuille.
 */
function floor2(value: number): number {
  return Math.floor(value * 100) / 100;
}

export function clampCardPerSheet(value: unknown): CardPerSheetCount {
  const num = typeof value === 'number' ? Math.round(value) : 0;
  if (num >= 1 && num <= 12) return num;
  return 4;
}

/**
 * Nombre maximal de rangées de cartes tenables sur une feuille A4, même avec
 * un écart réduit au minimum (les cartes CR80 mesurent 54 mm de haut).
 */
const SHEET_HEIGHT_MM = A4_MM.height - SHEET_HEIGHT_BUFFER_MM;
const MIN_GAP_Y_MM = 2;
const MAX_CARD_ROWS = Math.max(
  1,
  Math.floor((SHEET_HEIGHT_MM + MIN_GAP_Y_MM) / (CARD_MM.height + MIN_GAP_Y_MM))
);

/**
 * Grille utilisée pour une planche : les cartes CR80 (85,6 mm) permettent au
 * maximum 2 colonnes sur une A4 portrait (2 × 85,6 + 5 = 176,2 mm).
 *
 * - `fold` : chaque carte occupe 2 colonnes jointives (recto | verso côte à
 *   côte), soit 1 carte par rangée en pleine largeur — 2 cartes par rangée
 *   sur les planches de 4 cartes et plus (2 paires recto/verso) ;
 * - `side` : les cartes sont réparties en 2 colonnes (1 colonne pour 2 cartes).
 */
export function computeCardSheetGrid(
  perSheet: number,
  printMode: CardPrintMode = 'side'
): CardSheetGrid {
  const safe = clampCardPerSheet(perSheet);
  if (printMode === 'fold') {
    // Une seule paire recto/verso (2 × 85,6 mm = 171,2 mm) tient en largeur
    // A4 : les cartes s'empilent donc en rangées, jusqu'à 5 par feuille.
    return { columns: 1, rows: Math.min(safe, MAX_CARD_ROWS) };
  }
  // 2 cartes = une seule colonne (les versos se retournent à l'horizontale) ;
  // au-delà, 2 colonnes de cartes CR80 tiennent sur une A4 portrait.
  const columns = safe <= 2 ? 1 : 2;
  return { columns, rows: Math.min(Math.ceil(safe / columns), MAX_CARD_ROWS) };
}


/** Écart vertical nécessaire pour tenir `rows` rangées sur la feuille A4. */
function verticalGapMm(
  rows: number,
  sheetHeightMm: number,
  minMarginMm: number
): number {
  if (rows <= 1) return CARD_GAP_Y_MM;
  const free = sheetHeightMm - rows * CARD_MM.height;
  // On privilégie l'écart confortable ; s'il ne reste pas assez de place pour
  // la marge demandée, l'écart est réduit (puis la marge) pour que toutes les
  // cartes tiennent sur une seule feuille.
  const ideal = Math.min(CARD_GAP_Y_MM, (free - 2 * minMarginMm) / (rows - 1));
  return ideal > 0 ? ideal : free / (rows + 1);
}

/**
 * Géométrie de la feuille A4 accueillant plusieurs cartes : bloc centré,
 * écart constant entre cartes et marge minimale respectée.
 */
export function computeCardPrintMetrics(
  template: DocumentTemplate,
  perSheet?: number
): CardSheetMetrics {
  const card = template.card;
  const printMode: CardPrintMode = card.printMode ?? 'fold';
  const count = clampCardPerSheet(perSheet ?? card.perSheet);
  const grid = computeCardSheetGrid(count, printMode);
  // Nombre réel de cartes tenables sur une feuille (les rangées sont limitées
  // à ce que la hauteur A4 peut accueillir).
  const effectivePerSheet = (grid.rows * grid.columns) as CardPerSheetCount;

  // Le verso est mis en miroir : la grille doit rester symétrique.
  const sheetWidthMm = A4_MM.width;
  const sheetHeightMm = A4_MM.height - SHEET_HEIGHT_BUFFER_MM;

  const blockWidthMm =
    grid.columns * CARD_MM.width + (grid.columns - 1) * CARD_GAP_X_MM;
  const rawMargin = card.marginMm ?? 12;
  const minMargin = Math.max(0, Math.min(25, rawMargin));

  // Le verso est en miroir : l'écart horizontal est doublé pour rester
  // identique à gauche et à droite (centrage parfait recto / verso).
  const extraGapX =
    card.sheetLayout === 'pair' || grid.columns < 2 ? CARD_GAP_X_MM : 0;
  const blockWidthFullMm = Math.min(
    sheetWidthMm,
    blockWidthMm + extraGapX
  );

  const gapYMm = verticalGapMm(grid.rows, sheetHeightMm, minMargin);
  const blockHeightMm =
    grid.rows * CARD_MM.height + (grid.rows - 1) * gapYMm;

  // On ne dépasse jamais la marge maximale demandée : le bloc est simplement
  // centré lorsqu'il reste de la place.
  const maxMargin = Math.max(minMargin, Math.min(25, rawMargin || 25));

  // --------------------------------- Échelle ---------------------------------
  // Les cartes doivent tenir entièrement dans la zone imprimable, en gardant
  // une marge de sécurité (bords non imprimables de certaines imprimantes).
  // Si la grille est trop grande pour la page, les cartes sont réduites
  // proportionnellement (ex. 5 cartes en recto/verso côte à côte).
  const visualColumnsWidthMm =
    printMode === 'fold'
      ? grid.columns * 2 * CARD_MM.width + (grid.columns - 1) * CARD_GAP_X_MM
      : blockWidthMm;

  const maxBlockWidthMm =
    sheetWidthMm - 2 * (MIN_SHEET_MARGIN_MM + PRINT_SAFETY_MM);
  const maxBlockHeightMm =
    sheetHeightMm - 2 * (MIN_SHEET_MARGIN_MM + PRINT_SAFETY_MM);

  const widthScale =
    visualColumnsWidthMm > 0 ? maxBlockWidthMm / visualColumnsWidthMm : 1;
  const heightScale = blockHeightMm > 0 ? maxBlockHeightMm / blockHeightMm : 1;
  const scale =
    card.sizeToSheet === false
      ? 1
      : round2(Math.min(1, widthScale, heightScale));

  const cardWidthMm = round2(CARD_MM.width * scale);
  const cardHeightMm = round2(CARD_MM.height * scale);
  const gapXMm = round2(CARD_GAP_X_MM * scale);
  const scaledGapYMm = round2(gapYMm * scale);

  const scaledBlockWidthMm = round2(
    (printMode === 'fold'
      ? grid.columns * 2 * CARD_MM.width + (grid.columns - 1) * CARD_GAP_X_MM
      : grid.columns * CARD_MM.width + (grid.columns - 1) * CARD_GAP_X_MM) *
      scale
  );
  const scaledBlockHeightMm = round2(
    (grid.rows * CARD_MM.height + (grid.rows - 1) * gapYMm) * scale
  );

  if (scale < 1) {
    // Bloc réduit : on centre dans la feuille (les marges demandées sont
    // ramenées dans les limites restantes).
    return {
      sheetLayout: card.sheetLayout === 'pair' ? 'pair' : 'sheet',
      perSheet: effectivePerSheet,
      columns: grid.columns,
      rows: grid.rows,
      gapXMm,
      gapYMm: scaledGapYMm,
      sheetWidthMm,
      sheetHeightMm,
      paddingXMm: floor2((sheetWidthMm - scaledBlockWidthMm) / 2),
      paddingYMm: floor2((sheetHeightMm - scaledBlockHeightMm) / 2),
      scale,
      cardWidthMm,
      cardHeightMm,
    };
  }

  return {
    sheetLayout: card.sheetLayout === 'pair' ? 'pair' : 'sheet',
    perSheet: effectivePerSheet,
    columns: grid.columns,
    rows: grid.rows,
    gapXMm,
    gapYMm,
    sheetWidthMm,
    sheetHeightMm,
    paddingXMm: floor2(
      Math.min(
        maxMargin,
        Math.max(minMargin, (sheetWidthMm - blockWidthFullMm) / 2)
      )
    ),
    // Le bloc de cartes est centré verticalement sur la feuille. La marge
    // demandée est un plafond : elle est réduite (jusqu'à 0) lorsque les
    // rangées occupent toute la hauteur, pour que la feuille soit remplie
    // sans jamais déborder sur une page suivante.
    paddingYMm: floor2(
      Math.max(
        0,
        Math.min(maxMargin, (sheetHeightMm - blockHeightMm) / 2)
      )
    ),
    scale: 1,
    cardWidthMm: CARD_MM.width,
    cardHeightMm: CARD_MM.height,
  };
}

/**
 * Colonnes réellement occupées sur la feuille :
 * - planche normale : une colonne par carte ;
 * - pliage : deux colonnes par carte (recto | verso côte à côte).
 */
export function cardSheetVisualColumns(
  metrics: CardSheetMetrics,
  printMode: CardPrintMode
): number {
  if (printMode !== 'fold') return metrics.columns;
  return Math.max(2, 2 * Math.floor(metrics.columns / 2));
}

/** Une case de la planche : une face d'une carte. */
export interface CardPrintSlot<T> {
  record: T;
  side: 'front' | 'back';
}

/**
 * Inverse les cartes de chaque rangée, en conservant la largeur de la rangée,
 * pour que le verso corresponde au recto après retournement de la feuille
 * (impression recto/verso « bord long » : la colonne de gauche devient celle
 * de droite). Les cases vides sont conservées sous forme de `null` afin de ne
 * jamais décaler les positions.
 */
function mirrorSlots<T>(
  slots: CardPrintSlot<T>[],
  columns: number
): (CardPrintSlot<T> | null)[] {
  const out: (CardPrintSlot<T> | null)[] = [];
  for (let i = 0; i < slots.length; i += columns) {
    const row: (CardPrintSlot<T> | null)[] = slots.slice(i, i + columns);
    while (row.length < columns) row.push(null);
    out.push(...row.reverse());
  }
  return out;
}

function chunk<T>(items: readonly T[], size: number): T[][] {
  const chunks: T[][] = [];
  for (let i = 0; i < items.length; i += size) {
    chunks.push(items.slice(i, i + size) as T[]);
  }
  return chunks;
}

/**
 * Construit les pages de la planche :
 * - `fold` : recto et verso d'une même carte côte à côte (feuille pliée) ;
 * - `side` : les rectos puis les versos, page par page, versos en miroir pour
 *   une impression recto/verso (recto pages impaires, verso pages paires).
 */
export function buildCardPrintPages<T>(
  records: readonly T[],
  perSheet: number,
  printMode: CardPrintMode
): (CardPrintSlot<T> | null)[][] {
  if (records.length === 0) return [];
  const grid = computeCardSheetGrid(perSheet, printMode);
  const perPage = grid.columns * grid.rows;

  if (printMode === 'fold') {
    // Pliage : une paire recto/verso par rangée (2 cartes jointifs).
    const cardsPerPage = grid.rows * grid.columns;
    return chunk(records, cardsPerPage).map((group) =>
      group.flatMap((record) => [
        { record, side: 'front' as const },
        { record, side: 'back' as const, copy: 0 },
      ])
    );
  }

  const pages: (CardPrintSlot<T> | null)[][] = [];
  for (const group of chunk(records, perPage)) {
    pages.push(
      group.map((record) => ({ record, side: 'front' as const }))
    );
    const backs = group.map((record) => ({
      record,
      side: 'back' as const,
    }));
    pages.push(mirrorSlots(backs, grid.columns));
  }
  return pages;
}

/** Nombre total de feuilles A4 nécessaires pour imprimer les cartes. */
export function countCardSheets(
  recordCount: number,
  template: DocumentTemplate
): number {
  if (recordCount <= 0) return 0;
  const metrics = computeCardPrintMetrics(template);
  if (metrics.sheetLayout === 'pair') return recordCount;
  return buildCardPrintPages(
    new Array(recordCount).fill(0),
    metrics.perSheet,
    template.card.printMode
  ).length;
}
