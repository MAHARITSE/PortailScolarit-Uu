import { CSSProperties, useEffect } from 'react';
import {
  buildCardPrintPages,
  cardSheetVisualColumns,
  computeCardPrintMetrics,
} from '../services/cardPrintLayout';
import {
  CardPrintMode,
  DocumentTemplate,
  EnrichedInscription,
} from '../types/scolarite';
import { StudentCardDocument } from './StudentCardDocument';

interface StudentCardPrintSheetsProps {
  records: EnrichedInscription[];
  template: DocumentTemplate;
  /** Force le mode d'impression (sinon celui du modèle) */
  mode?: CardPrintMode;
  /**
   * Remplit la planche avec des copies de la 1ʳᵉ carte jusqu'au nombre de
   * cartes par feuille (utilisé uniquement par l'aperçu de l'éditeur).
   */
  fillSheet?: boolean;
}

const CARD_PAGE_RULE_STYLE_ID = 'card-print-page-rule';
let mountedCardSheetsCount = 0;

/**
 * Impression des cartes d'étudiant (format CR80) :
 *
 * - mode `sheet` (impression multiple) : plusieurs cartes par feuille A4 en
 *   grille (2 à 10 cartes), avec lignes de découpe. En mode `side`, les rectos
 *   sont imprimés sur une feuille puis les versos sur la suivante, en miroir,
 *   pour une impression recto/verso fiable.
 * - mode `pair` : une seule carte par feuille, recto et verso côte à côte
 *   (feuille pliée en 2).
 *
 * Quelle que soit la disposition, la dernière feuille ne provoque jamais de
 * page blanche (saut de page uniquement entre deux feuilles).
 */
export function StudentCardPrintSheets({
  records,
  template,
  mode,
  fillSheet = false,
}: StudentCardPrintSheetsProps) {
  const printMode: CardPrintMode = mode ?? template.card.printMode ?? 'fold';
  const metrics = computeCardPrintMetrics(template, undefined, printMode);
  const pairMode = metrics.sheetLayout === 'pair';

  const source = fillSheet && records.length > 0
    ? [
        ...records,
        ...new Array(
          Math.max(0, metrics.perSheet - records.length)
        ).fill(records[0]),
      ].slice(0, metrics.perSheet)
    : records;

  const pages = pairMode
    ? records.map((record) => [
        { record, side: 'front' as const },
        { record, side: 'back' as const },
      ])
    : buildCardPrintPages(source, metrics.perSheet, printMode);

  // En mode pliage, chaque carte occupe deux colonnes (recto + verso).
  const columns = pairMode
    ? 2
    : cardSheetVisualColumns(metrics, printMode);

  useEffect(() => {
    mountedCardSheetsCount += 1;
    let el = document.getElementById(
      CARD_PAGE_RULE_STYLE_ID
    ) as HTMLStyleElement | null;
    if (!el) {
      el = document.createElement('style');
      el.id = CARD_PAGE_RULE_STYLE_ID;
      document.head.appendChild(el);
    }
    el.textContent = '@media print { @page { size: A4 portrait; margin: 0; } }';
    return () => {
      mountedCardSheetsCount = Math.max(0, mountedCardSheetsCount - 1);
      if (mountedCardSheetsCount === 0) {
        const node = document.getElementById(CARD_PAGE_RULE_STYLE_ID);
        if (node) node.remove();
      }
    };
  }, [printMode]);

  if (records.length === 0) return null;

  return (
    <div className="card-sheets">
      {pages.map((slots, pageIndex) => {
        const filled = slots.filter(Boolean).length;
        return (
          <section
            key={`card-sheet-${pageIndex}`}
            className={`card-sheet${pairMode ? ' card-sheet-fold' : ' card-sheet-grid'}`}
            style={
              pairMode
                ? undefined
                : {
                    width: `${metrics.sheetWidthMm}mm`,
                    minHeight: `${metrics.sheetHeightMm}mm`,
                    padding: `${metrics.paddingYMm}mm ${metrics.paddingXMm}mm`,
                    ['--card-pad-y' as string]: `${metrics.paddingYMm}mm`,
                    ['--card-pad-x' as string]: `${metrics.paddingXMm}mm`,
                  } as CSSProperties
            }
          >
            <span className="print:hidden card-sheet-badge">
              {pairMode
                ? 'Feuille A4 · recto / verso'
                : `Feuille A4 · ${metrics.rows} lignes (${metrics.perSheet} cartes/feuille) · ${filled} face(s)`}
            </span>
            <div
              className={`card-grid${pairMode ? ' card-grid-pair' : ''}`}
              style={
                pairMode
                  ? undefined
                  : {
                      // Largeur réelle des cartes sur la feuille (réduite si
                      // nécessaire pour que 5 cartes et plus tiennent sur l'A4)
                      gridTemplateColumns: `repeat(${columns}, ${metrics.cardWidthMm}mm)`,
                      // Recto et verso d'une même carte sont jointifs (pliure),
                      // les rangées sont séparées par un écart net.
                      columnGap: `${
                        printMode === 'fold' ? 0 : metrics.gapXMm
                      }mm`,
                      rowGap: `${metrics.gapYMm}mm`,
                    }
              }
            >
              {slots.map((slot, slotIndex) => {
                if (!slot) {
                  return (
                    <div
                      key={`empty-${pageIndex}-${slotIndex}`}
                      className="card-cell card-cell-empty"
                      aria-hidden="true"
                      style={{
                        width: `${metrics.cardWidthMm}mm`,
                        height: `${metrics.cardHeightMm}mm`,
                      }}
                    />
                  );
                }
                const { record, side } = slot;
                return (
                  <div
                    key={`card-${record.idInscription}-${side}-${slotIndex}`}
                    className={`card-cell${template.card.cutLine ? ' card-cell-cut' : ''}`}
                    // Taille occupée par la carte réduite (l'élément carte reste
                    // en 85,6 × 54 mm et est mis à l'échelle par transform).
                    style={{
                      width: `${metrics.cardWidthMm}mm`,
                      height: `${metrics.cardHeightMm}mm`,
                    }}
                  >
                    <StudentCardDocument
                      record={record}
                      template={template}
                      side={side}
                      scale={metrics.scale}
                    />
                    <span className="print:hidden card-cell-caption">
                      {side === 'front' ? 'Recto' : 'Verso'} · {record.nom}{' '}
                      {record.prenom}
                    </span>
                  </div>
                );
              })}
            </div>
            {!pairMode &&
              printMode === 'side' &&
              (pageIndex % 2 === 0 ? (
                <span className="print:hidden card-sheet-hint">
                  Rectos — retournez la feuille (bord long) pour les versos
                </span>
              ) : (
                <span className="print:hidden card-sheet-hint">
                  Versos — alignés en miroir avec les rectos
                </span>
              ))}
          </section>
        );
      })}
    </div>
  );
}
