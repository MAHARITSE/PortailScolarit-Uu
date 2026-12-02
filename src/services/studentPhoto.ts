export const STUDENT_PHOTO_MAX_FILE_BYTES = 15 * 1024 * 1024; // 15 Mo
export const STUDENT_PHOTO_MAX_SIDE_PX = 360;
export const STUDENT_PHOTO_MAX_DATA_URL_CHARS = 65_000;
export const STUDENT_PHOTO_CROP_WIDTH = 300;
export const STUDENT_PHOTO_CROP_HEIGHT = 400;
export const STUDENT_PHOTO_CROP_MIN_ZOOM = 1;
export const STUDENT_PHOTO_CROP_MAX_ZOOM = 3.5;
export const STUDENT_PHOTO_EDITOR_MAX_SIDE_PX = 1200;

export type CameraFacingMode = 'environment' | 'user';

export interface CameraDeviceEnv {
  userAgent?: string;
  userAgentDataMobile?: boolean;
  maxTouchPoints?: number;
  coarsePointer?: boolean;
  anyCoarsePointer?: boolean;
  hasTouchStart?: boolean;
  viewportWidth?: number;
}

/**
 * Détermine si l'appareil doit ouvrir directement l'application Appareil photo
 * native du système (`<input type="file" accept="image/*" capture="...">`)
 * plutôt que l'aperçu webcam intégré dans le navigateur.
 *
 * Vrai sur téléphones et tablettes (Android, iOS, iPadOS — y compris en mode
 * « Version ordinateur » ou avec un périphérique Bluetooth connecté).
 * Faux sur ordinateurs de bureau/portables (souris / pavé tactile).
 */
export function shouldUseNativeCameraCapture(env?: CameraDeviceEnv): boolean {
  const nav = typeof navigator !== 'undefined' ? navigator : undefined;
  const win = typeof window !== 'undefined' ? window : undefined;

  const userAgent = env?.userAgent ?? (nav?.userAgent || '');
  const userAgentDataMobile =
    env?.userAgentDataMobile ??
    Boolean(
      (
        nav as
          | (Navigator & { userAgentData?: { mobile?: boolean } })
          | undefined
      )?.userAgentData?.mobile
    );
  const maxTouchPoints = env?.maxTouchPoints ?? (nav?.maxTouchPoints ?? 0);
  const coarsePointer =
    env?.coarsePointer ??
    (typeof win?.matchMedia === 'function'
      ? win.matchMedia('(pointer: coarse)').matches
      : false);
  const anyCoarsePointer =
    env?.anyCoarsePointer ??
    (typeof win?.matchMedia === 'function'
      ? win.matchMedia('(any-pointer: coarse)').matches
      : false);
  const hasTouchStart =
    env?.hasTouchStart ?? (win ? 'ontouchstart' in win : false);
  const viewportWidth = env?.viewportWidth ?? (win ? win.innerWidth : 1280);

  const isMobileUa =
    /Android|webOS|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini|Mobile|Tablet|MIUI|XiaoMi|Redmi|Huawei|SamsungBrowser/i.test(
      userAgent
    );
  const isIpadOs = /Macintosh/i.test(userAgent) && maxTouchPoints > 1;
  const isCompactTouchViewport =
    viewportWidth < 1024 &&
    (maxTouchPoints > 0 || anyCoarsePointer || hasTouchStart);

  return (
    userAgentDataMobile ||
    isMobileUa ||
    isIpadOs ||
    coarsePointer ||
    isCompactTouchViewport
  );
}

const IMAGE_EXTENSION_RE = /\.(jpe?g|png|webp|gif|bmp|avif)$/i;

export interface PhotoFileMeta {
  type?: string;
  name?: string;
  size?: number;
}

export type PhotoCropRotation = 0 | 90 | 180 | 270;

export interface PhotoCropState {
  /** Facteur de zoom >= 1 (1 = remplir exactement le cadre 3:4) */
  zoom: number;
  /** Décalage horizontal en fraction de la largeur du cadre (0 = centré) */
  offsetX: number;
  /** Décalage vertical en fraction de la hauteur du cadre (0 = centré, négatif = remonter l'image) */
  offsetY: number;
  /** Rotation horaire par pas de 90° */
  rotation: PhotoCropRotation;
}

export interface PhotoCropLayout {
  scale: number;
  drawW: number;
  drawH: number;
  dx: number;
  dy: number;
  maxOffsetX: number;
  maxOffsetY: number;
  clampedOffsetX: number;
  clampedOffsetY: number;
  rotation: PhotoCropRotation;
}

export function createDefaultPhotoCropState(): PhotoCropState {
  return {
    zoom: 1,
    offsetX: 0,
    offsetY: 0,
    rotation: 0,
  };
}

