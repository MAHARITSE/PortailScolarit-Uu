import { Loader2, RefreshCw, ShieldAlert, WifiOff } from 'lucide-react';
import { resolveAssetUrl } from '../services/assetUrl';

interface ServerUnavailablePageProps {
  mode: 'loading' | 'unavailable';
  checking?: boolean;
  onRetry: () => void;
}

/**
 * Page dédiée de blocage affichée lorsque le serveur est en cours d'initialisation
 * ou indisponible. Empêche tout accès à l'application tant que la connexion au
 * service de données n'est pas rétablie, sans exposer aucune information technique.
 */
export function ServerUnavailablePage({
  mode,
  checking = false,
  onRetry,
}: ServerUnavailablePageProps) {
  return (
    <div className="min-h-screen w-full bg-gradient-to-br from-slate-100 via-slate-50 to-blue-50/60 flex items-center justify-center p-4 sm:p-6">
      <div className="bg-white border border-slate-200/90 rounded-2xl shadow-lg shadow-slate-200/60 max-w-md w-full overflow-hidden">
        {/* Bandeau institutionnel */}
        <div className="px-6 py-5 bg-slate-900 text-white flex items-center gap-3.5">
          <img
            src={resolveAssetUrl('/assets/logo-uu.jpg')}
            alt="Logo Université de Toliara"
            referrerPolicy="no-referrer"
            className="w-11 h-11 object-contain rounded-lg border border-white/20 bg-white p-0.5 shrink-0"
          />
          <div className="min-w-0">
            <h1 className="text-base font-bold font-display tracking-tight truncate">
              Portail Scolarité Uu
            </h1>
            <p className="text-xs text-slate-300 truncate">
              Université de Toliara
            </p>
          </div>
        </div>

        <div className="p-6 space-y-5">
          {mode === 'loading' ? (
            <div className="flex items-center gap-3.5 p-4 rounded-xl bg-blue-50/80 border border-blue-200/80 text-xs text-blue-950">
              <Loader2 className="w-5 h-5 animate-spin text-blue-600 shrink-0" />
              <div className="space-y-0.5">
                <p className="font-semibold text-sm text-blue-950">
                  Vérification de la connexion…
                </p>
                <p className="text-blue-800/85">
                  Chargement sécurisé de votre espace de gestion.
                </p>
              </div>
            </div>
          ) : (
            <>
              <div className="flex flex-col items-center text-center space-y-3 pt-1">
                <div className="w-14 h-14 rounded-2xl bg-red-50 border border-red-200/80 text-red-600 flex items-center justify-center">
                  <WifiOff className="w-7 h-7" />
                </div>

                <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-red-50 border border-red-200 text-[11px] font-semibold text-red-700">
                  <ShieldAlert className="w-3.5 h-3.5" />
                  Accès temporairement bloqué
                </div>

                <h2 className="text-lg font-bold text-slate-900 font-display">
                  Service momentanément indisponible
                </h2>

                <p className="text-xs text-slate-600 leading-relaxed max-w-sm">
                  La connexion avec le serveur est interrompue ou le service ne
                  répond pas. Par mesure de sécurité, l&apos;accès à
                  l&apos;application est suspendu jusqu&apos;au rétablissement
                  de la connexion.
                </p>
              </div>

              {/* Témoin discret de surveillance automatique */}
              <div className="flex items-center gap-3 px-4 py-3 rounded-xl bg-slate-50 border border-slate-200/80 text-xs text-slate-600">
                <span className="relative flex h-2.5 w-2.5 shrink-0">
                  <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-amber-400 opacity-75" />
                  <span className="relative inline-flex rounded-full h-2.5 w-2.5 bg-amber-500" />
                </span>
                <p className="leading-snug">
                  Surveillance automatique de la connexion en cours. L&apos;accès
                  sera rétabli dès que le service répondra à nouveau.
                </p>
              </div>

              <button
                type="button"
                onClick={onRetry}
                disabled={checking}
                className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-700 disabled:opacity-70 rounded-lg transition-colors"
              >
                {checking ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <RefreshCw className="w-4 h-4" />
                )}
                {checking ? 'Vérification en cours…' : 'Vérifier la connexion'}
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
