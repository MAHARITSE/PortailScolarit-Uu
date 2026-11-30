import {
  PointerEvent as ReactPointerEvent,
  TouchEvent as ReactTouchEvent,
  WheelEvent as ReactWheelEvent,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  ArrowDown,
  ArrowUp,
  Check,
  Crop,
  Loader2,
  Move,
  RotateCcw,
  RotateCw,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import {
  PhotoCropRotation,
  PhotoCropState,
  STUDENT_PHOTO_CROP_HEIGHT,
  STUDENT_PHOTO_CROP_MAX_ZOOM,
  STUDENT_PHOTO_CROP_MIN_ZOOM,
  STUDENT_PHOTO_CROP_WIDTH,
  computePhotoCropLayout,
  createDefaultPhotoCropState,
  cropStudentPhotoDataUrl,
  nudgePhotoCropVertical,
} from '../services/studentPhoto';

const PREVIEW_WIDTH = 240;
const PREVIEW_HEIGHT = 320;

interface StudentPhotoCropModalProps {
  sourceDataUrl: string;
  studentName?: string;
  initialWidth?: number;
  initialHeight?: number;
  onCancel: () => void;
  onConfirm: (croppedDataUrl: string) => void;
}

export function StudentPhotoCropModal({
  sourceDataUrl,
  studentName,
  initialWidth,
  initialHeight,
  onCancel,
  onConfirm,
}: StudentPhotoCropModalProps) {
  const [naturalSize, setNaturalSize] = useState<{
    width: number;
    height: number;
  }>({
    width: initialWidth && initialWidth > 0 ? initialWidth : STUDENT_PHOTO_CROP_WIDTH,
    height:
      initialHeight && initialHeight > 0
        ? initialHeight
        : STUDENT_PHOTO_CROP_HEIGHT,
  });
  const [cropState, setCropState] = useState<PhotoCropState>(() =>
    createDefaultPhotoCropState()
  );
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const dragRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    startOffsetX: number;
    startOffsetY: number;
    startZoom: number;
  } | null>(null);

  const pinchRef = useRef<{
    startDist: number;
    startZoom: number;
  } | null>(null);

  // Empêche Escape de fermer la modale parente (fiche étudiant / inscription)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        if (!saving) onCancel();
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [onCancel, saving]);

  const layout = useMemo(
    () =>
      computePhotoCropLayout(
        naturalSize.width,
        naturalSize.height,
        PREVIEW_WIDTH,
        PREVIEW_HEIGHT,
        cropState
      ),
    [naturalSize.width, naturalSize.height, cropState]
  );

  const updateZoom = (nextZoomRaw: number) => {
    const nextZoom = Math.min(
      STUDENT_PHOTO_CROP_MAX_ZOOM,
      Math.max(STUDENT_PHOTO_CROP_MIN_ZOOM, Number(nextZoomRaw.toFixed(2)))
    );
    setCropState((prev) => {
      const nextLayout = computePhotoCropLayout(
        naturalSize.width,
        naturalSize.height,
        PREVIEW_WIDTH,
        PREVIEW_HEIGHT,
        { ...prev, zoom: nextZoom }
      );
      return {
        ...prev,
        zoom: nextZoom,
        offsetX: nextLayout.clampedOffsetX,
        offsetY: nextLayout.clampedOffsetY,
      };
    });
  };

  const handlePointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (pinchRef.current) return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    dragRef.current = {
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      startOffsetX: layout.clampedOffsetX,
      startOffsetY: layout.clampedOffsetY,
      startZoom: cropState.zoom,
    };
  };

  const handlePointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (pinchRef.current) return;
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;

    const deltaPxX = e.clientX - drag.startX;
    const deltaPxY = e.clientY - drag.startY;
    const deltaX = deltaPxX / PREVIEW_WIDTH;
    const deltaY = deltaPxY / PREVIEW_HEIGHT;

    setCropState((prev) => {
      let effectiveZoom = prev.zoom;
      const baseCheck = computePhotoCropLayout(
        naturalSize.width,
        naturalSize.height,
        PREVIEW_WIDTH,
        PREVIEW_HEIGHT,
        prev
      );

      // Si l'image déjà en 3:4 n'a aucune marge verticale/horizontale au zoom 1x
      // et que l'utilisateur glisse pour la remonter ou la recentrer, on zoome
      // légèrement automatiquement (1.2x) pour rendre le déplacement immédiat.
      if (
        effectiveZoom <= 1.01 &&
        ((Math.abs(deltaPxY) > 6 && baseCheck.maxOffsetY < 0.01) ||
          (Math.abs(deltaPxX) > 6 && baseCheck.maxOffsetX < 0.01))
      ) {
        effectiveZoom = 1.2;
      }

      const nextLayout = computePhotoCropLayout(
        naturalSize.width,
        naturalSize.height,
        PREVIEW_WIDTH,
        PREVIEW_HEIGHT,
        {
          ...prev,
          zoom: effectiveZoom,
          offsetX: drag.startOffsetX + deltaX,
          offsetY: drag.startOffsetY + deltaY,
        }
      );

      return {
        ...prev,
        zoom: effectiveZoom,
        offsetX: nextLayout.clampedOffsetX,
        offsetY: nextLayout.clampedOffsetY,
      };
    });
  };

  const handlePointerUp = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (dragRef.current?.pointerId === e.pointerId) {
      dragRef.current = null;
      try {
        if (e.currentTarget.hasPointerCapture(e.pointerId)) {
          e.currentTarget.releasePointerCapture(e.pointerId);
        }
      } catch {
        // ignore release error
      }
    }
  };

  const handleTouchStart = (e: ReactTouchEvent<HTMLDivElement>) => {
    if (e.touches.length === 2) {
      dragRef.current = null;
      const dx = e.touches[0].clientX - e.touches[1].clientX;
      const dy = e.touches[0].clientY - e.touches[1].clientY;
      pinchRef.current = {
        startDist: Math.hypot(dx, dy) || 1,
        startZoom: cropState.zoom,
      };
    }
  };

  const handleTouchMove = (e: ReactTouchEvent<HTMLDivElement>) => {
    if (e.touches.length === 2 && pinchRef.current) {
      const dx = e.touches[0].clientX - e.touches[1].clientX;
      const dy = e.touches[0].clientY - e.touches[1].clientY;
      const dist = Math.hypot(dx, dy);
      const ratio = dist / pinchRef.current.startDist;
      updateZoom(pinchRef.current.startZoom * ratio);
    }
  };

  const handleTouchEnd = (e: ReactTouchEvent<HTMLDivElement>) => {
    if (e.touches.length < 2) {
      pinchRef.current = null;
    }
  };

  const handleWheel = (e: ReactWheelEvent<HTMLDivElement>) => {
    e.preventDefault();
    const step = e.deltaY < 0 ? 0.12 : -0.12;
    updateZoom(cropState.zoom + step);
  };

  const handleNudge = (direction: 'up' | 'down') => {
    setCropState((prev) =>
      nudgePhotoCropVertical(
        naturalSize.width,
        naturalSize.height,
        PREVIEW_WIDTH,
        PREVIEW_HEIGHT,
        prev,
        direction
      )
    );
  };

  const handleRotate = () => {
    setCropState((prev) => {
      const nextRot = ((prev.rotation + 90) % 360) as PhotoCropRotation;
      const nextLayout = computePhotoCropLayout(
        naturalSize.width,
        naturalSize.height,
        PREVIEW_WIDTH,
        PREVIEW_HEIGHT,
        { ...prev, rotation: nextRot, offsetX: 0, offsetY: 0 }
      );
      return {
        ...prev,
        rotation: nextRot,
        offsetX: nextLayout.clampedOffsetX,
        offsetY: nextLayout.clampedOffsetY,
      };
    });
  };

  const handleConfirm = async () => {
    setSaving(true);
    setError('');
    try {
      const cropped = await cropStudentPhotoDataUrl(
        sourceDataUrl,
        cropState,
        STUDENT_PHOTO_CROP_WIDTH,
        STUDENT_PHOTO_CROP_HEIGHT
      );
      onConfirm(cropped);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'Impossible de recadrer cette photo.'
      );
    } finally {
      setSaving(false);
    }
  };

  const zoomPercent = Math.round(cropState.zoom * 100);

  return (
    <div
      className="no-print fixed inset-0 z-[60] bg-slate-950/75 backdrop-blur-[2px] flex items-end sm:items-center justify-center p-0 sm:p-4 overflow-y-auto"
      onClick={() => {
        if (!saving) onCancel();
      }}
    >
      <div
        className="bg-white border border-slate-200 rounded-t-2xl sm:rounded-xl shadow-2xl w-full max-w-md max-h-[96dvh] flex flex-col overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-4 sm:px-5 py-3.5 border-b border-slate-200 flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            <div className="w-8 h-8 rounded-lg bg-blue-50 text-blue-600 flex items-center justify-center shrink-0">
              <Crop className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <h3 className="text-sm font-bold text-slate-900 truncate font-display">
                Recadrer la photo d&apos;identité
              </h3>
              <p className="text-[11px] text-slate-500 truncate">
                {studentName?.trim()
                  ? `${studentName.trim()} · Format carte 3:4`
                  : 'Format carte étudiant 3:4'}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onCancel}
            disabled={saving}
            className="p-1.5 text-slate-400 hover:text-slate-700 hover:bg-slate-100 rounded-md shrink-0"
            aria-label="Fermer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Body */}
        <div className="overflow-y-auto px-4 sm:px-5 py-4 space-y-4">
          {/* Interactive 3:4 Crop Stage */}
          <div className="flex flex-col items-center">
            <div
              onPointerDown={handlePointerDown}
              onPointerMove={handlePointerMove}
              onPointerUp={handlePointerUp}
              onPointerCancel={handlePointerUp}
              onTouchStart={handleTouchStart}
              onTouchMove={handleTouchMove}
              onTouchEnd={handleTouchEnd}
              onWheel={handleWheel}
              style={{
                width: `${PREVIEW_WIDTH}px`,
                height: `${PREVIEW_HEIGHT}px`,
              }}
              className="relative overflow-hidden rounded-lg bg-slate-900 border-2 border-blue-500 shadow-inner touch-none select-none cursor-grab active:cursor-grabbing"
            >
              <img
                src={sourceDataUrl}
                alt="Aperçu du recadrage"
                draggable={false}
                onLoad={(e) => {
                  const img = e.currentTarget;
                  if (img.naturalWidth > 0 && img.naturalHeight > 0) {
                    setNaturalSize({
                      width: img.naturalWidth,
                      height: img.naturalHeight,
                    });
                  }
                }}
                style={{
                  position: 'absolute',
                  left: '50%',
                  top: '50%',
                  width: `${naturalSize.width * layout.scale}px`,
                  height: `${naturalSize.height * layout.scale}px`,
                  maxWidth: 'none',
                  maxHeight: 'none',
                  transform: `translate(${layout.dx}px, ${layout.dy}px) translate(-50%, -50%) rotate(${layout.rotation}deg)`,
                  transformOrigin: 'center center',
                  pointerEvents: 'none',
                }}
              />

              {/* Subtle ID Face & Shoulders Silhouette Guide */}
              <svg
                viewBox="0 0 240 320"
                className="absolute inset-0 w-full h-full pointer-events-none"
                aria-hidden="true"
              >
                {/* Rule of thirds */}
                <line
                  x1="80"
                  y1="0"
                  x2="80"
                  y2="320"
                  stroke="rgba(255,255,255,0.28)"
                  strokeWidth="1"
                />
                <line
                  x1="160"
                  y1="0"
                  x2="160"
                  y2="320"
                  stroke="rgba(255,255,255,0.28)"
                  strokeWidth="1"
                />
                <line
                  x1="0"
                  y1="106"
                  x2="240"
                  y2="106"
                  stroke="rgba(255,255,255,0.28)"
                  strokeWidth="1"
                />
                <line
                  x1="0"
                  y1="213"
                  x2="240"
                  y2="213"
                  stroke="rgba(255,255,255,0.28)"
                  strokeWidth="1"
                />
                {/* Head oval guide */}
                <ellipse
                  cx="120"
                  cy="126"
                  rx="54"
                  ry="70"
                  fill="none"
                  stroke="rgba(255,255,255,0.85)"
                  strokeWidth="1.5"
                  strokeDasharray="6 4"
                />
                {/* Shoulders arc guide */}
                <path
                  d="M 28 316 C 34 252, 74 228, 120 228 C 166 228, 206 252, 212 316"
                  fill="none"
                  stroke="rgba(255,255,255,0.6)"
                  strokeWidth="1.25"
                  strokeDasharray="5 4"
                />
              </svg>
            </div>

            <p className="mt-2 text-[11px] text-slate-500 inline-flex items-center gap-1.5 text-center">
              <Move className="w-3.5 h-3.5 text-blue-600 shrink-0" />
              Glissez la photo pour centrer le visage dans le repère ovale
            </p>
          </div>

          {/* Zoom Slider */}
          <div className="bg-slate-50 border border-slate-200 rounded-lg p-3 space-y-2">
            <div className="flex items-center justify-between text-xs">
              <span className="font-medium text-slate-700">Zoom</span>
              <span className="font-mono text-slate-600 font-semibold">
                {zoomPercent} %
              </span>
            </div>
            <div className="flex items-center gap-2.5">
              <button
                type="button"
                onClick={() => updateZoom(cropState.zoom - 0.15)}
                disabled={cropState.zoom <= STUDENT_PHOTO_CROP_MIN_ZOOM}
                className="p-1.5 rounded-md border border-slate-300 bg-white text-slate-700 hover:bg-slate-100 disabled:opacity-40"
                aria-label="Dézoomer"
              >
                <ZoomOut className="w-4 h-4" />
              </button>
              <input
                type="range"
                min={STUDENT_PHOTO_CROP_MIN_ZOOM}
                max={STUDENT_PHOTO_CROP_MAX_ZOOM}
                step={0.02}
                value={cropState.zoom}
                onChange={(e) => updateZoom(Number(e.target.value))}
                aria-label="Niveau de zoom"
                className="flex-1 accent-blue-600 cursor-pointer"
              />
              <button
                type="button"
                onClick={() => updateZoom(cropState.zoom + 0.15)}
                disabled={cropState.zoom >= STUDENT_PHOTO_CROP_MAX_ZOOM}
                className="p-1.5 rounded-md border border-slate-300 bg-white text-slate-700 hover:bg-slate-100 disabled:opacity-40"
                aria-label="Zoomer"
              >
                <ZoomIn className="w-4 h-4" />
              </button>
            </div>
          </div>

          {/* Quick Adjustments (Monter / Descendre / Pivoter / Réinitialiser) */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
            <button
              type="button"
              onClick={() => handleNudge('up')}
              className="px-2.5 py-2 text-xs font-medium text-blue-700 bg-blue-50 border border-blue-200 hover:bg-blue-100 rounded-md inline-flex items-center justify-center gap-1.5 transition-colors"
              title="Remonter le visage vers le haut du cadre"
            >
              <ArrowUp className="w-3.5 h-3.5 shrink-0" />
              <span>Monter</span>
            </button>
            <button
              type="button"
              onClick={() => handleNudge('down')}
              className="px-2.5 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-md inline-flex items-center justify-center gap-1.5 transition-colors"
              title="Descendre le visage vers le bas du cadre"
            >
              <ArrowDown className="w-3.5 h-3.5 shrink-0" />
              <span>Descendre</span>
            </button>
            <button
              type="button"
              onClick={handleRotate}
              className="px-2.5 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-md inline-flex items-center justify-center gap-1.5 transition-colors"
              title="Pivoter de 90°"
            >
              <RotateCw className="w-3.5 h-3.5 shrink-0" />
              <span>Pivoter</span>
            </button>
            <button
              type="button"
              onClick={() => setCropState(createDefaultPhotoCropState())}
              className="px-2.5 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-md inline-flex items-center justify-center gap-1.5 transition-colors"
              title="Réinitialiser le recadrage"
            >
              <RotateCcw className="w-3.5 h-3.5 shrink-0" />
              <span>Centrer</span>
            </button>
          </div>

          {error && (
            <p className="text-xs font-medium text-red-700 bg-red-50 border border-red-200 rounded-md px-3 py-2">
              {error}
            </p>
          )}
        </div>

        {/* Footer */}
        <div className="px-4 sm:px-5 py-3.5 pb-safe border-t border-slate-200 bg-slate-50 flex items-center justify-end gap-2 shrink-0">
          <button
            type="button"
            onClick={onCancel}
            disabled={saving}
            className="px-3.5 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-100 rounded-md transition-colors"
          >
            Annuler
          </button>
          <button
            type="button"
            onClick={() => void handleConfirm()}
            disabled={saving}
            className="px-4 py-2 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-700 disabled:opacity-60 rounded-md inline-flex items-center gap-1.5 transition-colors shadow-xs"
          >
            {saving ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Check className="w-3.5 h-3.5" />
            )}
            <span>{saving ? 'Enregistrement...' : 'Valider le recadrage'}</span>
          </button>
        </div>
      </div>
    </div>
  );
}
