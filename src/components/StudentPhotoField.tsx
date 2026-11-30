import { ChangeEvent, DragEvent, useState } from 'react';
import {
  Camera,
  CheckCircle2,
  Crop,
  ImagePlus,
  Loader2,
  Trash2,
  User,
} from 'lucide-react';
import { prepareStudentPhotoForCrop } from '../services/studentPhoto';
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

                <label className="px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-md inline-flex items-center gap-1.5 cursor-pointer transition-colors">
                  <Camera className="w-3.5 h-3.5 text-blue-600 shrink-0" />
                  <span>Prendre une photo</span>
                  <input
                    type="file"
                    accept="image/*"
                    capture="user"
                    onChange={handleInputChange}
                    disabled={busy}
                    className="hidden"
                  />
                </label>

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