function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.min(max, Math.max(min, value));
}

/**
 * Calcule la géométrie exacte de placement et de recadrage d'une image dans un
 * cadre de sortie (format identité 3:4). Utilisée à l'identique par l'aperçu CSS
 * et par l'export Canvas afin que le rendu enregistré corresponde pixel pour pixel.
 */
export function computePhotoCropLayout(
  imgWidth: number,
  imgHeight: number,
  frameWidth: number,
  frameHeight: number,
  state: PhotoCropState
): PhotoCropLayout {
  const safeImgW = Math.max(1, imgWidth);
  const safeImgH = Math.max(1, imgHeight);
  const safeFrameW = Math.max(1, frameWidth);
  const safeFrameH = Math.max(1, frameHeight);
  const rotation: PhotoCropRotation =
    state.rotation === 90 || state.rotation === 180 || state.rotation === 270
      ? state.rotation
      : 0;

  const isQuarterTurn = rotation === 90 || rotation === 270;
  const effW = isQuarterTurn ? safeImgH : safeImgW;
  const effH = isQuarterTurn ? safeImgW : safeImgH;

  const zoom = clamp(
    state.zoom,
    STUDENT_PHOTO_CROP_MIN_ZOOM,
    STUDENT_PHOTO_CROP_MAX_ZOOM
  );
  const baseScale = Math.max(safeFrameW / effW, safeFrameH / effH);
  const scale = baseScale * zoom;

  const drawW = effW * scale;
  const drawH = effH * scale;

  const maxDx = Math.max(0, (drawW - safeFrameW) / 2);
  const maxDy = Math.max(0, (drawH - safeFrameH) / 2);
  const maxOffsetX = maxDx / safeFrameW;
  const maxOffsetY = maxDy / safeFrameH;

  const clampedOffsetX = clamp(state.offsetX, -maxOffsetX, maxOffsetX);
  const clampedOffsetY = clamp(state.offsetY, -maxOffsetY, maxOffsetY);

  return {
    scale,
    drawW,
    drawH,
    dx: clampedOffsetX * safeFrameW,
    dy: clampedOffsetY * safeFrameH,
    maxOffsetX,
    maxOffsetY,
    clampedOffsetX,
    clampedOffsetY,
    rotation,
  };
}

/**
 * Décale verticalement la photo (ex. bouton « Remonter » pour corriger une photo
 * cadrée trop bas). Si l'image occupe déjà exactement la hauteur du cadre au zoom
 * actuel (aucune marge verticale), augmente légèrement le zoom automatiquement
 * afin de permettre immédiatement de remonter ou descendre le sujet.
 */
export function nudgePhotoCropVertical(
  imgWidth: number,
  imgHeight: number,
  frameWidth: number,
  frameHeight: number,
  state: PhotoCropState,
  direction: 'up' | 'down',
  stepFraction = 0.08
): PhotoCropState {
  const current = computePhotoCropLayout(
    imgWidth,
    imgHeight,
    frameWidth,
    frameHeight,
    state
  );

  // Déplacer le sujet vers le haut = décaler l'image vers le haut (offsetY négatif)
  const delta = direction === 'up' ? -Math.abs(stepFraction) : Math.abs(stepFraction);
  let nextZoom = clamp(
    state.zoom,
    STUDENT_PHOTO_CROP_MIN_ZOOM,
    STUDENT_PHOTO_CROP_MAX_ZOOM
  );

  if (
    current.maxOffsetY < 0.015 ||
    (direction === 'up' && current.clampedOffsetY <= -current.maxOffsetY + 0.005) ||
    (direction === 'down' && current.clampedOffsetY >= current.maxOffsetY - 0.005)
  ) {
    nextZoom = clamp(
      Number((nextZoom + 0.2).toFixed(2)),
      STUDENT_PHOTO_CROP_MIN_ZOOM,
      STUDENT_PHOTO_CROP_MAX_ZOOM
    );
  }

  const nextLayout = computePhotoCropLayout(
    imgWidth,
    imgHeight,
    frameWidth,
    frameHeight,
    {
      ...state,
      zoom: nextZoom,
      offsetY: current.clampedOffsetY + delta,
    }
  );

  return {
    ...state,
    zoom: nextZoom,
    offsetX: nextLayout.clampedOffsetX,
    offsetY: nextLayout.clampedOffsetY,
  };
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

function loadImageElementFromDataUrl(dataUrl: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () =>
      reject(new Error('Image corrompue ou format non supporté.'));
    img.src = dataUrl;
  });
}

