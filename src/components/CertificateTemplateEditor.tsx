import { useEffect, useMemo, useRef, useState } from 'react';
import { resolveAssetUrl } from '../services/assetUrl';
import {
  ArrowDown,
  ArrowUp,
  Check,
  ChevronDown,
  ChevronUp,
  Eye,
  EyeOff,
  Image as ImageIcon,
  Layers,
  Palette,
  PenLine,
  Printer,
  QrCode,
  RotateCcw,
  Trash2,
  Type,
  Upload,
  Users,
} from 'lucide-react';
import {
  CARD_FRONT_FIELD_OPTIONS,
  CERTIFICATE_VARIABLES,
  DEFAULT_CARD_BACK_FIELDS,
  DEFAULT_CARD_FRONT_FIELDS,
  DEFAULT_CERTIFICATE_PHRASE,
  DEFAULT_DOCUMENT_TEMPLATES,
  DEFAULT_SECTION_ORDER,
  DOCUMENT_THEME_PRESETS,
  QR_PIXEL_SIZES,
  buildCertificateQrPayload,
  buildDocumentQrPayload,
  formatCardFieldCoordinate,
  getResolvedCardSignature,
  getResolvedCardTitleLines,
  getResolvedHeaderLines,
  mergeDocumentTemplate,
  nextCardFieldCoordinate,
  parseCardFieldCoordinate,
  sortCardFieldIdsByPosition,
  syncHeaderLegacyFields,
  updateTemplateCardTitleLines,
} from '../services/database';
import type { DocumentZoneTarget } from './CertificateDocument';
import {
  CardHeaderStyle,
  CardPhotoPosition,
  CardPhotoShape,
  CardPrintMode,
  CardQrPlacement,
  CardSheetLayout,
  CertificateSectionKey,
  DocumentFontFamily,
  DocumentKind,
  DocumentTemplate,
  EnrichedInscription,
  HeaderLayoutMode,
  HorizontalAlign,
  PageElementSelection,
  QrContentMode,
  QrPosition,
  QrSize,
} from '../types/scolarite';

const SECTION_META: Record<
  CertificateSectionKey,
  { label: string; blockKey?: keyof DocumentTemplate['blocks'] }
> = {
  reference: { label: 'Référence & Matricule', blockKey: 'reference' },
  title: { label: 'Titre du document', blockKey: 'title' },
  body: { label: 'Corps rédigé', blockKey: 'identity' },
  signatureQr: { label: 'Signature & QR Code', blockKey: 'signature' },
  footer: { label: 'Pied de page (adresse / contacts)' },
  legalMention: { label: 'Mention légale', blockKey: 'legalMention' },
};

function moveItem<T>(list: T[], index: number, delta: -1 | 1): T[] {
  const nextIndex = index + delta;
  if (nextIndex < 0 || nextIndex >= list.length) return list;
  const copy = [...list];
  const [removed] = copy.splice(index, 1);
  copy.splice(nextIndex, 0, removed);
  return copy;
}

function SectionOrderManager({
  template,
  patchSection,
  onFocusZone,
}: {
  template: DocumentTemplate;
  patchSection: <K extends keyof DocumentTemplate>(
    key: K,
    value: Partial<DocumentTemplate[K]>
  ) => void;
  onFocusZone?: (section: CertificateSectionKey) => void;
}) {
  const order =
    template.layout?.sectionOrder?.length > 0
      ? template.layout.sectionOrder
      : DEFAULT_SECTION_ORDER;

  const isSectionVisible = (key: CertificateSectionKey): boolean => {
    if (key === 'footer') return template.footer.showFooter;
    if (key === 'signatureQr') {
      return template.blocks.signature || (template.blocks.qr && template.qr.enabled);
    }
    const blockKey = SECTION_META[key]?.blockKey;
    return blockKey ? template.blocks[blockKey] : true;
  };

  const toggleSection = (key: CertificateSectionKey) => {
    if (key === 'footer') {
      patchSection('footer', { showFooter: !template.footer.showFooter });
      return;
    }
    if (key === 'signatureQr') {
      patchSection('blocks', { signature: !template.blocks.signature });
      return;
    }
    const blockKey = SECTION_META[key]?.blockKey;
    if (blockKey) {
      patchSection('blocks', { [blockKey]: !template.blocks[blockKey] });
    }
  };

  return (
    <div className="space-y-1.5">
      {order.map((secKey, idx) => {
        const meta = SECTION_META[secKey];
        if (!meta) return null;
        const visible = isSectionVisible(secKey);
        return (
          <div
            key={secKey}
            className="flex items-center gap-2 px-2.5 py-2 border border-slate-200 rounded-md bg-white"
          >
            <span className="text-[11px] font-mono tabular-nums text-slate-400 w-4">
              {idx + 1}.
            </span>
            <button
              type="button"
              onClick={() => onFocusZone?.(secKey)}
              className={`flex-1 min-w-0 text-left text-xs font-medium truncate hover:text-blue-700 ${
                visible ? 'text-slate-800' : 'text-slate-400 line-through'
              }`}
            >
              {meta.label}
            </button>
            <button
              type="button"
              onClick={() => toggleSection(secKey)}
              title={visible ? 'Masquer cette zone' : 'Afficher cette zone'}
              className="p-1 rounded text-slate-500 hover:bg-slate-100 hover:text-slate-800"
            >
              {visible ? (
                <Eye className="w-3.5 h-3.5 text-blue-600" />
              ) : (
                <EyeOff className="w-3.5 h-3.5 text-slate-400" />
              )}
            </button>
            <button
              type="button"
              disabled={idx === 0}
              onClick={() =>
                patchSection('layout', {
                  sectionOrder: moveItem(order, idx, -1),
                })
              }
              title="Monter"
              className="p-1 rounded text-slate-500 hover:bg-slate-100 disabled:opacity-30"
            >
              <ArrowUp className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              disabled={idx === order.length - 1}
              onClick={() =>
                patchSection('layout', {
                  sectionOrder: moveItem(order, idx, 1),
                })
              }
              title="Descendre"
              className="p-1 rounded text-slate-500 hover:bg-slate-100 disabled:opacity-30"
            >
              <ArrowDown className="w-3.5 h-3.5" />
            </button>
          </div>
        );
      })}
    </div>
  );
}

type CertificateEditorSectionId =
  | 'header'
  | 'titleRef'
  | 'body'
  | 'signature'
  | 'qr'
  | 'footer'
  | 'order'
  | 'appearance'
  | 'print';

const CERT_ZONE_TO_SECTION: Partial<
  Record<DocumentZoneTarget, CertificateEditorSectionId>
> = {
  header: 'header',
  reference: 'titleRef',
  title: 'titleRef',
  legalMention: 'titleRef',
  body: 'body',
  signature: 'signature',
  qr: 'qr',
  footer: 'footer',
};

type CardEditorSectionId =
  | 'frontData'
  | 'frontHeader'
  | 'frontFooter'
  | 'backData'
  | 'backTexts'
  | 'backSignature'
  | 'backQr'
  | 'cardThemes'
  | 'cardPrint';

function resolveCardSectionFromClick(
  pageSelection: PageElementSelection | null | undefined,
  activeZone: DocumentZoneTarget | null | undefined,
  cardSide: 'front' | 'back'
): CardEditorSectionId | null {
  if (pageSelection?.kind === 'cardTitleLine') {
    return pageSelection.side === 'back' ? 'backTexts' : 'frontHeader';
  }
  if (pageSelection?.kind === 'cardExtraLine') {
    return pageSelection.side === 'back' ? 'backData' : 'frontData';
  }
  if (pageSelection?.kind === 'cardZone') {
    switch (pageSelection.zone) {
      case 'headerYear':
      case 'facultyLogo':
      case 'photo':
        return 'frontHeader';
      case 'studentName':
        return 'frontData';
      case 'footer':
        return 'frontFooter';
      case 'backId':
      case 'backNote':
      case 'legalMention':
        return 'backTexts';
      case 'validity':
        return cardSide === 'back' ? 'backTexts' : 'frontFooter';
      case 'signature':
        return cardSide === 'back' ? 'backSignature' : 'frontFooter';
      case 'qr':
        return cardSide === 'back' ? 'backQr' : 'frontFooter';
      default:
        return cardSide === 'back' ? 'backData' : 'frontData';
    }
  }
  if (activeZone === 'header' || activeZone === 'cardPhoto') {
    return 'frontHeader';
  }
  if (activeZone === 'qr') {
    return cardSide === 'back' ? 'backQr' : 'frontFooter';
  }
  if (activeZone === 'cardBack') {
    return 'backData';
  }
  if (activeZone === 'cardFront') {
    return 'frontData';
  }
  return null;
}

const ORDER_KEY_TO_TARGET: Record<
  CertificateSectionKey,
  { sectionId: CertificateEditorSectionId; zone: DocumentZoneTarget }
> = {
  reference: { sectionId: 'titleRef', zone: 'reference' },
  title: { sectionId: 'titleRef', zone: 'title' },
  body: { sectionId: 'body', zone: 'body' },
  signatureQr: { sectionId: 'signature', zone: 'signature' },
  footer: { sectionId: 'footer', zone: 'footer' },
  legalMention: { sectionId: 'titleRef', zone: 'legalMention' },
};

export const inputClass =
  'w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded bg-white focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500';

export function EditorSection({
  title,
  description,
  icon,
  children,
  defaultOpen = true,
  open: controlledOpen,
  onToggle,
  highlighted = false,
  sectionRef,
}: {
  title: string;
  description?: string;
  icon?: React.ReactNode;
  children: React.ReactNode;
  defaultOpen?: boolean;
  open?: boolean;
  onToggle?: () => void;
  highlighted?: boolean;
  sectionRef?: (el: HTMLElement | null) => void;
}) {
  const [internalOpen, setInternalOpen] = useState(defaultOpen);
  const isControlled = controlledOpen !== undefined;
  const open = isControlled ? controlledOpen : internalOpen;

  const handleToggle = () => {
    if (isControlled) {
      onToggle?.();
    } else {
      setInternalOpen((v) => !v);
    }
  };

  return (
    <section
      ref={sectionRef}
      className={`bg-white border rounded-lg overflow-hidden transition-all scroll-mt-2 ${
        highlighted
          ? 'border-blue-400 ring-2 ring-blue-500/15 shadow-xs'
          : 'border-slate-200'
      }`}
    >
      <button
        type="button"
        onClick={handleToggle}
        className={`w-full px-4 py-2.5 flex items-center gap-2 text-left transition-colors ${
          highlighted ? 'bg-blue-50/50 hover:bg-blue-50/80' : 'hover:bg-slate-50'
        }`}
        aria-expanded={open}
      >
        {icon && <span className="text-blue-600 shrink-0">{icon}</span>}
        <span className="flex-1 min-w-0">
          <span className="flex items-center gap-1.5">
            <span className="text-xs font-semibold text-slate-800 truncate">
              {title}
            </span>
            {highlighted && (
              <span className="px-1.5 py-0.5 text-[9.5px] font-semibold rounded bg-blue-100 text-blue-700 shrink-0">
                Actif
              </span>
            )}
          </span>
          {description && (
            <span className="block text-[11px] text-slate-500 mt-0.5">
              {description}
            </span>
          )}
        </span>
        {open ? (
          <ChevronUp className="w-4 h-4 text-slate-400 shrink-0" />
        ) : (
          <ChevronDown className="w-4 h-4 text-slate-400 shrink-0" />
        )}
      </button>
      {open && (
        <div className="px-4 pb-4 pt-2 space-y-3 border-t border-slate-100">
          {children}
        </div>
      )}
    </section>
  );
}

function Field({
  label,
  children,
  hint,
}: {
  label: string;
  children: React.ReactNode;
  hint?: string;
}) {
  return (
    <label className="block">
      <span className="block text-[11px] font-medium text-slate-600 mb-1">
        {label}
      </span>
      {children}
      {hint && (
        <span className="block text-[10.5px] text-slate-500 mt-1">{hint}</span>
      )}
    </label>
  );
}

function Switch({
  label,
  checked,
  onChange,
  hint,
}: {
  label: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
  hint?: string;
}) {
  return (
    <label className="flex items-start gap-2 text-xs text-slate-700 cursor-pointer py-0.5">
      <input
        type="checkbox"
        checked={checked}
        onChange={(e) => onChange(e.target.checked)}
        className="mt-0.5 rounded border-slate-300 text-blue-600"
      />
      <span className="min-w-0">
        <span className="font-medium">{label}</span>
        {hint && (
          <span className="block text-[11px] text-slate-500">{hint}</span>
        )}
      </span>
    </label>
  );
}

