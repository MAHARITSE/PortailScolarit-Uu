import { useEffect, useRef, useState } from 'react';
import { DocumentTemplate, EnrichedInscription } from '../types/scolarite';
import { StudentCardDocument } from './StudentCardDocument';

/** Largeur réelle du bloc recto + verso côte à côte, en millimètres. */
const PAIR_WIDTH_MM = 85.6 * 2;
/** Écart entre le recto et le verso, en millimètres. */
const GAP_MM = 4;
/** 1 mm exprimé en pixels CSS (96 dpi). */
const PX_PER_MM = 96 / 25.4;
const CARD_HEIGHT_MM = 54;

interface StudentCardPreviewProps {
  record: EnrichedInscription;
  template: DocumentTemplate;
  /** Affiche le verso à côté du recto. */
  showBack?: boolean;
  /** Hauteur maximale du cadre d'aperçu, en pixels. */
  maxHeightPx?: number;
  activeSide?: 'front' | 'back';
  onSelectSide?: (side: 'front' | 'back') => void;
}

/**
 * Aperçu compact de la carte étudiant, qui s'adapte à la largeur disponible.
 *
 * `StudentCardDocument` utilise `transform: scale()`, qui réduit le rendu mais
 * **pas la place occupée dans le flux** (un transform ne modifie pas la mise en
 * page). Sur mobile, recto + verso (171,2 mm ≈ 647 px) débordaient donc du
 * cadre et étaient rognés. Ce composant mesure son conteneur et dimensionne le
 * wrapper à la taille réduite réelle : la carte est toujours entièrement
 * visible, nette, sans défilement horizontal.
 */
export function StudentCardPreview({
  record,
  template,
  showBack = true,
  maxHeightPx = 240,
  activeSide,
  onSelectSide,
}: StudentCardPreviewProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [width, setWidth] = useState(0);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const measure = () => setWidth(Math.round(el.clientWidth));
    measure();
    if (typeof ResizeObserver === 'undefined') {
      window.addEventListener('resize', measure);
      return () => window.removeEventListener('resize', measure);
    }
    const observer = new ResizeObserver(() => measure());
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const totalWidthMm = showBack ? PAIR_WIDTH_MM + GAP_MM : 85.6;
  const naturalWidthPx = totalWidthMm * PX_PER_MM;

  // On ne dépasse jamais la taille réelle (1), et on se limite à la largeur
  // du conteneur ainsi qu'à la hauteur maximale demandée.
  const widthScale = width > 0 ? Math.min(1, width / naturalWidthPx) : 1;
  const heightScale = Math.min(1, maxHeightPx / (CARD_HEIGHT_MM * PX_PER_MM));

  // Marge de sécurité : le wrapper réduit est arrondi au centième de mm, on
  // évite donc un dépassement d'un pixel qui forcerait un défilement.
  const scale = Math.max(0.1, Math.min(widthScale, heightScale) - 0.01);

  return (
    <div
      ref={containerRef}
      className="w-full overflow-hidden"
      role="img"
      aria-label="Aperçu de la carte étudiant, recto et verso"
    >
      <div
        className="mx-auto"
        style={{
          width: `${totalWidthMm * scale}mm`,
          height: `${CARD_HEIGHT_MM * scale}mm`,
        }}
      >
        <div
          className="flex items-start"
          style={{
            gap: `${GAP_MM}mm`,
            // Le transform n'occupe pas de place : on indique la largeur
            // réelle pour que le parent (dimensionné en mm réduits) la contienne.
            width: `${totalWidthMm}mm`,
            transform: `scale(${scale})`,
            transformOrigin: 'top left',
          }}
        >
          <div
            onClick={onSelectSide ? () => onSelectSide('front') : undefined}
            className={
              onSelectSide
                ? `cursor-pointer rounded-xl transition-all ${
                    activeSide === 'front'
                      ? 'ring-4 ring-blue-500 ring-offset-2'
                      : 'opacity-80 hover:opacity-100'
                  }`
                : undefined
            }
            title={onSelectSide ? 'Afficher le recto dans l’aperçu en direct' : undefined}
          >
            <StudentCardDocument
              record={record}
              template={template}
              side="front"
              scale={1}
            />
          </div>
          {showBack && (
            <div
              onClick={onSelectSide ? () => onSelectSide('back') : undefined}
              className={
                onSelectSide
                  ? `cursor-pointer rounded-xl transition-all ${
                      activeSide === 'back'
                        ? 'ring-4 ring-blue-500 ring-offset-2'
                        : 'opacity-80 hover:opacity-100'
                    }`
                  : undefined
              }
              title={onSelectSide ? 'Afficher le verso dans l’aperçu en direct' : undefined}
            >
              <StudentCardDocument
                record={record}
                template={template}
                side="back"
                scale={1}
              />
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

export default StudentCardPreview;
