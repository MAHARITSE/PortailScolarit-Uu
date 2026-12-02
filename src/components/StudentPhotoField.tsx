import { ChangeEvent, DragEvent, useEffect, useRef, useState } from 'react';
import {
  Camera,
  CheckCircle2,
  Crop,
  ImagePlus,
  Loader2,
  SwitchCamera,
  Trash2,
  User,
  X,
} from 'lucide-react';
import {
  CameraFacingMode,
  prepareStudentPhotoForCrop,
  shouldUseNativeCameraCapture,
} from '../services/studentPhoto';
import { StudentPhotoCropModal } from './StudentPhotoCropModal';

interface StudentPhotoFieldProps {
  value: string;
  studentName?: string;
  onChange: (nextDataUrl: string) => void;
  disabled?: boolean;
  compact?: boolean;
  required?: boolean;
  invalid?: boolean;
}

interface PendingCropImage {
  dataUrl: string;
  width?: number;
  height?: number;
}

export function StudentPhotoField({
  value,
  studentName,
  onChange,
  disabled = false,
  compact = false,
  required = false,
  invalid = false,
}: StudentPhotoFieldProps) {
  const [busy, setBusy] = useState(false);
  const [dragActive, setDragActive] = useState(false);
  const [error, setError] = useState('');
  const [pendingCrop, setPendingCrop] = useState<PendingCropImage | null>(null);
  const [lastOriginalSource, setLastOriginalSource] =
    useState<PendingCropImage | null>(null);
  const [lastCroppedValue, setLastCroppedValue] = useState<string>('');
  const [useNativeCamera, setUseNativeCamera] = useState<boolean>(() =>
    shouldUseNativeCameraCapture()
  );
  const [webcamOpen, setWebcamOpen] = useState(false);
  const [webcamFacing, setWebcamFacing] =
    useState<CameraFacingMode>('environment');
  const [webcamSwitching, setWebcamSwitching] = useState(false);
  const [webcamStreamVersion, setWebcamStreamVersion] = useState(0);

  const rearCameraInputRef = useRef<HTMLInputElement | null>(null);
  const frontCameraInputRef = useRef<HTMLInputElement | null>(null);
  const webcamVideoRef = useRef<HTMLVideoElement | null>(null);
  const webcamStreamRef = useRef<MediaStream | null>(null);
  const activeCameraDeviceIdRef = useRef<string | undefined>(undefined);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const syncDeviceMode = () => {
      setUseNativeCamera(shouldUseNativeCameraCapture());
    };
    const coarseMedia =
      typeof window.matchMedia === 'function'
        ? window.matchMedia('(pointer: coarse)')
        : null;
    window.addEventListener('resize', syncDeviceMode);
    coarseMedia?.addEventListener?.('change', syncDeviceMode);
    return () => {
      window.removeEventListener('resize', syncDeviceMode);
      coarseMedia?.removeEventListener?.('change', syncDeviceMode);
    };
  }, []);

  const stopStreamTracks = () => {
    if (webcamStreamRef.current) {
      for (const track of webcamStreamRef.current.getTracks()) {
        track.stop();
      }
      webcamStreamRef.current = null;
    }
    if (webcamVideoRef.current) {
      webcamVideoRef.current.srcObject = null;
    }
  };

  const stopWebcam = () => {
    stopStreamTracks();
    activeCameraDeviceIdRef.current = undefined;
    setWebcamSwitching(false);
    setWebcamOpen(false);
  };

  useEffect(() => {
    return () => {
      stopStreamTracks();
    };
  }, []);

  useEffect(() => {
    if (!webcamOpen) return;
    const video = webcamVideoRef.current;
    const stream = webcamStreamRef.current;
    if (!video || !stream) return;
    video.srcObject = stream;
    void video.play().catch(() => {
      // Certains navigateurs nécessitent une interaction supplémentaire pour play()
    });
  }, [webcamOpen, webcamStreamVersion]);

  const triggerNativeCameraInput = (facing: CameraFacingMode) => {
    const input =
      facing === 'user'
        ? frontCameraInputRef.current
        : rearCameraInputRef.current;
    input?.click();
  };

  const acquireCameraStream = async (
    facing: CameraFacingMode,
    switchFromDeviceId?: string
  ): Promise<MediaStream> => {
    const mediaDevices = navigator.mediaDevices;

    if (switchFromDeviceId) {
      // 1. Essayer le mode exact demandé (dos / selfie) si le matériel le déclare
      try {
        const exactStream = await mediaDevices.getUserMedia({
          video: { facingMode: { exact: facing } },
          audio: false,
        });
        const exactDeviceId = exactStream
          .getVideoTracks()[0]
          ?.getSettings?.().deviceId;
        if (!exactDeviceId || exactDeviceId !== switchFromDeviceId) {
          return exactStream;
        }
        for (const track of exactStream.getTracks()) track.stop();
      } catch {
        // Continuer vers la sélection par deviceId si plusieurs webcams existent
      }

      // 2. Sur PC avec plusieurs caméras sans facingMode, basculer vers la caméra suivante
      if (typeof mediaDevices.enumerateDevices === 'function') {
        const devices = await mediaDevices.enumerateDevices();
        const videoInputs = devices.filter(
          (device) => device.kind === 'videoinput' && device.deviceId
        );
        if (videoInputs.length > 1) {
          const currentIndex = videoInputs.findIndex(
            (device) => device.deviceId === switchFromDeviceId
          );
          const nextDevice =
            videoInputs[(currentIndex + 1) % videoInputs.length];
          if (nextDevice && nextDevice.deviceId !== switchFromDeviceId) {
            return mediaDevices.getUserMedia({
              video: { deviceId: { exact: nextDevice.deviceId } },
              audio: false,
            });
          }
        }
      }
    }

    return mediaDevices.getUserMedia({
      video: { facingMode: { ideal: facing } },
      audio: false,
    });
  };

  const handleOpenDesktopWebcam = async (
    facing: CameraFacingMode,
    options?: { switching?: boolean }
  ) => {
    if (disabled || busy) return;
    setError('');

    // Sur téléphone / tablette, ouvrir directement l'application Appareil photo
    // native de l'appareil (jamais la petite fenêtre webcam intégrée).
    if (shouldUseNativeCameraCapture()) {
      triggerNativeCameraInput(facing);
      return;
    }

    if (!navigator.mediaDevices?.getUserMedia) {
      triggerNativeCameraInput(facing);
      return;
    }

    const isSwitching = Boolean(options?.switching);
    const previousDeviceId = isSwitching
      ? activeCameraDeviceIdRef.current
      : undefined;

    if (isSwitching) {
      setWebcamSwitching(true);
    }

    try {
      // Sur certains appareils Windows/Linux, une caméra déjà ouverte bloque
      // l'ouverture de l'autre caméra tant que le flux courant n'est pas arrêté.
      stopStreamTracks();
      const stream = await acquireCameraStream(facing, previousDeviceId);
      webcamStreamRef.current = stream;
      activeCameraDeviceIdRef.current = stream
        .getVideoTracks()[0]
        ?.getSettings?.().deviceId;
      setWebcamFacing(facing);
      setWebcamOpen(true);
      setWebcamStreamVersion((v) => v + 1);
    } catch {
      if (isSwitching) {
        setError(
          "Impossible de basculer vers l'autre caméra sur cet appareil."
        );
        stopWebcam();
      } else {
        stopWebcam();
        triggerNativeCameraInput(facing);
      }
    } finally {
      if (isSwitching) {
        setWebcamSwitching(false);
      }
    }
  };

  const handleCaptureWebcam = () => {
    const video = webcamVideoRef.current;
    if (!video || video.videoWidth === 0 || video.videoHeight === 0) return;
    const canvas = document.createElement('canvas');
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
    stopWebcam();
    canvas.toBlob(
      (blob) => {
        if (!blob) return;
        const file = new File([blob], 'photo-webcam.jpg', {
          type: 'image/jpeg',
        });
        void handleFile(file);
      },
      'image/jpeg',
      0.92
    );
  };

  const handleFile = async (file: File | undefined | null) => {
    if (!file || disabled) return;
    setBusy(true);
    setError('');
    try {
      const prepared = await prepareStudentPhotoForCrop(file);
      setLastOriginalSource(prepared);
      setPendingCrop(prepared);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'Impossible de charger cette photo.'
      );
    } finally {
      setBusy(false);
    }
  };

  const handleInputChange = async (e: ChangeEvent<HTMLInputElement>) => {
    const input = e.currentTarget;
    const file = input.files?.[0];
    if (!file) return;
    try {
      await handleFile(file);
    } finally {
      // Sur Android / iOS, vider l'input uniquement APRÈS lecture du fichier
      // évite que le navigateur ne libère la photo caméra avant traitement.
      input.value = '';
    }
  };

  const handleDrop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setDragActive(false);
    if (disabled) return;
    const file = e.dataTransfer.files?.[0];
    void handleFile(file);
  };

  const handleOpenRecrop = () => {
    if (!value || disabled) return;
    setError('');
    if (lastOriginalSource && value === lastCroppedValue) {
      setPendingCrop(lastOriginalSource);
    } else {
      setPendingCrop({ dataUrl: value });
    }
  };

  const initials = (studentName ?? '')
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase() ?? '')
    .join('');

  return (
    <>
      <div
        onDragOver={(e) => {
          if (disabled) return;
          e.preventDefault();
          setDragActive(true);
        }}
        onDragLeave={() => setDragActive(false)}
        onDrop={handleDrop}
        className={`rounded-lg border transition-colors ${
          dragActive
            ? 'border-blue-400 bg-blue-50/70'
            : invalid && !value
              ? 'border-red-400 bg-red-50/40 ring-2 ring-red-500/15'
              : 'border-slate-200 bg-slate-50/70'
        } ${compact ? 'p-3' : 'p-3.5 sm:p-4'}`}
      >
        <div className="flex flex-col sm:flex-row sm:items-center gap-3.5">
          {/* Aperçu photo format identité 3:4 */}
          <div
            onClick={() => {
              if (value && !disabled && !busy) handleOpenRecrop();
            }}
            title={
              value && !disabled
                ? 'Cliquer pour recadrer la photo'
                : undefined
            }
            className={`relative shrink-0 rounded-lg border overflow-hidden flex items-center justify-center bg-white group ${
              value
                ? `border-slate-300 shadow-xs ${!disabled ? 'cursor-pointer' : ''}`
                : 'border-dashed border-slate-300'
            } ${compact ? 'w-16 h-20' : 'w-20 h-24'}`}
          >
            {value ? (
              <>
                <img
                  src={value}
                  alt={
                    studentName?.trim()
                      ? `Photo de ${studentName.trim()}`
                      : "Photo d'identité de l'étudiant"
                  }
                  className="w-full h-full object-cover object-top"
                />
                {!disabled && !busy && (
                  <div className="absolute inset-0 bg-slate-900/0 group-hover:bg-slate-900/35 transition-colors flex items-center justify-center">
                    <Crop className="w-4 h-4 text-white opacity-0 group-hover:opacity-100 transition-opacity drop-shadow" />
                  </div>
                )}
              </>
            ) : (
              <div className="flex flex-col items-center justify-center text-slate-400 px-1 text-center">
                {initials ? (
                  <span className="text-sm font-bold text-slate-500">
                    {initials}
                  </span>
                ) : (
                  <User className="w-6 h-6" />
                )}
                <span className="text-[9px] mt-0.5 leading-tight">Photo</span>
              </div>
            )}

            {busy && (
              <div className="absolute inset-0 bg-white/80 flex items-center justify-center">
                <Loader2 className="w-5 h-5 text-blue-600 animate-spin" />
              </div>
            )}
          </div>

          {/* Infos & boutons d'action */}
          <div className="flex-1 min-w-0 space-y-2">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs font-semibold text-slate-800">
                Photo d&apos;identité de l&apos;étudiant
                {required && <span className="text-red-600"> *</span>}
              </span>
              {value && (
                <span className="inline-flex items-center gap-1 px-1.5 py-0.5 text-[10px] font-medium rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200">
                  <CheckCircle2 className="w-3 h-3" />
                  Enregistrée
                </span>
              )}
            </div>

            <p className="text-[11px] text-slate-500 leading-relaxed">
              Affichée sur la fiche et sur la carte d&apos;étudiant (format 3:4).
              Vous pouvez recadrer, zoomer ou remonter le visage avant
              enregistrement.
            </p>

            {!disabled && (
              <div className="flex flex-wrap items-center gap-2 pt-0.5">
                <label className="px-2.5 py-1.5 text-xs font-medium text-white bg-blue-600 hover:bg-blue-700 rounded-md inline-flex items-center gap-1.5 cursor-pointer transition-colors">
                  <ImagePlus className="w-3.5 h-3.5 shrink-0" />
                  <span>{value ? 'Changer la photo' : 'Ajouter une photo'}</span>
                  <input
                    type="file"
                    accept="image/*"
                    onChange={handleInputChange}
                    disabled={busy}
                    className="hidden"
                  />
                </label>

                {useNativeCamera ? (
                  <div className="inline-flex items-stretch rounded-md border border-slate-300 bg-white overflow-hidden">
                    <label
                      title="Ouvrir l'appareil photo arrière (dos)"
                      aria-label="Prendre une photo avec l'appareil photo arrière (dos)"
                      className={`px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 inline-flex items-center gap-1.5 transition-colors ${
                        busy ? 'opacity-50 pointer-events-none' : 'cursor-pointer'
                      }`}
                    >
                      <Camera className="w-3.5 h-3.5 text-blue-600 shrink-0" />
                      <span>Prendre une photo (Dos)</span>
                      <input
                        ref={rearCameraInputRef}
                        type="file"
                        accept="image/*"
                        capture="environment"
                        onChange={handleInputChange}
                        disabled={busy}
                        className="sr-only"
                      />
                    </label>
                    <label
                      title="Ouvrir l'appareil photo avant (selfie)"
                      aria-label="Prendre une photo en selfie (caméra avant)"
                      className={`px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-blue-50 hover:text-blue-700 border-l border-slate-300 inline-flex items-center gap-1.5 transition-colors ${
                        busy ? 'opacity-50 pointer-events-none' : 'cursor-pointer'
                      }`}
                    >
                      <SwitchCamera className="w-3.5 h-3.5 text-blue-600 shrink-0" />
                      <span>Selfie</span>
                      <input
                        ref={frontCameraInputRef}
                        type="file"
                        accept="image/*"
                        capture="user"
                        onChange={handleInputChange}
                        disabled={busy}
                        className="sr-only"
                      />
                    </label>
                  </div>
                ) : (
                  <>
                    <div className="inline-flex items-stretch rounded-md border border-slate-300 bg-white overflow-hidden">
                      <button
                        type="button"
                        onClick={() => void handleOpenDesktopWebcam('environment')}
                        disabled={busy}
                        title="Prendre une photo avec la caméra arrière (dos)"
                        aria-label="Prendre une photo avec la caméra arrière (dos)"
                        className="px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 inline-flex items-center gap-1.5 cursor-pointer transition-colors"
                      >
                        <Camera className="w-3.5 h-3.5 text-blue-600 shrink-0" />
                        <span>Prendre une photo (Dos)</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleOpenDesktopWebcam('user')}
                        disabled={busy}
                        title="Prendre une photo en selfie (caméra avant)"
                        aria-label="Prendre une photo en selfie (caméra avant)"
                        className="px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-blue-50 hover:text-blue-700 border-l border-slate-300 inline-flex items-center gap-1.5 cursor-pointer transition-colors"
                      >
                        <SwitchCamera className="w-3.5 h-3.5 text-blue-600 shrink-0" />
                        <span>Selfie</span>
                      </button>
                    </div>
                    <input
                      ref={rearCameraInputRef}
                      type="file"
                      accept="image/*"
                      capture="environment"
                      onChange={handleInputChange}
                      disabled={busy}
                      className="hidden"
                    />
                    <input
                      ref={frontCameraInputRef}
                      type="file"
                      accept="image/*"
                      capture="user"
                      onChange={handleInputChange}
                      disabled={busy}
                      className="hidden"
                    />
                  </>
                )}

                {value && (
                  <button
                    type="button"
                    onClick={handleOpenRecrop}
                    disabled={busy}
                    className="px-2.5 py-1.5 text-xs font-medium text-indigo-700 bg-indigo-50 border border-indigo-200 hover:bg-indigo-100 rounded-md inline-flex items-center gap-1.5 transition-colors"
                  >
                    <Crop className="w-3.5 h-3.5 shrink-0" />
                    <span>Recadrer</span>
                  </button>
                )}

                {value && (
                  <button
                    type="button"
                    onClick={() => {
                      setError('');
                      setLastOriginalSource(null);
                      setLastCroppedValue('');
                      onChange('');
                    }}
                    disabled={busy}
                    className="px-2.5 py-1.5 text-xs font-medium text-red-700 bg-white border border-red-200 hover:bg-red-50 rounded-md inline-flex items-center gap-1.5 transition-colors"
                  >
                    <Trash2 className="w-3.5 h-3.5 shrink-0" />
                    <span>Supprimer</span>
                  </button>
                )}
              </div>
            )}

            {error && (
              <p className="text-[11px] font-medium text-red-700 bg-red-50 border border-red-200 rounded px-2.5 py-1">
                {error}
              </p>
            )}
          </div>
        </div>
      </div>

      {!useNativeCamera && webcamOpen && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/60 flex items-center justify-center p-4"
          onClick={stopWebcam}
        >
          <div
            className="bg-white rounded-lg shadow-xl max-w-md w-full border border-slate-200 overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-4 py-3 border-b border-slate-200 flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <Camera className="w-4 h-4 text-blue-600 shrink-0" />
                <h3 className="text-sm font-semibold text-slate-900 truncate">
                  Prendre une photo
                </h3>
                <span className="px-1.5 py-0.5 text-[10px] font-medium rounded-full bg-blue-50 text-blue-700 border border-blue-200 shrink-0">
                  {webcamFacing === 'user' ? 'Selfie (Avant)' : 'Caméra arrière (Dos)'}
                </span>
              </div>
              <button
                type="button"
                onClick={stopWebcam}
                className="p-1 rounded hover:bg-slate-100 text-slate-500 shrink-0"
                aria-label="Fermer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-4 space-y-3">
              <div className="relative rounded-lg overflow-hidden border border-slate-300 bg-slate-950 aspect-video flex items-center justify-center">
                <video
                  ref={webcamVideoRef}
                  playsInline
                  muted
                  className="w-full h-full object-cover"
                />
                {webcamSwitching && (
                  <div className="absolute inset-0 bg-slate-950/60 flex items-center justify-center">
                    <Loader2 className="w-6 h-6 text-white animate-spin" />
                  </div>
                )}
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <button
                  type="button"
                  disabled={webcamSwitching}
                  onClick={() =>
                    void handleOpenDesktopWebcam(
                      webcamFacing === 'user' ? 'environment' : 'user',
                      { switching: true }
                    )
                  }
                  className="px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-slate-50 border border-slate-300 rounded-md hover:bg-slate-100 inline-flex items-center gap-1.5 disabled:opacity-50"
                >
                  <SwitchCamera className="w-3.5 h-3.5 text-blue-600" />
                  <span>
                    {webcamFacing === 'user'
                      ? 'Caméra arrière (Dos)'
                      : 'Passer en Selfie'}
                  </span>
                </button>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={stopWebcam}
                    className="px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50"
                  >
                    Annuler
                  </button>
                  <button
                    type="button"
                    disabled={webcamSwitching}
                    onClick={handleCaptureWebcam}
                    className="px-3.5 py-1.5 text-xs font-medium text-white bg-blue-600 rounded-md hover:bg-blue-700 inline-flex items-center gap-1.5 disabled:opacity-50"
                  >
                    <Camera className="w-3.5 h-3.5" />
                    Capturer la photo
                  </button>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {pendingCrop && (
        <StudentPhotoCropModal
          sourceDataUrl={pendingCrop.dataUrl}
          studentName={studentName}
          initialWidth={pendingCrop.width}
          initialHeight={pendingCrop.height}
          onCancel={() => setPendingCrop(null)}
          onConfirm={(croppedDataUrl) => {
            setPendingCrop(null);
            setLastCroppedValue(croppedDataUrl);
            onChange(croppedDataUrl);
          }}
        />
      )}
    </>
  );
}
