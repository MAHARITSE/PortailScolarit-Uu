import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { resolveAssetUrl } from './services/assetUrl';
import {
  BarChart3,
  CalendarRange,
  Database,
  FileSpreadsheet,
  Home,
  LayoutTemplate,
  Loader2,
  Mail,
  Menu,
  PanelLeftClose,
  PanelLeftOpen,
  Phone,
  Plus,
  RefreshCw,
  Table2,
  X,
} from 'lucide-react';
import { AccueilView, QuickFilterMode } from './components/AccueilView';
import { AdministrationView } from './components/AdministrationView';
import { DashboardView } from './components/DashboardView';
import { ImportationView } from './components/ImportationView';
import { NewAcademicYearModal } from './components/NewAcademicYearModal';
import { SauvegardeView } from './components/SauvegardeView';
import { ServerUnavailablePage } from './components/ServerUnavailablePage';
import { TablesSaisieView } from './components/TablesSaisieView';
import { ToastContainer, ToastItem } from './components/Toast';
import {
  SERVER_HEARTBEAT_TIMEOUT_MS,
  SERVER_MONITOR_INTERVAL_MS,
  WampMySqlServerInfo,
  auditDatabase,
  checkWampServerConnection,
  clearLegacyBrowserDbCache,
  createBlankDatabase,
  detectSingleStudentPhotoChange,
  fetchWampBootstrap,
  getLatestAnneeLabel,
  hydrateWampSettings,
  isWampMySqlMode,
  loadActiveAnnee,
  loadDatabase,
  probeWampServerAvailability,
  saveActiveAnnee,
  saveDatabase,
  saveWampStudentPhoto,
  sortAnneesDesc,
  syncWampDatabase,
} from './services/database';
import {
  loadSidebarVisible,
  saveSidebarVisible,
} from './services/sidebarPreference';
import { NavigationView, ScolariteDatabase } from './types/scolarite';

const NAV_ITEMS: {
  key: NavigationView;
  label: string;
  icon: typeof Home;
}[] = [
  { key: 'accueil', label: 'Inscriptions & Certificats', icon: Home },
  { key: 'dashboard', label: 'Tableau de Bord & Audit', icon: BarChart3 },
  { key: 'administration', label: 'Administration · Modèles', icon: LayoutTemplate },
  { key: 'importation', label: 'Importation Excel', icon: FileSpreadsheet },
  { key: 'tables', label: 'Tables de Saisie', icon: Table2 },
  { key: 'sauvegarde', label: 'Sauvegarde & Purge', icon: Database },
];

