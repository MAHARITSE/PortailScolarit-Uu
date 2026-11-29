import { ReactNode, useEffect, useRef, useState } from 'react';
import { Maximize2, Minimize2 } from 'lucide-react';

interface ResponsiveDocumentFrameProps {
  /** Largeur naturelle du document à l'échelle 1 (ex. 794 px pour A4 portrait). */
  naturalWidth?: number;
  /** Affiche un bouton discret pour basculer entre « Ajusté à l'écran » et « 100 % » sur petit écran. */
  showToggle?: boolean;
  className?: string;
  children: ReactNode;
}

/**
 * Adapte automatiquement un document à largeur fixe (certificat A4, carte étudiant)
 * à la largeur de l'écran sur mobile sans jamais créer de débordement hors champ.
 * Totalement transparent à l'impression (print:*).
 */
export function ResponsiveDocumentFrame({
  naturalWidth = 794,
  showToggle = true,
  className = '',
  children,
}: ResponsiveDocumentFrameProps) {
  const outerRef = useRef<HTMLDivElement | null>(null);
  const innerRef = useRef<HTMLDivElement | null>(null);
  const [containerWidth, setContainerWidth] = useState<number>(0);
  const [contentHeight, setContentHeight] = useState<number>(0);
  const [fullSize, setFullSize] = useState<boolean>(false);

  useEffect(() => {
    const outer = outerRef.current;
    const inner = innerRef.current;
    if (!outer || !inner) return;

    const measure = () => {
      const nextWidth = outer.clientWidth;
      const nextHeight = inner.scrollHeight;
      setContainerWidth((prev) => (prev === nextWidth ? prev : nextWidth));
      setContentHeight((prev) => (prev === nextHeight ? prev : nextHeight));
    };

    measure();

    if (typeof ResizeObserver === 'undefined') {
      window.addEventListener('resize', measure);
      return () => window.removeEventListener('resize', measure);
    }

    const observer = new ResizeObserver(measure);
    observer.observe(outer);
    observer.observe(inner);
    return () => observer.disconnect();
  }, []);

  const needsScale = containerWidth > 0 && containerWidth < naturalWidth;
  const scale = needsScale && !fullSize ? containerWidth / naturalWidth : 1;
  const scaledHeight =
    scale < 1 && contentHeight > 0 ? Math.ceil(contentHeight * scale) : undefined;

  return (
    <div className={`w-full min-w-0 ${className}`}>
      {showToggle && needsScale && (
        <div className="no-print flex items-center justify-between gap-2 mb-2 px-1 text-[11px] text-slate-600">
          <span>
            {fullSize
              ? 'Taille réelle (100 %) — faites glisser horizontalement'
              : `Ajusté à votre écran (${Math.round(scale * 100)} %)`}
          </span>
          <button
            type="button"
            onClick={() => setFullSize((v) => !v)}
            className="px-2 py-1 text-[11px] font-medium bg-white border border-slate-300 rounded-md text-slate-700 hover:bg-slate-50 inline-flex items-center gap-1 shrink-0"
          >
            {fullSize ? (
              <>
                <Minimize2 className="w-3 h-3" />
                Ajuster
              </>
            ) : (
              <>
                <Maximize2 className="w-3 h-3" />
                100 %
              </>
            )}
          </button>
        </div>
      )}

      <div
        ref={outerRef}
        className={`w-full min-w-0 print:overflow-visible ${
          fullSize && needsScale ? 'overflow-x-auto' : 'overflow-x-hidden'
        }`}
      >
        <div
          style={
            scale < 1
              ? {
                  height: scaledHeight ? `${scaledHeight}px` : undefined,
                  width: `${containerWidth}px`,
                }
              : undefined
          }
          className="relative mx-auto print:!h-auto print:!w-auto"
        >
          <div
            ref={innerRef}
            style={
              scale < 1
                ? {
                    width: `${naturalWidth}px`,
                    transform: `scale(${scale})`,
                    transformOrigin: 'top left',
                  }
                : fullSize && needsScale
                  ? { width: `${naturalWidth}px` }
                  : undefined
            }
            className="print:!w-auto print:!transform-none"
          >
            {children}
          </div>
        </div>
      </div>
    </div>
  );
}