function ColorField({
  label,
  value,
  onChange,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
}) {
  return (
    <label className="block">
      <span className="block text-[11px] font-medium text-slate-600 mb-1">
        {label}
      </span>
      <span className="flex items-center gap-2">
        <input
          type="color"
          value={/^#[0-9a-fA-F]{6}$/.test(value) ? value : '#0f172a'}
          onChange={(e) => onChange(e.target.value)}
          className="h-8 w-10 p-0.5 border border-slate-300 rounded bg-white"
        />
        <input
          type="text"
          value={value}
          onChange={(e) => onChange(e.target.value)}
          className="flex-1 min-w-0 px-2.5 py-1.5 text-xs font-mono border border-slate-300 rounded bg-white"
        />
      </span>
    </label>
  );
}

const QR_MODES: { value: QrContentMode; label: string }[] = [
  { value: 'url', label: 'URL de vérification unique' },
  { value: 'structured', label: 'Résumé structuré (nom, n°, année…)' },
  { value: 'both', label: 'URL + résumé (recommandé)' },
];

const QR_POSITIONS: { value: QrPosition; label: string }[] = [
  { value: 'bottom-left', label: 'Bas gauche' },
  { value: 'bottom-right', label: 'Bas droite' },
  { value: 'beside-signature', label: 'À côté de la signature' },
  { value: 'header', label: 'En-tête' },
  { value: 'footer', label: 'Pied de page' },
];

const QR_SIZES: { value: QrSize; label: string }[] = [
  { value: 'small', label: 'Petit (72 px)' },
  { value: 'medium', label: 'Moyen (96 px)' },
  { value: 'large', label: 'Grand (128 px)' },
];

const QR_FIELD_LABELS: {
  key:
    | 'includeName'
    | 'includeInstitution'
    | 'includeMention'
    | 'includeLevel'
    | 'includeYear'
    | 'includeReference';
  label: string;
}[] = [
  { key: 'includeName', label: 'Nom et prénom(s)' },
  { key: 'includeInstitution', label: 'Établissement' },
  { key: 'includeMention', label: 'Mention' },
  { key: 'includeLevel', label: 'Niveau' },
  { key: 'includeYear', label: 'Année' },
  { key: 'includeReference', label: 'Référence / n° inscription' },
];

const POSITION_OPTIONS_2COL = [
  '1.1',
  '1.2',
  '2.1',
  '2.2',
  '3.1',
  '3.2',
  '3.3',
  '4.1',
  '4.2',
  '5.1',
  '5.2',
  '6.1',
  '6.2',
  '7.1',
  '7.2',
  '8.1',
  '8.2',
];

const POSITION_OPTIONS_1COL = [
  '1',
  '2',
  '3',
  '4',
  '5',
  '6',
  '7',
  '8',
  '9',
  '10',
  '11',
  '12',
];

function CardFieldListEditor({
  title,
  fields,
  positions,
  layout,
  onChange,
  onChangeLayout,
}: {
  title: string;
  fields: string[];
  positions: Record<string, string> | undefined;
  layout: '2col' | '1col';
  onChange: (
    nextFields: string[],
    nextPositions: Record<string, string>
  ) => void;
  onChangeLayout: (
    nextLayout: '2col' | '1col',
    nextFields: string[],
    nextPositions: Record<string, string>
  ) => void;
}) {
  const [draftPositions, setDraftPositions] = useState<Record<string, string>>({});
  const [editingId, setEditingId] = useState<string | null>(null);
  const [frozenOrder, setFrozenOrder] = useState<string[] | null>(null);

  const effectivePositions = useMemo(() => {
    const map: Record<string, string> = {};
    fields.forEach((id, idx) => {
      const coord = parseCardFieldCoordinate(positions?.[id], idx, layout);
      map[id] = formatCardFieldCoordinate(coord, layout);
    });
    return map;
  }, [fields, positions, layout]);

  const sortedCheckedIds = useMemo(
    () => sortCardFieldIdsByPosition(fields, effectivePositions, layout),
    [fields, effectivePositions, layout]
  );

  const duplicateCoords = useMemo(() => {
    const counts = new Map<string, number>();
    for (const id of fields) {
      const idx = fields.indexOf(id);
      const coord = parseCardFieldCoordinate(effectivePositions[id], idx, layout);
      const key = `${coord.row}.${coord.col}`;
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
    return counts;
  }, [fields, effectivePositions, layout]);

  const displayCheckedIds =
    editingId && frozenOrder
      ? [
          ...frozenOrder.filter((id) => fields.includes(id)),
          ...sortedCheckedIds.filter((id) => !frozenOrder.includes(id)),
        ]
      : sortedCheckedIds;

  const orderedOptions = [
    ...displayCheckedIds
      .map((id) => CARD_FRONT_FIELD_OPTIONS.find((o) => o.id === id))
      .filter((o): o is (typeof CARD_FRONT_FIELD_OPTIONS)[number] => Boolean(o)),
    ...CARD_FRONT_FIELD_OPTIONS.filter((o) => !fields.includes(o.id)),
  ];

  const commitCoordinate = (id: string, rawInput: string) => {
    const cleaned = rawInput.trim().replace(',', '.');
    const idx = Math.max(0, fields.indexOf(id));
    const currentCoord = parseCardFieldCoordinate(
      effectivePositions[id],
      idx,
      layout
    );
    const match = /^(\d+)(?:\.(\d+))?$/.exec(cleaned);
    const nextCoord = match
      ? {
          row: Math.max(1, Math.min(12, Number(match[1]) || 1)),
          col: match[2]
            ? Math.max(1, Math.min(6, Number(match[2]) || 1))
            : 1,
        }
      : currentCoord;
    const formatted = formatCardFieldCoordinate(nextCoord, layout);
    const nextPositions = {
      ...effectivePositions,
      [id]: formatted,
    };
    const nextFields = sortCardFieldIdsByPosition(fields, nextPositions, layout);
    onChange(nextFields, nextPositions);
  };

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-[11px] font-semibold text-slate-700">{title}</p>
        <div className="inline-flex rounded-md border border-slate-200 bg-slate-100 p-0.5 text-[10.5px]">
          <button
            type="button"
            onClick={() => {
              const nextPositions: Record<string, string> = {};
              sortedCheckedIds.forEach((id, idx) => {
                nextPositions[id] = formatCardFieldCoordinate(
                  parseCardFieldCoordinate(undefined, idx, '2col'),
                  '2col'
                );
              });
              onChangeLayout('2col', sortedCheckedIds, nextPositions);
            }}
            className={`px-2 py-0.5 rounded font-medium transition-colors ${
              layout === '2col'
                ? 'bg-white text-blue-700 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            2 par ligne
          </button>
          <button
            type="button"
            onClick={() => {
              const nextPositions: Record<string, string> = {};
              sortedCheckedIds.forEach((id, idx) => {
                nextPositions[id] = formatCardFieldCoordinate(
                  parseCardFieldCoordinate(undefined, idx, '1col'),
                  '1col'
                );
              });
              onChangeLayout('1col', sortedCheckedIds, nextPositions);
            }}
            className={`px-2 py-0.5 rounded font-medium transition-colors ${
              layout === '1col'
                ? 'bg-white text-blue-700 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            1 par ligne
          </button>
        </div>
      </div>
      {fields.length > 0 && (
        <p className="text-[10.5px] text-slate-500">
          Saisissez la position <span className="font-mono">ligne.colonne</span> (ex.{' '}
          <span className="font-mono">1.1</span>, <span className="font-mono">2.1</span>,{' '}
          <span className="font-mono">3.3</span>). L&apos;ordre est conservé même s&apos;il reste des places vides au-dessus.
        </p>
      )}
      <div className="space-y-1">
        {orderedOptions.map((opt) => {
          const idx = fields.indexOf(opt.id);
          const checked = idx !== -1;
          const coord = checked
            ? parseCardFieldCoordinate(effectivePositions[opt.id], idx, layout)
            : null;
          const coordKey = coord ? `${coord.row}.${coord.col}` : '';
          const isDuplicate =
            checked && coordKey !== '' && (duplicateCoords.get(coordKey) ?? 0) > 1;
          const rowTint =
            checked && coord
              ? (coord.row - 1) % 2 === 0
                ? 'bg-blue-50/40 border-blue-200/70'
                : 'bg-slate-50/90 border-slate-200/80'
              : 'bg-slate-50/60 border-slate-200/70';
          const inputValue =
            editingId === opt.id && opt.id in draftPositions
              ? draftPositions[opt.id]
              : effectivePositions[opt.id] ?? '';

          return (
            <div
              key={opt.id}
              className={`flex items-center justify-between gap-1.5 text-[11px] text-slate-700 px-2 py-1 rounded border ${rowTint}`}
            >
              <label className="flex items-center gap-1.5 cursor-pointer min-w-0 flex-1">
                <input
                  type="checkbox"
                  checked={checked}
                  onChange={(e) => {
                    if (e.target.checked) {
                      const nextPos = nextCardFieldCoordinate(
                        fields,
                        effectivePositions,
                        layout
                      );
                      const nextPositions = {
                        ...effectivePositions,
                        [opt.id]: nextPos,
                      };
                      const nextFields = sortCardFieldIdsByPosition(
                        [...fields, opt.id],
                        nextPositions,
                        layout
                      );
                      onChange(nextFields, nextPositions);
                    } else {
                      const nextFields = fields.filter((id) => id !== opt.id);
                      const nextPositions = { ...effectivePositions };
                      delete nextPositions[opt.id];
                      onChange(nextFields, nextPositions);
                    }
                  }}
                  className="rounded border-slate-300 text-blue-600 shrink-0"
                />
                <span className="truncate">{opt.label}</span>
              </label>
              {checked && (
                <div className="relative inline-flex items-center shrink-0">
                  <input
                    type="text"
                    inputMode="decimal"
                    aria-label={`Position d'affichage pour ${opt.label}`}
                    title={
                      isDuplicate
                        ? 'Deux champs partagent cette position'
                        : 'Sélectionnez dans la liste ou tapez manuellement (ex. 1.1, 2.1, 3.3)'
                    }
                    placeholder={layout === '1col' ? '1' : '1.1'}
                    value={inputValue}
                    onFocus={(e) => {
                      setEditingId(opt.id);
                      setFrozenOrder(sortedCheckedIds);
                      setDraftPositions((prev) => ({
                        ...prev,
                        [opt.id]: effectivePositions[opt.id] ?? '',
                      }));
                      e.currentTarget.select();
                    }}
                    onChange={(e) => {
                      const raw = e.target.value;
                      setDraftPositions((prev) => ({ ...prev, [opt.id]: raw }));
                      const cleaned = raw.trim().replace(',', '.');
                      const isLiveValid =
                        layout === '1col'
                          ? /^\d+(?:\.\d+)?$/.test(cleaned)
                          : /^\d+\.\d+$/.test(cleaned);
                      if (isLiveValid) {
                        const match = /^(\d+)(?:\.(\d+))?$/.exec(cleaned);
                        if (match) {
                          const row = Math.max(1, Math.min(12, Number(match[1]) || 1));
                          const col = match[2]
                            ? Math.max(1, Math.min(6, Number(match[2]) || 1))
                            : 1;
                          const nextPositions = {
                            ...effectivePositions,
                            [opt.id]: formatCardFieldCoordinate({ row, col }, layout),
                          };
                          onChange(fields, nextPositions);
                        }
                      }
                    }}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        e.currentTarget.blur();
                      } else if (e.key === 'Escape') {
                        setDraftPositions((prev) => {
                          const copy = { ...prev };
                          delete copy[opt.id];
                          return copy;
                        });
                        setEditingId(null);
                        setFrozenOrder(null);
                        e.currentTarget.blur();
                      }
                    }}
                    onBlur={() => {
                      const raw = draftPositions[opt.id];
                      if (raw !== undefined) {
                        commitCoordinate(opt.id, raw);
                      }
                      setDraftPositions((prev) => {
                        const copy = { ...prev };
                        delete copy[opt.id];
                        return copy;
                      });
                      setEditingId(null);
                      setFrozenOrder(null);
                    }}
                    className={`w-16 h-7 pl-2 pr-5 text-center text-xs font-mono font-semibold rounded-lg border transition-colors shadow-2xs focus:outline-none focus:ring-2 ${
                      isDuplicate
                        ? 'text-amber-800 bg-amber-50 border-amber-400 focus:ring-amber-500/20'
                        : 'text-blue-600 bg-white border-blue-300 hover:border-blue-400 focus:ring-blue-500/20'
                    }`}
                  />
                  <select
                    aria-label={`Choisir la position pour ${opt.label}`}
                    tabIndex={-1}
                    value={
                      (layout === '1col'
                        ? POSITION_OPTIONS_1COL
                        : POSITION_OPTIONS_2COL
                      ).includes(inputValue)
                        ? inputValue
                        : ''
                    }
                    onChange={(e) => {
                      const val = e.target.value;
                      if (val) {
                        commitCoordinate(opt.id, val);
                      }
                    }}
                    className="absolute right-0 top-0 bottom-0 w-5 opacity-0 cursor-pointer"
                  >
                    <option value="" disabled>
                      Choisir...
                    </option>
                    {(layout === '1col'
                      ? POSITION_OPTIONS_1COL
                      : POSITION_OPTIONS_2COL
                    ).map((pos) => (
                      <option key={pos} value={pos}>
                        {pos}
                      </option>
                    ))}
                  </select>
                  <ChevronDown className="absolute right-1.5 w-3.5 h-3.5 text-blue-500 pointer-events-none shrink-0" />
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}

interface TemplateInspectorProps {
  kind: DocumentKind;
  template: DocumentTemplate;
  sample: EnrichedInscription;
  patchSection: <K extends keyof DocumentTemplate>(
    key: K,
    value: Partial<DocumentTemplate[K]>
  ) => void;
  replaceTemplate: (next: DocumentTemplate) => void;
  cardSide?: 'front' | 'back';
  onChangeCardSide?: (side: 'front' | 'back') => void;
  activeZone?: DocumentZoneTarget | null;
  pageSelection?: PageElementSelection | null;
  zoneFocusTick?: number;
  onSelectZone?: (zone: DocumentZoneTarget) => void;
}

export function CertificateTemplateEditor({
  kind,
  template,
  sample,
  patchSection,
  replaceTemplate,
  cardSide = 'front',
  onChangeCardSide,
  activeZone = null,
  pageSelection = null,
  zoneFocusTick = 0,
  onSelectZone,
}: TemplateInspectorProps) {
  const bodyRef = useRef<HTMLTextAreaElement | null>(null);
  const signatureInputRef = useRef<HTMLInputElement | null>(null);
  const logoInputRef = useRef<HTMLInputElement | null>(null);
  const secondaryLogoInputRef = useRef<HTMLInputElement | null>(null);
  const certSectionRefs = useRef<
    Partial<Record<CertificateEditorSectionId, HTMLElement | null>>
  >({});
  const cardSectionRefs = useRef<
    Partial<Record<CardEditorSectionId, HTMLElement | null>>
  >({});
  const [fieldError, setFieldError] = useState('');
  const [openCertSections, setOpenCertSections] = useState<
    Partial<Record<CertificateEditorSectionId, boolean>>
  >(() => {
    const initialSection =
      (activeZone && CERT_ZONE_TO_SECTION[activeZone]) || 'header';
    return { [initialSection]: true };
  });
  const [openCardSections, setOpenCardSections] = useState<
    Partial<Record<CardEditorSectionId, boolean>>
  >({
    frontData: true,
    backData: true,
  });

  const focusCertSection = (
    id: CertificateEditorSectionId,
    shouldScroll = true
  ) => {
    setOpenCertSections({ [id]: true });
    if (!shouldScroll) return;
    requestAnimationFrame(() => {
      certSectionRefs.current[id]?.scrollIntoView({
        behavior: 'smooth',
        block: 'nearest',
      });
    });
  };

  const toggleCertSection = (id: CertificateEditorSectionId) => {
    setOpenCertSections((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  const focusCardSection = (id: CardEditorSectionId, shouldScroll = true) => {
    setOpenCardSections({ [id]: true });
    if (!shouldScroll) return;
    requestAnimationFrame(() => {
      cardSectionRefs.current[id]?.scrollIntoView({
        behavior: 'smooth',
        block: 'nearest',
      });
    });
  };

  const toggleCardSection = (id: CardEditorSectionId) => {
    setOpenCardSections((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  useEffect(() => {
    if (kind !== 'certificat' || zoneFocusTick === 0 || !activeZone) return;
    const targetSection = CERT_ZONE_TO_SECTION[activeZone];
    if (!targetSection) return;
    focusCertSection(targetSection, true);
  }, [kind, activeZone, zoneFocusTick]);

  useEffect(() => {
    if (kind !== 'carte' || zoneFocusTick === 0) return;
    const targetSection = resolveCardSectionFromClick(
      pageSelection,
      activeZone,
      cardSide
    );
    if (!targetSection) return;
    focusCardSection(targetSection, true);
  }, [kind, cardSide, activeZone, pageSelection, zoneFocusTick]);

  useEffect(() => {
    if (kind !== 'carte') return;
    setOpenCardSections((prev) => {
      const sideKeys: CardEditorSectionId[] =
        cardSide === 'front'
          ? ['frontData', 'frontHeader', 'frontFooter']
          : ['backData', 'backTexts', 'backSignature', 'backQr'];
      if (sideKeys.some((k) => prev[k])) return prev;
      return {
        ...prev,
        [cardSide === 'front' ? 'frontData' : 'backData']: true,
      };
    });
  }, [kind, cardSide]);

  const highlightedCertSection: CertificateEditorSectionId | null =
    kind === 'certificat' && activeZone
      ? (CERT_ZONE_TO_SECTION[activeZone] ?? null)
      : null;

  const highlightedCardSection: CardEditorSectionId | null =
    kind === 'carte'
      ? resolveCardSectionFromClick(pageSelection, activeZone, cardSide)
      : null;

  const certSectionProps = (id: CertificateEditorSectionId) => ({
    open: Boolean(openCertSections[id]),
    onToggle: () => toggleCertSection(id),
    highlighted: highlightedCertSection === id,
    sectionRef: (el: HTMLElement | null) => {
      certSectionRefs.current[id] = el;
    },
  });

  const cardSectionProps = (id: CardEditorSectionId) => ({
    open: Boolean(openCardSections[id]),
    onToggle: () => toggleCardSection(id),
    highlighted: highlightedCardSection === id,
    sectionRef: (el: HTMLElement | null) => {
      cardSectionRefs.current[id] = el;
    },
  });

  const layout =
    template.layout ?? DEFAULT_DOCUMENT_TEMPLATES[kind].layout;

  const qrPayload = useMemo(
    () =>
      kind === 'certificat'
        ? buildCertificateQrPayload(sample, template)
        : buildDocumentQrPayload(sample, template),
    [kind, sample, template]
  );

  const variables = CERTIFICATE_VARIABLES;

  const insertVariable = (key: string) => {
    const token = `{{${key}}}`;
    const el = bodyRef.current;
    const current = template.body.template ?? '';
    if (!el) {
      patchSection('body', { template: `${current}${token}` });
      return;
    }
    const start = el.selectionStart ?? current.length;
    const end = el.selectionEnd ?? current.length;
    const next = `${current.slice(0, start)}${token}${current.slice(end)}`;
    patchSection('body', { template: next });
    requestAnimationFrame(() => {
      el.focus();
      el.setSelectionRange(start + token.length, start + token.length);
    });
  };

  const readImage = (file: File, apply: (dataUrl: string) => void) => {
    setFieldError('');
    if (file.size > 900_000) {
      setFieldError('Image trop lourde (900 Ko maximum).');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => apply(String(reader.result ?? ''));
    reader.readAsDataURL(file);
  };

  const presets = DOCUMENT_THEME_PRESETS.filter((p) => p.kind === kind);

  return (
    <div className="space-y-3">
      {kind === 'carte' ? (
        <div className="space-y-3">
          {/* Sélecteur de face active */}
          <div className="flex items-center justify-between gap-2 px-3 py-2 bg-white border border-slate-200 rounded-lg">
            <span className="text-[11px] font-semibold text-slate-700">
              Face en cours de réglage
            </span>
            <div className="inline-flex rounded-md border border-slate-200 bg-slate-100 p-0.5 text-[11px]">
              <button
                type="button"
                onClick={() => onChangeCardSide?.('front')}
                className={`px-2.5 py-1 rounded font-medium transition-colors ${
                  cardSide === 'front'
                    ? 'bg-white text-blue-700 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Recto
              </button>
              <button
                type="button"
                onClick={() => onChangeCardSide?.('back')}
                className={`px-2.5 py-1 rounded font-medium transition-colors ${
                  cardSide === 'back'
                    ? 'bg-white text-blue-700 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Verso
              </button>
            </div>
          </div>

          {cardSide === 'front' ? (
            <>
              {/* RÉGLAGES DU RECTO */}
              <EditorSection
                title="Données affichées au recto"
                description="Choisissez les champs, leur ordre (ligne.colonne) et leur typographie"
                icon={<Layers className="w-4 h-4" />}
                {...cardSectionProps('frontData')}
              >
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 pb-2 border-b border-slate-100">
                  <Field label="Police des données">
                    <select
                      value={template.card.fieldsFontFamily ?? ''}
                      onChange={(e) =>
                        patchSection('card', {
                          fieldsFontFamily: e.target.value,
                        })
                      }
                      className="w-full px-2.5 py-1.5 border border-slate-300 rounded text-xs bg-white"
                    >
                      <option value="">Par défaut</option>
                      <option value="Arial">Arial</option>
                      <option value="Times New Roman">Times New Roman</option>
                      <option value="Georgia">Georgia</option>
                      <option value="Courier New">Courier New</option>
                      <option value="Verdana">Verdana</option>
                    </select>
                  </Field>
                  <Field label="Taille texte (pt)">
                    <input
                      type="number"
                      min={4}
                      max={9}
                      step={0.2}
                      value={template.card.fieldsFontSizePt ?? 5.6}
                      onChange={(e) =>
                        patchSection('card', {
                          fieldsFontSizePt: Math.max(
                            4,
                            Math.min(9, Number(e.target.value) || 5.6)
                          ),
                        })
                      }
                      className="w-full px-2.5 py-1.5 border border-slate-300 rounded text-xs"
                    />
                  </Field>
                  <Field label="Taille libellés (pt)">
                    <input
                      type="number"
                      min={3.5}
                      max={7}
                      step={0.2}
                      value={template.card.fieldsLabelSizePt ?? 4.5}
                      onChange={(e) =>
                        patchSection('card', {
                          fieldsLabelSizePt: Math.max(
                            3.5,
                            Math.min(7, Number(e.target.value) || 4.5)
                          ),
                        })
                      }
                      className="w-full px-2.5 py-1.5 border border-slate-300 rounded text-xs"
                    />
                  </Field>
                </div>
                <div className="pt-1 pb-1 border-b border-slate-100 grid grid-cols-1 gap-2">
                  <Switch
                    label="Afficher Nom et prénom(s)"
                    checked={template.card.showStudentName !== false}
                    onChange={(v) => patchSection('card', { showStudentName: v })}
                  />
                  <Switch
                    label="Forcer le remplissage / affichage des champs (affiche « — » si non renseigné)"
                    checked={template.card.showEmptyFields !== false}
                    onChange={(v) => patchSection('card', { showEmptyFields: v })}
                  />
                </div>
                <CardFieldListEditor
                  title="Champs du recto"
                  fields={template.card.frontFields ?? DEFAULT_CARD_FRONT_FIELDS}
                  positions={template.card.frontFieldPositions}
                  layout={template.card.frontLayout ?? '2col'}
                  onChange={(nextFields, nextPositions) =>
                    patchSection('card', {
                      frontFields: nextFields,
                      frontFieldPositions: nextPositions,
                    })
                  }
                  onChangeLayout={(nextLayout, nextFields, nextPositions) =>
                    patchSection('card', {
                      frontLayout: nextLayout,
                      frontFields: nextFields,
                      frontFieldPositions: nextPositions,
                    })
                  }
                />
              </EditorSection>

              <EditorSection
                title="En-tête, logo & photo (Recto)"
                description="Bandeau supérieur, établissement et photo d'identité"
                icon={<ImageIcon className="w-4 h-4" />}
                {...cardSectionProps('frontHeader')}
              >
                <div className="grid grid-cols-2 gap-2">
                  <Switch
                    label="Afficher l’en-tête"
                    checked={template.blocks.header}
                    onChange={(v) => patchSection('blocks', { header: v })}
                  />
                  <Switch
                    label="Afficher le logo"
                    checked={template.header.showLogo}
                    onChange={(v) => patchSection('header', { showLogo: v })}
                  />
                  <Switch
                    label="Afficher l’année (bandeau)"
                    checked={template.card.showHeaderYear !== false}
                    onChange={(v) => patchSection('card', { showHeaderYear: v })}
                  />
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <Field label="Style du bandeau">
                    <select
                      value={template.card.headerStyle ?? 'solid'}
                      onChange={(e) =>
                        patchSection('card', {
                          headerStyle: e.target.value as CardHeaderStyle,
                        })
                      }
                      className={inputClass}
                    >
                      <option value="solid">Couleur unie</option>
                      <option value="gradient">Dégradé</option>
                      <option value="minimal">Minimaliste (ligne)</option>
                    </select>
                  </Field>
                  <Field label="Titre de la carte">
                    <input
                      type="text"
                      value={template.texts.title}
                      onChange={(e) => {
                        const title = e.target.value;
                        if (Array.isArray(template.card.frontTitleLines)) {
                          const lines = getResolvedCardTitleLines(template, 'front');
                          const hasSecond =
                            lines.some((l) => l.id === 'ct_front_2') ||
                            lines.length >= 2;
                          if (hasSecond) {
                            const nextLines = lines.map((l, idx) =>
                              l.id === 'ct_front_2' ||
                              (!lines.some((x) => x.id === 'ct_front_2') && idx === 1)
                                ? { ...l, text: title }
                                : l
                            );
                            const updated = updateTemplateCardTitleLines(
                              template,
                              'front',
                              nextLines
                            );
                            replaceTemplate({
                              ...updated,
                              texts: { ...updated.texts, title },
                            });
                            return;
                          }
                        }
                        patchSection('texts', { title });
                      }}
                      className={inputClass}
                    />
                  </Field>
                </div>
                <Field label="Établissement / Université (bandeau)">
                  <input
                    type="text"
                    value={template.header.line4}
                    onChange={(e) => {
                      const line4 = e.target.value;
                      if (Array.isArray(template.card.frontTitleLines)) {
                        const lines = getResolvedCardTitleLines(template, 'front');
                        const hasFirst =
                          lines.some((l) => l.id === 'ct_front_1') ||
                          lines.length >= 1;
                        if (hasFirst) {
                          const nextLines = lines.map((l, idx) =>
                            l.id === 'ct_front_1' ||
                            (!lines.some((x) => x.id === 'ct_front_1') && idx === 0)
                              ? { ...l, text: line4 }
                              : l
                          );
                          const updated = updateTemplateCardTitleLines(
                            template,
                            'front',
                            nextLines
                          );
                          replaceTemplate({
                            ...updated,
                            header: { ...updated.header, line4 },
                          });
                          return;
                        }
                      }
                      patchSection('header', { line4 });
                    }}
                    className={inputClass}
                  />
                </Field>
                <Field label="Logo principal">
                  <div
                    onDragOver={(e) => e.preventDefault()}
                    onDrop={(e) => {
                      e.preventDefault();
                      const file = e.dataTransfer.files?.[0];
                      if (file && file.type.startsWith('image/')) {
                        readImage(file, (url) =>
                          patchSection('header', { logoUrl: url, showLogo: true })
                        );
                      }
                    }}
                    className="p-2.5 rounded-lg border border-slate-200 bg-slate-50/70 space-y-2"
                  >
                    <div className="flex items-center gap-3">
                      <button
                        type="button"
                        onClick={() => logoInputRef.current?.click()}
                        title="Cliquer pour choisir le logo principal"
                        className="h-11 w-11 shrink-0 rounded-md border border-slate-200 bg-white flex items-center justify-center overflow-hidden hover:border-blue-400 transition-colors"
                      >
                        {template.header.logoUrl ? (
                          <img
                            src={resolveAssetUrl(template.header.logoUrl)}
                            alt="Logo principal"
                            className="h-full w-full object-contain p-1"
                          />
                        ) : (
                          <ImageIcon className="w-5 h-5 text-slate-300" />
                        )}
                      </button>
                      <div className="flex-1 min-w-0 flex flex-wrap items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => logoInputRef.current?.click()}
                          className="px-2.5 py-1.5 text-[11px] font-semibold text-blue-700 bg-blue-50 border border-blue-200 rounded-md hover:bg-blue-100 inline-flex items-center gap-1.5 shrink-0 transition-colors"
                        >
                          <Upload className="w-3.5 h-3.5" />
                          {template.header.logoUrl ? 'Changer' : 'Ajouter'}
                        </button>
                        {template.header.logoUrl && (
                          <button
                            type="button"
                            onClick={() =>
                              patchSection('header', { logoUrl: '' })
                            }
                            className="px-2 py-1.5 text-[11px] font-medium text-red-700 bg-white border border-red-200 rounded-md hover:bg-red-50 inline-flex items-center gap-1 shrink-0 transition-colors"
                          >
                            <Trash2 className="w-3 h-3" /> Retirer
                          </button>
                        )}
                      </div>
                    </div>
                    <input
                      type="text"
                      value={template.header.logoUrl}
                      onChange={(e) =>
                        patchSection('header', { logoUrl: e.target.value })
                      }
                      placeholder="URL du logo ou glissez-déposez une image..."
                      className={`${inputClass} font-mono text-[11px]`}
                    />
                    <input
                      ref={logoInputRef}
                      type="file"
                      accept="image/*"
                      className="hidden"
                      onChange={(e) => {
                        const file = e.target.files?.[0];
                        if (file)
                          readImage(file, (url) =>
                            patchSection('header', { logoUrl: url, showLogo: true })
                          );
                        e.target.value = '';
                      }}
                    />
                  </div>
                </Field>
                <div className="pt-2 border-t border-slate-100 space-y-2">
                  <Switch
                    label="Afficher le logo de la faculté"
                    checked={Boolean(template.card.showFacultyLogo)}
                    onChange={(v) =>
                      patchSection('card', { showFacultyLogo: v })
                    }
                  />
                  <Field
                    label="Logo de la faculté (secours si non défini dans Tables de saisie)"
                    hint="Chaque faculté utilise automatiquement son propre logo défini dans Tables de saisie → Facultés. Ajoutez un logo ici pour le forcer ou servir de repli."
                  >
                    <div
                      onDragOver={(e) => e.preventDefault()}
                      onDrop={(e) => {
                        e.preventDefault();
                        const file = e.dataTransfer.files?.[0];
                        if (file && file.type.startsWith('image/')) {
                          readImage(file, (url) =>
                            replaceTemplate({
                              ...template,
                              header: {
                                ...template.header,
                                secondaryLogoUrl: url,
                                showSecondaryLogo: true,
                              },
                              card: {
                                ...template.card,
                                showFacultyLogo: true,
                              },
                            })
                          );
                        }
                      }}
                      className="p-2.5 rounded-lg border border-slate-200 bg-slate-50/70 space-y-2"
                    >
                      <div className="flex items-center gap-3">
                        <button
                          type="button"
                          onClick={() => secondaryLogoInputRef.current?.click()}
                          title="Cliquer pour choisir le logo de la faculté"
                          className="h-11 w-11 shrink-0 rounded-md border border-slate-200 bg-white flex items-center justify-center overflow-hidden hover:border-blue-400 transition-colors"
                        >
                          {template.header.secondaryLogoUrl ? (
                            <img
                              src={resolveAssetUrl(
                                template.header.secondaryLogoUrl
                              )}
                              alt="Logo de la faculté"
                              className="h-full w-full object-contain p-1"
                            />
                          ) : (
                            <ImageIcon className="w-5 h-5 text-slate-300" />
                          )}
                        </button>
                        <div className="flex-1 min-w-0 flex flex-wrap items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => secondaryLogoInputRef.current?.click()}
                            className="px-2.5 py-1.5 text-[11px] font-semibold text-blue-700 bg-blue-50 border border-blue-200 rounded-md hover:bg-blue-100 inline-flex items-center gap-1.5 shrink-0 transition-colors"
                          >
                            <Upload className="w-3.5 h-3.5" />
                            {template.header.secondaryLogoUrl
                              ? 'Changer'
                              : 'Ajouter'}
                          </button>
                          {template.header.secondaryLogoUrl && (
                            <button
                              type="button"
                              onClick={() =>
                                patchSection('header', {
                                  secondaryLogoUrl: '',
                                })
                              }
                              className="px-2 py-1.5 text-[11px] font-medium text-red-700 bg-white border border-red-200 rounded-md hover:bg-red-50 inline-flex items-center gap-1 shrink-0 transition-colors"
                            >
                              <Trash2 className="w-3 h-3" /> Retirer
                            </button>
                          )}
                        </div>
                      </div>
                      <input
                        type="text"
                        value={template.header.secondaryLogoUrl}
                        onChange={(e) =>
                          replaceTemplate({
                            ...template,
                            header: {
                              ...template.header,
                              secondaryLogoUrl: e.target.value,
                            },
                            card: {
                              ...template.card,
                              showFacultyLogo:
                                e.target.value.trim().length > 0
                                  ? true
                                  : template.card.showFacultyLogo,
                            },
                          })
                        }
                        placeholder="URL du logo de la faculté ou glissez-déposez une image..."
                        className={`${inputClass} font-mono text-[11px]`}
                      />
                      <input
                        ref={secondaryLogoInputRef}
                        type="file"
                        accept="image/*"
                        className="hidden"
                        onChange={(e) => {
                          const file = e.target.files?.[0];
                          if (file)
                            readImage(file, (url) =>
                              replaceTemplate({
                                ...template,
                                header: {
                                  ...template.header,
                                  secondaryLogoUrl: url,
                                  showSecondaryLogo: true,
                                },
                                card: {
                                  ...template.card,
                                  showFacultyLogo: true,
                                },
                              })
                            );
                          e.target.value = '';
                        }}
                      />
                    </div>
                  </Field>
                  {template.card.showFacultyLogo && (
                    <Field
                      label={`Taille du logo de la faculté (${template.card.facultyLogoSizeMm ?? 7} mm)`}
                    >
                      <input
                        type="range"
                        min={4}
                        max={14}
                        step={0.5}
                        value={template.card.facultyLogoSizeMm ?? 7}
                        onChange={(e) =>
                          patchSection('card', {
                            facultyLogoSizeMm: Number(e.target.value),
                          })
                        }
                        className="w-full accent-blue-600"
                      />
                    </Field>
                  )}
                </div>
                <div className="pt-2 border-t border-slate-100 space-y-2">
                  <Switch
                    label="Afficher la photo de l’étudiant"
                    checked={template.card.showPhoto}
                    onChange={(v) => patchSection('card', { showPhoto: v })}
                  />
                  {template.card.showPhoto && (
                    <div className="grid grid-cols-2 gap-2">
                      <Field label="Position photo">
                        <select
                          value={template.card.photoPosition ?? 'left'}
                          onChange={(e) =>
                            patchSection('card', {
                              photoPosition: e.target.value as CardPhotoPosition,
                            })
                          }
                          className={inputClass}
                        >
                          <option value="left">À gauche</option>
                          <option value="right">À droite</option>
                        </select>
                      </Field>
                      <Field label="Forme photo">
                        <select
                          value={template.card.photoShape ?? 'rounded'}
                          onChange={(e) =>
                            patchSection('card', {
                              photoShape: e.target.value as CardPhotoShape,
                            })
                          }
                          className={inputClass}
                        >
                          <option value="rounded">Coins arrondis</option>
                          <option value="rect">Rectangle net</option>
                          <option value="circle">Cercle</option>
                        </select>
                      </Field>
                    </div>
                  )}
                  <Field label="Texte si aucune photo">
                    <input
                      type="text"
                      value={template.card.photoHint}
                      onChange={(e) =>
                        patchSection('card', { photoHint: e.target.value })
                      }
                      className={inputClass}
                    />
                  </Field>
                </div>
              </EditorSection>

              <EditorSection
                title="Pied de carte, validité & filigrane (Recto)"
                description="Pied de page du recto, durée de validité et QR recto"
                icon={<Type className="w-4 h-4" />}
                {...cardSectionProps('frontFooter')}
              >
                <Switch
                  label="Afficher le pied de carte recto"
                  checked={template.card.showFooter !== false}
                  onChange={(v) => patchSection('card', { showFooter: v })}
                />
                {template.card.showFooter !== false && (
                  <Field label="Pied de carte recto (vide = nom de la faculté)">
                    <input
                      type="text"
                      value={template.card.footerText ?? ''}
                      placeholder="Ex. Campus Maninday · Toliara"
                      onChange={(e) =>
                        patchSection('card', { footerText: e.target.value })
                      }
                      className={inputClass}
                    />
                  </Field>
                )}
                <div className="grid grid-cols-2 gap-2">
                  <Field label="Placement QR code">
                    <select
                      value={template.card.qrPlacement ?? 'back'}
                      onChange={(e) =>
                        patchSection('card', {
                          qrPlacement: e.target.value as CardQrPlacement,
                        })
                      }
                      className={inputClass}
                    >
                      <option value="back">Verso uniquement (Page 2)</option>
                      <option value="both">Recto &amp; Verso</option>
                      <option value="front">Recto uniquement</option>
                      <option value="none">Masquer le QR</option>
                    </select>
                  </Field>
                  <Field label="Durée validité (années)">
                    <input
                      type="number"
                      min={1}
                      max={5}
                      value={template.card.validityYears ?? 1}
                      onChange={(e) =>
                        patchSection('card', {
                          validityYears: Math.max(1, Number(e.target.value) || 1),
                        })
                      }
                      className={inputClass}
                    />
                  </Field>
                </div>
                <div className="grid grid-cols-2 gap-x-3">
                  <Switch
                    label="Afficher la validité"
                    checked={template.card.showValidity}
                    onChange={(v) => patchSection('card', { showValidity: v })}
                  />
                  <Switch
                    label="Mention signataire au recto"
                    checked={template.blocks.signature}
                    onChange={(v) => patchSection('blocks', { signature: v })}
                  />
                </div>
                <div className="pt-2 border-t border-slate-100 space-y-2">
                  <Switch
                    label="Afficher le filigrane au recto"
                    checked={template.blocks.watermark}
                    onChange={(v) => patchSection('blocks', { watermark: v })}
                  />
                  {template.blocks.watermark && (
                    <div className="grid grid-cols-2 gap-2">
                      <Field label="Texte du filigrane">
                        <input
                          type="text"
                          value={template.appearance.watermarkText}
                          onChange={(e) =>
                            patchSection('appearance', {
                              watermarkText: e.target.value,
                            })
                          }
                          className={inputClass}
                        />
                      </Field>
                      <label className="block">
                        <span className="block text-[11px] font-medium text-slate-600 mb-1">
                          Opacité ({Math.round(template.appearance.watermarkOpacity * 100)}%)
                        </span>
                        <input
                          type="range"
                          min={2}
                          max={30}
                          value={Math.round(
                            template.appearance.watermarkOpacity * 100
                          )}
                          onChange={(e) =>
                            patchSection('appearance', {
                              watermarkOpacity: Number(e.target.value) / 100,
                            })
                          }
                          className="w-full accent-blue-600"
                        />
                      </label>
                    </div>
                  )}
                </div>
              </EditorSection>
            </>
          ) : (
            <>
              {/* RÉGLAGES DU VERSO */}
              <EditorSection
                title="Données affichées au verso"
                description="Choisissez les champs du verso, leur ordre (ligne.colonne) et la filiation"
                icon={<Layers className="w-4 h-4" />}
                {...cardSectionProps('backData')}
              >
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 pb-2 border-b border-slate-100">
                  <Field label="Police du verso">
                    <select
                      value={
                        template.card.backFieldsFontFamily ??
                        template.card.fieldsFontFamily ??
                        ''
                      }
                      onChange={(e) =>
                        patchSection('card', {
                          backFieldsFontFamily: e.target.value,
                        })
                      }
                      className="w-full px-2.5 py-1.5 border border-slate-300 rounded text-xs bg-white"
                    >
                      <option value="">Par défaut</option>
                      <option value="Arial">Arial</option>
                      <option value="Times New Roman">Times New Roman</option>
                      <option value="Georgia">Georgia</option>
                      <option value="Courier New">Courier New</option>
                      <option value="Verdana">Verdana</option>
                    </select>
                  </Field>
                  <Field label="Taille texte (pt)">
                    <input
                      type="number"
                      min={4}
                      max={9}
                      step={0.2}
                      value={
                        template.card.backFieldsFontSizePt ??
                        template.card.fieldsFontSizePt ??
                        5.4
                      }
                      onChange={(e) =>
                        patchSection('card', {
                          backFieldsFontSizePt: Math.max(
                            4,
                            Math.min(9, Number(e.target.value) || 5.4)
                          ),
                        })
                      }
                      className="w-full px-2.5 py-1.5 border border-slate-300 rounded text-xs"
                    />
                  </Field>
                  <Field label="Taille libellés (pt)">
                    <input
                      type="number"
                      min={3.5}
                      max={7}
                      step={0.2}
                      value={
                        template.card.backFieldsLabelSizePt ??
                        template.card.fieldsLabelSizePt ??
                        4.3
                      }
                      onChange={(e) =>
                        patchSection('card', {
                          backFieldsLabelSizePt: Math.max(
                            3.5,
                            Math.min(7, Number(e.target.value) || 4.3)
                          ),
                        })
                      }
                      className="w-full px-2.5 py-1.5 border border-slate-300 rounded text-xs"
                    />
                  </Field>
                </div>
                <CardFieldListEditor
                  title="Champs du verso"
                  fields={template.card.backFields ?? DEFAULT_CARD_BACK_FIELDS}
                  positions={template.card.backFieldPositions}
                  layout={template.card.backLayout ?? '1col'}
                  onChange={(nextFields, nextPositions) =>
                    patchSection('card', {
                      backFields: nextFields,
                      backFieldPositions: nextPositions,
                    })
                  }
                  onChangeLayout={(nextLayout, nextFields, nextPositions) =>
                    patchSection('card', {
                      backLayout: nextLayout,
                      backFields: nextFields,
                      backFieldPositions: nextPositions,
                    })
                  }
                />
                <div className="pt-2 border-t border-slate-100 grid grid-cols-1 gap-2">
                  <Switch
                    label="Afficher la filiation (père / mère)"
                    checked={template.blocks.filiation}
                    onChange={(v) => patchSection('blocks', { filiation: v })}
                  />
                  <Switch
                    label="Forcer le remplissage / affichage des champs (affiche « — » si non renseigné)"
                    checked={template.card.showEmptyFields !== false}
                    onChange={(v) => patchSection('card', { showEmptyFields: v })}
                  />
                </div>
              </EditorSection>

              <EditorSection
                title="Textes, validité & mentions (Verso)"
                description="En-tête du verso, consignes et mention légale"
                icon={<Type className="w-4 h-4" />}
                {...cardSectionProps('backTexts')}
              >
                <Field label="Titre du verso">
                  <input
                    type="text"
                    value={template.card.backTitle}
                    onChange={(e) => {
                      const backTitle = e.target.value;
                      if (Array.isArray(template.card.backTitleLines)) {
                        const lines = getResolvedCardTitleLines(template, 'back');
                        if (lines.length > 0) {
                          const nextLines = lines.map((l, idx) =>
                            l.id === 'ct_back_1' ||
                            (!lines.some((x) => x.id === 'ct_back_1') && idx === 0)
                              ? { ...l, text: backTitle }
                              : l
                          );
                          const updated = updateTemplateCardTitleLines(
                            template,
                            'back',
                            nextLines
                          );
                          replaceTemplate({
                            ...updated,
                            card: { ...updated.card, backTitle },
                          });
                          return;
                        }
                      }
                      patchSection('card', { backTitle });
                    }}
                    className={inputClass}
                  />
                </Field>
                <div className="grid grid-cols-2 gap-2">
                  <Switch
                    label="Afficher #ID étudiant"
                    checked={template.card.showBackId !== false}
                    onChange={(v) => patchSection('card', { showBackId: v })}
                  />
                  <Switch
                    label="Afficher consigne / note"
                    checked={template.card.showBackNote !== false}
                    onChange={(v) => patchSection('card', { showBackNote: v })}
                  />
                </div>
                {template.card.showBackNote !== false && (
                  <Field label="Consigne / Note du verso">
                    <textarea
                      rows={2}
                      value={template.card.backNote}
                      onChange={(e) =>
                        patchSection('card', { backNote: e.target.value })
                      }
                      placeholder="Ex: Cette carte est strictement personnelle..."
                      className={inputClass}
                    />
                  </Field>
                )}
                <Switch
                  label="Afficher la mention légale"
                  checked={template.blocks.legalMention}
                  onChange={(v) => patchSection('blocks', { legalMention: v })}
                />
                {template.blocks.legalMention && (
                  <Field label="Mention légale (bas du verso)">
                    <textarea
                      rows={2}
                      value={template.texts.legalMention}
                      onChange={(e) =>
                        patchSection('texts', { legalMention: e.target.value })
                      }
                      className={inputClass}
                    />
                  </Field>
                )}
                <div className="grid grid-cols-2 gap-2 pt-1">
                  <Switch
                    label="Afficher la validité"
                    checked={template.card.showValidity}
                    onChange={(v) => patchSection('card', { showValidity: v })}
                  />
                  <Field label="Durée validité (années)">
                    <input
                      type="number"
                      min={1}
                      max={5}
                      value={template.card.validityYears ?? 1}
                      onChange={(e) =>
                        patchSection('card', {
                          validityYears: Math.max(1, Number(e.target.value) || 1),
                        })
                      }
                      className={inputClass}
                    />
                  </Field>
                </div>
              </EditorSection>

              <EditorSection
                title="Signature & cachet (Verso)"
                description="Utilise automatiquement le Chef de la Scolarité et sa signature depuis Tables de saisie → Années"
                icon={<Users className="w-4 h-4" />}
                {...cardSectionProps('backSignature')}
              >
                <Switch
                  label="Afficher le bloc signature"
                  checked={template.blocks.signature}
                  onChange={(v) => patchSection('blocks', { signature: v })}
                />
                {(() => {
                  const yearNom = (sample.chefScolariteNom ?? '').trim();
                  const yearSig = (sample.chefScolariteSignature ?? '').trim();
                  const resolved = getResolvedCardSignature(sample, template);
                  return (
                    <div className="p-2.5 rounded-md border border-blue-200/80 bg-blue-50/50 space-y-1.5 text-[11px]">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-semibold text-blue-900">
                          Table de saisie → Années ({sample.annee})
                        </span>
                        <span
                          className={`px-1.5 py-0.5 rounded text-[10px] font-medium ${
                            yearNom || yearSig
                              ? 'bg-emerald-100 text-emerald-800'
                              : 'bg-slate-200/80 text-slate-600'
                          }`}
                        >
                          {yearNom || yearSig ? 'Actif sur la carte' : 'Non renseigné'}
                        </span>
                      </div>
                      <div className="flex items-center justify-between gap-2 text-slate-700">
                        <div className="min-w-0">
                          <p className="truncate">
                            <span className="text-slate-500">Chef Scolarité : </span>
                            <span className="font-medium">
                              {yearNom || resolved.name || 'Non renseigné'}
                            </span>
                          </p>
                          <p className="text-[10px] text-slate-500">
                            {yearNom || yearSig
                              ? 'Prioritaire selon l’année d’inscription de chaque étudiant.'
                              : 'Renseignez dans Tables de saisie → Années.'}
                          </p>
                        </div>
                        {(yearSig || resolved.imageUrl) && (
                          <img
                            src={resolveAssetUrl(yearSig || resolved.imageUrl)}
                            alt="Aperçu signature année"
                            className="h-8 w-16 object-contain border border-slate-200 rounded bg-white p-0.5 shrink-0"
                          />
                        )}
                      </div>
                    </div>
                  );
                })()}
              </EditorSection>

              <EditorSection
                title="QR code de vérification (Verso)"
                description="Placement, taille et contenu encodé dans le QR code"
                icon={<QrCode className="w-4 h-4" />}
                {...cardSectionProps('backQr')}
              >
                <div className="grid grid-cols-2 gap-2">
                  <Switch
                    label="Activer le QR code"
                    checked={template.blocks.qr && template.qr.enabled}
                    onChange={(v) => {
                      patchSection('blocks', { qr: v });
                      patchSection('qr', { enabled: v });
                    }}
                  />
                  <Field label="Placement QR code">
                    <select
                      value={template.card.qrPlacement ?? 'back'}
                      onChange={(e) =>
                        patchSection('card', {
                          qrPlacement: e.target.value as CardQrPlacement,
                        })
                      }
                      className={inputClass}
                    >
                      <option value="back">Verso uniquement (Page 2)</option>
                      <option value="both">Recto &amp; Verso</option>
                      <option value="front">Recto uniquement</option>
                      <option value="none">Masquer le QR</option>
                    </select>
                  </Field>
                </div>
                <label className="block">
                  <span className="block text-[11px] font-medium text-slate-600 mb-1">
                    Taille ({template.qr.size} px)
                  </span>
                  <input
                    type="range"
                    min={48}
                    max={140}
                    step={4}
                    value={template.qr.size}
                    onChange={(e) =>
                      patchSection('qr', { size: Number(e.target.value) })
                    }
                    className="w-full accent-blue-600"
                  />
                </label>
                <Field label="En-tête du contenu">
                  <input
                    type="text"
                    value={template.qr.header}
                    onChange={(e) =>
                      patchSection('qr', { header: e.target.value })
                    }
                    className={`${inputClass} font-mono`}
                  />
                </Field>
                <div className="grid grid-cols-2 gap-x-3">
                  {QR_FIELD_LABELS.map((field) => (
                    <Switch
                      key={field.key}
                      label={field.label}
                      checked={template.qr[field.key]}
                      onChange={(v) =>
                        patchSection('qr', {
                          [field.key]: v,
                        } as Partial<DocumentTemplate['qr']>)
                      }
                    />
                  ))}
                </div>
                <div>
                  <p className="text-[11px] font-medium text-slate-600 mb-1">
                    Aperçu du contenu encodé
                  </p>
                  <pre className="px-2.5 py-2 bg-slate-50 border border-slate-200 rounded text-[10px] font-mono text-slate-600 whitespace-pre-wrap max-h-24 overflow-auto">
                    {qrPayload || '—'}
                  </pre>
                </div>
              </EditorSection>
            </>
          )}

          {/* RÉGLAGES COMMUNS AUX DEUX FACES */}
          <EditorSection
            title="Thèmes, couleurs & bordures (Recto / Verso)"
            description="Style global appliqué à toute la carte"
            icon={<Palette className="w-4 h-4" />}
            {...cardSectionProps('cardThemes')}
          >
            <div className="grid grid-cols-1 gap-2">
              {presets.map((preset) => (
                <button
                  key={preset.id}
                  type="button"
                  onClick={() => {
                    const next = mergeDocumentTemplate(kind, {
                      ...template,
                      ...preset.patch,
                      header: template.header,
                      signature: template.signature,
                      footer: template.footer,
                      fields: template.fields,
                      rows: template.rows,
                    });
                    replaceTemplate(next);
                  }}
                  className="w-full text-left px-3 py-2 border border-slate-200 rounded-md hover:border-blue-400 hover:bg-blue-50/40 transition-colors flex items-center justify-between gap-2"
                >
                  <div className="min-w-0">
                    <p className="text-xs font-semibold text-slate-800">
                      {preset.name}
                    </p>
                    <p className="text-[11px] text-slate-500 truncate">
                      {preset.description}
                    </p>
                  </div>
                  <span
                    className="w-5 h-5 rounded-full border border-slate-200 shrink-0"
                    style={{
                      backgroundColor:
                        preset.patch.card?.headerColor ||
                        preset.patch.appearance?.accentColor ||
                        '#0f172a',
                    }}
                  />
                </button>
              ))}
            </div>
            <div className="grid grid-cols-2 gap-2 pt-2 border-t border-slate-100">
              <ColorField
                label="Couleur du bandeau"
                value={template.card.headerColor ?? '#1d4ed8'}
                onChange={(v) => patchSection('card', { headerColor: v })}
              />
              <ColorField
                label="Couleur d’accent"
                value={template.appearance.accentColor}
                onChange={(v) => patchSection('appearance', { accentColor: v })}
              />
              <ColorField
                label="Couleur du texte"
                value={template.appearance.textColor}
                onChange={(v) => patchSection('appearance', { textColor: v })}
              />
              <ColorField
                label="Fond de la carte"
                value={layout.backgroundColor || '#ffffff'}
                onChange={(v) => patchSection('layout', { backgroundColor: v })}
              />
            </div>
            <div className="grid grid-cols-2 gap-2 pt-1">
              <Field label="Police globale">
                <select
                  value={template.appearance.fontFamily}
                  onChange={(e) =>
                    patchSection('appearance', {
                      fontFamily: e.target.value as DocumentFontFamily,
                    })
                  }
                  className={inputClass}
                >
                  <option value="sans">Sans serif</option>
                  <option value="display">Titres (display)</option>
                  <option value="mono">Monospace</option>
                </select>
              </Field>
              <Field label="Épaisseur bordure (px)">
                <input
                  type="number"
                  min={0}
                  max={4}
                  step={0.5}
                  value={layout.borderWidthPx ?? 1}
                  onChange={(e) =>
                    patchSection('layout', {
                      borderWidthPx: Number(e.target.value) || 0,
                    })
                  }
                  className={inputClass}
                />
              </Field>
            </div>
            <div className="grid grid-cols-2 gap-2 items-center">
              <Switch
                label="Coins arrondis (CR80)"
                checked={template.card.rounded}
                onChange={(v) => patchSection('card', { rounded: v })}
              />
              <label className="block">
                <span className="block text-[11px] font-medium text-slate-600 mb-1">
                  Taille globale ({template.appearance.fontSize} px)
                </span>
                <input
                  type="range"
                  min={10}
                  max={18}
                  value={template.appearance.fontSize}
                  onChange={(e) =>
                    patchSection('appearance', {
                      fontSize: Number(e.target.value),
                    })
                  }
                  className="w-full accent-blue-600"
                />
              </label>
            </div>
          </EditorSection>

          <EditorSection
            title="Impression & planches A4"
            description="Mode recto/verso, nombre de cartes par feuille et marges"
            icon={<Printer className="w-4 h-4" />}
            {...cardSectionProps('cardPrint')}
          >
            <div className="grid grid-cols-2 gap-2">
              <Field label="Mode d’impression">
                <select
                  value={template.card.printMode ?? 'fold'}
                  onChange={(e) => {
                    const nextMode = e.target.value as CardPrintMode;
                    patchSection('card', {
                      printMode: nextMode,
                      perSheet: nextMode === 'side' ? 10 : 5,
                    });
                  }}
                  className={inputClass}
                >
                  <option value="fold">Pliage (recto/verso côte à côte)</option>
                  <option value="side">Recto puis Verso (2 pages)</option>
                </select>
              </Field>
              <Field label="Disposition feuille">
                <select
                  value={template.card.sheetLayout ?? 'sheet'}
                  onChange={(e) =>
                    patchSection('card', {
                      sheetLayout: e.target.value as CardSheetLayout,
                    })
                  }
                  className={inputClass}
                >
                  <option value="sheet">Grille multiple (recommandé)</option>
                  <option value="pair">1 carte par page</option>
                </select>
              </Field>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <Field label="Lignes par feuille A4">
                <div className="w-full px-2.5 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-md text-slate-700 font-medium">
                  {(template.card.printMode ?? 'fold') === 'side'
                    ? '5 lignes (10 cartes · 2 × 5)'
                    : '5 lignes (5 cartes · recto/verso)'}
                </div>
              </Field>
              <Field label="Marge de feuille (mm)">
                <input
                  type="number"
                  min={0}
                  max={25}
                  value={template.card.marginMm ?? 12}
                  onChange={(e) =>
                    patchSection('card', {
                      marginMm: Number(e.target.value) || 0,
                    })
                  }
                  className={inputClass}
                />
              </Field>
            </div>
            <div className="grid grid-cols-2 gap-2 pt-1">
              <Switch
                label="Lignes de coupe pointillées"
                checked={template.card.cutLine}
                onChange={(v) => patchSection('card', { cutLine: v })}
              />
              <Switch
                label="Ajuster automatiquement"
                checked={template.card.sizeToSheet}
                onChange={(v) => patchSection('card', { sizeToSheet: v })}
              />
            </div>
          </EditorSection>
        </div>
      ) : (
        <div className="space-y-3">
          <EditorSection
            title="En-tête institutionnel & logos"
            description="Disposition et logos (cliquez sur la page pour éditer les lignes)"
            icon={<ImageIcon className="w-4 h-4" />}
            {...certSectionProps('header')}
          >
                <div className="grid grid-cols-2 gap-2">
                  <Field label="Disposition de l’en-tête">
                    <select
                      value={layout.headerLayout}
                      onChange={(e) => {
                        const nextMode = e.target.value as HeaderLayoutMode;
                        const currentLines = getResolvedHeaderLines(template.header);
                        const nextAlign: HorizontalAlign =
                          nextMode === 'left' ? 'left' : 'center';
                        const nextLines =
                          nextMode === 'minimal'
                            ? currentLines
                            : currentLines.map((l) => ({ ...l, align: nextAlign }));
                        replaceTemplate({
                          ...template,
                          layout: {
                            ...layout,
                            headerLayout: nextMode,
                          },
                          header: syncHeaderLegacyFields(template.header, nextLines),
                        });
                      }}
                      className={inputClass}
                    >
                      <option value="classic">Classique (logos latéraux)</option>
                      <option value="left">Aligné à gauche</option>
                      <option value="centered">Logos centrés au-dessus</option>
                      <option value="minimal">Compact (1 ligne)</option>
                    </select>
                  </Field>
                  <div className="flex items-end pb-1">
                    <Switch
                      label="Trait séparateur"
                      checked={layout.showHeaderDivider}
                      onChange={(v) =>
                        patchSection('layout', { showHeaderDivider: v })
                      }
                    />
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-x-3">
                  <Switch
                    label="Logo principal"
                    checked={template.header.showLogo}
                    onChange={(v) => patchSection('header', { showLogo: v })}
                  />
                  <Switch
                    label="Logo de la faculté"
                    checked={template.header.showSecondaryLogo}
                    onChange={(v) =>
                      patchSection('header', { showSecondaryLogo: v })
                    }
                  />
                </div>

                <Field label="Logo principal">
                  <div
                    onDragOver={(e) => e.preventDefault()}
                    onDrop={(e) => {
                      e.preventDefault();
                      const file = e.dataTransfer.files?.[0];
                      if (file && file.type.startsWith('image/')) {
                        readImage(file, (url) =>
                          patchSection('header', { logoUrl: url, showLogo: true })
                        );
                      }
                    }}
                    className="p-2.5 rounded-lg border border-slate-200 bg-slate-50/70 space-y-2"
                  >
                    <div className="flex items-center gap-3">
                      <button
                        type="button"
                        onClick={() => logoInputRef.current?.click()}
                        title="Cliquer pour choisir le logo principal"
                        className="h-12 w-12 shrink-0 rounded-md border border-slate-200 bg-white flex items-center justify-center overflow-hidden hover:border-blue-400 transition-colors"
                      >
                        {template.header.logoUrl ? (
                          <img
                            src={resolveAssetUrl(template.header.logoUrl)}
                            alt="Logo principal"
                            className="h-full w-full object-contain p-1"
                          />
                        ) : (
                          <ImageIcon className="w-5 h-5 text-slate-300" />
                        )}
                      </button>
                      <div className="flex-1 min-w-0 flex flex-wrap items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => logoInputRef.current?.click()}
                          className="px-2.5 py-1.5 text-[11px] font-semibold text-blue-700 bg-blue-50 border border-blue-200 rounded-md hover:bg-blue-100 inline-flex items-center gap-1.5 shrink-0 transition-colors"
                        >
                          <Upload className="w-3.5 h-3.5" />
                          {template.header.logoUrl
                            ? 'Changer le logo'
                            : 'Ajouter un logo'}
                        </button>
                        {template.header.logoUrl && (
                          <button
                            type="button"
                            onClick={() =>
                              patchSection('header', { logoUrl: '' })
                            }
                            title="Retirer le logo principal"
                            className="px-2 py-1.5 text-[11px] font-medium text-red-700 bg-white border border-red-200 rounded-md hover:bg-red-50 inline-flex items-center gap-1 shrink-0 transition-colors"
                          >
                            <Trash2 className="w-3 h-3" /> Retirer
                          </button>
                        )}
                      </div>
                    </div>
                    <input
                      type="text"
                      value={template.header.logoUrl}
                      onChange={(e) =>
                        patchSection('header', { logoUrl: e.target.value })
                      }
                      placeholder="URL du logo ou glissez-déposez une image..."
                      className={`${inputClass} font-mono text-[11px]`}
                    />
                    <input
                      ref={logoInputRef}
                      type="file"
                      accept="image/*"
                      className="hidden"
                      onChange={(e) => {
                        const file = e.target.files?.[0];
                        if (file)
                          readImage(file, (url) =>
                            patchSection('header', { logoUrl: url, showLogo: true })
                          );
                        e.target.value = '';
                      }}
                    />
                  </div>
                </Field>

                <Field label="Logo de la faculté (secours si la faculté n’a pas de logo)">
                  <div
                    onDragOver={(e) => e.preventDefault()}
                    onDrop={(e) => {
                      e.preventDefault();
                      const file = e.dataTransfer.files?.[0];
                      if (file && file.type.startsWith('image/')) {
                        readImage(file, (url) =>
                          patchSection('header', {
                            secondaryLogoUrl: url,
                            showSecondaryLogo: true,
                          })
                        );
                      }
                    }}
                    className="p-2.5 rounded-lg border border-slate-200 bg-slate-50/70 space-y-2"
                  >
                    <div className="flex items-center gap-3">
                      <button
                        type="button"
                        onClick={() => secondaryLogoInputRef.current?.click()}
                        title="Cliquer pour choisir le logo de la faculté"
                        className="h-12 w-12 shrink-0 rounded-md border border-slate-200 bg-white flex items-center justify-center overflow-hidden hover:border-blue-400 transition-colors"
                      >
                        {template.header.secondaryLogoUrl ? (
                          <img
                            src={resolveAssetUrl(template.header.secondaryLogoUrl)}
                            alt="Logo faculté"
                            className="h-full w-full object-contain p-1"
                          />
                        ) : (
                          <ImageIcon className="w-5 h-5 text-slate-300" />
                        )}
                      </button>
                      <div className="flex-1 min-w-0 flex flex-wrap items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => secondaryLogoInputRef.current?.click()}
                          className="px-2.5 py-1.5 text-[11px] font-semibold text-blue-700 bg-blue-50 border border-blue-200 rounded-md hover:bg-blue-100 inline-flex items-center gap-1.5 shrink-0 transition-colors"
                        >
                          <Upload className="w-3.5 h-3.5" />
                          {template.header.secondaryLogoUrl
                            ? 'Changer le logo'
                            : 'Ajouter un logo'}
                        </button>
                        {template.header.secondaryLogoUrl && (
                          <button
                            type="button"
                            onClick={() =>
                              patchSection('header', { secondaryLogoUrl: '' })
                            }
                            title="Retirer le logo secondaire"
                            className="px-2 py-1.5 text-[11px] font-medium text-red-700 bg-white border border-red-200 rounded-md hover:bg-red-50 inline-flex items-center gap-1 shrink-0 transition-colors"
                          >
                            <Trash2 className="w-3 h-3" /> Retirer
                          </button>
                        )}
                      </div>
                    </div>
                    <input
                      type="text"
                      value={template.header.secondaryLogoUrl}
                      onChange={(e) =>
                        patchSection('header', {
                          secondaryLogoUrl: e.target.value,
                        })
                      }
                      placeholder="URL du logo ou glissez-déposez une image..."
                      className={`${inputClass} font-mono text-[11px]`}
                    />
                    <input
                      ref={secondaryLogoInputRef}
                      type="file"
                      accept="image/*"
                      className="hidden"
                      onChange={(e) => {
                        const file = e.target.files?.[0];
                        if (file)
                          readImage(file, (url) =>
                            patchSection('header', {
                              secondaryLogoUrl: url,
                              showSecondaryLogo: true,
                            })
                          );
                        e.target.value = '';
                      }}
                    />
                  </div>
                </Field>
                <div className="grid grid-cols-2 gap-3">
                  <label className="block">
                    <span className="block text-[11px] font-medium text-slate-600 mb-1">
                      Taille logo 1 ({layout.logoSizePx} px)
                    </span>
                    <input
                      type="range"
                      min={36}
                      max={120}
                      value={layout.logoSizePx}
                      onChange={(e) =>
                        patchSection('layout', {
                          logoSizePx: Number(e.target.value),
                        })
                      }
                      className="w-full accent-blue-600"
                    />
                  </label>
                  <label className="block">
                    <span className="block text-[11px] font-medium text-slate-600 mb-1">
                      Taille logo 2 ({layout.secondaryLogoSizePx} px)
                    </span>
                    <input
                      type="range"
                      min={24}
                      max={96}
                      value={layout.secondaryLogoSizePx}
                      onChange={(e) =>
                        patchSection('layout', {
                          secondaryLogoSizePx: Number(e.target.value),
                        })
                      }
                      className="w-full accent-blue-600"
                    />
                  </label>
                </div>
              </EditorSection>

          <EditorSection
            title="Titre, référence & mentions"
            description="Personnalisez les titres et le format de référence officielle"
            icon={<Type className="w-4 h-4" />}
            {...certSectionProps('titleRef')}
          >
            <div
              className={`space-y-2.5 rounded-md transition-colors ${
                activeZone === 'title'
                  ? 'p-2 -mx-2 bg-blue-50/60 ring-1 ring-blue-300'
                  : ''
              }`}
            >
              <Field label="Titre du document">
                <input
                  type="text"
                  value={template.texts.title}
                  onChange={(e) =>
                    patchSection('texts', { title: e.target.value })
                  }
                  className={inputClass}
                />
              </Field>
              <div className="grid grid-cols-2 gap-2">
                <Field label="Alignement du titre">
                  <select
                    value={layout.titleAlign}
                    onChange={(e) => {
                      const align = e.target.value as HorizontalAlign;
                      patchSection('layout', {
                        titleAlign: align,
                        elementStyles: {
                          ...(layout.elementStyles ?? {}),
                          title: {
                            ...(layout.elementStyles?.title ?? {}),
                            align,
                          },
                        },
                      });
                    }}
                    className={inputClass}
                  >
                    <option value="center">Centré</option>
                    <option value="left">Gauche</option>
                    <option value="right">Droite</option>
                  </select>
                </Field>
                <Field label={`Taille titre (${layout.titleSizeEm.toFixed(2)} em)`}>
                  <input
                    type="range"
                    min={1.1}
                    max={2.4}
                    step={0.05}
                    value={layout.titleSizeEm}
                    onChange={(e) =>
                      patchSection('layout', {
                        titleSizeEm: Number(e.target.value),
                        elementStyles: {
                          ...(layout.elementStyles ?? {}),
                          title: {
                            ...(layout.elementStyles?.title ?? {}),
                            fontSize: 0,
                          },
                        },
                      })
                    }
                    className="w-full accent-blue-600 mt-1.5"
                  />
                </Field>
              </div>
              <div className="grid grid-cols-2 gap-x-3">
                <Switch
                  label="Souligner le titre"
                  checked={layout.titleUnderline}
                  onChange={(v) =>
                    patchSection('layout', {
                      titleUnderline: v,
                      elementStyles: {
                        ...(layout.elementStyles ?? {}),
                        title: {
                          ...(layout.elementStyles?.title ?? {}),
                          underline: v,
                        },
                      },
                    })
                  }
                />
                <Switch
                  label="Titre en majuscules"
                  checked={layout.titleUppercase}
                  onChange={(v) =>
                    patchSection('layout', {
                      titleUppercase: v,
                      elementStyles: {
                        ...(layout.elementStyles ?? {}),
                        title: {
                          ...(layout.elementStyles?.title ?? {}),
                          uppercase: v,
                        },
                      },
                    })
                  }
                />
              </div>
            </div>
            <div
              className={`space-y-2.5 rounded-md transition-colors ${
                activeZone === 'reference'
                  ? 'p-2 -mx-2 bg-blue-50/60 ring-1 ring-blue-300'
                  : ''
              }`}
            >
              <Field
                label="Gabarit de référence"
                hint="Variables : {{reference}}, {{matricule}}, {{annee}}"
              >
                <input
                  type="text"
                  value={layout.referenceTemplate}
                  onChange={(e) =>
                    patchSection('layout', {
                      referenceTemplate: e.target.value,
                    })
                  }
                  className={`${inputClass} font-mono`}
                />
              </Field>
              <Field label="Libellé du matricule">
                <input
                  type="text"
                  value={layout.matriculeLabel}
                  onChange={(e) =>
                    patchSection('layout', { matriculeLabel: e.target.value })
                  }
                  className={inputClass}
                />
              </Field>
            </div>
            <div
              className={`rounded-md transition-colors ${
                activeZone === 'legalMention'
                  ? 'p-2 -mx-2 bg-blue-50/60 ring-1 ring-blue-300'
                  : ''
              }`}
            >
              <Field label="Mention légale">
                <textarea
                  rows={2}
                  value={template.texts.legalMention}
                  onChange={(e) =>
                    patchSection('texts', { legalMention: e.target.value })
                  }
                  className={inputClass}
                />
              </Field>
            </div>
          </EditorSection>

          <EditorSection
            title="Rédaction du corps"
            description="Texte du certificat avec variables dynamiques {{...}}"
            icon={<PenLine className="w-4 h-4" />}
            {...certSectionProps('body')}
          >
                <div className="flex flex-wrap gap-1.5">
                  {variables.map((v) => (
                    <button
                      key={v.key}
                      type="button"
                      onClick={() => insertVariable(v.key)}
                      title={v.label}
                      className="px-2 py-0.5 text-[11px] font-mono bg-blue-50 text-blue-800 border border-blue-200 rounded hover:bg-blue-100"
                    >
                      {`{{${v.key}}}`}
                    </button>
                  ))}
                </div>

                <textarea
                  ref={bodyRef}
                  rows={8}
                  value={template.body.template}
                  placeholder={DEFAULT_CERTIFICATE_PHRASE}
                  onChange={(e) =>
                    patchSection('body', {
                      template: e.target.value,
                      mode: 'phrase',
                    })
                  }
                  className="w-full px-2.5 py-2 text-xs border border-slate-300 rounded bg-white font-mono leading-relaxed focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500"
                />

                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] text-slate-500 tabular-nums">
                    {template.body.template.trim().length} caractères
                  </span>
                  <button
                    type="button"
                    onClick={() =>
                      patchSection('body', {
                        template: DEFAULT_CERTIFICATE_PHRASE,
                        mode: 'phrase',
                      })
                    }
                    className="px-2.5 py-1 text-[11px] font-medium text-slate-700 bg-white border border-slate-300 rounded hover:bg-slate-50 inline-flex items-center gap-1"
                  >
                    <RotateCcw className="w-3 h-3" /> Phrase type
                  </button>
                </div>
              </EditorSection>

          <EditorSection
            title="Signature & cachet"
            description="Lieu, date, signataire et image de cachet"
            icon={<Users className="w-4 h-4" />}
            {...certSectionProps('signature')}
          >
                <div className="grid grid-cols-2 gap-2">
                  <Field label="Lieu">
                    <input
                      type="text"
                      value={template.signature.place}
                      onChange={(e) =>
                        patchSection('signature', { place: e.target.value })
                      }
                      className={inputClass}
                    />
                  </Field>
                  <Field label="Alignement">
                    <select
                      value={layout.signatureAlign}
                      onChange={(e) => {
                        const align = e.target.value as HorizontalAlign;
                        patchSection('layout', {
                          signatureAlign: align,
                          elementStyles: {
                            ...(layout.elementStyles ?? {}),
                            signature: {
                              ...(layout.elementStyles?.signature ?? {}),
                              align,
                              offsetX: 0,
                            },
                          },
                        });
                      }}
                      className={inputClass}
                    >
                      <option value="right">À droite</option>
                      <option value="center">Centré</option>
                      <option value="left">À gauche</option>
                    </select>
                  </Field>
                </div>
                {((layout.elementStyles?.signature?.offsetX ?? 0) !== 0 ||
                  (layout.elementStyles?.signature?.offsetY ?? 0) !== 0) && (
                  <div className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded bg-emerald-50 border border-emerald-200 text-[11px] text-emerald-900">
                    <span className="font-mono tabular-nums">
                      Décalage : X {layout.elementStyles?.signature?.offsetX ?? 0}px · Y{' '}
                      {layout.elementStyles?.signature?.offsetY ?? 0}px
                    </span>
                    <button
                      type="button"
                      onClick={() =>
                        patchSection('layout', {
                          elementStyles: {
                            ...(layout.elementStyles ?? {}),
                            signature: {
                              ...(layout.elementStyles?.signature ?? {}),
                              offsetX: 0,
                              offsetY: 0,
                            },
                          },
                        })
                      }
                      className="font-medium underline hover:text-emerald-700"
                    >
                      Recentrer
                    </button>
                  </div>
                )}
                <Field
                  label="Phrase de date"
                  hint="Variables : {{lieu}}, {{date}}"
                >
                  <input
                    type="text"
                    value={layout.datePhraseTemplate}
                    onChange={(e) =>
                      patchSection('layout', {
                        datePhraseTemplate: e.target.value,
                      })
                    }
                    className={inputClass}
                  />
                </Field>
                <Field label="Fonction du signataire">
                  <input
                    type="text"
                    value={template.signature.title}
                    onChange={(e) =>
                      patchSection('signature', { title: e.target.value })
                    }
                    className={inputClass}
                  />
                </Field>
                <Field label="Nom du signataire (optionnel)">
                  <input
                    type="text"
                    value={template.signature.name}
                    onChange={(e) =>
                      patchSection('signature', { name: e.target.value })
                    }
                    className={inputClass}
                  />
                </Field>
                <div className="grid grid-cols-2 gap-x-3">
                  <Switch
                    label="Afficher la date"
                    checked={template.signature.showDate}
                    onChange={(v) => patchSection('signature', { showDate: v })}
                  />
                  <Switch
                    label="Signature / cachet image"
                    checked={template.signature.showImage}
                    onChange={(v) => patchSection('signature', { showImage: v })}
                  />
                </div>
                <Field label="Image de signature ou cachet">
                  <div className="flex items-center gap-2">
                    {template.signature.imageUrl ? (
                      <img
                        src={resolveAssetUrl(template.signature.imageUrl)}
                        alt="Signature"
                        className="h-10 w-20 object-contain border border-slate-200 rounded bg-white"
                      />
                    ) : (
                      <span className="h-10 w-20 border border-dashed border-slate-300 rounded flex items-center justify-center text-[10px] text-slate-400">
                        Aucune
                      </span>
                    )}
                    <button
                      type="button"
                      onClick={() => signatureInputRef.current?.click()}
                      className="px-2 py-1.5 text-[11px] font-medium text-slate-700 bg-white border border-slate-300 rounded hover:bg-slate-50 inline-flex items-center gap-1"
                    >
                      <Upload className="w-3 h-3" /> Importer
                    </button>
                    {template.signature.imageUrl && (
                      <button
                        type="button"
                        onClick={() =>
                          patchSection('signature', { imageUrl: '' })
                        }
                        className="px-2 py-1.5 text-[11px] font-medium text-red-700 bg-white border border-red-200 rounded hover:bg-red-50"
                      >
                        Retirer
                      </button>
                    )}
                    <input
                      ref={signatureInputRef}
                      type="file"
                      accept="image/*"
                      className="hidden"
                      onChange={(e) => {
                        const file = e.target.files?.[0];
                        if (file)
                          readImage(file, (url) =>
                            patchSection('signature', {
                              imageUrl: url,
                              showImage: true,
                            })
                          );
                        e.target.value = '';
                      }}
                    />
                  </div>
                </Field>
                {template.signature.imageUrl && (
                  <label className="block">
                    <span className="block text-[11px] font-medium text-slate-600 mb-1">
                      Hauteur de la signature ({layout.signatureImageHeightPx} px)
                    </span>
                    <input
                      type="range"
                      min={28}
                      max={110}
                      value={layout.signatureImageHeightPx}
                      onChange={(e) =>
                        patchSection('layout', {
                          signatureImageHeightPx: Number(e.target.value),
                        })
                      }
                      className="w-full accent-blue-600"
                    />
                  </label>
                )}
              </EditorSection>

          <EditorSection
            title="QR code de vérification"
            description="Contenu encodé, position et taille"
            icon={<QrCode className="w-4 h-4" />}
            {...certSectionProps('qr')}
          >
                <Switch
                  label="Activer le QR code"
                  checked={template.qr.enabled}
                  onChange={(v) => patchSection('qr', { enabled: v })}
                />
                <Field label="Contenu encodé">
                  <select
                    value={template.qr.mode}
                    onChange={(e) =>
                      patchSection('qr', {
                        mode: e.target.value as QrContentMode,
                      })
                    }
                    className={inputClass}
                  >
                    {QR_MODES.map((m) => (
                      <option key={m.value} value={m.value}>
                        {m.label}
                      </option>
                    ))}
                  </select>
                </Field>
                <Field
                  label="Gabarit d’URL de vérification"
                  hint="Variables : {{reference}}, {{matricule}}, {{annee}}"
                >
                  <input
                    type="text"
                    value={template.qr.urlTemplate}
                    onChange={(e) =>
                      patchSection('qr', { urlTemplate: e.target.value })
                    }
                    disabled={template.qr.mode === 'structured'}
                    className={`${inputClass} font-mono disabled:opacity-50`}
                  />
                </Field>
                <div className="grid grid-cols-2 gap-2">
                  <Field label="Position">
                    <select
                      value={template.qr.position}
                      onChange={(e) =>
                        patchSection('qr', {
                          position: e.target.value as QrPosition,
                        })
                      }
                      className={inputClass}
                    >
                      {QR_POSITIONS.map((p) => (
                        <option key={p.value} value={p.value}>
                          {p.label}
                        </option>
                      ))}
                    </select>
                  </Field>
                  <Field label="Taille">
                    <select
                      value={template.qr.preset}
                      onChange={(e) => {
                        const preset = e.target.value as QrSize;
                        patchSection('qr', {
                          preset,
                          size: QR_PIXEL_SIZES[preset],
                        });
                      }}
                      className={inputClass}
                    >
                      {QR_SIZES.map((s) => (
                        <option key={s.value} value={s.value}>
                          {s.label}
                        </option>
                      ))}
                    </select>
                  </Field>
                </div>
                <Field label="Libellé sous le QR code">
                  <input
                    type="text"
                    value={template.qr.label}
                    onChange={(e) =>
                      patchSection('qr', { label: e.target.value })
                    }
                    className={inputClass}
                  />
                </Field>
                <Switch
                  label="Afficher le libellé"
                  checked={template.qr.showLabel}
                  onChange={(v) => patchSection('qr', { showLabel: v })}
                />
                <div>
                  <p className="text-[11px] font-medium text-slate-600 mb-1">
                    Aperçu du contenu encodé
                  </p>
                  <pre className="px-2.5 py-2 bg-slate-50 border border-slate-200 rounded text-[10px] font-mono text-slate-600 whitespace-pre-wrap max-h-28 overflow-auto">
                    {qrPayload || '—'}
                  </pre>
                </div>
              </EditorSection>

          <EditorSection
            title="Pied de page"
            description="Coordonnées et note affichées en bas (et sous l’en-tête)"
            {...certSectionProps('footer')}
          >
                <Switch
                  label="Afficher le pied de page"
                  checked={template.footer.showFooter}
                  onChange={(v) => patchSection('footer', { showFooter: v })}
                />
                <Field label="Adresse">
                  <input
                    type="text"
                    value={template.footer.address}
                    onChange={(e) =>
                      patchSection('footer', { address: e.target.value })
                    }
                    className={inputClass}
                  />
                </Field>
                <Field label="Contacts (téléphone, e-mail, site)">
                  <input
                    type="text"
                    value={template.footer.contacts}
                    onChange={(e) =>
                      patchSection('footer', { contacts: e.target.value })
                    }
                    className={inputClass}
                  />
                </Field>
                <Field label="Note de bas de page">
                  <input
                    type="text"
                    value={template.footer.note}
                    onChange={(e) =>
                      patchSection('footer', { note: e.target.value })
                    }
                    className={inputClass}
                  />
                </Field>
              </EditorSection>

          <EditorSection
            title="Ordre & visibilité des zones"
            description="Réordonnez les blocs du document ou masquez-les en un clic"
            icon={<Layers className="w-4 h-4" />}
            {...certSectionProps('order')}
          >
            <SectionOrderManager
              template={template}
              patchSection={patchSection}
              onFocusZone={(sec) => {
                const target = ORDER_KEY_TO_TARGET[sec];
                if (!target) return;
                focusCertSection(target.sectionId, true);
                onSelectZone?.(target.zone);
              }}
            />
            <div className="pt-2 border-t border-slate-100">
              <Switch
                label="Afficher l’en-tête & les logos"
                checked={template.blocks.header}
                onChange={(v) => patchSection('blocks', { header: v })}
              />
            </div>
          </EditorSection>

          <EditorSection
            title="Apparence, couleurs & typographie"
            description="Thèmes rapides, palette, police et marges"
            icon={<Palette className="w-4 h-4" />}
            {...certSectionProps('appearance')}
          >
            <div className="space-y-4">
              <div className="grid grid-cols-1 gap-1.5">
                {presets.map((preset) => (
                  <button
                    key={preset.id}
                    type="button"
                    onClick={() => {
                      const next = mergeDocumentTemplate(kind, {
                        ...template,
                        ...preset.patch,
                        header: template.header,
                        signature: template.signature,
                        footer: template.footer,
                        fields: template.fields,
                        rows: template.rows,
                      });
                      replaceTemplate(next);
                    }}
                    className="w-full text-left px-3 py-1.5 border border-slate-200 rounded-md hover:border-blue-400 hover:bg-blue-50/40 transition-colors flex items-center justify-between gap-2"
                  >
                    <div className="min-w-0">
                      <p className="text-xs font-semibold text-slate-800">
                        {preset.name}
                      </p>
                      <p className="text-[11px] text-slate-500 truncate">
                        {preset.description}
                      </p>
                    </div>
                    <span
                      className="w-4 h-4 rounded-full border border-slate-200 shrink-0"
                      style={{
                        backgroundColor:
                          preset.patch.card?.headerColor ||
                          preset.patch.appearance?.accentColor ||
                          '#0f172a',
                      }}
                    />
                  </button>
                ))}
              </div>

              <div className="pt-3 border-t border-slate-100 grid grid-cols-2 gap-2">
                <ColorField
                  label="Couleur d’accent"
                  value={template.appearance.accentColor}
                  onChange={(v) =>
                    patchSection('appearance', { accentColor: v })
                  }
                />
                <ColorField
                  label="Couleur du texte"
                  value={template.appearance.textColor}
                  onChange={(v) => patchSection('appearance', { textColor: v })}
                />
                <ColorField
                  label="Fond du document"
                  value={layout.backgroundColor || '#ffffff'}
                  onChange={(v) =>
                    patchSection('layout', { backgroundColor: v })
                  }
                />
                <ColorField
                  label="Trait d’en-tête"
                  value={
                    layout.headerDividerColor ||
                    template.appearance.accentColor
                  }
                  onChange={(v) =>
                    patchSection('layout', { headerDividerColor: v })
                  }
                />
              </div>

              <div className="pt-3 border-t border-slate-100 space-y-3">
                <Field label="Police globale">
                  <select
                    value={template.appearance.fontFamily}
                    onChange={(e) =>
                      patchSection('appearance', {
                        fontFamily: e.target.value as DocumentFontFamily,
                      })
                    }
                    className={inputClass}
                  >
                    <option value="sans">Sans serif</option>
                    <option value="display">Titres (display)</option>
                    <option value="mono">Monospace</option>
                  </select>
                </Field>

                <label className="block">
                  <span className="block text-[11px] font-medium text-slate-600 mb-1">
                    Taille de base ({template.appearance.fontSize} px)
                  </span>
                  <input
                    type="range"
                    min={10}
                    max={18}
                    value={template.appearance.fontSize}
                    onChange={(e) =>
                      patchSection('appearance', {
                        fontSize: Number(e.target.value),
                      })
                    }
                    className="w-full accent-blue-600"
                  />
                </label>

                <label className="block">
                  <span className="block text-[11px] font-medium text-slate-600 mb-1">
                    Marge interne ({layout.pagePaddingPx} px)
                  </span>
                  <input
                    type="range"
                    min={16}
                    max={64}
                    step={2}
                    value={layout.pagePaddingPx}
                    onChange={(e) =>
                      patchSection('layout', {
                        pagePaddingPx: Number(e.target.value),
                      })
                    }
                    className="w-full accent-blue-600"
                  />
                </label>

                <div className="pt-2 border-t border-slate-100 space-y-2">
                  <Switch
                    label="Afficher le filigrane"
                    checked={template.blocks.watermark}
                    onChange={(v) => patchSection('blocks', { watermark: v })}
                  />
                  {template.blocks.watermark && (
                    <>
                      <Field label="Texte du filigrane">
                        <input
                          type="text"
                          value={template.appearance.watermarkText}
                          onChange={(e) =>
                            patchSection('appearance', {
                              watermarkText: e.target.value,
                            })
                          }
                          className={inputClass}
                        />
                      </Field>
                      <label className="block">
                        <span className="block text-[11px] font-medium text-slate-600 mb-1">
                          Opacité ({Math.round(template.appearance.watermarkOpacity * 100)} %)
                        </span>
                        <input
                          type="range"
                          min={2}
                          max={30}
                          value={Math.round(
                            template.appearance.watermarkOpacity * 100
                          )}
                          onChange={(e) =>
                            patchSection('appearance', {
                              watermarkOpacity: Number(e.target.value) / 100,
                            })
                          }
                          className="w-full accent-blue-600"
                        />
                      </label>
                    </>
                  )}
                </div>
              </div>
            </div>
          </EditorSection>

          <EditorSection
            title="Impression & format"
            icon={<Printer className="w-4 h-4" />}
            {...certSectionProps('print')}
          >
                <p className="text-[11px] text-blue-900 bg-blue-50 border border-blue-200 rounded-md px-3 py-2 inline-flex items-center gap-2">
                  {template.print.duplicateSame ? (
                    <>
                      <span className="font-semibold">Impression multiple :</span>{' '}
                      2 exemplaires identiques par certificat, sur la même
                      feuille A4
                    </>
                  ) : (
                    <>
                      <span className="font-semibold">Automatique :</span> 1
                      destinataire = 1 certificat par page A4 · plusieurs
                      destinataires = 2 par page A4
                    </>
                  )}
                </p>
                <div className="grid grid-cols-2 gap-2">
                  <Field label="Marges d’impression (mm)">
                    <input
                      type="number"
                      min={0}
                      max={30}
                      value={template.print.marginMm}
                      onChange={(e) =>
                        patchSection('print', {
                          marginMm: Number(e.target.value) || 0,
                        })
                      }
                      className={`${inputClass} font-mono`}
                    />
                  </Field>
                </div>
                <Switch
                  label="Ligne de découpe en pointillés"
                  checked={template.print.cutLine}
                  onChange={(v) => patchSection('print', { cutLine: v })}
                />
                <Switch
                  label="Impression multiple : 2 exemplaires identiques par certificat"
                  checked={template.print.duplicateSame}
                  onChange={(v) => patchSection('print', { duplicateSame: v })}
                />
                <p className="text-[11px] text-slate-500">
                  Chaque certificat est alors édité en deux exemplaires sur la
                  même feuille A4 (souche d’archive + exemplaire remis à
                  l’étudiant).
                </p>
              </EditorSection>
        </div>
      )}

      {fieldError && (
        <div className="px-3 py-2 text-[11px] bg-amber-50 border border-amber-200 text-amber-900 rounded flex items-center gap-1.5">
          <Check className="w-3.5 h-3.5 shrink-0" />
          {fieldError}
        </div>
      )}
    </div>
  );
}
