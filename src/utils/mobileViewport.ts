import { useEffect, useState } from 'react';

export const MOBILE_SCREEN_MEDIA_QUERY = 'screen and (max-width: 1023px)';
export const PRINT_MEDIA_QUERY = 'print';
export const POST_PRINT_SETTLE_MS = 800;
export const MOBILE_ENTER_DEBOUNCE_MS = 250;

type ViewportListener = () => void;

let globalPrintLocked = false;
let globalPrintUnlockTimer: ReturnType<typeof globalThis.setTimeout> | null =
  null;
let globalListenersAttached = false;
const viewportListeners = new Set<ViewportListener>();

function notifyViewportListeners(): void {
  for (const listener of viewportListeners) {
    listener();
  }
}

export function isWindowPrinting(): boolean {
  if (globalPrintLocked) return true;
  if (
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia(PRINT_MEDIA_QUERY).matches
  ) {
    return true;
  }
  return false;
}

export function lockPrintViewport(): void {
  globalPrintLocked = true;
  if (globalPrintUnlockTimer !== null) {
    globalThis.clearTimeout(globalPrintUnlockTimer);
    globalPrintUnlockTimer = null;
  }
}

export function schedulePrintViewportUnlock(
  delayMs = POST_PRINT_SETTLE_MS
): void {
  if (globalPrintUnlockTimer !== null) {
    globalThis.clearTimeout(globalPrintUnlockTimer);
  }
  globalPrintUnlockTimer = globalThis.setTimeout(() => {
    globalPrintUnlockTimer = null;
    globalPrintLocked = false;
    notifyViewportListeners();
  }, delayMs);
}

/**
 * Réinitialise l'état de verrouillage d'impression (utile pour les tests unitaires).
 */
export function resetPrintViewportLockForTests(): void {
  if (globalPrintUnlockTimer !== null) {
    globalThis.clearTimeout(globalPrintUnlockTimer);
    globalPrintUnlockTimer = null;
  }
  globalPrintLocked = false;
}

function ensureGlobalPrintListeners(): void {
  if (globalListenersAttached || typeof window === 'undefined') return;
  globalListenersAttached = true;

  window.addEventListener('beforeprint', () => {
    lockPrintViewport();
  });

  window.addEventListener('afterprint', () => {
    schedulePrintViewportUnlock(POST_PRINT_SETTLE_MS);
  });

  if (typeof window.matchMedia === 'function') {
    const printMq = window.matchMedia(PRINT_MEDIA_QUERY);
    if (printMq.matches) {
      lockPrintViewport();
    }
    printMq.addEventListener('change', (event) => {
      if (event.matches) {
        lockPrintViewport();
      } else {
        schedulePrintViewportUnlock(POST_PRINT_SETTLE_MS);
      }
    });
  }
}

/**
 * Déclenche `window.print()` en verrouillant la détection mobile AVANT l'appel
 * natif du navigateur et pendant une période de stabilisation après `afterprint`.
 * Évite tout basculement involontaire vers la vue téléphone lorsque Chrome/Edge
 * redimensionne temporairement le viewport à la largeur d'une page A4 (~794 px).
 */
export function triggerWindowPrint(): void {
  if (typeof window === 'undefined') return;
  ensureGlobalPrintListeners();
  lockPrintViewport();
  try {
    window.print();
  } finally {
    // Certains navigateurs bloquent `window.print()` jusqu'à la fermeture du dialogue
    // et d'autres résolvent immédiatement avant `afterprint`. On planifie un
    // déverrouillage différé (recalé par `afterprint` dès qu'il survient).
    schedulePrintViewportUnlock(POST_PRINT_SETTLE_MS);
  }
}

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

function readCurrentScreenMobile(): boolean {
  if (typeof window === 'undefined') return false;
  if (isWindowPrinting()) return false;
  if (typeof window.matchMedia === 'function') {
    return (
      window.matchMedia(MOBILE_SCREEN_MEDIA_QUERY).matches &&
      window.innerWidth < 1024
    );
  }
  return window.innerWidth < 1024;
}

export function useIsMobileScreen(): boolean {
  const [isMobile, setIsMobile] = useState<boolean>(() =>
    readCurrentScreenMobile()
  );

  useEffect(() => {
    if (
      typeof window === 'undefined' ||
      typeof window.matchMedia !== 'function'
    ) {
      return;
    }

    ensureGlobalPrintListeners();
    const mq = window.matchMedia(MOBILE_SCREEN_MEDIA_QUERY);
    const printMq = window.matchMedia(PRINT_MEDIA_QUERY);
    let mobileEnterTimer: ReturnType<typeof globalThis.setTimeout> | null =
      null;

    const cancelPendingMobileEnter = () => {
      if (mobileEnterTimer !== null) {
        globalThis.clearTimeout(mobileEnterTimer);
        mobileEnterTimer = null;
      }
    };

    const evaluateNow = () => {
      if (isWindowPrinting() || printMq.matches) {
        cancelPendingMobileEnter();
        return;
      }

      const matchesMobile = mq.matches && window.innerWidth < 1024;

      if (!matchesMobile) {
        cancelPendingMobileEnter();
        setIsMobile((prev) =>
          computeIsMobileScreen({
            screenMatches: false,
            printMatches: printMq.matches,
            isPrinting: isWindowPrinting(),
            previous: prev,
          })
        );
        return;
      }

      // Débouncer la bascule bureau -> téléphone pour ignorer tout rétrécissement
      // transitoire du viewport avant/après l'ouverture de l'aperçu d'impression.
      cancelPendingMobileEnter();
      mobileEnterTimer = globalThis.setTimeout(() => {
        mobileEnterTimer = null;
        if (isWindowPrinting() || printMq.matches) return;
        const stillMobile = mq.matches && window.innerWidth < 1024;
        setIsMobile((prev) =>
          computeIsMobileScreen({
            screenMatches: stillMobile,
            printMatches: printMq.matches,
            isPrinting: isWindowPrinting(),
            previous: prev,
          })
        );
      }, MOBILE_ENTER_DEBOUNCE_MS);
    };

    const onBeforePrint = () => {
      cancelPendingMobileEnter();
    };

    evaluateNow();
    mq.addEventListener('change', evaluateNow);
    window.addEventListener('beforeprint', onBeforePrint);
    viewportListeners.add(evaluateNow);

    return () => {
      cancelPendingMobileEnter();
      mq.removeEventListener('change', evaluateNow);
      window.removeEventListener('beforeprint', onBeforePrint);
      viewportListeners.delete(evaluateNow);
    };
  }, []);

  return isMobile;
}