function loadImageElement(file: File): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Impossible de lire le fichier.'));
    reader.onload = () => {
      loadImageElementFromDataUrl(String(reader.result ?? ''))
        .then(resolve)
        .catch(reject);
    };
    reader.readAsDataURL(file);
  });
}

async function decodeFileToCanvasSource(file: File): Promise<{
  source: CanvasImageSource;
  width: number;
  height: number;
  cleanup: () => void;
}> {
  if (typeof createImageBitmap === 'function') {
    try {
      const bitmap = await createImageBitmap(file);
      return {
        source: bitmap,
        width: bitmap.width,
        height: bitmap.height,
        cleanup: () => bitmap.close(),
      };
    } catch {
      // Fallback via FileReader + HTMLImageElement
    }
  }
  const img = await loadImageElement(file);
  return {
    source: img,
    width: img.naturalWidth || img.width,
    height: img.naturalHeight || img.height,
    cleanup: () => {},
  };
}

/**
 * Prépare un fichier photo (y compris depuis l'appareil photo d'un téléphone) pour
 * l'éditeur de recadrage : fige l'orientation EXIF et ramène à <= 1200 px afin de
 * garantir un glissement/zoom parfaitement fluide même sur smartphone.
 */
export async function prepareStudentPhotoForCrop(file: File): Promise<{
  dataUrl: string;
  width: number;
  height: number;
}> {
  const validationError = validateStudentPhotoFileMeta(file);
  if (validationError) {
    throw new Error(validationError);
  }

  const decoded = await decodeFileToCanvasSource(file);
  try {
    const target = computePhotoTargetDimensions(
      decoded.width,
      decoded.height,
      STUDENT_PHOTO_EDITOR_MAX_SIDE_PX
    );
    const canvas = document.createElement('canvas');
    canvas.width = target.width;
    canvas.height = target.height;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new Error('Contexte graphique indisponible dans ce navigateur.');
    }
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, target.width, target.height);
    ctx.drawImage(decoded.source, 0, 0, target.width, target.height);

    return {
      dataUrl: canvas.toDataURL('image/jpeg', 0.92),
      width: target.width,
      height: target.height,
    };
  } finally {
    decoded.cleanup();
  }
}

/**
 * Applique un recadrage 3:4 (zoom, décalage X/Y, rotation 90°) à une data URL
 * existante et génère une photo JPEG légère (<= 65 Ko) prête pour MySQL/carte.
 */
export async function cropStudentPhotoDataUrl(
  sourceDataUrl: string,
  state: PhotoCropState,
  outputWidth: number = STUDENT_PHOTO_CROP_WIDTH,
  outputHeight: number = STUDENT_PHOTO_CROP_HEIGHT
): Promise<string> {
  const img = await loadImageElementFromDataUrl(sourceDataUrl);
  const imgW = img.naturalWidth || img.width;
  const imgH = img.naturalHeight || img.height;

  const layout = computePhotoCropLayout(
    imgW,
    imgH,
    outputWidth,
    outputHeight,
    state
  );

  const canvas = document.createElement('canvas');
  canvas.width = outputWidth;
  canvas.height = outputHeight;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Contexte graphique indisponible dans ce navigateur.');
  }

  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, outputWidth, outputHeight);

  ctx.save();
  ctx.translate(outputWidth / 2 + layout.dx, outputHeight / 2 + layout.dy);
  if (layout.rotation !== 0) {
    ctx.rotate((layout.rotation * Math.PI) / 180);
  }
  const scaledW = imgW * layout.scale;
  const scaledH = imgH * layout.scale;
  ctx.drawImage(img, -scaledW / 2, -scaledH / 2, scaledW, scaledH);
  ctx.restore();

  let dataUrl = canvas.toDataURL('image/jpeg', 0.84);
  if (dataUrl.length > STUDENT_PHOTO_MAX_DATA_URL_CHARS) {
    dataUrl = canvas.toDataURL('image/jpeg', 0.72);
  }
  if (dataUrl.length > STUDENT_PHOTO_MAX_DATA_URL_CHARS) {
    dataUrl = canvas.toDataURL('image/jpeg', 0.6);
  }
  return dataUrl;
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

  const decoded = await decodeFileToCanvasSource(file);
  try {
    const target = computePhotoTargetDimensions(
      decoded.width,
      decoded.height,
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
    ctx.drawImage(decoded.source, 0, 0, target.width, target.height);

    let dataUrl = canvas.toDataURL('image/jpeg', 0.8);
    if (dataUrl.length > STUDENT_PHOTO_MAX_DATA_URL_CHARS) {
      dataUrl = canvas.toDataURL('image/jpeg', 0.68);
    }
    return dataUrl;
  } finally {
    decoded.cleanup();
  }
}
