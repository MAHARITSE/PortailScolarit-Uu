import { useEffect, useRef, useState, type CSSProperties } from 'react';
import { Move, Plus } from 'lucide-react';
import { resolveAssetUrl } from '../services/assetUrl';
import {
  CARD_FRONT_FIELD_OPTIONS,
  CardGridRow,
  DEFAULT_CARD_BACK_FIELDS,
  DEFAULT_CARD_FRONT_FIELDS,
  DEFAULT_DOCUMENT_TEMPLATES,
  buildCardFieldGridRows,
  buildCertificateVariables,
  buildDocumentQrPayload,
  getResolvedCardSignature,
  getResolvedCardTitleLines,
  isEmptyDocumentValue,
  renderCertificateBody,
  resolveCardFacultyLogo,
} from '../services/database';
import {
  CardEditableLine,
  CardStyledZoneKey,
  DocumentTemplate,
  ElementTypography,
  EnrichedInscription,
  PageElementSelection,
} from '../types/scolarite';
import { DocumentZoneTarget } from './CertificateDocument';
import { QrCodeCanvas } from './QrCodeCanvas';
import { resolveHeaderFontStack } from './typography';

interface StudentCardDocumentProps {
  record: EnrichedInscription;
  template?: DocumentTemplate;
  /** Face(s) à rendre : recto seul par défaut */
  side?: 'front' | 'back' | 'both';
  /** Mode interactif du studio : clic sur une zone pour l'inspecter */
  onSelectZone?: (zone: DocumentZoneTarget) => void;
  activeZone?: DocumentZoneTarget | null;
  /** Sélection & édition directe sur toute la carte dans le studio */
  pageSelection?: PageElementSelection | null;
  onSelectPageElement?: (sel: PageElementSelection | null) => void;
  onUpdateCardTitleLineText?: (
    side: 'front' | 'back',
    lineId: string,
    text: string
  ) => void;
  onUpdateCardTitleLinePosition?: (
    side: 'front' | 'back',
    lineId: string,
    x: number,
    y: number
  ) => void;
  onUpdateCardTitleLineBox?: (
    side: 'front' | 'back',
    lineId: string,
    patch: { offsetX?: number; offsetY?: number; width?: number; height?: number }
  ) => void;
  onAddCardTitleLine?: (side: 'front' | 'back') => void;
  onUpdateCardExtraLineText?: (lineId: string, text: string) => void;
  onUpdateCardExtraLinePosition?: (
    lineId: string,
    x: number,
    y: number
  ) => void;
  onUpdateCardExtraLineBox?: (
    lineId: string,
    patch: { offsetX?: number; offsetY?: number; width?: number; height?: number }
  ) => void;
  onAddCardExtraLine?: (side: 'front' | 'back') => void;
  onUpdateCardZonePosition?: (
    zone: CardStyledZoneKey,
    x: number,
    y: number
  ) => void;
  onUpdateCardZoneBox?: (
    zone: CardStyledZoneKey,
    patch: { offsetX?: number; offsetY?: number; width?: number; height?: number }
  ) => void;
  onUpdateCardZoneText?: (
    zone: 'footer' | 'backNote' | 'legalMention',
    text: string
  ) => void;
  /** Modification directe d'un libellé de champ sur la carte (Nom et prénom(s), Date de naissance, etc.) */
  onUpdateCardFieldLabel?: (fieldId: string, label: string) => void;
  /**
   * Facteur d'échelle appliqué à la carte (1 = taille réelle CR80).
   * Utilisé pour faire tenir plusieurs cartes sur une même feuille A4.
   */
  scale?: number;
}

const FONT_CLASS: Record<DocumentTemplate['appearance']['fontFamily'], string> = {
  sans: 'font-sans',
  display: 'font-display',
  mono: 'font-mono',
};

/**
 * Carte d'étudiant au format CR80 (85,6 × 54 mm), recto/verso.
 * Les dimensions sont exprimées en mm pour une impression fidèle.
 */
