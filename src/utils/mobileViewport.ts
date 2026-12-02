import { useEffect, useState } from 'react';

export const MOBILE_SCREEN_MEDIA_QUERY = 'screen and (max-width: 1023px)';
export const PRINT_MEDIA_QUERY = 'print';

/**
 * Détermine si l'interface doit s'afficher en mode téléphone (< 1024px) tout en
 * gelant l'état courant pendant l'impression (`@media print` / `window.print()`).
 *
 * Sans cette protection, la largeur d'une feuille A4 portrait (~794px < 1024px)
 * déclenche `(max-width: 1023px)` à chaque clic sur Imprimer et bascule à tort
 * l'application bureau vers la vue téléphone (« Inscriptions & Certificats »).
 */
export function computeIsMobileScreen(params: {
  screenMatches: boolean;
  printMatches: boolean;
  isPrinting: boolean;
  previous: boolean;
}): boolean {
  if (params.isPrinting || params.printMatches) {
    return params.previous;
  }
  return params.screenMatches;
}

export function useIsMobileScreen(): boolean {
  const [isMobile, setIsMobile] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false;
    if (typeof window.matchMedia === 'function') {
      if (window.matchMedia(PRINT_MEDIA_QUERY).matches) return false;
      return window.matchMedia(MOBILE_SCREEN_MEDIA_QUERY).matches;
    }
    return window.innerWidth < 1024;
  });

  useEffect(() => {
    if (
      typeof window === 'undefined' ||
      typeof window.matchMedia !== 'function'
    ) {
      return;
    }

    const mq = window.matchMedia(MOBILE_SCREEN_MEDIA_QUERY);
    const printMq = window.matchMedia(PRINT_MEDIA_QUERY);
    let isPrinting = printMq.matches;

    const update = () => {
      setIsMobile((prev) =>
        computeIsMobileScreen({
          screenMatches: mq.matches,
          printMatches: printMq.matches,
          isPrinting,
          previous: prev,
        })
      );
    };

    const onBeforePrint = () => {
      isPrinting = true;
    };
    const onAfterPrint = () => {
      isPrinting = false;
      update();
    };
    const onPrintMediaChange = (event: MediaQueryListEvent) => {
      isPrinting = event.matches;
      if (!event.matches) {
        update();
      }
    };

    update();
    mq.addEventListener('change', update);
    printMq.addEventListener('change', onPrintMediaChange);
    window.addEventListener('beforeprint', onBeforePrint);
    window.addEventListener('afterprint', onAfterPrint);

    return () => {
      mq.removeEventListener('change', update);
      printMq.removeEventListener('change', onPrintMediaChange);
      window.removeEventListener('beforeprint', onBeforePrint);
      window.removeEventListener('afterprint', onAfterPrint);
    };
  }, []);

  return isMobile;
}
