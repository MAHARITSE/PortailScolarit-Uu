export const SIDEBAR_VISIBLE_STORAGE_KEY =
  'portail_scolarite_uu_sidebar_visible_v1';

/**
 * Charge la préférence d'affichage du menu latéral sur grand écran (affiché par défaut).
 */
export function loadSidebarVisible(): boolean {
  try {
    if (typeof localStorage === 'undefined') return true;
    const raw = localStorage.getItem(SIDEBAR_VISIBLE_STORAGE_KEY);
    if (raw === '0' || raw === 'false') return false;
    if (raw === '1' || raw === 'true') return true;
  } catch {
    // ignore storage errors
  }
  return true;
}

/**
 * Mémorise localement l'état affiché / masqué du menu latéral.
 */
export function saveSidebarVisible(visible: boolean): void {
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.setItem(SIDEBAR_VISIBLE_STORAGE_KEY, visible ? '1' : '0');
  } catch {
    // ignore preference persistence errors
  }
}
