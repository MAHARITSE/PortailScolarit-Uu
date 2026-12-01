import { useState } from 'react';
import {
  AlignCenter,
  AlignLeft,
  AlignRight,
  ArrowDown,
  ArrowUp,
  Bold,
  Italic,
  Plus,
  Trash2,
  Underline,
} from 'lucide-react';
import { resolveAssetUrl } from '../services/assetUrl';
import {
  CARD_FRONT_FIELD_OPTIONS,
  DEFAULT_CARD_FRONT_FIELDS,
  DEFAULT_DOCUMENT_TEMPLATES,
  buildDocumentQrPayload,
  getResolvedHeaderLines,
  getVisibleCardFrontFields,
  getVisibleDocumentRows,
  isEmptyDocumentValue,
  syncHeaderLegacyFields,
} from '../services/database';
import {
  DocumentTemplate,
  EnrichedInscription,
} from '../types/scolarite';

type CardHeaderLine = ReturnType<typeof getResolvedHeaderLines>[number];
import { DocumentZoneTarget } from './CertificateDocument';
import { QrCodeCanvas } from './QrCodeCanvas';

interface StudentCardDocumentProps {
  record: EnrichedInscription;
  template?: DocumentTemplate;
  /** Face(s) à rendre : recto seul par défaut */
  side?: 'front' | 'back' | 'both';
  /** Mode interactif du studio : clic sur une zone pour l'inspecter */
  onSelectZone?: (zone: DocumentZoneTarget) => void;
  activeZone?: DocumentZoneTarget | null;
  editable?: boolean;
  onChangeTemplate?: (next: DocumentTemplate) => void;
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
  editable = false,
  onChangeTemplate,
  scale = 1,
}: StudentCardDocumentProps) {
  const tpl = template ?? DEFAULT_DOCUMENT_TEMPLATES.carte;
  const { header, texts, appearance, card, blocks } = tpl;
  const resolvedHeaderLines = getResolvedHeaderLines(header);
  const [selectedHeaderLineId, setSelectedHeaderLineId] = useState<string | null>(
    null
  );
  const isInteractive = Boolean(editable && onChangeTemplate);
  const activeHeaderLineIndex = resolvedHeaderLines.findIndex(
    (l) => l.id === selectedHeaderLineId
  );
  const activeHeaderLine =
    activeHeaderLineIndex >= 0 ? resolvedHeaderLines[activeHeaderLineIndex] : null;

  const updateHeaderLines = (nextLines: CardHeaderLine[]) => {
    if (!onChangeTemplate) return;
    onChangeTemplate({
      ...tpl,
      header: syncHeaderLegacyFields(header, nextLines),
    });
  };

  const patchHeaderLine = (
    lineId: string,
    patch: Partial<CardHeaderLine>
  ) => {
    updateHeaderLines(
      resolvedHeaderLines.map((l) => (l.id === lineId ? { ...l, ...patch } : l))
    );
  };

  const moveHeaderLine = (index: number, delta: -1 | 1) => {
    const target = index + delta;
    if (target < 0 || target >= resolvedHeaderLines.length) return;
    const copy = [...resolvedHeaderLines];
    const [moved] = copy.splice(index, 1);
    copy.splice(target, 0, moved);
    updateHeaderLines(copy);
  };

  const addHeaderLine = () => {
    const newLine: CardHeaderLine = {
      id: `hl-${Date.now()}`,
      label: `Ligne ${resolvedHeaderLines.length + 1}`,
      text: 'Nouvelle ligne',
      fontFamily: 'Arial',
      fontSize: 9,
      bold: false,
      italic: false,
      underline: false,
      uppercase: false,
      align: 'left',
    };
    updateHeaderLines([...resolvedHeaderLines, newLine]);
    setSelectedHeaderLineId(newLine.id);
    onSelectZone?.('header');
  };

  const removeHeaderLine = (lineId: string) => {
    if (resolvedHeaderLines.length <= 1) return;
    const next = resolvedHeaderLines.filter((l) => l.id !== lineId);
    updateHeaderLines(next);
    setSelectedHeaderLineId(next[0]?.id ?? null);
  };
  const layout = tpl.layout ?? DEFAULT_DOCUMENT_TEMPLATES.carte.layout;

  const frontQrSize = Math.max(46, Math.round(tpl.qr.size * 0.72));
  const backQrSize = Math.max(68, Math.round(tpl.qr.size * 0.92));
  const qrPayload = buildDocumentQrPayload(record, tpl);
  const activeRows = getVisibleDocumentRows(record, tpl.rows);
  const validityStart = record.annee ? record.annee.split('-')[0] : '';
  const validityEnd =
    validityStart && card.validityYears > 0
      ? String(Number(validityStart) + card.validityYears)
      : '';

  const photoPosition = card.photoPosition ?? 'left';
  const photoShape = card.photoShape ?? 'rounded';
  const qrPlacement = card.qrPlacement ?? 'back';
  const headerStyle = card.headerStyle ?? 'solid';
  const frontFieldIds =
    card.frontFields && card.frontFields.length > 0
      ? card.frontFields
      : DEFAULT_CARD_FRONT_FIELDS;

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
  // Réduction homothétique (`transform: scale`) : la mise en page interne reste
  // identique (aucun débordement, aucun texte tronqué) et la carte occupe
  // `85,6 mm × scale` dans la feuille. Le conteneur (`.card-cell`) est
  // dimensionné à la taille réduite pour que la pagination reste exacte.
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

  const headerBand = (
    <div
      className="flex items-center gap-[2mm] px-[3mm] py-[1.6mm]"
      style={headerBandStyle}
    >
      {header.showLogo && header.logoUrl && (
        <img
          src={resolveAssetUrl(header.logoUrl)}
          alt="Logo"
          referrerPolicy="no-referrer"
          className="w-[7mm] h-[7mm] object-contain rounded-[1mm] bg-white/90 p-[0.4mm]"
        />
      )}
      <div className="min-w-0 flex-1 space-y-[0.2mm]">
        {resolvedHeaderLines.map((line) => {
          const isSelected = isInteractive && selectedHeaderLineId === line.id;
          const cardFontPt = Math.max(4.5, Math.round(line.fontSize * 0.55 * 10) / 10);
          return (
            <div
              key={line.id}
              onClick={
                isInteractive
                  ? (e) => {
                      e.stopPropagation();
                      setSelectedHeaderLineId(line.id);
                      onSelectZone?.('header');
                    }
                  : undefined
              }
              className={`leading-tight truncate ${
                isInteractive ? 'cursor-pointer rounded px-0.5 transition-colors' : ''
              } ${
                isSelected
                  ? 'ring-1 ring-emerald-400 bg-white/20'
                  : isInteractive
                    ? 'hover:bg-white/10'
                    : ''
              }`}
              style={{
                fontFamily: line.fontFamily || undefined,
                fontSize: `${cardFontPt}pt`,
                fontWeight: line.bold ? 700 : 400,
                fontStyle: line.italic ? 'italic' : 'normal',
                textDecoration: line.underline ? 'underline' : 'none',
                textTransform: line.uppercase ? 'uppercase' : 'none',
                textAlign: line.align || 'left',
                color: isMinimalHeader ? card.headerColor : undefined,
              }}
              contentEditable={isInteractive}
              suppressContentEditableWarning
              onBlur={
                isInteractive
                  ? (e) => {
                      const nextText = e.currentTarget.textContent ?? '';
                      if (nextText !== line.text) {
                        patchHeaderLine(line.id, { text: nextText });
                      }
                    }
                  : undefined
              }
            >
              {line.text}
            </div>
          );
        })}
        <p
          className={`text-[5pt] uppercase tracking-wide truncate ${
            isMinimalHeader ? 'text-slate-600' : 'opacity-90'
          }`}
        >
          {texts.title || "Carte d'Étudiant"}
        </p>
        {isInteractive && (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              addHeaderLine();
            }}
            className="mt-0.5 inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded border border-dashed border-white/60 text-[8px] font-medium bg-black/15 hover:bg-black/25 text-white"
          >
            <Plus className="w-2.5 h-2.5" />
            Ajouter une ligne
          </button>
        )}
      </div>
      <div
        className={`ml-auto text-[5pt] font-mono tabular-nums text-right leading-tight ${
          isMinimalHeader ? 'text-slate-600' : 'text-white/90'
        }`}
      >
        <p>Année</p>
        <p
          className="font-bold text-[6.5pt]"
          style={isMinimalHeader ? { color: card.headerColor } : undefined}
        >
          {record.annee}
        </p>
      </div>
    </div>
  );

  // Photo agrandie au recto (encore plus généreuse lorsque le QR est uniquement au verso / Page 2)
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

  const photoElement = card.showPhoto && (
    <div
      className={`shrink-0 ${photoShapeClass} overflow-hidden flex items-center justify-center text-center`}
      style={{
        border: `0.3mm solid ${appearance.accentColor}55`,
        backgroundColor: '#f1f5f9',
      }}
      onClick={(e) => {
        if (!onSelectZone) return;
        e.stopPropagation();
        onSelectZone('cardPhoto');
      }}
    >
      {record.photo ? (
        <img
          src={record.photo}
          alt={`Photo de ${record.nom}`}
          className="w-full h-full object-cover object-top"
        />
      ) : (
        <span className="text-[4.6pt] text-slate-400 px-[1mm] leading-tight">
          {card.photoHint || 'Photo'}
        </span>
      )}
    </div>
  );

  const fieldLabelFor = (id: string): string => {
    const custom = tpl.fields.find((f) => f.id === id);
    if (custom) return custom.label;
    const row = tpl.rows.find((r) => r.id === id);
    if (row) return row.label;
    return CARD_FRONT_FIELD_OPTIONS.find((o) => o.id === id)?.label ?? id;
  };

  const visibleFrontFields = getVisibleCardFrontFields(
    record,
    frontFieldIds
  ).slice(0, 6);
  const footerLeftText = card.footerText?.trim()
    ? card.footerText
    : !isEmptyDocumentValue(record.faculte)
      ? record.faculte
      : '';

  return (
    <div className={`${FONT_CLASS[appearance.fontFamily]} space-y-[6mm]`}>
      {isInteractive && activeHeaderLine && (
        <div
          className="no-print bg-white border border-slate-200 rounded-xl shadow-md px-3.5 py-2.5 space-y-2 text-xs"
          onClick={(e) => e.stopPropagation()}
        >
          <div className="flex items-center justify-between gap-2">
            <span className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">
              Ligne d&apos;en-tête · {activeHeaderLineIndex + 1} sur{' '}
              {resolvedHeaderLines.length} — {activeHeaderLine.label}
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            <select
              value={activeHeaderLine.fontFamily}
              onChange={(e) =>
                patchHeaderLine(activeHeaderLine.id, {
                  fontFamily: e.target.value,
                })
              }
              className="px-2 py-1 border border-slate-300 rounded text-xs bg-white text-slate-800"
            >
              <option value="Arial">Arial</option>
              <option value="Times New Roman">Times New Roman</option>
              <option value="Georgia">Georgia</option>
              <option value="Courier New">Courier New</option>
              <option value="Verdana">Verdana</option>
            </select>

            <input
              type="number"
              min={6}
              max={24}
              value={activeHeaderLine.fontSize}
              onChange={(e) =>
                patchHeaderLine(activeHeaderLine.id, {
                  fontSize: Math.max(6, Math.min(24, Number(e.target.value) || 9)),
                })
              }
              className="w-14 px-2 py-1 border border-slate-300 rounded text-xs text-slate-800"
              aria-label="Taille de police"
            />

            <button
              type="button"
              onClick={() =>
                patchHeaderLine(activeHeaderLine.id, {
                  bold: !activeHeaderLine.bold,
                })
              }
              className={`p-1.5 rounded border ${
                activeHeaderLine.bold
                  ? 'bg-emerald-50 border-emerald-400 text-emerald-700'
                  : 'border-slate-200 text-slate-600 hover:bg-slate-50'
              }`}
              title="Gras"
            >
              <Bold className="w-3.5 h-3.5" />
            </button>

            <button
              type="button"
              onClick={() =>
                patchHeaderLine(activeHeaderLine.id, {
                  italic: !activeHeaderLine.italic,
                })
              }
              className={`p-1.5 rounded border ${
                activeHeaderLine.italic
                  ? 'bg-emerald-50 border-emerald-400 text-emerald-700'
                  : 'border-slate-200 text-slate-600 hover:bg-slate-50'
              }`}
              title="Italique"
            >
              <Italic className="w-3.5 h-3.5" />
            </button>

            <button
              type="button"
              onClick={() =>
                patchHeaderLine(activeHeaderLine.id, {
                  underline: !activeHeaderLine.underline,
                })
              }
              className={`p-1.5 rounded border ${
                activeHeaderLine.underline
                  ? 'bg-emerald-50 border-emerald-400 text-emerald-700'
                  : 'border-slate-200 text-slate-600 hover:bg-slate-50'
              }`}
              title="Souligné"
            >
              <Underline className="w-3.5 h-3.5" />
            </button>

            <button
              type="button"
              onClick={() =>
                patchHeaderLine(activeHeaderLine.id, {
                  uppercase: !activeHeaderLine.uppercase,
                })
              }
              className={`px-1.5 py-1 rounded border text-[11px] font-semibold ${
                activeHeaderLine.uppercase
                  ? 'bg-emerald-50 border-emerald-400 text-emerald-700'
                  : 'border-slate-200 text-slate-600 hover:bg-slate-50'
              }`}
              title="Majuscules"
            >
              AA
            </button>

            <div className="h-4 w-px bg-slate-200 mx-0.5" />

            {(
              [
                ['left', AlignLeft, 'Aligner à gauche'],
                ['center', AlignCenter, 'Centrer'],
                ['right', AlignRight, 'Aligner à droite'],
              ] as const
            ).map(([alignVal, Icon, title]) => (
              <button
                key={alignVal}
                type="button"
                onClick={() =>
                  patchHeaderLine(activeHeaderLine.id, { align: alignVal })
                }
                className={`p-1.5 rounded border ${
                  activeHeaderLine.align === alignVal
                    ? 'bg-emerald-50 border-emerald-400 text-emerald-700'
                    : 'border-slate-200 text-slate-600 hover:bg-slate-50'
                }`}
                title={title}
              >
                <Icon className="w-3.5 h-3.5" />
              </button>
            ))}

            <div className="h-4 w-px bg-slate-200 mx-0.5" />

            <button
              type="button"
              onClick={() => moveHeaderLine(activeHeaderLineIndex, -1)}
              disabled={activeHeaderLineIndex === 0}
              className="p-1.5 rounded border border-slate-200 text-slate-600 hover:bg-slate-50 disabled:opacity-40"
              title="Monter"
            >
              <ArrowUp className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => moveHeaderLine(activeHeaderLineIndex, 1)}
              disabled={activeHeaderLineIndex === resolvedHeaderLines.length - 1}
              className="p-1.5 rounded border border-slate-200 text-slate-600 hover:bg-slate-50 disabled:opacity-40"
              title="Descendre"
            >
              <ArrowDown className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => removeHeaderLine(activeHeaderLine.id)}
              disabled={resolvedHeaderLines.length <= 1}
              className="p-1.5 rounded border border-slate-200 text-red-600 hover:bg-red-50 disabled:opacity-40"
              title="Supprimer la ligne"
            >
              <Trash2 className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      )}
      {/* ---------- RECTO ---------- */}
      {side !== 'back' && (
        <section
          className={`${cardBase} ${radius} ${
            onSelectZone ? 'cursor-pointer' : ''
          } ${activeZone === 'cardFront' ? 'ring-2 ring-blue-500 ring-offset-2' : ''}`}
          style={cardStyle}
          onClick={() => onSelectZone?.('cardFront')}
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

          <div className="flex items-center gap-[2.5mm] px-[3mm] py-[1.8mm] flex-1 min-h-0">
            {photoPosition === 'left' && photoElement}

            <div className="min-w-0 flex-1 space-y-[1.1mm]">
              <div>
                <p className="text-[5pt] uppercase tracking-wide text-slate-500 leading-none">
                  Nom et prénom(s)
                </p>
                <p className="text-[8.6pt] font-bold leading-tight truncate">
                  {record.nom} {record.prenom}
                </p>
              </div>

              <div className="grid grid-cols-2 gap-x-[2mm] gap-y-[0.8mm] text-[5.6pt] leading-tight">
                {visibleFrontFields.map(({ id: fieldId, value }) => {
                  const full =
                    fieldId === 'mention' ||
                    fieldId === 'faculte' ||
                    fieldId === 'parcours' ||
                    fieldId === 'domaine';
                  return (
                    <div key={fieldId} className={full ? 'col-span-2' : ''}>
                      <p className="text-[4.5pt] uppercase text-slate-500 leading-none truncate">
                        {fieldLabelFor(fieldId)}
                      </p>
                      <p
                        className={`truncate ${
                          fieldId === 'numInscription' || fieldId === 'reference'
                            ? 'font-mono font-semibold'
                            : fieldId === 'niveau' || fieldId === 'mention'
                              ? 'font-semibold'
                              : ''
                        }`}
                      >
                        {value}
                      </p>
                    </div>
                  );
                })}
              </div>

              <div className="flex items-center justify-between gap-[1.5mm] pt-[0.3mm]">
                {blocks.signature && (
                  <p className="text-[4.6pt] text-slate-500 leading-tight truncate">
                    {tpl.signature.title}
                  </p>
                )}
                {!showFrontQr && card.showValidity && validityEnd && (
                  <p className="text-[4.6pt] font-mono text-slate-600 leading-tight shrink-0">
                    Valable {validityStart}–{validityEnd}
                  </p>
                )}
              </div>
            </div>

            {photoPosition === 'right' && photoElement}

            {showFrontQr && (
              <div
                className="shrink-0 flex flex-col items-center justify-between"
                onClick={(e) => {
                  if (!onSelectZone) return;
                  e.stopPropagation();
                  onSelectZone('qr');
                }}
              >
                <div className="bg-white p-[0.6mm] rounded-[0.8mm]">
                  <QrCodeCanvas value={qrPayload} size={frontQrSize} />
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

          <div
            className="px-[3mm] py-[1mm] text-[4.6pt] flex items-center justify-between gap-[2mm]"
            style={{ backgroundColor: `${card.headerColor}12` }}
          >
            <span className="truncate">{footerLeftText}</span>
            <span className="font-mono tabular-nums shrink-0">
              {record.reference ? `Réf. ${record.reference}` : ''}
            </span>
          </div>
        </section>
      )}

      {/* ---------- VERSO ---------- */}
      {side !== 'front' && (
        <section
          className={`${cardBase} ${radius} ${
            onSelectZone ? 'cursor-pointer' : ''
          } ${activeZone === 'cardBack' ? 'ring-2 ring-blue-500 ring-offset-2' : ''}`}
          style={cardStyle}
          onClick={() => onSelectZone?.('cardBack')}
        >
          <div
            className="flex items-center justify-between px-[3mm] py-[1.4mm]"
            style={headerBandStyle}
          >
            <p
              className="text-[6pt] font-bold uppercase tracking-wide"
              style={isMinimalHeader ? { color: card.headerColor } : undefined}
            >
              {card.backTitle || texts.title}
            </p>
            <p
              className={`text-[5pt] font-mono tabular-nums ${
                isMinimalHeader ? 'text-slate-600' : ''
              }`}
            >
              #{record.idEtudiant}
            </p>
          </div>

          <div className="flex gap-[2.5mm] px-[3mm] py-[1.8mm] flex-1">
            <div className="flex-1 min-w-0 space-y-[0.7mm]">
              {activeRows.map((row) => (
                <div
                  key={row.id}
                  className="flex items-baseline gap-[1.2mm] text-[5.4pt] leading-tight"
                >
                  <span className="text-slate-500 shrink-0 w-[14mm] truncate">
                    {row.label}
                  </span>
                  <span className="font-semibold truncate">{row.value}</span>
                </div>
              ))}
              {blocks.filiation && (record.nomPere || record.nomMere) && (
                <div className="text-[5pt] text-slate-600 leading-tight pt-[0.6mm] truncate">
                  {record.nomPere ? `Père : ${record.nomPere}` : ''}
                  {record.nomPere && record.nomMere ? ' · ' : ''}
                  {record.nomMere ? `Mère : ${record.nomMere}` : ''}
                </div>
              )}
              {card.backNote && (
                <p className="text-[4.6pt] text-slate-500 leading-tight pt-[0.8mm] line-clamp-3">
                  {card.backNote}
                </p>
              )}
            </div>

            <div className="shrink-0 flex flex-col items-center justify-between w-[23mm]">
              {showBackQr && (
                <div
                  className="bg-white p-[0.8mm] rounded-[1mm] border border-slate-200/80"
                  onClick={(e) => {
                    if (!onSelectZone) return;
                    e.stopPropagation();
                    onSelectZone('qr');
                  }}
                >
                  <QrCodeCanvas
                    value={`${qrPayload}\nVERSO`}
                    size={backQrSize}
                    className="w-[21mm] h-[21mm]"
                  />
                </div>
              )}
              {showBackQr && card.showValidity && validityEnd && (
                <p className="text-[4.2pt] font-mono text-slate-600 text-center leading-tight mt-[0.5mm]">
                  Valable {validityStart}–{validityEnd}
                </p>
              )}
              {blocks.signature && (
                <div className="text-center leading-tight mt-[0.6mm] w-full">
                  <p className="text-[4.2pt] text-slate-500 truncate">
                    {tpl.signature.title}
                  </p>
                  <div
                    className="mt-[1.6mm] pt-[0.5mm] text-[4.4pt] font-semibold truncate"
                    style={{ borderTop: `0.2mm solid ${appearance.textColor}55` }}
                  >
                    {tpl.signature.name || 'Signature & cachet'}
                  </div>
                </div>
              )}
            </div>
          </div>

          {blocks.legalMention && texts.legalMention && (
            <p className="px-[3mm] pb-[1mm] text-[4pt] text-center text-slate-400 leading-tight truncate">
              {texts.legalMention}
            </p>
          )}
        </section>
      )}
    </div>
  );
}