export function StudentCardDocument({
  record,
  template,
  side = 'front',
  onSelectZone,
  activeZone,
  pageSelection,
  onSelectPageElement,
  onUpdateCardTitleLineText,
  onUpdateCardTitleLinePosition,
  onUpdateCardTitleLineBox,
  onAddCardTitleLine,
  onUpdateCardExtraLineText,
  onUpdateCardExtraLinePosition,
  onUpdateCardExtraLineBox,
  onAddCardExtraLine,
  onUpdateCardZonePosition,
  onUpdateCardZoneBox,
  onUpdateCardZoneText,
  onUpdateCardFieldLabel,
  scale = 1,
}: StudentCardDocumentProps) {
  const tpl = template ?? DEFAULT_DOCUMENT_TEMPLATES.carte;
  const { header, texts, appearance, card, blocks, layout } = tpl;
  const isStudioInteractive = Boolean(onSelectPageElement);

  const [dragPreview, setDragPreview] = useState<{
    targetKey: string;
    x: number;
    y: number;
  } | null>(null);
  const [editingLabelKey, setEditingLabelKey] = useState<string | null>(null);
  const [editingLabelDraft, setEditingLabelDraft] = useState<string>('');

  const defaultFieldLabelFor = (id: string): string => {
    if (id === 'studentName') return 'Nom et prénom(s)';
    if (id === 'headerYearLabel') return 'Année';
    const custom = tpl.fields.find((f) => f.id === id);
    if (custom) return custom.label;
    const row = tpl.rows.find((r) => r.id === id);
    if (row) return row.label;
    return CARD_FRONT_FIELD_OPTIONS.find((o) => o.id === id)?.label ?? id;
  };

  const fieldLabelFor = (id: string): string => {
    const override = card.fieldLabels?.[id];
    if (typeof override === 'string' && override.trim().length > 0) {
      return override;
    }
    return defaultFieldLabelFor(id);
  };

  const commitCardLabelEdit = (fieldId: string, rawValue: string) => {
    onUpdateCardFieldLabel?.(fieldId, rawValue.trim());
    setEditingLabelKey(null);
  };

  const renderEditableLabel = (
    editKey: string,
    fieldId: string,
    className: string,
    style?: CSSProperties,
    options?: { inline?: boolean; lightOnDark?: boolean }
  ) => {
    const labelText = fieldLabelFor(fieldId);
    const canEdit = Boolean(isStudioInteractive && onUpdateCardFieldLabel);
    const isEditing = canEdit && editingLabelKey === editKey;
    const Tag = options?.inline ? 'span' : 'p';

    if (isEditing) {
      return (
        <input
          type="text"
          autoFocus
          data-card-label-edit="true"
          value={editingLabelDraft}
          placeholder={defaultFieldLabelFor(fieldId)}
          onChange={(e) => setEditingLabelDraft(e.target.value)}
          onClick={(e) => e.stopPropagation()}
          onPointerDown={(e) => e.stopPropagation()}
          onBlur={() => commitCardLabelEdit(fieldId, editingLabelDraft)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              commitCardLabelEdit(fieldId, editingLabelDraft);
            } else if (e.key === 'Escape') {
              e.preventDefault();
              setEditingLabelKey(null);
            }
          }}
          style={style}
          className={`${className} bg-white text-slate-900 rounded-[0.4mm] px-[0.6mm] py-0 outline-none ring-1 ring-emerald-500 ${
            options?.inline ? 'inline-block min-w-[24mm]' : 'block w-full'
          }`}
        />
      );
    }

    if (!canEdit) {
      return (
        <Tag className={className} style={style}>
          {labelText}
        </Tag>
      );
    }

    return (
      <Tag
        data-card-label-edit="true"
        title="Cliquer pour modifier ce libellé"
        onClick={(e) => {
          e.stopPropagation();
          setEditingLabelKey(editKey);
          setEditingLabelDraft(labelText);
        }}
        onPointerDown={(e) => e.stopPropagation()}
        className={`${className} cursor-text rounded-[0.4mm] transition-colors ${
          options?.lightOnDark
            ? 'hover:bg-white/20 hover:outline hover:outline-1 hover:outline-white/50'
            : 'hover:bg-emerald-100/80 hover:text-emerald-900 hover:outline hover:outline-1 hover:outline-emerald-400/70'
        }`}
        style={style}
      >
        {labelText}
      </Tag>
    );
  };
  const [resizePreview, setResizePreview] = useState<{
    targetKey: string;
    x: number;
    y: number;
    width?: number;
    height?: number;
  } | null>(null);
  const dragCleanupRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    return () => {
      dragCleanupRef.current?.();
    };
  }, []);

  const startCardDrag = (
    e: React.PointerEvent,
    targetKey: string,
    initialX: number,
    initialY: number,
    onCommit: (x: number, y: number) => void,
    ignoreInputs = true
  ) => {
    if (!isStudioInteractive || e.button !== 0) return;
    const targetEl = e.target as HTMLElement | null;
    if (
      targetEl?.closest('[data-resize-handle="true"]') ||
      targetEl?.closest('[data-card-label-edit="true"]')
    ) {
      return;
    }
    if (ignoreInputs) {
      if (targetEl?.closest('input, textarea, select, button')) return;
    }
    e.preventDefault();
    e.stopPropagation();

    dragCleanupRef.current?.();

    const startClientX = e.clientX;
    const startClientY = e.clientY;
    const visualScale = scale > 0.1 ? scale : 1;
    let latestX = Math.round(initialX);
    let latestY = Math.round(initialY);
    let moved = false;

    const handleMove = (moveEv: PointerEvent) => {
      const dx = (moveEv.clientX - startClientX) / visualScale;
      const dy = (moveEv.clientY - startClientY) / visualScale;
      if (!moved && Math.hypot(dx, dy) < 2) return;
      moved = true;
      latestX = Math.max(-280, Math.min(280, Math.round(initialX + dx)));
      latestY = Math.max(-180, Math.min(180, Math.round(initialY + dy)));
      setDragPreview({ targetKey, x: latestX, y: latestY });
    };

    const cleanup = () => {
      window.removeEventListener('pointermove', handleMove);
      window.removeEventListener('pointerup', handleUp);
      window.removeEventListener('pointercancel', handleUp);
      dragCleanupRef.current = null;
    };

    const handleUp = () => {
      cleanup();
      setDragPreview(null);
      if (moved) {
        onCommit(latestX, latestY);
      }
    };

    dragCleanupRef.current = cleanup;
    window.addEventListener('pointermove', handleMove);
    window.addEventListener('pointerup', handleUp);
    window.addEventListener('pointercancel', handleUp);
  };

  type CardResizeDir = 'e' | 'w' | 's' | 'se' | 'sw';

  const startCardResize = (
    e: React.PointerEvent,
    targetKey: string,
    dir: CardResizeDir,
    initialX: number,
    initialY: number,
    initialWidth: number | undefined,
    initialHeight: number | undefined,
    onCommit: (patch: {
      offsetX?: number;
      offsetY?: number;
      width?: number;
      height?: number;
    }) => void,
    options?: {
      anchorRight?: boolean;
      minWidth?: number;
      maxWidth?: number;
      minHeight?: number;
      maxHeight?: number;
    }
  ) => {
    if (!isStudioInteractive || e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();

    dragCleanupRef.current?.();

    const boxEl = (e.currentTarget as HTMLElement).parentElement;
    const rect = boxEl?.getBoundingClientRect();
    const visualScale = scale > 0.1 ? scale : 1;
    const startW =
      initialWidth && initialWidth > 0
        ? initialWidth
        : Math.max(24, Math.round((rect?.width ?? 80) / visualScale));
    const startH =
      initialHeight && initialHeight > 0
        ? initialHeight
        : Math.max(12, Math.round((rect?.height ?? 24) / visualScale));

    const minW = options?.minWidth ?? 24;
    const maxW = options?.maxWidth ?? 316;
    const minH = options?.minHeight ?? 12;
    const maxH = options?.maxHeight ?? 192;
    const anchorRight = Boolean(options?.anchorRight);

    const startClientX = e.clientX;
    const startClientY = e.clientY;
    let latestX = Math.round(initialX);
    let latestW = initialWidth;
    let latestH = initialHeight;
    let moved = false;

    const handleMove = (moveEv: PointerEvent) => {
      const dx = (moveEv.clientX - startClientX) / visualScale;
      const dy = (moveEv.clientY - startClientY) / visualScale;
      if (!moved && Math.hypot(dx, dy) < 2) return;
      moved = true;

      let nextW = latestW;
      let nextH = latestH;
      let nextX = Math.round(initialX);

      if (dir === 'e' || dir === 'se') {
        const clampedW = Math.max(minW, Math.min(maxW, Math.round(startW + dx)));
        nextW = clampedW;
        if (anchorRight) {
          nextX = Math.max(
            -280,
            Math.min(280, Math.round(initialX + (clampedW - startW)))
          );
        }
      } else if (dir === 'w' || dir === 'sw') {
        const clampedW = Math.max(minW, Math.min(maxW, Math.round(startW - dx)));
        nextW = clampedW;
        if (!anchorRight) {
          nextX = Math.max(
            -280,
            Math.min(280, Math.round(initialX + (startW - clampedW)))
          );
        }
      }

      if (dir === 's' || dir === 'se' || dir === 'sw') {
        nextH = Math.max(minH, Math.min(maxH, Math.round(startH + dy)));
      }

      latestX = nextX;
      latestW = nextW;
      latestH = nextH;

      setResizePreview({
        targetKey,
        x: latestX,
        y: Math.round(initialY),
        width: latestW,
        height: latestH,
      });
    };

    const cleanup = () => {
      window.removeEventListener('pointermove', handleMove);
      window.removeEventListener('pointerup', handleUp);
      window.removeEventListener('pointercancel', handleUp);
      dragCleanupRef.current = null;
    };

    const handleUp = () => {
      cleanup();
      setResizePreview(null);
      if (moved) {
        const patch: {
          offsetX?: number;
          width?: number;
          height?: number;
        } = {};
        if (latestX !== Math.round(initialX)) patch.offsetX = latestX;
        if (latestW !== undefined) patch.width = latestW;
        if (latestH !== undefined) patch.height = latestH;
        onCommit(patch);
      }
    };

    dragCleanupRef.current = cleanup;
    window.addEventListener('pointermove', handleMove);
    window.addEventListener('pointerup', handleUp);
    window.addEventListener('pointercancel', handleUp);
  };

  const getOffset = (targetKey: string, x?: number, y?: number) => {
    if (resizePreview && resizePreview.targetKey === targetKey) {
      return { x: resizePreview.x, y: resizePreview.y };
    }
    if (dragPreview && dragPreview.targetKey === targetKey) {
      return { x: dragPreview.x, y: dragPreview.y };
    }
    return { x: x ?? 0, y: y ?? 0 };
  };

  const getBoxSize = (
    targetKey: string,
    width?: number,
    height?: number
  ): { width?: number; height?: number } => {
    if (resizePreview && resizePreview.targetKey === targetKey) {
      return {
        width: resizePreview.width ?? width,
        height: resizePreview.height ?? height,
      };
    }
    return {
      width: width && width > 0 ? width : undefined,
      height: height && height > 0 ? height : undefined,
    };
  };

  const getZoneStyle = (zone: CardStyledZoneKey): Partial<ElementTypography> =>
    card.elementStyles?.[zone] ?? {};

  const getZoneOffset = (zone: CardStyledZoneKey) => {
    const custom = getZoneStyle(zone);
    return getOffset(`cardZone:${zone}`, custom.offsetX, custom.offsetY);
  };

  const getZoneSize = (zone: CardStyledZoneKey) => {
    const custom = getZoneStyle(zone);
    return getBoxSize(`cardZone:${zone}`, custom.width, custom.height);
  };

  const zonePositionStyle = (
    offset: { x: number; y: number },
    isSelected: boolean,
    size?: { width?: number; height?: number }
  ): CSSProperties => ({
    position: offset.x || offset.y || isSelected ? 'relative' : undefined,
    left: offset.x ? `${offset.x}px` : undefined,
    top: offset.y ? `${offset.y}px` : undefined,
    width: size?.width && size.width > 0 ? `${size.width}px` : undefined,
    minHeight: size?.height && size.height > 0 ? `${size.height}px` : undefined,
    maxWidth: size?.width && size.width > 0 ? 'none' : undefined,
    zIndex: offset.x || offset.y || isSelected ? 20 : undefined,
  });

  const renderResizeHandles = (
    targetKey: string,
    offset: { x: number; y: number },
    size: { width?: number; height?: number },
    onCommit: (patch: {
      offsetX?: number;
      offsetY?: number;
      width?: number;
      height?: number;
    }) => void,
    options?: {
      anchorRight?: boolean;
      minWidth?: number;
      maxWidth?: number;
      minHeight?: number;
      maxHeight?: number;
    }
  ) => {
    if (!isStudioInteractive) return null;
    const isActivelyResizing = resizePreview?.targetKey === targetKey;
    const handleResetSize = (e: React.MouseEvent) => {
      e.stopPropagation();
      onCommit({ width: 0, height: 0 });
    };
    const bindHandle = (dir: CardResizeDir) => ({
      'data-resize-handle': 'true',
      onClick: (e: React.MouseEvent) => e.stopPropagation(),
      onDoubleClick: handleResetSize,
      onPointerDown: (e: React.PointerEvent) =>
        startCardResize(
          e,
          targetKey,
          dir,
          offset.x,
          offset.y,
          size.width,
          size.height,
          onCommit,
          options
        ),
    });

    return (
      <>
        {/* Poignée bord gauche */}
        <span
          {...bindHandle('w')}
          title="Glisser pour élargir vers la gauche (double-clic : taille auto)"
          className="no-print absolute top-1/2 -translate-y-1/2 -left-[1.2mm] z-30 w-[2.4mm] h-[5.5mm] flex items-center justify-center cursor-ew-resize select-none"
        >
          <span className="w-[1mm] h-[3.6mm] rounded-full bg-white border border-emerald-600 shadow-xs" />
        </span>

        {/* Poignée bord droit */}
        <span
          {...bindHandle('e')}
          title="Glisser pour élargir vers la droite (double-clic : taille auto)"
          className="no-print absolute top-1/2 -translate-y-1/2 -right-[1.2mm] z-30 w-[2.4mm] h-[5.5mm] flex items-center justify-center cursor-ew-resize select-none"
        >
          <span className="w-[1mm] h-[3.6mm] rounded-full bg-white border border-emerald-600 shadow-xs" />
        </span>

        {/* Poignée bord bas */}
        <span
          {...bindHandle('s')}
          title="Glisser pour agrandir en hauteur (double-clic : taille auto)"
          className="no-print absolute left-1/2 -translate-x-1/2 -bottom-[1.2mm] z-30 h-[2.4mm] w-[6mm] flex items-center justify-center cursor-ns-resize select-none"
        >
          <span className="h-[1mm] w-[4mm] rounded-full bg-white border border-emerald-600 shadow-xs" />
        </span>

        {/* Coin bas-gauche */}
        <span
          {...bindHandle('sw')}
          title="Glisser pour redimensionner (double-clic : taille auto)"
          className="no-print absolute -left-[1.1mm] -bottom-[1.1mm] z-30 w-[2.2mm] h-[2.2mm] rounded-[0.4mm] bg-white border-[0.4mm] border-emerald-600 shadow-xs cursor-nesw-resize select-none"
        />

        {/* Coin bas-droit */}
        <span
          {...bindHandle('se')}
          title="Glisser pour redimensionner (double-clic : taille auto)"
          className="no-print absolute -right-[1.1mm] -bottom-[1.1mm] z-30 w-[2.2mm] h-[2.2mm] rounded-[0.4mm] bg-white border-[0.4mm] border-emerald-600 shadow-xs cursor-nwse-resize select-none"
        />

        {isActivelyResizing && (
          <span className="no-print pointer-events-none absolute -bottom-[3.6mm] right-0 z-40 px-[1mm] py-[0.15mm] text-[4pt] font-mono bg-slate-900/90 text-white rounded shadow-sm whitespace-nowrap">
            {resizePreview.width ? `${resizePreview.width}` : 'auto'} ×{' '}
            {resizePreview.height ? `${resizePreview.height}` : 'auto'} px
          </span>
        )}
      </>
    );
  };

  const resolvedSignature = getResolvedCardSignature(record, tpl);
  const variables = buildCertificateVariables(record, tpl, {
    signataireTitre: resolvedSignature.title,
    signataireNom: resolvedSignature.name,
  });
  const renderCardText = (raw: string): string =>
    raw.includes('{{') ? renderCertificateBody(raw, variables) : raw;

  const qrSizeBase = Math.max(48, Math.min(140, tpl.qr.size || 64));
  const frontQrSize = Math.round(52 * (qrSizeBase / 64));
  const backQrSize = Math.round(86 * (qrSizeBase / 64));
  const backQrMm = Math.min(23, Math.max(13, (qrSizeBase / 64) * 21));
  const qrPayload = buildDocumentQrPayload(record, tpl);
  const validityStart = record.annee ? record.annee.split('-')[0] : '';
  const validityEnd =
    validityStart && card.validityYears > 0
      ? String(Number(validityStart) + card.validityYears)
      : '';

  const photoPosition = card.photoPosition ?? 'left';
  const photoShape = card.photoShape ?? 'rounded';
  const qrPlacement = card.qrPlacement ?? 'back';
  const headerStyle = card.headerStyle ?? 'solid';
  const frontLayout = card.frontLayout ?? '2col';
  const backLayout = card.backLayout ?? '1col';
  const frontFieldIds = (card.frontFields ?? DEFAULT_CARD_FRONT_FIELDS).slice(0, 18);
  const backFieldIds = (card.backFields ?? DEFAULT_CARD_BACK_FIELDS).slice(0, 18);
  const frontGridRows = buildCardFieldGridRows(
    record,
    frontFieldIds,
    card.frontFieldPositions,
    frontLayout
  );
  const backGridRows = buildCardFieldGridRows(
    record,
    backFieldIds,
    card.backFieldPositions,
    backLayout
  );

  const frontTitleLines = getResolvedCardTitleLines(tpl, 'front');
  const backTitleLines = getResolvedCardTitleLines(tpl, 'back');
  const frontExtraLines = (card.extraLines ?? []).filter((l) => l.side === 'front');
  const backExtraLines = (card.extraLines ?? []).filter((l) => l.side === 'back');

  const showFrontQr =
    blocks.qr &&
    tpl.qr.enabled &&
    (qrPlacement === 'front' || qrPlacement === 'both');
  const showBackQr =
    blocks.qr &&
    tpl.qr.enabled &&
    (qrPlacement === 'back' || qrPlacement === 'both');

  const cardBase =
    'text-slate-900 overflow-hidden shadow-sm print:shadow-none relative flex flex-col';
  const radius = card.rounded ? 'rounded-[3mm]' : 'rounded-none';
  const scaled = scale !== 1;
  const cardStyle = {
    width: '85.6mm',
    height: '54mm',
    ...(scaled
      ? {
          transform: `scale(${scale})`,
          transformOrigin: 'top left',
        }
      : {}),
    backgroundColor: layout.backgroundColor || '#ffffff',
    border: `${Math.max(0.3, (layout.borderWidthPx ?? 1) * 0.4)}mm solid ${appearance.accentColor}`,
    color: appearance.textColor,
    fontSize: `${Math.max(8, Math.round(appearance.fontSize * 0.62))}pt`,
  } as const;

  const headerBandStyle =
    headerStyle === 'gradient'
      ? {
          background: `linear-gradient(120deg, ${card.headerColor} 0%, ${appearance.accentColor} 100%)`,
          color: '#ffffff',
        }
      : headerStyle === 'minimal'
        ? {
            backgroundColor: '#ffffff',
            color: appearance.textColor,
            borderBottom: `0.45mm solid ${card.headerColor}`,
          }
        : {
            backgroundColor: card.headerColor,
            color: '#ffffff',
          };

  const isMinimalHeader = headerStyle === 'minimal';

  const renderEditableCardLine = (
    line: CardEditableLine,
    index: number,
    isTitleBand: boolean,
    kind: 'cardTitleLine' | 'cardExtraLine'
  ) => {
    const isSelected =
      isStudioInteractive &&
      pageSelection?.kind === kind &&
      pageSelection.side === line.side &&
      pageSelection.id === line.id;
    const dragKey = `${kind}:${line.side}:${line.id}`;
    const offset = getOffset(dragKey, line.offsetX, line.offsetY);
    const lineSize = getBoxSize(dragKey, line.width, line.height);
    const defaultColor = isTitleBand
      ? isMinimalHeader && index === 0
        ? card.headerColor
        : undefined
      : undefined;

    const lineStyle: CSSProperties = {
      fontFamily: resolveHeaderFontStack(line.fontFamily || 'Arial'),
      fontSize: `${Math.max(5, line.fontSize || (isTitleBand ? 8 : 7))}px`,
      fontWeight: line.bold ? 700 : 400,
      fontStyle: line.italic ? 'italic' : 'normal',
      textDecoration: line.underline ? 'underline' : 'none',
      textTransform: line.uppercase ? 'uppercase' : 'none',
      textAlign: line.align || 'left',
      textAlignLast: line.align === 'justify' ? 'justify' : undefined,
      color: line.color || defaultColor,
      lineHeight: 1.08,
      ...zonePositionStyle(offset, isSelected, lineSize),
    };

    const handleCommitPosition = (x: number, y: number) => {
      if (kind === 'cardTitleLine') {
        onUpdateCardTitleLinePosition?.(line.side, line.id, x, y);
      } else {
        onUpdateCardExtraLinePosition?.(line.id, x, y);
      }
    };

    const handleCommitBox = (patch: {
      offsetX?: number;
      offsetY?: number;
      width?: number;
      height?: number;
    }) => {
      if (kind === 'cardTitleLine') {
        onUpdateCardTitleLineBox?.(line.side, line.id, patch);
      } else {
        onUpdateCardExtraLineBox?.(line.id, patch);
      }
    };

    if (isStudioInteractive) {
      if (isSelected) {
        return (
          <div
            key={line.id}
            onClick={(e) => e.stopPropagation()}
            onPointerDown={(e) =>
              startCardDrag(e, dragKey, offset.x, offset.y, handleCommitPosition)
            }
            style={lineStyle}
            className={`relative rounded-[0.8mm] px-[1mm] py-0 cursor-grab active:cursor-grabbing ${
              isTitleBand && !isMinimalHeader
                ? 'bg-white/95 text-slate-900 ring-1 ring-emerald-400'
                : 'bg-emerald-50/90 text-slate-900 ring-1 ring-emerald-400'
            }`}
          >
            <div className="no-print absolute -top-[3.2mm] left-0 z-30">
              <button
                type="button"
                data-drag-handle="true"
                onClick={(e) => e.stopPropagation()}
                onPointerDown={(e) =>
                  startCardDrag(
                    e,
                    dragKey,
                    offset.x,
                    offset.y,
                    handleCommitPosition,
                    false
                  )
                }
                title="Glisser pour déplacer cette ligne"
                className="inline-flex items-center gap-[0.6mm] px-[1mm] py-[0.2mm] text-[4.4pt] font-semibold bg-emerald-600 text-white rounded shadow-sm cursor-grab active:cursor-grabbing select-none"
              >
                <Move className="w-[2mm] h-[2mm]" />
                <span>Déplacer</span>
              </button>
            </div>
            {(kind === 'cardTitleLine'
              ? Boolean(onUpdateCardTitleLineBox)
              : Boolean(onUpdateCardExtraLineBox)) &&
              renderResizeHandles(dragKey, offset, lineSize, handleCommitBox, {
                minWidth: 32,
                minHeight: 10,
              })}
            <input
              type="text"
              value={line.text}
              onChange={(e) => {
                if (kind === 'cardTitleLine') {
                  onUpdateCardTitleLineText?.(line.side, line.id, e.target.value);
                } else {
                  onUpdateCardExtraLineText?.(line.id, e.target.value);
                }
              }}
              placeholder="Saisir le texte..."
              style={{
                fontFamily: lineStyle.fontFamily,
                fontSize: lineStyle.fontSize,
                fontWeight: lineStyle.fontWeight,
                fontStyle: lineStyle.fontStyle,
                textDecoration: lineStyle.textDecoration,
                textTransform: lineStyle.textTransform,
                textAlign: lineStyle.textAlign,
                lineHeight: lineStyle.lineHeight,
              }}
              className="w-full bg-transparent outline-none text-slate-900"
            />
          </div>
        );
      }

      return (
        <button
          key={line.id}
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            onSelectZone?.(line.side === 'front' ? 'cardFront' : 'cardBack');
            onSelectPageElement?.({ kind, side: line.side, id: line.id });
          }}
          style={lineStyle}
          title="Cliquer pour modifier, déplacer, redimensionner ou supprimer"
          className={`${lineSize.width ? '' : 'w-full'} block rounded-[0.6mm] px-[0.6mm] transition-colors cursor-text ${
            isTitleBand && !isMinimalHeader
              ? 'hover:bg-white/15 hover:outline hover:outline-1 hover:outline-emerald-300/80'
              : 'hover:bg-emerald-50/60 hover:outline hover:outline-1 hover:outline-emerald-400/70'
          }`}
        >
          {renderCardText(line.text) || (
            <span className="opacity-60 italic font-normal">
              Ligne vide (cliquer pour modifier)
            </span>
          )}
        </button>
      );
    }

    if (!line.text.trim()) return null;
    return (
      <p
        key={line.id}
        style={lineStyle}
        className={line.align === 'justify' ? 'w-full' : 'truncate'}
      >
        {renderCardText(line.text)}
      </p>
    );
  };

  const renderDragHandle = (
    zone: CardStyledZoneKey,
    offset: { x: number; y: number },
    resizeOptions?: {
      anchorRight?: boolean;
      minWidth?: number;
      maxWidth?: number;
      minHeight?: number;
      maxHeight?: number;
    }
  ) => {
    if (!isStudioInteractive) return null;
    const size = getZoneSize(zone);
    return (
      <>
        {onUpdateCardZonePosition && (
          <div className="no-print absolute -top-[3.2mm] left-0 z-30">
            <button
              type="button"
              data-drag-handle="true"
              onClick={(e) => e.stopPropagation()}
              onPointerDown={(e) =>
                startCardDrag(
                  e,
                  `cardZone:${zone}`,
                  offset.x,
                  offset.y,
                  (x, y) => onUpdateCardZonePosition(zone, x, y),
                  false
                )
              }
              className="inline-flex items-center gap-[0.6mm] px-[1mm] py-[0.2mm] text-[4.4pt] font-semibold bg-emerald-600 text-white rounded shadow-sm cursor-grab active:cursor-grabbing select-none"
            >
              <Move className="w-[2mm] h-[2mm]" />
              <span>Déplacer</span>
            </button>
          </div>
        )}
        {onUpdateCardZoneBox &&
          renderResizeHandles(
            `cardZone:${zone}`,
            offset,
            size,
            (patch) => onUpdateCardZoneBox(zone, patch),
            resizeOptions
          )}
      </>
    );
  };

  const headerYearSelected =
    isStudioInteractive &&
    pageSelection?.kind === 'cardZone' &&
    pageSelection.zone === 'headerYear';
  const headerYearCustom = getZoneStyle('headerYear');
  const headerYearOffset = getZoneOffset('headerYear');
  const headerYearSize = getZoneSize('headerYear');

  const primaryLogoSizeMm = Math.min(
    14,
    Math.max(4, card.primaryLogoSizeMm ?? 7)
  );
  const primaryLogoSelected =
    isStudioInteractive &&
    pageSelection?.kind === 'cardZone' &&
    pageSelection.zone === 'primaryLogo';
  const primaryLogoOffset = getZoneOffset('primaryLogo');
  const primaryLogoSize = getZoneSize('primaryLogo');

  const facultyLogoSrc = resolveAssetUrl(
    resolveCardFacultyLogo(record, header)
  );
  const facultyLogoSizeMm = Math.min(
    14,
    Math.max(4, card.facultyLogoSizeMm ?? 7)
  );
  const facultyLogoSelected =
    isStudioInteractive &&
    pageSelection?.kind === 'cardZone' &&
    pageSelection.zone === 'facultyLogo';
  const facultyLogoOffset = getZoneOffset('facultyLogo');
  const facultyLogoSize = getZoneSize('facultyLogo');

  const headerBand = (
    <div
      onClick={(e) => {
        if (!onSelectZone) return;
        e.stopPropagation();
        onSelectZone('header');
        if (isStudioInteractive) {
          onSelectPageElement?.(null);
        }
      }}
      className="flex items-center gap-[2mm] px-[3mm] py-[1mm] relative"
      style={headerBandStyle}
    >
      {header.showLogo && header.logoUrl && (
        <div
          onClick={(e) => {
            if (!isStudioInteractive) return;
            e.stopPropagation();
            onSelectZone?.('header');
            onSelectPageElement?.({ kind: 'cardZone', zone: 'primaryLogo' });
          }}
          onPointerDown={(e) => {
            if (!primaryLogoSelected || !onUpdateCardZonePosition) return;
            startCardDrag(
              e,
              'cardZone:primaryLogo',
              primaryLogoOffset.x,
              primaryLogoOffset.y,
              (x, y) => onUpdateCardZonePosition('primaryLogo', x, y),
              false
            );
          }}
          style={{
            width: primaryLogoSize.width
              ? `${primaryLogoSize.width}px`
              : `${primaryLogoSizeMm}mm`,
            height: primaryLogoSize.height
              ? `${primaryLogoSize.height}px`
              : `${primaryLogoSizeMm}mm`,
            ...zonePositionStyle(
              primaryLogoOffset,
              primaryLogoSelected,
              primaryLogoSize
            ),
          }}
          className={`shrink-0 rounded-[1mm] bg-white/90 p-[0.4mm] flex items-center justify-center ${
            primaryLogoSelected
              ? 'ring-1 ring-emerald-300 cursor-grab active:cursor-grabbing'
              : isStudioInteractive
                ? 'hover:outline hover:outline-1 hover:outline-emerald-300/80 cursor-pointer'
                : ''
          }`}
        >
          {primaryLogoSelected &&
            renderDragHandle('primaryLogo', primaryLogoOffset, {
              minWidth: 16,
              minHeight: 16,
            })}
          <img
            src={resolveAssetUrl(header.logoUrl)}
            alt="Logo"
            referrerPolicy="no-referrer"
            className="w-full h-full object-contain pointer-events-none select-none"
          />
        </div>
      )}
      <div className="min-w-0 flex-1 space-y-[0.15mm]">
        {frontTitleLines.map((line, idx) =>
          renderEditableCardLine(line, idx, true, 'cardTitleLine')
        )}
        {isStudioInteractive && onAddCardTitleLine && (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onSelectZone?.('cardFront');
              onAddCardTitleLine('front');
            }}
            className={`no-print inline-flex items-center gap-[0.6mm] px-[1.2mm] py-[0.2mm] text-[4.5pt] font-medium rounded border border-dashed transition-colors ${
              isMinimalHeader
                ? 'border-slate-300 text-slate-600 hover:border-emerald-400 hover:text-emerald-700'
                : 'border-white/45 text-white/90 hover:bg-white/15'
            }`}
          >
            <Plus className="w-[2mm] h-[2mm]" /> Ligne d’en-tête
          </button>
        )}
      </div>
      {card.showHeaderYear !== false && (
        <div
          onClick={(e) => {
            if (!isStudioInteractive) return;
            e.stopPropagation();
            onSelectZone?.('cardFront');
            onSelectPageElement?.({ kind: 'cardZone', zone: 'headerYear' });
          }}
          onPointerDown={(e) => {
            if (!headerYearSelected || !onUpdateCardZonePosition) return;
            startCardDrag(
              e,
              'cardZone:headerYear',
              headerYearOffset.x,
              headerYearOffset.y,
              (x, y) => onUpdateCardZonePosition('headerYear', x, y),
              false
            );
          }}
          style={{
            fontFamily: headerYearCustom.fontFamily
              ? resolveHeaderFontStack(headerYearCustom.fontFamily)
              : undefined,
            fontSize: headerYearCustom.fontSize
              ? `${headerYearCustom.fontSize}px`
              : undefined,
            fontWeight:
              headerYearCustom.bold !== undefined
                ? headerYearCustom.bold
                  ? 700
                  : 400
                : undefined,
            fontStyle: headerYearCustom.italic ? 'italic' : undefined,
            textDecoration: headerYearCustom.underline ? 'underline' : undefined,
            textTransform: headerYearCustom.uppercase ? 'uppercase' : undefined,
            textAlign: headerYearCustom.align || 'right',
            textAlignLast:
              headerYearCustom.align === 'justify' ? 'justify' : undefined,
            ...zonePositionStyle(headerYearOffset, headerYearSelected, headerYearSize),
          }}
          className={`ml-auto text-[5pt] font-mono tabular-nums text-right leading-tight shrink-0 ${
            isMinimalHeader ? 'text-slate-600' : 'text-white/90'
          } ${
            headerYearSelected
              ? 'ring-1 ring-emerald-300 bg-emerald-500/20 rounded px-[0.8mm] cursor-grab active:cursor-grabbing'
              : isStudioInteractive
                ? 'hover:outline hover:outline-1 hover:outline-emerald-300/80 rounded px-[0.6mm] cursor-pointer'
                : ''
          }`}
        >
          {headerYearSelected &&
            renderDragHandle('headerYear', headerYearOffset, {
              anchorRight: true,
              minWidth: 28,
            })}
          {renderEditableLabel('headerYearLabel', 'headerYearLabel', '', undefined, {
            lightOnDark: !isMinimalHeader,
          })}
          <p
            className="font-bold text-[6.5pt]"
            style={isMinimalHeader ? { color: card.headerColor } : undefined}
          >
            {record.annee}
          </p>
        </div>
      )}
      {card.showFacultyLogo && facultyLogoSrc && (
        <div
          onClick={(e) => {
            if (!isStudioInteractive) return;
            e.stopPropagation();
            onSelectZone?.('header');
            onSelectPageElement?.({ kind: 'cardZone', zone: 'facultyLogo' });
          }}
          onPointerDown={(e) => {
            if (!facultyLogoSelected || !onUpdateCardZonePosition) return;
            startCardDrag(
              e,
              'cardZone:facultyLogo',
              facultyLogoOffset.x,
              facultyLogoOffset.y,
              (x, y) => onUpdateCardZonePosition('facultyLogo', x, y),
              false
            );
          }}
          style={{
            width: facultyLogoSize.width
              ? `${facultyLogoSize.width}px`
              : `${facultyLogoSizeMm}mm`,
            height: facultyLogoSize.height
              ? `${facultyLogoSize.height}px`
              : `${facultyLogoSizeMm}mm`,
            ...zonePositionStyle(
              facultyLogoOffset,
              facultyLogoSelected,
              facultyLogoSize
            ),
          }}
          className={`shrink-0 rounded-[1mm] bg-white/90 p-[0.4mm] flex items-center justify-center ${
            card.showHeaderYear === false ? 'ml-auto' : ''
          } ${
            facultyLogoSelected
              ? 'ring-1 ring-emerald-300 cursor-grab active:cursor-grabbing'
              : isStudioInteractive
                ? 'hover:outline hover:outline-1 hover:outline-emerald-300/80 cursor-pointer'
                : ''
          }`}
        >
          {facultyLogoSelected &&
            renderDragHandle('facultyLogo', facultyLogoOffset, {
              anchorRight: true,
              minWidth: 16,
              minHeight: 16,
            })}
          <img
            src={facultyLogoSrc}
            alt={`Logo ${record.faculte || 'faculté'}`}
            referrerPolicy="no-referrer"
            className="w-full h-full object-contain pointer-events-none select-none"
          />
        </div>
      )}
    </div>
  );

  const photoShapeClass = showFrontQr
    ? photoShape === 'circle'
      ? 'rounded-full w-[20mm] h-[20mm]'
      : photoShape === 'rect'
        ? 'rounded-none w-[19mm] h-[25mm]'
        : 'rounded-[1.2mm] w-[19mm] h-[25mm]'
    : photoShape === 'circle'
      ? 'rounded-full w-[24mm] h-[24mm]'
      : photoShape === 'rect'
        ? 'rounded-none w-[23mm] h-[30mm]'
        : 'rounded-[1.4mm] w-[23mm] h-[30mm]';

  const photoSelected =
    isStudioInteractive &&
    pageSelection?.kind === 'cardZone' &&
    pageSelection.zone === 'photo';
  const photoOffset = getZoneOffset('photo');
  const photoSize = getZoneSize('photo');

  const photoElement = card.showPhoto && (
    <div
      className={`shrink-0 ${photoShapeClass} relative ${
        photoSelected
          ? 'ring-2 ring-emerald-400 cursor-grab active:cursor-grabbing'
          : isStudioInteractive
            ? 'hover:ring-1 hover:ring-emerald-300 cursor-pointer'
            : ''
      }`}
      style={{
        border: `0.3mm solid ${appearance.accentColor}55`,
        backgroundColor: '#f1f5f9',
        ...zonePositionStyle(photoOffset, photoSelected, photoSize),
        height: photoSize.height ? `${photoSize.height}px` : undefined,
      }}
      onClick={(e) => {
        if (isStudioInteractive) {
          e.stopPropagation();
          onSelectZone?.('cardPhoto');
          onSelectPageElement?.({ kind: 'cardZone', zone: 'photo' });
          return;
        }
        if (!onSelectZone) return;
        e.stopPropagation();
        onSelectZone('cardPhoto');
      }}
      onPointerDown={(e) => {
        if (!photoSelected || !onUpdateCardZonePosition) return;
        startCardDrag(
          e,
          'cardZone:photo',
          photoOffset.x,
          photoOffset.y,
          (x, y) => onUpdateCardZonePosition('photo', x, y),
          false
        );
      }}
    >
      {photoSelected &&
        renderDragHandle('photo', photoOffset, {
          minWidth: 32,
          minHeight: 32,
          anchorRight: photoPosition === 'right',
        })}
      <div className="w-full h-full overflow-hidden rounded-[inherit] flex items-center justify-center text-center">
        {record.photo ? (
          <img
            src={record.photo}
            alt={`Photo de ${record.nom}`}
            className="w-full h-full object-cover object-top pointer-events-none"
          />
        ) : (
          <span className="text-[4.6pt] text-slate-400 px-[1mm] leading-tight">
            {card.photoHint || 'Photo'}
          </span>
        )}
      </div>
    </div>
  );

  const renderFieldGridRows = (
    rows: CardGridRow[],
    layoutMode: '2col' | '1col',
    fontFamily: string | undefined,
    fontSizePt: number,
    labelSizePt: number,
    sideMode: 'front' | 'back'
  ) => {
    const forceShowFields = card.showEmptyFields !== false;
    return (
      <div
        className={layoutMode === '1col' ? 'space-y-[0.6mm]' : 'space-y-[0.7mm]'}
        style={{
          fontFamily: fontFamily || undefined,
          fontSize: `${fontSizePt}pt`,
        }}
      >
        {rows.map((row) => {
          const hasVisibleContent =
            forceShowFields ||
            row.cellsByCol.some((cell) =>
              cell.items.some((item) => !item.empty)
            );
          if (layoutMode === '1col' && row.columnCount === 1) {
            const singleCellItems = forceShowFields
              ? (row.cellsByCol[0]?.items ?? [])
              : (row.cellsByCol[0]?.items.filter((item) => !item.empty) ?? []);
            if (singleCellItems.length === 0) {
              return (
                <div
                  key={`${sideMode}-row-${row.rowNumber}`}
                  className="leading-[1.15] invisible select-none"
                  aria-hidden="true"
                >
                  &nbsp;
                </div>
              );
            }
            return (
              <div
                key={`${sideMode}-row-${row.rowNumber}`}
                className="space-y-[0.35mm]"
              >
                {singleCellItems.map((item) => (
                  <div
                    key={item.id}
                    className="flex items-baseline gap-[1.2mm] leading-[1.2]"
                  >
                    {renderEditableLabel(
                      `${sideMode}-1col-${item.id}`,
                      item.id,
                      'text-slate-500 shrink-0 w-[16mm] truncate',
                      { fontSize: `${labelSizePt}pt` },
                      { inline: true }
                    )}
                    <span
                      className={`truncate ${
                        item.empty
                          ? 'text-slate-400 font-mono italic'
                          : item.id === 'numInscription' ||
                            item.id === 'reference' ||
                            item.id === 'numeroCin'
                            ? 'font-mono font-semibold'
                            : 'font-semibold'
                      }`}
                    >
                      {item.empty ? '—' : item.value}
                    </span>
                  </div>
                ))}
              </div>
            );
          }

          return (
            <div
              key={`${sideMode}-row-${row.rowNumber}`}
              className="grid gap-x-[2mm] gap-y-[0.55mm] leading-[1.16]"
              style={{
                gridTemplateColumns: `repeat(${row.columnCount}, minmax(0, 1fr))`,
              }}
            >
              {!hasVisibleContent ? (
                <div
                  className="min-w-0 invisible select-none leading-[1.05]"
                  aria-hidden="true"
                >
                  <p
                    className="leading-none"
                    style={{ fontSize: `${labelSizePt}pt` }}
                  >
                    &nbsp;
                  </p>
                  <p className="leading-[1.05]">&nbsp;</p>
                </div>
              ) : (
                row.cellsByCol.map((cell) => {
                  const cellItems = forceShowFields
                    ? cell.items
                    : cell.items.filter((item) => !item.empty);
                  return (
                    <div
                      key={`${sideMode}-cell-${row.rowNumber}-${cell.col}`}
                      className="min-w-0 space-y-[0.2mm]"
                    >
                      {cellItems.map((item) => (
                        <div key={item.id} className="min-w-0">
                          {renderEditableLabel(
                            `${sideMode}-2col-${item.id}`,
                            item.id,
                            'uppercase text-slate-500 leading-none truncate',
                            { fontSize: `${labelSizePt}pt` }
                          )}
                          <p
                            className={`leading-[1.1] truncate ${
                              item.empty
                                ? 'text-slate-400 font-mono italic'
                                : item.id === 'numInscription' ||
                                  item.id === 'reference' ||
                                  item.id === 'numeroCin'
                                  ? 'font-mono font-semibold'
                                  : item.id === 'niveau' ||
                                      item.id === 'mention' ||
                                      sideMode === 'back'
                                    ? 'font-semibold'
                                    : ''
                            }`}
                          >
                            {item.empty ? '—' : item.value}
                          </p>
                        </div>
                      ))}
                    </div>
                  );
                })
              )}
            </div>
          );
        })}
      </div>
    );
  };

  const footerLeftText = card.footerText?.trim()
    ? card.footerText
    : !isEmptyDocumentValue(record.faculte)
      ? record.faculte
      : '';

  const studentNameSelected =
    isStudioInteractive &&
    pageSelection?.kind === 'cardZone' &&
    pageSelection.zone === 'studentName';
  const studentNameCustom = getZoneStyle('studentName');
  const studentNameOffset = getZoneOffset('studentName');
  const studentNameSize = getZoneSize('studentName');

  const footerSelected =
    isStudioInteractive &&
    pageSelection?.kind === 'cardZone' &&
    pageSelection.zone === 'footer';
  const footerCustom = getZoneStyle('footer');
  const footerOffset = getZoneOffset('footer');
  const footerSize = getZoneSize('footer');

  const validitySelected =
    isStudioInteractive &&
    pageSelection?.kind === 'cardZone' &&
    pageSelection.zone === 'validity';
  const validityCustom = getZoneStyle('validity');
  const validityOffset = getZoneOffset('validity');
  const validitySize = getZoneSize('validity');

  const signatureSelected =
    isStudioInteractive &&
    pageSelection?.kind === 'cardZone' &&
    pageSelection.zone === 'signature';
  const signatureCustom = getZoneStyle('signature');
  const signatureOffset = getZoneOffset('signature');
  const signatureSize = getZoneSize('signature');

  const qrSelected =
    isStudioInteractive &&
    pageSelection?.kind === 'cardZone' &&
    pageSelection.zone === 'qr';
  const qrOffset = getZoneOffset('qr');
  const qrSize = getZoneSize('qr');
  const customQrPx =
    qrSize.width || qrSize.height
      ? Math.max(
          28,
          Math.min(120, Math.round(qrSize.width || qrSize.height || 0))
        )
      : 0;

  const backIdSelected =
    isStudioInteractive &&
    pageSelection?.kind === 'cardZone' &&
    pageSelection.zone === 'backId';
  const backIdCustom = getZoneStyle('backId');
  const backIdOffset = getZoneOffset('backId');
  const backIdSize = getZoneSize('backId');

  const backNoteSelected =
    isStudioInteractive &&
    pageSelection?.kind === 'cardZone' &&
    pageSelection.zone === 'backNote';
  const backNoteCustom = getZoneStyle('backNote');
  const backNoteOffset = getZoneOffset('backNote');
  const backNoteSize = getZoneSize('backNote');

  const legalSelected =
    isStudioInteractive &&
    pageSelection?.kind === 'cardZone' &&
    pageSelection.zone === 'legalMention';
  const legalCustom = getZoneStyle('legalMention');
  const legalOffset = getZoneOffset('legalMention');
  const legalSize = getZoneSize('legalMention');

  return (
    <div className={`${FONT_CLASS[appearance.fontFamily]} space-y-[6mm]`}>
      {/* ---------- RECTO ---------- */}
      {side !== 'back' && (
        <section
          className={`${cardBase} ${radius} ${
            onSelectZone ? 'cursor-pointer' : ''
          } ${activeZone === 'cardFront' ? 'ring-2 ring-blue-500 ring-offset-2' : ''}`}
          style={cardStyle}
          onClick={() => {
            onSelectZone?.('cardFront');
            if (isStudioInteractive) {
              onSelectPageElement?.(null);
            }
          }}
        >
          {blocks.watermark && appearance.watermarkText && (
            <span
              aria-hidden="true"
              className="pointer-events-none select-none absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 -rotate-[24deg] whitespace-nowrap font-black uppercase"
              style={{
                color: appearance.accentColor,
                opacity: appearance.watermarkOpacity,
                fontSize: '9mm',
              }}
            >
              {appearance.watermarkText}
            </span>
          )}

          {blocks.header && headerBand}

          <div className="flex items-center gap-[2.5mm] px-[3mm] py-[1.1mm] flex-1 min-h-0">
            {photoPosition === 'left' && photoElement}

            <div className="min-w-0 flex-1 space-y-[0.85mm]">
              {card.showStudentName !== false && (
                <div
                  onClick={(e) => {
                    if (!isStudioInteractive) return;
                    e.stopPropagation();
                    onSelectZone?.('cardFront');
                    onSelectPageElement?.({
                      kind: 'cardZone',
                      zone: 'studentName',
                    });
                  }}
                  onPointerDown={(e) => {
                    if (!studentNameSelected || !onUpdateCardZonePosition) return;
                    startCardDrag(
                      e,
                      'cardZone:studentName',
                      studentNameOffset.x,
                      studentNameOffset.y,
                      (x, y) => onUpdateCardZonePosition('studentName', x, y),
                      false
                    );
                  }}
                  style={zonePositionStyle(
                    studentNameOffset,
                    studentNameSelected,
                    studentNameSize
                  )}
                  className={`relative rounded-[0.6mm] ${
                    studentNameSelected
                      ? 'bg-emerald-50/75 ring-1 ring-emerald-400 px-[0.8mm] cursor-grab active:cursor-grabbing'
                      : isStudioInteractive
                        ? 'hover:bg-emerald-50/40 hover:outline hover:outline-1 hover:outline-emerald-300/70 px-[0.4mm] cursor-pointer'
                        : ''
                  }`}
                >
                  {studentNameSelected &&
                    renderDragHandle('studentName', studentNameOffset)}
                  {renderEditableLabel(
                    'studentName',
                    'studentName',
                    'text-[5pt] uppercase tracking-wide text-slate-500 leading-none'
                  )}
                  <p
                    className={`text-[8.6pt] font-bold leading-[1.1] ${
                      studentNameCustom.align === 'justify' ? 'w-full' : 'truncate'
                    }`}
                    style={{
                      fontFamily: studentNameCustom.fontFamily
                        ? resolveHeaderFontStack(studentNameCustom.fontFamily)
                        : undefined,
                      fontSize: studentNameCustom.fontSize
                        ? `${studentNameCustom.fontSize}px`
                        : undefined,
                      fontWeight:
                        studentNameCustom.bold !== undefined
                          ? studentNameCustom.bold
                            ? 700
                            : 400
                          : undefined,
                      fontStyle: studentNameCustom.italic ? 'italic' : undefined,
                      textDecoration: studentNameCustom.underline
                        ? 'underline'
                        : undefined,
                      textTransform: studentNameCustom.uppercase
                        ? 'uppercase'
                        : undefined,
                      textAlign: studentNameCustom.align || 'left',
                      textAlignLast:
                        studentNameCustom.align === 'justify'
                          ? 'justify'
                          : undefined,
                    }}
                  >
                    {record.nom} {record.prenom}
                  </p>
                </div>
              )}

              {renderFieldGridRows(
                frontGridRows,
                frontLayout,
                card.fieldsFontFamily,
                card.fieldsFontSizePt ?? 5.6,
                card.fieldsLabelSizePt ?? 4.5,
                'front'
              )}

              {frontExtraLines.length > 0 && (
                <div className="space-y-[0.2mm]">
                  {frontExtraLines.map((line, idx) =>
                    renderEditableCardLine(line, idx, false, 'cardExtraLine')
                  )}
                </div>
              )}

              {isStudioInteractive && onAddCardExtraLine && (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    onSelectZone?.('cardFront');
                    onAddCardExtraLine('front');
                  }}
                  className="no-print inline-flex items-center gap-[0.6mm] px-[1.4mm] py-[0.3mm] text-[4.6pt] font-medium text-slate-600 bg-white border border-dashed border-slate-300 rounded hover:border-emerald-400 hover:text-emerald-700 hover:bg-emerald-50/40 transition-colors"
                >
                  <Plus className="w-[2mm] h-[2mm]" /> Ajouter une ligne modifiable
                </button>
              )}

              <div className="flex items-center justify-between gap-[1.5mm] pt-[0.2mm]">
                {blocks.signature && (
                  <p
                    onClick={(e) => {
                      if (!isStudioInteractive) return;
                      e.stopPropagation();
                      onSelectZone?.('cardFront');
                      onSelectPageElement?.({
                        kind: 'cardZone',
                        zone: 'signature',
                      });
                    }}
                    onPointerDown={(e) => {
                      if (!signatureSelected || !onUpdateCardZonePosition) return;
                      startCardDrag(
                        e,
                        'cardZone:signature',
                        signatureOffset.x,
                        signatureOffset.y,
                        (x, y) => onUpdateCardZonePosition('signature', x, y),
                        false
                      );
                    }}
                    style={{
                      fontFamily: signatureCustom.fontFamily
                        ? resolveHeaderFontStack(signatureCustom.fontFamily)
                        : undefined,
                      fontSize: signatureCustom.fontSize
                        ? `${signatureCustom.fontSize}px`
                        : undefined,
                      fontWeight: signatureCustom.bold ? 700 : undefined,
                      fontStyle: signatureCustom.italic ? 'italic' : undefined,
                      textDecoration: signatureCustom.underline
                        ? 'underline'
                        : undefined,
                      textTransform: signatureCustom.uppercase
                        ? 'uppercase'
                        : undefined,
                      textAlign: signatureCustom.align || 'left',
                      textAlignLast:
                        signatureCustom.align === 'justify'
                          ? 'justify'
                          : undefined,
                      ...zonePositionStyle(
                        signatureOffset,
                        signatureSelected,
                        signatureSize
                      ),
                    }}
                    className={`relative text-[4.6pt] text-slate-500 leading-tight ${
                      signatureSize.width ? '' : 'truncate'
                    } ${
                      signatureSelected
                        ? 'bg-emerald-50/80 ring-1 ring-emerald-400 rounded px-[0.6mm] cursor-grab active:cursor-grabbing'
                        : isStudioInteractive
                          ? 'hover:bg-emerald-50/40 rounded px-[0.4mm] cursor-pointer'
                          : ''
                    }`}
                  >
                    {signatureSelected &&
                      renderDragHandle('signature', signatureOffset)}
                    {resolvedSignature.title}
                    {resolvedSignature.name ? ` · ${resolvedSignature.name}` : ''}
                  </p>
                )}
                {!showFrontQr && card.showValidity && validityEnd && (
                  <p
                    onClick={(e) => {
                      if (!isStudioInteractive) return;
                      e.stopPropagation();
                      onSelectZone?.('cardFront');
                      onSelectPageElement?.({
                        kind: 'cardZone',
                        zone: 'validity',
                      });
                    }}
                    onPointerDown={(e) => {
                      if (!validitySelected || !onUpdateCardZonePosition) return;
                      startCardDrag(
                        e,
                        'cardZone:validity',
                        validityOffset.x,
                        validityOffset.y,
                        (x, y) => onUpdateCardZonePosition('validity', x, y),
                        false
                      );
                    }}
                    style={{
                      fontFamily: validityCustom.fontFamily
                        ? resolveHeaderFontStack(validityCustom.fontFamily)
                        : undefined,
                      fontSize: validityCustom.fontSize
                        ? `${validityCustom.fontSize}px`
                        : undefined,
                      fontWeight: validityCustom.bold ? 700 : undefined,
                      fontStyle: validityCustom.italic ? 'italic' : undefined,
                      textDecoration: validityCustom.underline
                        ? 'underline'
                        : undefined,
                      textTransform: validityCustom.uppercase
                        ? 'uppercase'
                        : undefined,
                      ...zonePositionStyle(
                        validityOffset,
                        validitySelected,
                        validitySize
                      ),
                    }}
                    className={`relative text-[4.6pt] font-mono text-slate-600 leading-tight shrink-0 ${
                      validitySelected
                        ? 'bg-emerald-50/80 ring-1 ring-emerald-400 rounded px-[0.6mm] cursor-grab active:cursor-grabbing'
                        : isStudioInteractive
                          ? 'hover:bg-emerald-50/40 rounded px-[0.4mm] cursor-pointer'
                          : ''
                    }`}
                  >
                    {validitySelected &&
                      renderDragHandle('validity', validityOffset, {
                        anchorRight: true,
                      })}
                    Valable {validityStart}–{validityEnd}
                  </p>
                )}
              </div>
            </div>

            {photoPosition === 'right' && photoElement}

            {showFrontQr && (
              <div
                className={`relative shrink-0 flex flex-col items-center justify-between ${
                  qrSelected
                    ? 'ring-1 ring-emerald-400 bg-emerald-50/50 rounded p-[0.3mm] cursor-grab active:cursor-grabbing'
                    : isStudioInteractive
                      ? 'hover:ring-1 hover:ring-emerald-300 rounded p-[0.2mm] cursor-pointer'
                      : ''
                }`}
                style={zonePositionStyle(qrOffset, qrSelected, qrSize)}
                onClick={(e) => {
                  if (isStudioInteractive) {
                    e.stopPropagation();
                    onSelectZone?.('qr');
                    onSelectPageElement?.({ kind: 'cardZone', zone: 'qr' });
                    return;
                  }
                  if (!onSelectZone) return;
                  e.stopPropagation();
                  onSelectZone('qr');
                }}
                onPointerDown={(e) => {
                  if (!qrSelected || !onUpdateCardZonePosition) return;
                  startCardDrag(
                    e,
                    'cardZone:qr',
                    qrOffset.x,
                    qrOffset.y,
                    (x, y) => onUpdateCardZonePosition('qr', x, y),
                    false
                  );
                }}
              >
                {qrSelected &&
                  renderDragHandle('qr', qrOffset, {
                    anchorRight: true,
                    minWidth: 32,
                    minHeight: 32,
                  })}
                <div className="bg-white p-[0.6mm] rounded-[0.8mm]">
                  <QrCodeCanvas
                    value={qrPayload}
                    size={customQrPx ? Math.max(28, customQrPx - 6) : frontQrSize}
                  />
                </div>
                {card.showValidity && validityEnd && (
                  <p className="text-[4.4pt] text-slate-600 text-center leading-tight mt-[0.6mm]">
                    Valable
                    <br />
                    {validityStart}–{validityEnd}
                  </p>
                )}
              </div>
            )}
          </div>

          {card.showFooter !== false && (
            <div
              onClick={(e) => {
                if (!isStudioInteractive) return;
                e.stopPropagation();
                onSelectZone?.('cardFront');
                onSelectPageElement?.({ kind: 'cardZone', zone: 'footer' });
              }}
              onPointerDown={(e) => {
                if (!footerSelected || !onUpdateCardZonePosition) return;
                startCardDrag(
                  e,
                  'cardZone:footer',
                  footerOffset.x,
                  footerOffset.y,
                  (x, y) => onUpdateCardZonePosition('footer', x, y)
                );
              }}
              className={`px-[3mm] py-[0.7mm] text-[4.6pt] flex items-center justify-between gap-[2mm] relative ${
                footerSelected
                  ? 'ring-1 ring-emerald-400 cursor-grab active:cursor-grabbing'
                  : isStudioInteractive
                    ? 'hover:outline hover:outline-1 hover:outline-emerald-300/80 cursor-pointer'
                    : ''
              }`}
              style={{
                backgroundColor: `${card.headerColor}12`,
                ...zonePositionStyle(footerOffset, footerSelected, footerSize),
              }}
            >
              {footerSelected && renderDragHandle('footer', footerOffset)}
              {isStudioInteractive && footerSelected ? (
                <input
                  type="text"
                  value={card.footerText ?? ''}
                  onChange={(e) =>
                    onUpdateCardZoneText?.('footer', e.target.value)
                  }
                  placeholder={
                    !isEmptyDocumentValue(record.faculte)
                      ? record.faculte
                      : 'Pied de carte...'
                  }
                  style={{
                    fontFamily: footerCustom.fontFamily
                      ? resolveHeaderFontStack(footerCustom.fontFamily)
                      : undefined,
                    fontSize: footerCustom.fontSize
                      ? `${footerCustom.fontSize}px`
                      : undefined,
                    fontWeight: footerCustom.bold ? 700 : undefined,
                    fontStyle: footerCustom.italic ? 'italic' : undefined,
                    textDecoration: footerCustom.underline
                      ? 'underline'
                      : undefined,
                    textTransform: footerCustom.uppercase
                      ? 'uppercase'
                      : undefined,
                    textAlign: footerCustom.align || 'left',
                    textAlignLast:
                      footerCustom.align === 'justify' ? 'justify' : undefined,
                  }}
                  className="flex-1 min-w-0 bg-white/90 text-slate-900 rounded px-[0.8mm] outline-none"
                />
              ) : (
                <span
                  className={`flex-1 ${
                    footerCustom.align === 'justify' ? 'w-full' : 'truncate'
                  }`}
                  style={{
                    fontFamily: footerCustom.fontFamily
                      ? resolveHeaderFontStack(footerCustom.fontFamily)
                      : undefined,
                    fontSize: footerCustom.fontSize
                      ? `${footerCustom.fontSize}px`
                      : undefined,
                    fontWeight: footerCustom.bold ? 700 : undefined,
                    fontStyle: footerCustom.italic ? 'italic' : undefined,
                    textDecoration: footerCustom.underline
                      ? 'underline'
                      : undefined,
                    textTransform: footerCustom.uppercase
                      ? 'uppercase'
                      : undefined,
                    textAlign: footerCustom.align || 'left',
                    textAlignLast:
                      footerCustom.align === 'justify' ? 'justify' : undefined,
                  }}
                >
                  {footerLeftText}
                </span>
              )}
              <span className="font-mono tabular-nums shrink-0">
                {record.reference ? `Réf. ${record.reference}` : ''}
              </span>
            </div>
          )}
        </section>
      )}

      {/* ---------- VERSO ---------- */}
      {side !== 'front' && (
        <section
          className={`${cardBase} ${radius} ${
            onSelectZone ? 'cursor-pointer' : ''
          } ${activeZone === 'cardBack' ? 'ring-2 ring-blue-500 ring-offset-2' : ''}`}
          style={cardStyle}
          onClick={() => {
            onSelectZone?.('cardBack');
            if (isStudioInteractive) {
              onSelectPageElement?.(null);
            }
          }}
        >
          {blocks.header && (
            <div
              className="flex items-center justify-between gap-[2mm] px-[3mm] py-[1mm] relative"
              style={headerBandStyle}
            >
              <div className="min-w-0 flex-1 space-y-[0.15mm]">
                {backTitleLines.map((line, idx) =>
                  renderEditableCardLine(line, idx, true, 'cardTitleLine')
                )}
                {isStudioInteractive && onAddCardTitleLine && (
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      onSelectZone?.('cardBack');
                      onAddCardTitleLine('back');
                    }}
                    className={`no-print inline-flex items-center gap-[0.6mm] px-[1.2mm] py-[0.2mm] text-[4.5pt] font-medium rounded border border-dashed transition-colors ${
                      isMinimalHeader
                        ? 'border-slate-300 text-slate-600 hover:border-emerald-400 hover:text-emerald-700'
                        : 'border-white/45 text-white/90 hover:bg-white/15'
                    }`}
                  >
                    <Plus className="w-[2mm] h-[2mm]" /> Ligne d’en-tête
                  </button>
                )}
              </div>
              {card.showBackId !== false && (
                <p
                  onClick={(e) => {
                    if (!isStudioInteractive) return;
                    e.stopPropagation();
                    onSelectZone?.('cardBack');
                    onSelectPageElement?.({ kind: 'cardZone', zone: 'backId' });
                  }}
                  onPointerDown={(e) => {
                    if (!backIdSelected || !onUpdateCardZonePosition) return;
                    startCardDrag(
                      e,
                      'cardZone:backId',
                      backIdOffset.x,
                      backIdOffset.y,
                      (x, y) => onUpdateCardZonePosition('backId', x, y),
                      false
                    );
                  }}
                  style={{
                    fontFamily: backIdCustom.fontFamily
                      ? resolveHeaderFontStack(backIdCustom.fontFamily)
                      : undefined,
                    fontSize: backIdCustom.fontSize
                      ? `${backIdCustom.fontSize}px`
                      : undefined,
                    fontWeight: backIdCustom.bold ? 700 : undefined,
                    fontStyle: backIdCustom.italic ? 'italic' : undefined,
                    textDecoration: backIdCustom.underline
                      ? 'underline'
                      : undefined,
                    textTransform: backIdCustom.uppercase
                      ? 'uppercase'
                      : undefined,
                    textAlign: backIdCustom.align || 'right',
                    textAlignLast:
                      backIdCustom.align === 'justify' ? 'justify' : undefined,
                    ...zonePositionStyle(backIdOffset, backIdSelected, backIdSize),
                  }}
                  className={`relative text-[5pt] font-mono tabular-nums shrink-0 ${
                    isMinimalHeader ? 'text-slate-600' : ''
                  } ${
                    backIdSelected
                      ? 'ring-1 ring-emerald-300 bg-emerald-500/20 rounded px-[0.6mm] cursor-grab active:cursor-grabbing'
                      : isStudioInteractive
                        ? 'hover:outline hover:outline-1 hover:outline-emerald-300/80 rounded px-[0.4mm] cursor-pointer'
                        : ''
                  }`}
                >
                  {backIdSelected &&
                    renderDragHandle('backId', backIdOffset, {
                      anchorRight: true,
                    })}
                  #{record.idEtudiant}
                </p>
              )}
            </div>
          )}

          <div className="flex gap-[2.5mm] px-[3mm] py-[1.6mm] flex-1 min-h-0">
            <div className="flex-1 min-w-0 space-y-[0.7mm]">
              {renderFieldGridRows(
                backGridRows,
                backLayout,
                card.backFieldsFontFamily || card.fieldsFontFamily,
                card.backFieldsFontSizePt ?? card.fieldsFontSizePt ?? 5.4,
                card.backFieldsLabelSizePt ?? card.fieldsLabelSizePt ?? 4.3,
                'back'
              )}
              {blocks.filiation && (record.nomPere || record.nomMere) && (
                <div className="text-[5pt] text-slate-600 leading-[1.1] pt-[0.15mm] truncate">
                  {record.nomPere ? `Père : ${record.nomPere}` : ''}
                  {record.nomPere && record.nomMere ? ' · ' : ''}
                  {record.nomMere ? `Mère : ${record.nomMere}` : ''}
                </div>
              )}

              {backExtraLines.length > 0 && (
                <div className="space-y-[0.2mm]">
                  {backExtraLines.map((line, idx) =>
                    renderEditableCardLine(line, idx, false, 'cardExtraLine')
                  )}
                </div>
              )}

              {isStudioInteractive && onAddCardExtraLine && (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    onSelectZone?.('cardBack');
                    onAddCardExtraLine('back');
                  }}
                  className="no-print inline-flex items-center gap-[0.6mm] px-[1.4mm] py-[0.3mm] text-[4.6pt] font-medium text-slate-600 bg-white border border-dashed border-slate-300 rounded hover:border-emerald-400 hover:text-emerald-700 hover:bg-emerald-50/40 transition-colors"
                >
                  <Plus className="w-[2mm] h-[2mm]" /> Ajouter une ligne modifiable
                </button>
              )}

              {card.showBackNote !== false && (card.backNote || isStudioInteractive) && (
                <div
                  onClick={(e) => {
                    if (!isStudioInteractive) return;
                    e.stopPropagation();
                    onSelectZone?.('cardBack');
                    onSelectPageElement?.({ kind: 'cardZone', zone: 'backNote' });
                  }}
                  onPointerDown={(e) => {
                    if (!backNoteSelected || !onUpdateCardZonePosition) return;
                    startCardDrag(
                      e,
                      'cardZone:backNote',
                      backNoteOffset.x,
                      backNoteOffset.y,
                      (x, y) => onUpdateCardZonePosition('backNote', x, y)
                    );
                  }}
                  style={zonePositionStyle(
                    backNoteOffset,
                    backNoteSelected,
                    backNoteSize
                  )}
                  className={`relative rounded-[0.6mm] ${
                    backNoteSelected
                      ? 'bg-emerald-50/80 ring-1 ring-emerald-400 p-[0.6mm] cursor-grab active:cursor-grabbing'
                      : isStudioInteractive
                        ? 'hover:bg-emerald-50/40 hover:outline hover:outline-1 hover:outline-emerald-300/70 p-[0.4mm] cursor-pointer'
                        : ''
                  }`}
                >
                  {backNoteSelected &&
                    renderDragHandle('backNote', backNoteOffset)}
                  {isStudioInteractive && backNoteSelected ? (
                    <textarea
                      rows={2}
                      value={card.backNote}
                      onChange={(e) =>
                        onUpdateCardZoneText?.('backNote', e.target.value)
                      }
                      placeholder="Consigne / Note du verso..."
                      style={{
                        fontFamily: backNoteCustom.fontFamily
                          ? resolveHeaderFontStack(backNoteCustom.fontFamily)
                          : undefined,
                        fontSize: backNoteCustom.fontSize
                          ? `${backNoteCustom.fontSize}px`
                          : '6px',
                        fontWeight: backNoteCustom.bold ? 700 : undefined,
                        fontStyle: backNoteCustom.italic ? 'italic' : undefined,
                        textDecoration: backNoteCustom.underline
                          ? 'underline'
                          : undefined,
                        textTransform: backNoteCustom.uppercase
                          ? 'uppercase'
                          : undefined,
                        textAlign: backNoteCustom.align || 'left',
                        textAlignLast:
                          backNoteCustom.align === 'justify' ? 'justify' : undefined,
                        minHeight: backNoteSize.height
                          ? `${Math.max(16, backNoteSize.height - 4)}px`
                          : undefined,
                      }}
                      className="w-full bg-white/90 text-slate-700 leading-[1.1] outline-none resize-none rounded px-[0.6mm]"
                    />
                  ) : (
                    <p
                      className={`text-[4.6pt] text-slate-500 leading-[1.1] pt-[0.15mm] ${
                        backNoteSize.height ? '' : 'line-clamp-3'
                      }`}
                      style={{
                        fontFamily: backNoteCustom.fontFamily
                          ? resolveHeaderFontStack(backNoteCustom.fontFamily)
                          : undefined,
                        fontSize: backNoteCustom.fontSize
                          ? `${backNoteCustom.fontSize}px`
                          : undefined,
                        fontWeight: backNoteCustom.bold ? 700 : undefined,
                        fontStyle: backNoteCustom.italic ? 'italic' : undefined,
                        textDecoration: backNoteCustom.underline
                          ? 'underline'
                          : undefined,
                        textTransform: backNoteCustom.uppercase
                          ? 'uppercase'
                          : undefined,
                        textAlign: backNoteCustom.align || 'left',
                        textAlignLast:
                          backNoteCustom.align === 'justify' ? 'justify' : undefined,
                      }}
                    >
                      {card.backNote}
                    </p>
                  )}
                </div>
              )}
            </div>

            <div className="shrink-0 flex flex-col items-center justify-between w-[23mm]">
              {showBackQr && (
                <div
                  className={`relative bg-white p-[0.8mm] rounded-[1mm] border border-slate-200/80 ${
                    qrSize.width ? 'self-end' : ''
                  } ${
                    qrSelected
                      ? 'ring-1 ring-emerald-400 cursor-grab active:cursor-grabbing'
                      : isStudioInteractive
                        ? 'hover:ring-1 hover:ring-emerald-300 cursor-pointer'
                        : ''
                  }`}
                  style={zonePositionStyle(qrOffset, qrSelected, qrSize)}
                  onClick={(e) => {
                    if (isStudioInteractive) {
                      e.stopPropagation();
                      onSelectZone?.('qr');
                      onSelectPageElement?.({ kind: 'cardZone', zone: 'qr' });
                      return;
                    }
                    if (!onSelectZone) return;
                    e.stopPropagation();
                    onSelectZone('qr');
                  }}
                  onPointerDown={(e) => {
                    if (!qrSelected || !onUpdateCardZonePosition) return;
                    startCardDrag(
                      e,
                      'cardZone:qr',
                      qrOffset.x,
                      qrOffset.y,
                      (x, y) => onUpdateCardZonePosition('qr', x, y),
                      false
                    );
                  }}
                >
                  {qrSelected &&
                    renderDragHandle('qr', qrOffset, {
                      anchorRight: true,
                      minWidth: 32,
                      minHeight: 32,
                    })}
                  <QrCodeCanvas
                    value={`${qrPayload}\nVERSO`}
                    size={customQrPx ? Math.max(28, customQrPx - 6) : backQrSize}
                    style={{
                      width: customQrPx
                        ? `${Math.max(28, customQrPx - 6)}px`
                        : `${backQrMm.toFixed(1)}mm`,
                      height: customQrPx
                        ? `${Math.max(28, customQrPx - 6)}px`
                        : `${backQrMm.toFixed(1)}mm`,
                    }}
                  />
                </div>
              )}
              {card.showValidity && validityEnd && (
                <p
                  onClick={(e) => {
                    if (!isStudioInteractive) return;
                    e.stopPropagation();
                    onSelectZone?.('cardBack');
                    onSelectPageElement?.({
                      kind: 'cardZone',
                      zone: 'validity',
                    });
                  }}
                  onPointerDown={(e) => {
                    if (!validitySelected || !onUpdateCardZonePosition) return;
                    startCardDrag(
                      e,
                      'cardZone:validity',
                      validityOffset.x,
                      validityOffset.y,
                      (x, y) => onUpdateCardZonePosition('validity', x, y),
                      false
                    );
                  }}
                  style={{
                    fontFamily: validityCustom.fontFamily
                      ? resolveHeaderFontStack(validityCustom.fontFamily)
                      : undefined,
                    fontSize: validityCustom.fontSize
                      ? `${validityCustom.fontSize}px`
                      : undefined,
                    fontWeight: validityCustom.bold ? 700 : undefined,
                    fontStyle: validityCustom.italic ? 'italic' : undefined,
                    textDecoration: validityCustom.underline
                      ? 'underline'
                      : undefined,
                    textTransform: validityCustom.uppercase
                      ? 'uppercase'
                      : undefined,
                    textAlign: validityCustom.align || 'center',
                    textAlignLast:
                      validityCustom.align === 'justify' ? 'justify' : undefined,
                    ...zonePositionStyle(
                      validityOffset,
                      validitySelected,
                      validitySize
                    ),
                  }}
                  className={`relative text-[4.2pt] font-mono text-slate-600 text-center leading-tight mt-[0.5mm] ${
                    validitySize.width ? 'self-end' : ''
                  } ${
                    validitySelected
                      ? 'bg-emerald-50/80 ring-1 ring-emerald-400 rounded px-[0.6mm] cursor-grab active:cursor-grabbing'
                      : isStudioInteractive
                        ? 'hover:bg-emerald-50/40 rounded px-[0.4mm] cursor-pointer'
                        : ''
                  }`}
                >
                  {validitySelected &&
                    renderDragHandle('validity', validityOffset, {
                      anchorRight: true,
                    })}
                  Valable {validityStart}–{validityEnd}
                </p>
              )}
              {blocks.signature && (
                <div
                  onClick={(e) => {
                    if (!isStudioInteractive) return;
                    e.stopPropagation();
                    onSelectZone?.('cardBack');
                    onSelectPageElement?.({
                      kind: 'cardZone',
                      zone: 'signature',
                    });
                  }}
                  onPointerDown={(e) => {
                    if (!signatureSelected || !onUpdateCardZonePosition) return;
                    startCardDrag(
                      e,
                      'cardZone:signature',
                      signatureOffset.x,
                      signatureOffset.y,
                      (x, y) => onUpdateCardZonePosition('signature', x, y),
                      false
                    );
                  }}
                  style={{
                    fontFamily: signatureCustom.fontFamily
                      ? resolveHeaderFontStack(signatureCustom.fontFamily)
                      : undefined,
                    fontSize: signatureCustom.fontSize
                      ? `${signatureCustom.fontSize}px`
                      : undefined,
                    fontWeight: signatureCustom.bold ? 700 : undefined,
                    fontStyle: signatureCustom.italic ? 'italic' : undefined,
                    textDecoration: signatureCustom.underline
                      ? 'underline'
                      : undefined,
                    textTransform: signatureCustom.uppercase
                      ? 'uppercase'
                      : undefined,
                    textAlign: signatureCustom.align || 'center',
                    textAlignLast:
                      signatureCustom.align === 'justify' ? 'justify' : undefined,
                    ...zonePositionStyle(
                      signatureOffset,
                      signatureSelected,
                      signatureSize
                    ),
                  }}
                  className={`relative text-center leading-tight mt-[0.2mm] flex flex-col justify-between ${
                    signatureSize.width ? 'self-end' : 'w-full'
                  } ${
                    signatureSelected
                      ? 'bg-emerald-50/80 ring-1 ring-emerald-400 rounded p-[0.4mm] cursor-grab active:cursor-grabbing'
                      : isStudioInteractive
                        ? 'hover:bg-emerald-50/40 rounded p-[0.2mm] cursor-pointer'
                        : ''
                  }`}
                >
                  {signatureSelected &&
                    renderDragHandle('signature', signatureOffset, {
                      anchorRight: true,
                      minWidth: 52,
                      minHeight: 28,
                    })}
                  <p className="text-[4.2pt] text-slate-600 font-medium">
                    {!tpl.signature.title ||
                    tpl.signature.title === 'Le Responsable de la Scolarité Centrale'
                      ? 'Chef Scolarité Centrale'
                      : tpl.signature.title}
                  </p>
                  {resolvedSignature.imageUrl ? (
                    <img
                      src={resolveAssetUrl(resolvedSignature.imageUrl)}
                      alt="Signature du Chef Scolarité"
                      referrerPolicy="no-referrer"
                      style={
                        signatureSize.height
                          ? {
                              maxHeight: `${Math.max(
                                18,
                                signatureSize.height - 24
                              )}px`,
                            }
                          : undefined
                      }
                      className="mx-auto my-[0.3mm] max-h-[7mm] w-auto object-contain pointer-events-none"
                    />
                  ) : null}
                  {resolvedSignature.name ? (
                    <div
                      className={`${
                        resolvedSignature.imageUrl ? 'mt-[0.2mm]' : 'mt-[1.4mm]'
                      } pt-[0.4mm] text-[4.4pt] font-semibold`}
                      style={{ borderTop: `0.2mm solid ${appearance.textColor}55` }}
                    >
                      {resolvedSignature.name}
                    </div>
                  ) : null}
                </div>
              )}
            </div>
          </div>

          {blocks.legalMention && (texts.legalMention || isStudioInteractive) && (
            <div
              onClick={(e) => {
                if (!isStudioInteractive) return;
                e.stopPropagation();
                onSelectZone?.('cardBack');
                onSelectPageElement?.({
                  kind: 'cardZone',
                  zone: 'legalMention',
                });
              }}
              onPointerDown={(e) => {
                if (!legalSelected || !onUpdateCardZonePosition) return;
                startCardDrag(
                  e,
                  'cardZone:legalMention',
                  legalOffset.x,
                  legalOffset.y,
                  (x, y) => onUpdateCardZonePosition('legalMention', x, y)
                );
              }}
              style={zonePositionStyle(legalOffset, legalSelected, legalSize)}
              className={`px-[3mm] pb-[0.7mm] relative ${
                legalSelected
                  ? 'bg-emerald-50/80 ring-1 ring-emerald-400 cursor-grab active:cursor-grabbing'
                  : isStudioInteractive
                    ? 'hover:bg-emerald-50/40 cursor-pointer'
                    : ''
              }`}
            >
              {legalSelected &&
                renderDragHandle('legalMention', legalOffset)}
              {isStudioInteractive && legalSelected ? (
                <input
                  type="text"
                  value={texts.legalMention}
                  onChange={(e) =>
                    onUpdateCardZoneText?.('legalMention', e.target.value)
                  }
                  placeholder="Mention légale..."
                  style={{
                    fontFamily: legalCustom.fontFamily
                      ? resolveHeaderFontStack(legalCustom.fontFamily)
                      : undefined,
                    fontSize: legalCustom.fontSize
                      ? `${legalCustom.fontSize}px`
                      : '5.5px',
                    fontWeight: legalCustom.bold ? 700 : undefined,
                    fontStyle: legalCustom.italic ? 'italic' : undefined,
                    textDecoration: legalCustom.underline
                      ? 'underline'
                      : undefined,
                    textTransform: legalCustom.uppercase
                      ? 'uppercase'
                      : undefined,
                    textAlign: legalCustom.align || 'center',
                    textAlignLast:
                      legalCustom.align === 'justify' ? 'justify' : undefined,
                  }}
                  className="w-full bg-white/90 text-slate-700 leading-tight outline-none rounded px-[0.6mm]"
                />
              ) : (
                <p
                  className={`text-[4pt] text-center text-slate-400 leading-tight ${
                    legalCustom.align === 'justify' ? 'w-full' : 'truncate'
                  }`}
                  style={{
                    fontFamily: legalCustom.fontFamily
                      ? resolveHeaderFontStack(legalCustom.fontFamily)
                      : undefined,
                    fontSize: legalCustom.fontSize
                      ? `${legalCustom.fontSize}px`
                      : undefined,
                    fontWeight: legalCustom.bold ? 700 : undefined,
                    fontStyle: legalCustom.italic ? 'italic' : undefined,
                    textDecoration: legalCustom.underline
                      ? 'underline'
                      : undefined,
                    textTransform: legalCustom.uppercase
                      ? 'uppercase'
                      : undefined,
                    textAlign: legalCustom.align || 'center',
                    textAlignLast:
                      legalCustom.align === 'justify' ? 'justify' : undefined,
                  }}
                >
                  {texts.legalMention}
                </p>
              )}
            </div>
          )}
        </section>
      )}
    </div>
  );
}