export default function App() {
  const wampMode = isWampMySqlMode();
  const [isMobile, setIsMobile] = useState(() =>
    typeof window !== 'undefined' ? window.innerWidth < 768 : false
  );

  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return;
    const mq = window.matchMedia('(max-width: 767px)');
    const update = () => setIsMobile(mq.matches);
    update();
    mq.addEventListener('change', update);
    return () => mq.removeEventListener('change', update);
  }, []);
  const [db, setDb] = useState<ScolariteDatabase>(() => loadDatabase());
  const [wampStatus, setWampStatus] = useState<'loading' | 'connected' | 'unavailable'>(
    () => (wampMode ? 'loading' : 'connected')
  );
  const [wampServer, setWampServer] = useState<WampMySqlServerInfo | null>(null);
  const [wampSyncing, setWampSyncing] = useState<boolean>(false);
  const [wampRefreshing, setWampRefreshing] = useState<boolean>(false);
  const [wampCheckingNow, setWampCheckingNow] = useState<boolean>(false);
  const lastCommittedDbRef = useRef<ScolariteDatabase>(db);
  const lastKnownRevisionRef = useRef<string | null>(null);
  const pendingWritesRef = useRef<number>(0);
  const remoteCheckInFlightRef = useRef<boolean>(false);
  const reconnectInFlightRef = useRef<boolean>(false);
  const wampSyncQueueRef = useRef<Promise<void>>(Promise.resolve());

  // L'application travaille sur une seule année universitaire à la fois.
  // Par défaut : la plus récente du référentiel.
  const [anneeActive, setAnneeActive] = useState<string>(() =>
    loadActiveAnnee(db.annees)
  );
  const [activeView, setActiveView] = useState<NavigationView>('accueil');

  useEffect(() => {
    if (isMobile && activeView !== 'accueil') {
      setActiveView('accueil');
    }
  }, [isMobile, activeView]);
  const [mobileMenuOpen, setMobileMenuOpen] = useState<boolean>(false);
  const [sidebarVisible, setSidebarVisible] = useState<boolean>(() =>
    loadSidebarVisible()
  );
  const [pendingQuickFilter, setPendingQuickFilter] =
    useState<QuickFilterMode>('all');
  const [newYearModalOpen, setNewYearModalOpen] = useState<boolean>(false);
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const toastCounter = useRef(1);

  const pushToast = useCallback(
    (type: 'success' | 'error', message: string) => {
      const id = toastCounter.current++;
      setToasts((prev) => [...prev.slice(-3), { id, type, message }]);
      setTimeout(() => {
        setToasts((prev) => prev.filter((t) => t.id !== id));
      }, 4500);
    },
    []
  );

  const dismissToast = useCallback((id: number) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  // En mode serveur uniquement : enregistre le garde-fou de navigation (sw.js)
  // lorsque le contexte navigateur l'autorise (HTTPS ou localhost).
  useEffect(() => {
    if (!wampMode || typeof window === 'undefined') return;
    if (!window.isSecureContext || !('serviceWorker' in navigator)) return;
    navigator.serviceWorker.register('./sw.js', { scope: './' }).catch(() => {
      // Silencieux si le navigateur refuse l'enregistrement
    });
  }, [wampMode]);

  const lockAccessForServerOutage = useCallback(() => {
    if (!wampMode) return;
    const empty = createBlankDatabase();
    lastCommittedDbRef.current = empty;
    lastKnownRevisionRef.current = null;
    setDb(empty);
    setWampServer(null);
    setWampSyncing(false);
    setWampRefreshing(false);
    setMobileMenuOpen(false);
    setNewYearModalOpen(false);
    setWampStatus('unavailable');
  }, [wampMode]);

  const connectToWampMySql = useCallback(
    async (options?: { background?: boolean; manual?: boolean }) => {
      if (!wampMode) return;
      if (reconnectInFlightRef.current) return;
      reconnectInFlightRef.current = true;

      if (!options?.background) {
        setWampStatus('loading');
      }
      if (options?.manual) {
        setWampCheckingNow(true);
      }

      clearLegacyBrowserDbCache();
      try {
        const payload = await fetchWampBootstrap();
        hydrateWampSettings(payload.settings);
        lastCommittedDbRef.current = payload.database;
        lastKnownRevisionRef.current = payload.revision ?? null;
        setDb(payload.database);
        setWampServer(payload.server);
        const preferredYear =
          payload.settings.activeAnnee &&
          payload.database.annees.some(
            (a) => a.annee === payload.settings.activeAnnee
          )
            ? payload.settings.activeAnnee
            : getLatestAnneeLabel(payload.database.annees);
        setAnneeActive(preferredYear);
        setWampStatus('connected');
      } catch {
        lockAccessForServerOutage();
      } finally {
        reconnectInFlightRef.current = false;
        if (options?.manual) {
          setWampCheckingNow(false);
        }
      }
    },
    [lockAccessForServerOutage, wampMode]
  );

  useEffect(() => {
    if (wampMode) {
      void connectToWampMySql();
    }
  }, [wampMode, connectToWampMySql]);

  const syncFromWampIfChanged = useCallback(
    async (options?: { force?: boolean; manual?: boolean }) => {
      if (!wampMode || wampStatus !== 'connected') return;
      if (remoteCheckInFlightRef.current || pendingWritesRef.current > 0) return;

      remoteCheckInFlightRef.current = true;
      if (options?.manual) setWampRefreshing(true);

      try {
        const probe = await probeWampServerAvailability({
          retries: options?.manual ? 0 : 1,
          retryDelayMs: 600,
          timeoutMs: SERVER_HEARTBEAT_TIMEOUT_MS,
        });
        if (!probe.ok) {
          lockAccessForServerOutage();
          return;
        }

        if (
          !options?.force &&
          probe.revision &&
          lastKnownRevisionRef.current &&
          probe.revision === lastKnownRevisionRef.current
        ) {
          return;
        }

        const payload = await fetchWampBootstrap();
        // Si l'utilisateur vient de déclencher une écriture locale pendant la lecture,
        // on n'écrase pas son état en cours.
        if (pendingWritesRef.current > 0) return;

        const prevRevision = lastKnownRevisionRef.current;
        hydrateWampSettings(payload.settings);
        lastCommittedDbRef.current = payload.database;
        lastKnownRevisionRef.current = payload.revision ?? prevRevision;
        setDb(payload.database);
        setWampServer(payload.server);
      } catch {
        const recheck = await checkWampServerConnection(SERVER_HEARTBEAT_TIMEOUT_MS);
        if (!recheck.ok) {
          lockAccessForServerOutage();
        }
      } finally {
        remoteCheckInFlightRef.current = false;
        if (options?.manual) setWampRefreshing(false);
      }
    },
    [lockAccessForServerOutage, wampMode, wampStatus]
  );

  // Surveillance continue de la connexion serveur tant que l'application est ouverte :
  // bloque immédiatement l'accès si la connexion tombe ou si le serveur ne répond plus.
  useEffect(() => {
    if (!wampMode || wampStatus !== 'connected') return;

    const handleOffline = () => {
      lockAccessForServerOutage();
    };
    const triggerCheck = () => {
      void syncFromWampIfChanged();
    };
    const triggerVisibleCheck = () => {
      if (document.visibilityState === 'visible') {
        void syncFromWampIfChanged();
      }
    };

    const intervalId = window.setInterval(triggerCheck, SERVER_MONITOR_INTERVAL_MS);
    window.addEventListener('offline', handleOffline);
    window.addEventListener('focus', triggerCheck);
    window.addEventListener('online', triggerCheck);
    document.addEventListener('visibilitychange', triggerVisibleCheck);

    return () => {
      window.clearInterval(intervalId);
      window.removeEventListener('offline', handleOffline);
      window.removeEventListener('focus', triggerCheck);
      window.removeEventListener('online', triggerCheck);
      document.removeEventListener('visibilitychange', triggerVisibleCheck);
    };
  }, [lockAccessForServerOutage, syncFromWampIfChanged, wampMode, wampStatus]);

  // Surveillance automatique de reconnexion tant que l'accès est bloqué :
  // rétablit automatiquement l'application dès que le serveur répond de nouveau.
  useEffect(() => {
    if (!wampMode || wampStatus !== 'unavailable') return;

    const tryReconnect = () => {
      if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
      void connectToWampMySql({ background: true });
    };
    const tryReconnectVisible = () => {
      if (document.visibilityState === 'visible') {
        tryReconnect();
      }
    };

    const intervalId = window.setInterval(tryReconnect, SERVER_MONITOR_INTERVAL_MS);
    window.addEventListener('online', tryReconnect);
    window.addEventListener('focus', tryReconnect);
    document.addEventListener('visibilitychange', tryReconnectVisible);

    return () => {
      window.clearInterval(intervalId);
      window.removeEventListener('online', tryReconnect);
      window.removeEventListener('focus', tryReconnect);
      document.removeEventListener('visibilitychange', tryReconnectVisible);
    };
  }, [connectToWampMySql, wampMode, wampStatus]);

  // En mode navigateur local, synchronise silencieusement plusieurs onglets
  useEffect(() => {
    if (wampMode) return;
    const onStorage = (e: StorageEvent) => {
      if (e.key && e.key !== 'portail_scolarite_uu_db_v1') return;
      const latest = loadDatabase();
      lastCommittedDbRef.current = latest;
      setDb(latest);
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, [wampMode]);

  const handleUpdateDb = useCallback(
    (nextDb: ScolariteDatabase, _toastMessage?: string) => {
      void _toastMessage;
      if (wampMode) {
        setDb(nextDb);
        pendingWritesRef.current += 1;
        setWampSyncing(true);

        wampSyncQueueRef.current = wampSyncQueueRef.current.then(async () => {
          try {
            const singlePhotoChange = detectSingleStudentPhotoChange(
              lastCommittedDbRef.current,
              nextDb
            );
            const res = singlePhotoChange
              ? await saveWampStudentPhoto(
                  singlePhotoChange.studentId,
                  singlePhotoChange.photo
                )
              : await syncWampDatabase(nextDb);

            if (!res.ok) {
              setDb(lastCommittedDbRef.current);
              const health = await checkWampServerConnection(
                SERVER_HEARTBEAT_TIMEOUT_MS
              );
              if (!health.ok) {
                lockAccessForServerOutage();
                return;
              }
              pushToast(
                'error',
                "Impossible d’enregistrer la modification. Veuillez réessayer."
              );
              return;
            }
            lastCommittedDbRef.current = nextDb;
            if (res.revision) {
              lastKnownRevisionRef.current = res.revision;
            }
            if (res.server) {
              setWampServer(res.server);
            }
          } finally {
            pendingWritesRef.current = Math.max(0, pendingWritesRef.current - 1);
            if (pendingWritesRef.current === 0) {
              setWampSyncing(false);
            }
          }
        });
        return;
      }

      const saveRes = saveDatabase(nextDb);
      setDb(nextDb);
      lastCommittedDbRef.current = nextDb;
      if (!saveRes.ok) {
        pushToast(
          'error',
          saveRes.error ||
            "Impossible de sauvegarder dans le stockage local (quota dépassé). Exportez une sauvegarde SQL."
        );
      }
    },
    [lockAccessForServerOutage, pushToast, wampMode]
  );

  const handleJumpToStudents = useCallback((filter: QuickFilterMode) => {
    setPendingQuickFilter(filter);
    setActiveView('accueil');
    setMobileMenuOpen(false);
  }, []);

  const anneeOptions = useMemo(() => sortAnneesDesc(db.annees), [db.annees]);

  // Si l'année de travail a disparu du référentiel, on retombe sur la plus récente
  useEffect(() => {
    if (db.annees.length === 0) {
      if (anneeActive !== '') {
        setAnneeActive('');
        saveActiveAnnee('');
      }
      return;
    }
    if (!db.annees.some((a) => a.annee === anneeActive)) {
      const next = getLatestAnneeLabel(db.annees);
      setAnneeActive(next);
      saveActiveAnnee(next);
    }
  }, [db.annees, anneeActive]);

  const handleAnneeChange = useCallback((annee: string) => {
    setAnneeActive(annee);
    saveActiveAnnee(annee);
  }, []);

  const handleToggleSidebar = useCallback(() => {
    setSidebarVisible((prev) => {
      const next = !prev;
      saveSidebarVisible(next);
      return next;
    });
  }, []);

  const anomalyCount = useMemo(() => auditDatabase(db).totalAnomalies, [db]);

  const currentNav =
    NAV_ITEMS.find((item) => item.key === activeView) ?? NAV_ITEMS[0];

  useEffect(() => {
    if (!mobileMenuOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMobileMenuOpen(false);
    };
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [mobileMenuOpen]);

  const isDrawerOnlyView =
    activeView === 'administration' ||
    activeView === 'sauvegarde';

  // En mode serveur distant, bloque tout accès tant que la connexion au serveur n'est pas active
  if (wampMode && wampStatus !== 'connected') {
    return (
      <ServerUnavailablePage
        mode={wampStatus}
        checking={wampCheckingNow}
        onRetry={() => void connectToWampMySql({ background: true, manual: true })}
      />
    );
  }

  return (
    <div className="min-h-screen w-full max-w-full overflow-x-clip bg-slate-50 text-slate-900 flex print:block print:min-h-0 print:overflow-visible print:bg-white">
      {/* Mobile Drawer Backdrop */}
      {mobileMenuOpen && (
        <div
          className="no-print fixed inset-0 z-40 bg-slate-900/50 backdrop-blur-[1px] lg:hidden"
          onClick={() => setMobileMenuOpen(false)}
        />
      )}

      {/* Sidebar (256px desktop rétractable / drawer mobile) */}
      <aside
        id="main-sidebar"
        className={`no-print fixed lg:sticky top-0 left-0 z-50 lg:z-40 h-[100dvh] lg:h-screen w-72 max-w-[85vw] shrink-0 bg-white border-r border-slate-200 transition-[transform,width,visibility] duration-200 ease-in-out shadow-xl lg:shadow-none lg:overflow-hidden ${
          mobileMenuOpen ? 'translate-x-0' : '-translate-x-full'
        } lg:translate-x-0 ${
          sidebarVisible
            ? 'lg:w-64 lg:border-r lg:visible'
            : 'lg:w-0 lg:border-r-0 lg:invisible lg:pointer-events-none'
        }`}
      >
        <div className="w-full lg:w-64 h-full flex flex-col">
          {/* Brand Block */}
          <div className="px-4 sm:px-5 py-4 border-b border-slate-200 flex items-center justify-between gap-3">
            <div className="flex items-center gap-3 min-w-0">
              <img
                src={resolveAssetUrl('/assets/logo-uu.jpg')}
                alt="Logo Université de Toliara"
                referrerPolicy="no-referrer"
                className="w-10 h-10 object-contain shrink-0 rounded border border-slate-200 bg-white p-0.5"
              />
              <div className="min-w-0">
                <div className="text-sm font-bold text-slate-900 truncate font-display">
                  Portail Scolarité Uu
                </div>
                <div className="text-[11px] text-slate-500 truncate">
                  Université de Toliara
                </div>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setMobileMenuOpen(false)}
              className="lg:hidden p-2 -mr-1 text-slate-500 hover:text-slate-700 hover:bg-slate-100 rounded-md"
              aria-label="Fermer le menu"
            >
              <X className="w-5 h-5" />
            </button>
          </div>

          {/* Navigation Links */}
          <nav className="flex-1 px-3 py-4 space-y-1 overflow-y-auto">
            {(isMobile ? NAV_ITEMS.filter((item) => item.key === 'accueil') : NAV_ITEMS).map((item) => {
              const Icon = item.icon;
              const isActive = activeView === item.key;
              return (
                <button
                  key={item.key}
                  type="button"
                  onClick={() => {
                    setActiveView(item.key);
                    setMobileMenuOpen(false);
                  }}
                  className={`w-full flex items-center justify-between gap-2 px-3 py-2.5 text-sm font-medium rounded-md transition-colors whitespace-nowrap ${
                    isActive
                      ? 'bg-blue-50 text-blue-700'
                      : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
                  }`}
                >
                  <span className="flex items-center gap-3 min-w-0">
                    <Icon
                      className={`w-4 h-4 shrink-0 ${
                        isActive ? 'text-blue-600' : 'text-slate-400'
                      }`}
                    />
                    <span className="truncate">{item.label}</span>
                  </span>
                  {item.key === 'dashboard' && anomalyCount > 0 && (
                    <span className="px-1.5 py-0.5 text-[10px] font-mono font-semibold rounded-full bg-amber-100 text-amber-800 shrink-0">
                      {anomalyCount}
                    </span>
                  )}
                </button>
              );
            })}
          </nav>

          {/* Institutional Footer */}
          <div className="px-4 py-3.5 pb-safe border-t border-slate-200 flex items-center gap-2.5 text-xs text-slate-500">
            <img
              src={resolveAssetUrl('/assets/phoenix-logo.png')}
              alt="Phoenix"
              referrerPolicy="no-referrer"
              className="w-6 h-6 object-contain shrink-0"
            />
            <div className="min-w-0">
              <p className="font-medium text-slate-700 truncate">
                Scolarité Centrale
              </p>
              <p className="text-[11px] text-slate-400 truncate">
                DSIN · Université de Toliara
              </p>
            </div>
          </div>
        </div>
      </aside>

      {/* Main Content Area */}
      <div className="flex-1 min-w-0 max-w-full flex flex-col print:block print:max-w-none">
        {/* Top Bar */}
        <header className="no-print sticky top-0 z-30 bg-white/95 backdrop-blur border-b border-slate-200 px-3 sm:px-6 py-2.5 sm:py-3 flex items-center justify-between gap-2 sm:gap-4">
          <div className="flex items-center gap-2 sm:gap-3 min-w-0 flex-1">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              className="lg:hidden p-2 -ml-1 text-slate-600 hover:bg-slate-100 rounded-md shrink-0"
              aria-label="Ouvrir le menu"
            >
              <Menu className="w-5 h-5" />
            </button>
            <button
              type="button"
              onClick={handleToggleSidebar}
              className={`hidden lg:inline-flex items-center gap-1.5 px-2 py-1.5 -ml-1 text-xs font-medium rounded-md border transition-colors shrink-0 ${
                sidebarVisible
                  ? 'text-slate-600 bg-white border-slate-200 hover:text-slate-900 hover:bg-slate-100'
                  : 'text-blue-700 bg-blue-50 border-blue-200 hover:bg-blue-100'
              }`}
              title={
                sidebarVisible
                  ? 'Masquer le menu latéral'
                  : 'Afficher le menu latéral'
              }
              aria-label={
                sidebarVisible
                  ? 'Masquer le menu latéral'
                  : 'Afficher le menu latéral'
              }
              aria-expanded={sidebarVisible}
              aria-controls="main-sidebar"
            >
              {sidebarVisible ? (
                <>
                  <PanelLeftClose className="w-4 h-4 shrink-0" />
                  <span className="hidden xl:inline">Masquer le menu</span>
                </>
              ) : (
                <>
                  <PanelLeftOpen className="w-4 h-4 shrink-0" />
                  <span>Afficher le menu</span>
                </>
              )}
            </button>
            <div className="flex items-center gap-2 text-sm min-w-0">
              <span className="text-slate-400 hidden sm:inline whitespace-nowrap">
                Portail Scolarité Uu
              </span>
              <span className="text-slate-300 hidden sm:inline">/</span>
              <h1 className="font-semibold text-slate-900 truncate font-display text-[13px] sm:text-sm">
                {currentNav.label}
              </h1>
            </div>
          </div>

          <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
            {wampMode && wampServer && (
              <button
                type="button"
                onClick={() => void syncFromWampIfChanged({ force: true, manual: true })}
                disabled={wampSyncing || wampRefreshing}
                title="Actualiser les données"
                className="inline-flex items-center gap-1.5 px-2 sm:px-2.5 py-1.5 text-[11px] font-medium rounded-md border bg-slate-50 border-slate-200 text-slate-700 hover:bg-slate-100 disabled:opacity-75 transition-colors whitespace-nowrap"
              >
                {wampSyncing || wampRefreshing ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin text-slate-600 shrink-0" />
                ) : (
                  <RefreshCw className="w-3.5 h-3.5 text-slate-600 shrink-0" />
                )}
                <span className="hidden md:inline">
                  {wampSyncing
                    ? 'Enregistrement...'
                    : wampRefreshing
                      ? 'Actualisation...'
                      : 'Actualiser'}
                </span>
              </button>
            )}
            <div className="flex items-center gap-1 sm:gap-1.5 px-2 sm:px-2.5 py-1.5 bg-slate-50 border border-slate-200 rounded-md">
              <CalendarRange className="w-3.5 h-3.5 text-blue-600 shrink-0" />
              <label
                htmlFor="annee-active"
                className="text-[11px] font-medium text-slate-500 hidden sm:inline whitespace-nowrap"
              >
                Année
              </label>
              <select
                id="annee-active"
                value={anneeActive}
                onChange={(e) => handleAnneeChange(e.target.value)}
                title="Année universitaire de travail"
                className="bg-transparent text-xs font-semibold text-slate-800 focus:outline-none cursor-pointer max-w-[92px] sm:max-w-none"
              >
                {anneeOptions.length === 0 ? (
                  <option value="">Aucune année</option>
                ) : (
                  anneeOptions.map((a) => (
                    <option key={a.id} value={a.annee}>
                      {a.annee}
                    </option>
                  ))
                )}
              </select>
              <button
                type="button"
                onClick={() => setNewYearModalOpen(true)}
                title="Créer une nouvelle année universitaire"
                aria-label="Créer une nouvelle année universitaire"
                className="ml-0.5 p-1 sm:px-1.5 sm:py-0.5 text-[11px] font-semibold text-blue-700 bg-blue-100/80 hover:bg-blue-200/80 rounded inline-flex items-center gap-1 transition-colors"
              >
                <Plus className="w-3 h-3" />
                <span className="hidden md:inline">Nouvelle</span>
              </button>
            </div>
            {activeView !== 'dashboard' && anomalyCount > 0 && (
              <button
                type="button"
                onClick={() => setActiveView('dashboard')}
                className="hidden sm:inline-flex px-2.5 py-1.5 text-xs font-medium text-amber-800 bg-amber-50 border border-amber-200 rounded-md hover:bg-amber-100 items-center gap-1.5 whitespace-nowrap"
              >
                <span>{anomalyCount} anomalies qualité</span>
              </button>
            )}
          </div>
        </header>

        {/* Viewport */}
        <main className="flex-1 p-3 sm:p-6 pb-20 lg:pb-6 w-full max-w-full min-w-0 print:block print:p-0 print:max-w-none">
          {activeView === 'accueil' && (
            <AccueilView
              db={db}
              anneeActive={anneeActive}
              onUpdateDb={handleUpdateDb}
              onOpenTemplates={() => setActiveView('administration')}
              initialQuickFilter={pendingQuickFilter}
              onClearInitialFilter={() => setPendingQuickFilter('all')}
            />
          )}
          {activeView === 'dashboard' && (
            <DashboardView
              db={db}
              anneeActive={anneeActive}
              onUpdateDb={handleUpdateDb}
              onJumpToStudents={handleJumpToStudents}
            />
          )}
          {activeView === 'administration' && (
            <AdministrationView db={db} anneeActive={anneeActive} />
          )}
          {activeView === 'importation' && (
            <ImportationView
              db={db}
              anneeActive={anneeActive}
              onUpdateDb={handleUpdateDb}
            />
          )}
          {activeView === 'tables' && (
            <TablesSaisieView
              db={db}
              onUpdateDb={handleUpdateDb}
              onOpenCreateYear={() => setNewYearModalOpen(true)}
            />
          )}
          {activeView === 'sauvegarde' && (
            <SauvegardeView
              db={db}
              anneeActive={anneeActive}
              serverConnected={Boolean(wampServer)}
              onUpdateDb={handleUpdateDb}
            />
          )}
        </main>

        {/* Pied de page : signature du concepteur */}
        <footer className="no-print mt-6 border-t border-slate-200 px-4 sm:px-6 py-4 pb-20 lg:pb-4">
          <div className="flex flex-col gap-1.5 text-[11px] text-slate-500 sm:flex-row sm:items-center sm:justify-between sm:gap-4">
            <p className="font-medium text-slate-600">
              Portail Scolarité — Université de Toliara
            </p>
            <address className="not-italic flex flex-wrap items-center gap-x-3 gap-y-1">
              <span className="font-medium text-slate-600">
                MAHARITSE Hyacinthe Bertrand
              </span>
              <a
                href="tel:+261383409261"
                className="inline-flex items-center gap-1 hover:text-blue-700 hover:underline"
              >
                <Phone className="w-3 h-3 shrink-0" aria-hidden="true" />
                038 34 092 61
              </a>
              <a
                href="mailto:maharitse@gmail.com"
                className="inline-flex items-center gap-1 hover:text-blue-700 hover:underline"
              >
                <Mail className="w-3 h-3 shrink-0" aria-hidden="true" />
                maharitse@gmail.com
              </a>
            </address>
          </div>
        </footer>
      </div>

      {/* Mobile Bottom Navigation Bar */}
      <nav
        aria-label="Navigation rapide mobile"
        className="no-print lg:hidden fixed bottom-0 inset-x-0 z-30 bg-white/95 backdrop-blur border-t border-slate-200 pb-safe"
      >
        <div className="grid grid-cols-5 h-14">
          {(
            [
              { key: 'accueil' as NavigationView, label: 'Accueil', icon: Home },
              {
                key: 'dashboard' as NavigationView,
                label: 'Stats',
                icon: BarChart3,
              },
              {
                key: 'importation' as NavigationView,
                label: 'Import',
                icon: FileSpreadsheet,
              },
              { key: 'tables' as NavigationView, label: 'Tables', icon: Table2 },
            ] as const
          ).map((item) => {
            const Icon = item.icon;
            const active = activeView === item.key;
            return (
              <button
                key={item.key}
                type="button"
                onClick={() => {
                  setActiveView(item.key);
                  setMobileMenuOpen(false);
                }}
                className={`flex flex-col items-center justify-center gap-0.5 text-[10px] font-medium transition-colors min-w-0 px-1 ${
                  active ? 'text-blue-600' : 'text-slate-500 hover:text-slate-900'
                }`}
              >
                <Icon className="w-4 h-4 shrink-0" />
                <span className="truncate max-w-full">{item.label}</span>
              </button>
            );
          })}
          <button
            type="button"
            onClick={() => setMobileMenuOpen(true)}
            className={`relative flex flex-col items-center justify-center gap-0.5 text-[10px] font-medium transition-colors min-w-0 px-1 ${
              isDrawerOnlyView || mobileMenuOpen
                ? 'text-blue-600'
                : 'text-slate-500 hover:text-slate-900'
            }`}
          >
            <Menu className="w-4 h-4 shrink-0" />
            <span className="truncate max-w-full">Plus</span>
            {anomalyCount > 0 && (
              <span
                aria-hidden="true"
                className="absolute top-2 right-[calc(50%-12px)] w-2 h-2 rounded-full bg-amber-500 ring-2 ring-white"
              />
            )}
          </button>
        </div>
      </nav>

      {newYearModalOpen && (
        <NewAcademicYearModal
          db={db}
          onClose={() => setNewYearModalOpen(false)}
          onConfirm={(nextDb, targetAnneeLabel, created) => {
            if (created) {
              handleUpdateDb(nextDb);
            }
            handleAnneeChange(targetAnneeLabel);
            setNewYearModalOpen(false);
          }}
        />
      )}

      {/* Toast Feedback */}
      <ToastContainer toasts={toasts} onDismiss={dismissToast} />
    </div>
  );
}
