export const STUDENT_PHOTO_MAX_FILE_BYTES = 15 * 1024 * 1024; // 15 Mo
export const STUDENT_PHOTO_MAX_SIDE_PX = 360;
export const STUDENT_PHOTO_MAX_DATA_URL_CHARS = 65_000;

const IMAGE_EXTENSION_RE = /\.(jpe?g|png|webp|gif|bmp|avif)$/i;

export interface PhotoFileMeta {
  type?: string;
  name?: string;
  size?: number;
}

/**
 * Vérifie qu'un fichier sélectionné correspond bien à une image de taille raisonnable.
 * Gère aussi le cas des navigateurs mobiles où `file.type` peut être vide mais
 * l'extension du nom de fichier est bien une image.
 */
export function validateStudentPhotoFileMeta(file: PhotoFileMeta): string | null {
  const mime = (file.type ?? '').trim().toLowerCase();
  const name = (file.name ?? '').trim();

  const isImageByMime = mime.startsWith('image/');
  const isImageByName = mime === '' && IMAGE_EXTENSION_RE.test(name);

  if (!isImageByMime && !isImageByName) {
    return 'Format non pris en charge : veuillez choisir une image (JPG, PNG, WebP…).';
  }

  if (typeof file.size === 'number' && file.size > STUDENT_PHOTO_MAX_FILE_BYTES) {
    return 'Image trop volumineuse (maximum 15 Mo).';
  }

  return null;
}

/**
 * Calcule les dimensions cibles en conservant le ratio d'aspect, sans agrandir
 * une image déjà plus petite que `maxSide`.
 */
export function computePhotoTargetDimensions(
  width: number,
  height: number,
  maxSide: number = STUDENT_PHOTO_MAX_SIDE_PX
): { width: number; height: number } {
  const safeW = Math.max(1, Math.round(width));
  const safeH = Math.max(1, Math.round(height));
  const longest = Math.max(safeW, safeH);
  if (longest <= maxSide) {
    return { width: safeW, height: safeH };
  }
  const ratio = maxSide / longest;
  return {
    width: Math.max(1, Math.round(safeW * ratio)),
    height: Math.max(1, Math.round(safeH * ratio)),
  };
}

function loadImageElement(file: File): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Impossible de lire le fichier.'));
    reader.onload = () => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = () => reject(new Error('Image corrompue ou format non supporté.'));
      img.src = String(reader.result ?? '');
    };
    reader.readAsDataURL(file);
  });
}

/**
 * Redimensionne et compresse une photo d'identité en JPEG (fond blanc pour les PNG
 * transparents) afin d'obtenir une qualité nette sur carte étudiant tout en
 * restant légère pour le stockage local (`localStorage`).
 */
export async function processStudentPhotoFile(file: File): Promise<string> {
  const validationError = validateStudentPhotoFileMeta(file);
  if (validationError) {
    throw new Error(validationError);
  }

  let source: CanvasImageSource;
  let naturalWidth: number;
  let naturalHeight: number;
  let closeBitmap: (() => void) | null = null;

  if (typeof createImageBitmap === 'function') {
    try {
      const bitmap = await createImageBitmap(file);
      source = bitmap;
      naturalWidth = bitmap.width;
      naturalHeight = bitmap.height;
      closeBitmap = () => bitmap.close();
    } catch {
      const img = await loadImageElement(file);
      source = img;
      naturalWidth = img.naturalWidth || img.width;
      naturalHeight = img.naturalHeight || img.height;
    }
  } else {
    const img = await loadImageElement(file);
    source = img;
    naturalWidth = img.naturalWidth || img.width;
    naturalHeight = img.naturalHeight || img.height;
  }

  try {
    const target = computePhotoTargetDimensions(
      naturalWidth,
      naturalHeight,
      STUDENT_PHOTO_MAX_SIDE_PX
    );
    const canvas = document.createElement('canvas');
    canvas.width = target.width;
    canvas.height = target.height;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new Error('Contexte graphique indisponible dans ce navigateur.');
    }

    // Fond blanc propre pour les PNG/WebP avec transparence
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, target.width, target.height);
    ctx.drawImage(source, 0, 0, target.width, target.height);

    let dataUrl = canvas.toDataURL('image/jpeg', 0.8);
    if (dataUrl.length > STUDENT_PHOTO_MAX_DATA_URL_CHARS) {
      dataUrl = canvas.toDataURL('image/jpeg', 0.68);
    }
    return dataUrl;
  } finally {
    closeBitmap?.();
  }
}
