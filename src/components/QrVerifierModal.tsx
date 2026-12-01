import { useEffect, useRef, useState } from 'react';
import jsQR from 'jsqr';
import {
  Camera,
  CheckCircle2,
  Image as ImageIcon,
  QrCode,
  ShieldAlert,
  VideoOff,
  X,
} from 'lucide-react';
import type { EnrichedInscription, ScolariteDatabase } from '../types/scolarite';
import { formatDateFR, verifyCertificateQuery } from '../services/database';

interface QrVerifierModalProps {
  open: boolean;
  db: ScolariteDatabase;
  onClose: () => void;
}

function decodeQrFromCanvas(canvas: HTMLCanvasElement): string | null {
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return null;
  const { width, height } = canvas;
  if (width === 0 || height === 0) return null;
  const imageData = ctx.getImageData(0, 0, width, height);
  const result = jsQR(imageData.data, width, height, {
    inversionAttempts: 'attemptBoth',
  });
  return result?.data?.trim() || null;
}

export function QrVerifierModal({ open, db, onClose }: QrVerifierModalProps) {
  const [verifyInput, setVerifyInput] = useState<string>('');
  const [cameraActive, setCameraActive] = useState<boolean>(false);
  const [scanError, setScanError] = useState<string | null>(null);
  const [scanStatus, setScanStatus] = useState<string | null>(null);

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const rafRef = useRef<number | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const cameraCaptureInputRef = useRef<HTMLInputElement | null>(null);

  const stopCamera = () => {
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    if (streamRef.current) {
      for (const track of streamRef.current.getTracks()) {
        track.stop();
      }
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    setCameraActive(false);
  };

  useEffect(() => {
    if (!open) {
      stopCamera();
      setScanError(null);
      setScanStatus(null);
    }
    return () => {
      stopCamera();
    };
  }, [open]);

  const startCamera = async () => {
    setScanError(null);
    setScanStatus(null);
    if (!navigator.mediaDevices?.getUserMedia) {
      // Sur téléphone en HTTP local, getUserMedia est souvent bloqué :
      // on ouvre directement l'appareil photo natif via capture="environment".
      cameraCaptureInputRef.current?.click();
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: { ideal: 'environment' } },
        audio: false,
      });
      streamRef.current = stream;
      setCameraActive(true);

      // Attendre que le <video> soit monté
      requestAnimationFrame(() => {
        const video = videoRef.current;
        if (!video) return;
        video.srcObject = stream;
        void video.play();

        const canvas = document.createElement('canvas');
        const tick = () => {
          if (!streamRef.current || !videoRef.current) return;
          const v = videoRef.current;
          if (v.readyState >= HTMLMediaElement.HAVE_ENOUGH_DATA && v.videoWidth > 0) {
            canvas.width = v.videoWidth;
            canvas.height = v.videoHeight;
            const ctx = canvas.getContext('2d', { willReadFrequently: true });
            if (ctx) {
              ctx.drawImage(v, 0, 0, canvas.width, canvas.height);
              const decoded = decodeQrFromCanvas(canvas);
              if (decoded) {
                setVerifyInput(decoded);
                setScanStatus('QR Code détecté via l’appareil photo.');
                stopCamera();
                return;
              }
            }
          }
          rafRef.current = requestAnimationFrame(tick);
        };
        rafRef.current = requestAnimationFrame(tick);
      });
    } catch {
      stopCamera();
      // Repli automatique vers l'appareil photo natif (mobile)
      cameraCaptureInputRef.current?.click();
    }
  };

  const handleImageFileChange = async (
    e: React.ChangeEvent<HTMLInputElement>
  ) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    setScanError(null);
    setScanStatus(null);
    stopCamera();

    const objectUrl = URL.createObjectURL(file);
    try {
      const img = await new Promise<HTMLImageElement>((resolve, reject) => {
        const el = new Image();
        el.onload = () => resolve(el);
        el.onerror = () => reject(new Error('Image invalide'));
        el.src = objectUrl;
      });

      const canvas = document.createElement('canvas');
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      if (!ctx) {
        setScanError("Impossible d'analyser l'image.");
        return;
      }

      // Essaye d'abord à taille réelle (bornée à 1800px), puis à taille réduite si besoin
      const maxDim = 1800;
      const scale = Math.min(1, maxDim / Math.max(img.width, img.height));
      canvas.width = Math.max(1, Math.round(img.width * scale));
      canvas.height = Math.max(1, Math.round(img.height * scale));
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);

      let decoded = decodeQrFromCanvas(canvas);

      if (!decoded && Math.max(canvas.width, canvas.height) > 900) {
        const smallScale = 800 / Math.max(img.width, img.height);
        canvas.width = Math.max(1, Math.round(img.width * smallScale));
        canvas.height = Math.max(1, Math.round(img.height * smallScale));
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        decoded = decodeQrFromCanvas(canvas);
      }

      if (decoded) {
        setVerifyInput(decoded);
        setScanStatus(`QR Code détecté dans « ${file.name} ».`);
      } else {
        setScanError(
          `Aucun QR Code détecté dans « ${file.name} ». Essayez une photo plus nette et bien cadrée sur le QR Code.`
        );
      }
    } catch {
      setScanError("Impossible de lire le fichier image sélectionné.");
    } finally {
      URL.revokeObjectURL(objectUrl);
    }
  };

  if (!open) return null;

  const verifyResults: EnrichedInscription[] | null = verifyInput.trim()
    ? verifyCertificateQuery(db, verifyInput)
    : null;

  return (
    <div
      className="no-print fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4"
      onClick={onClose}
    >
      <div
        className="bg-white rounded-lg shadow-xl max-w-lg w-full border border-slate-200 overflow-hidden max-h-[90vh] flex flex-col"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between shrink-0">
          <div className="flex items-center gap-2">
            <QrCode className="w-4 h-4 text-blue-600" />
            <h3 className="text-sm font-semibold text-slate-900">
              Vérifier l&apos;authenticité (Carte / Certificat)
            </h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1 rounded hover:bg-slate-100 text-slate-500"
            aria-label="Fermer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-4 text-xs overflow-y-auto">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <button
              type="button"
              onClick={() => {
                if (cameraActive) stopCamera();
                else void startCamera();
              }}
              className={`px-3 py-2.5 rounded-md border text-xs font-medium inline-flex items-center justify-center gap-2 transition-colors ${
                cameraActive
                  ? 'bg-red-50 border-red-300 text-red-700 hover:bg-red-100'
                  : 'bg-blue-50 border-blue-300 text-blue-800 hover:bg-blue-100'
              }`}
            >
              {cameraActive ? (
                <>
                  <VideoOff className="w-4 h-4" />
                  Arrêter la caméra
                </>
              ) : (
                <>
                  <Camera className="w-4 h-4" />
                  Ouvrir l&apos;appareil photo
                </>
              )}
            </button>

            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="px-3 py-2.5 rounded-md border border-slate-300 bg-white text-slate-700 hover:bg-slate-50 text-xs font-medium inline-flex items-center justify-center gap-2 transition-colors"
            >
              <ImageIcon className="w-4 h-4 text-slate-600" />
              Parcourir une image
            </button>
            <input
              ref={fileInputRef}
              type="file"
              accept="image/*"
              onChange={(e) => void handleImageFileChange(e)}
              className="hidden"
            />
            <input
              ref={cameraCaptureInputRef}
              type="file"
              accept="image/*"
              capture="environment"
              onChange={(e) => void handleImageFileChange(e)}
              className="hidden"
            />
          </div>

          {cameraActive && (
            <div className="relative rounded-lg overflow-hidden border border-slate-300 bg-slate-950 aspect-video flex items-center justify-center">
              <video
                ref={videoRef}
                playsInline
                muted
                className="w-full h-full object-cover"
              />
              <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
                <div className="w-40 h-40 border-2 border-emerald-400/90 rounded-lg shadow-[0_0_0_9999px_rgba(15,23,42,0.35)]" />
              </div>
              <span className="pointer-events-none absolute bottom-2 px-2.5 py-1 rounded bg-slate-900/75 text-white text-[11px]">
                Placez le QR Code dans le cadre...
              </span>
            </div>
          )}

          {scanError && (
            <div className="p-3 bg-amber-50 border border-amber-200 rounded-md text-amber-800 text-xs">
              {scanError}
            </div>
          )}

          {scanStatus && (
            <div className="p-2.5 bg-emerald-50 border border-emerald-200 rounded-md text-emerald-800 text-xs flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 shrink-0" />
              <span>{scanStatus}</span>
            </div>
          )}

          <div>
            <label className="block font-medium text-slate-700 mb-1">
              Contenu du QR Code, Référence, N° Inscription, CIN ou Nom
            </label>
            <textarea
              rows={2}
              value={verifyInput}
              onChange={(e) => {
                setVerifyInput(e.target.value);
                setScanStatus(null);
              }}
              placeholder="Ex: 240001 ou 501011012345 ou texte complet du QR Code..."
              className="w-full px-3 py-2 border border-slate-300 rounded-md font-mono text-xs focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500"
            />
          </div>

          {verifyResults === null ? (
            <p className="text-slate-500">
              Scannez avec l&apos;appareil photo, importez une image de la carte
              ou du certificat, ou saisissez une référence pour vérifier son
              authenticité.
            </p>
          ) : verifyResults.length === 0 ? (
            <div className="p-3.5 bg-red-50 border border-red-200 rounded-md text-red-800 flex items-start gap-2.5">
              <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5" />
              <div>
                <p className="font-semibold">
                  Aucune inscription correspondante trouvée
                </p>
                <p className="text-red-700 mt-0.5">
                  Ce document ne correspond à aucun enregistrement valide dans
                  la base.
                </p>
              </div>
            </div>
          ) : (
            <div className="space-y-2.5">
              <div className="p-3 bg-emerald-50 border border-emerald-200 rounded-md text-emerald-800 flex items-center gap-2">
                <CheckCircle2 className="w-4 h-4 shrink-0" />
                <span className="font-semibold">
                  Authenticité confirmée ({verifyResults.length} résultat
                  {verifyResults.length > 1 ? 's' : ''})
                </span>
              </div>
              {verifyResults.slice(0, 3).map((res) => (
                <div
                  key={res.idInscription}
                  className="p-3 bg-slate-50 border border-slate-200 rounded-md flex items-start gap-3"
                >
                  {res.photo && (
                    <img
                      src={res.photo}
                      alt={`Photo de ${res.nom}`}
                      className="w-12 h-14 object-cover rounded border border-slate-300 shrink-0"
                    />
                  )}
                  <div className="space-y-0.5 min-w-0">
                    <div className="font-semibold text-slate-900">
                      {res.nom} {res.prenom}
                    </div>
                    <div className="text-slate-600">
                      Réf : <span className="font-mono">{res.reference}</span> ·
                      N° Inscr :{' '}
                      <span className="font-mono">{res.numInscription}</span>
                    </div>
                    <div className="text-slate-600">
                      Né(e) le {formatDateFR(res.dateNaissance)} à{' '}
                      {res.lieuNaissance}
                    </div>
                    <div className="text-slate-700 font-medium">
                      {res.niveau} {res.mention} ({res.annee})
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
