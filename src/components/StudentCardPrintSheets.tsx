import { useEffect } from 'react';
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
}

/** Largeur réelle d'une carte CR80 (85,6 mm) */
const CARD_MM = { width: 85.6 };
const CARD_PAGE_RULE_STYLE_ID = 'card-print-page-rule';
let mountedCardSheetsCount = 0;

/**
 * Impression des cartes d'étudiant sans page blanche finale :
 * - `fold` : recto et verso strictement côte à côte (jointifs, centrés sur
 *   l'axe vertical de pliure A4), sans forcer `height: 297mm` afin d'éviter
 *   tout débordement sur une page blanche.
 * - `side` : liste plate de pages (recto puis verso), saut de page uniquement
 *   entre deux feuilles (`.card-sheet + .card-sheet`), jamais après la dernière.
 */
export function StudentCardPrintSheets({
  records,
  template,
  mode,
}: StudentCardPrintSheetsProps) {
  const printMode: CardPrintMode = mode ?? template.card.printMode ?? 'fold';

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

  if (printMode === 'side') {
    const pages = records.flatMap((record) => [
      { record, side: 'front' as const },
      { record, side: 'back' as const },
    ]);

    return (
      <div className="card-sheets">
        {pages.map(({ record, side }) => (
          <section
            key={`card-${record.idInscription}-${side}`}
            className="card-sheet card-sheet-side"
          >
            <div
              style={{
                width: `${CARD_MM.width}mm`,
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'center',
              }}
            >
              <StudentCardDocument
                record={record}
                template={template}
                side={side}
              />
              <span className="print:hidden mt-1 text-[9px] uppercase tracking-widest text-slate-400">
                {side === 'front' ? 'Recto' : 'Verso'}
              </span>
            </div>
          </section>
        ))}
      </div>
    );
  }

  return (
    <div className="card-sheets">
      {records.map((record) => (
        <section
          key={`card-${record.idInscription}`}
          className="card-sheet card-sheet-fold"
        >
          {/* Recto et verso strictement côte à côte, centrés sur l'axe de pliure A4 */}
          <div style={{ display: 'flex', alignItems: 'flex-start' }}>
            {(['front', 'back'] as const).map((side) => (
              <div
                key={side}
                style={{
                  width: `${CARD_MM.width}mm`,
                  display: 'flex',
                  flexDirection: 'column',
                  alignItems: 'center',
                }}
              >
                <StudentCardDocument
                  record={record}
                  template={template}
                  side={side}
                />
                <span className="print:hidden mt-1 text-[9px] uppercase tracking-widest text-slate-400">
                  {side === 'front' ? 'Recto' : 'Verso'}
                </span>
              </div>
            ))}
          </div>
        </section>
      ))}
    </div>
  );
}
