import { ChangeEvent, useEffect, useMemo, useRef, useState } from 'react';
import {
  CreditCard,
  Download,
  Eye,
  FileBadge,
  LayoutTemplate,
  Printer,
  Redo2,
  RotateCcw,
  SlidersHorizontal,
  Undo2,
  Upload,
  UserCheck,
} from 'lucide-react';
import {
  DEFAULT_DOCUMENT_TEMPLATES,
  DEFAULT_SECTION_ORDER,
  QR_PIXEL_SIZES,
  enrichInscriptions,
  getResolvedHeaderLines,
  getSampleInscription,
  loadDocumentTemplates,
  mergeDocumentTemplate,
  resetDocumentTemplate,
  saveDocumentTemplates,
  syncHeaderLegacyFields,
} from '../services/database';
import {
  BodyFontFamily,
  CertificateSectionKey,
  DocumentKind,
  DocumentTemplate,
  DocumentTemplates,
  ElementTypography,
  HeaderLineItem,
  PageElementSelection,
  QrPosition,
  QrSize,
  ScolariteDatabase,
  StyledZoneKey,
} from '../types/scolarite';
import {
  CertificateDocument,
  DocumentZoneTarget,
} from './CertificateDocument';
import { CertificatePrintSheets } from './CertificatePrintSheets';
import {
  CertificateTemplateEditor,
  InspectorTab,
} from './CertificateTemplateEditor';
import { PageElementToolbar } from './PageElementToolbar';
import { StudentCardDocument } from './StudentCardDocument';
import { StudentCardPreview } from './StudentCardPreview';
import { StudentCardPrintSheets } from './StudentCardPrintSheets';

const BODY_TO_TOOLBAR_FONT: Record<BodyFontFamily, string> = {
  sans: 'Public Sans',
  serif: 'Georgia',
  display: 'Plus Jakarta Sans',
  mono: 'JetBrains Mono',
};

function toolbarFontToBody(fontFamily: string): BodyFontFamily {
  if (fontFamily === 'Georgia' || fontFamily === 'Times New Roman') return 'serif';
  if (fontFamily === 'JetBrains Mono') return 'mono';
  if (fontFamily === 'Plus Jakarta Sans') return 'display';
  return 'sans';
}

const ZONE_LABELS: Record<StyledZoneKey, { kicker: string; title: string; sectionKey: CertificateSectionKey }> = {
  reference: { kicker: 'ZONE DE PAGE', title: 'Référence & Matricule', sectionKey: 'reference' },
  title: { kicker: 'ZONE DE PAGE', title: 'Titre du document', sectionKey: 'title' },
  body: { kicker: 'ZONE DE PAGE', title: 'Corps du certificat', sectionKey: 'body' },
  signature: { kicker: 'ZONE DE PAGE', title: 'Signature & Cachet', sectionKey: 'signatureQr' },
  qr: { kicker: 'ZONE DE PAGE', title: 'QR Code de vérification', sectionKey: 'signatureQr' },
  footer: { kicker: 'ZONE DE PAGE', title: 'Pied de page', sectionKey: 'footer' },
  legalMention: { kicker: 'ZONE DE PAGE', title: 'Mention légale', sectionKey: 'legalMention' },
};

interface AdministrationViewProps {
  db: ScolariteDatabase;
  anneeActive: string;
}

const ZONE_TO_TAB: Record<DocumentZoneTarget, InspectorTab> = {
  header: 'structure',
  footer: 'structure',
  reference: 'contenu',
  title: 'contenu',
  body: 'contenu',
  legalMention: 'contenu',
  signature: 'signature',
  qr: 'signature',
  cardFront: 'contenu',
  cardBack: 'contenu',
  cardPhoto: 'structure',
};

export function AdministrationView({ db, anneeActive }: AdministrationViewProps) {
  const [templates, setTemplates] = useState<DocumentTemplates>(() =>
    loadDocumentTemplates()
  );
  const [kind, setKind] = useState<DocumentKind>('certificat');
  const [inspectorTab, setInspectorTab] = useState<InspectorTab>('structure');
  const [zoom, setZoom] = useState(0.85);
  const [cardSide, setCardSide] = useState<'front' | 'back'>('front');
  const [livePreview, setLivePreview] = useState(true);
  const [showPrintSheets, setShowPrintSheets] = useState(false);
  const [activeZone, setActiveZone] = useState<DocumentZoneTarget | null>('header');
  const [pageSelection, setPageSelection] = useState<PageElementSelection | null>(
    () => {
      const firstId = getResolvedHeaderLines(templates.certificat.header)[0]?.id;
      return firstId ? { kind: 'headerLine', id: firstId } : null;
    }
  );
  const [importMessage, setImportMessage] = useState<string>('');
  const [printTargets, setPrintTargets] = useState<DocumentKind | null>(null);
  const [sampleId, setSampleId] = useState<number | 'auto'>('auto');
  const [mobilePane, setMobilePane] = useState<'editor' | 'preview'>('preview');
  const [canvasWidth, setCanvasWidth] = useState<number>(0);

  // Pile Annuler / Rétablir par type de document
  const [undoStack, setUndoStack] = useState<
    Record<DocumentKind, DocumentTemplate[]>
  >({ certificat: [], carte: [] });
  const [redoStack, setRedoStack] = useState<
    Record<DocumentKind, DocumentTemplate[]>
  >({ certificat: [], carte: [] });

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const previewCanvasRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const el = previewCanvasRef.current;
    if (!el) return;
    const update = () => {
      setCanvasWidth((prev) => (prev === el.clientWidth ? prev : el.clientWidth));
    };
    update();
    if (typeof ResizeObserver === 'undefined') {
      window.addEventListener('resize', update);
      return () => window.removeEventListener('resize', update);
    }
    const observer = new ResizeObserver(update);
    observer.observe(el);
    return () => observer.disconnect();
  }, [mobilePane]);

  const template = templates[kind];

  const allEnriched = useMemo(() => enrichInscriptions(db), [db]);
  const defaultSample = useMemo(() => getSampleInscription(db), [db]);

  const sample = useMemo(() => {
    if (sampleId === 'auto') return defaultSample;
    const found = allEnriched.find((r) => r.idInscription === sampleId);
    return found ?? defaultSample;
  }, [allEnriched, defaultSample, sampleId]);

  const updateTemplate = (
    mutate: (current: DocumentTemplate) => DocumentTemplate,
    recordHistory = true
  ) => {
    setTemplates((prev) => {
      const current = prev[kind];
      if (recordHistory) {
        setUndoStack((u) => ({
          ...u,
          [kind]: [...u[kind].slice(-29), current],
        }));
        setRedoStack((r) => ({ ...r, [kind]: [] }));
      }
      const next: DocumentTemplates = {
        ...prev,
        [kind]: { ...mutate(current), updatedAt: new Date().toISOString() },
      };
      saveDocumentTemplates(next);
      return next;
    });
  };

  const handleUndo = () => {
    const stack = undoStack[kind];
    if (stack.length === 0) return;
    const previous = stack[stack.length - 1];
    setUndoStack((u) => ({ ...u, [kind]: u[kind].slice(0, -1) }));
    setRedoStack((r) => ({
      ...r,
      [kind]: [...r[kind].slice(-29), templates[kind]],
    }));
    updateTemplate(() => previous, false);
  };

  const handleRedo = () => {
    const stack = redoStack[kind];
    if (stack.length === 0) return;
    const nextTpl = stack[stack.length - 1];
    setRedoStack((r) => ({ ...r, [kind]: r[kind].slice(0, -1) }));
    setUndoStack((u) => ({
      ...u,
      [kind]: [...u[kind].slice(-29), templates[kind]],
    }));
    updateTemplate(() => nextTpl, false);
  };

  const replaceTemplate = (nextTemplate: DocumentTemplate) =>
    updateTemplate(() => nextTemplate);

  const patchSection = <K extends keyof DocumentTemplate>(
    key: K,
    value: Partial<DocumentTemplate[K]>
  ) =>
    updateTemplate((current) => ({
      ...current,
      [key]: {
        ...(current[key] as Record<string, unknown>),
        ...(value as Record<string, unknown>),
      },
    }));

  const handleReset = () => {
    const fresh = resetDocumentTemplate(kind);
    replaceTemplate(fresh);
    const firstId =
      kind === 'certificat' ? getResolvedHeaderLines(fresh.header)[0]?.id : undefined;
    setPageSelection(firstId ? { kind: 'headerLine', id: firstId } : null);
  };

  const handleExport = () => {
    const blob = new Blob([JSON.stringify(templates, null, 2)], {
      type: 'application/json',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'modeles-documents-uu.json';
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleImport = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const parsed = JSON.parse(await file.text()) as Partial<DocumentTemplates>;
      const next: DocumentTemplates = {
        certificat: mergeDocumentTemplate('certificat', parsed.certificat),
        carte: mergeDocumentTemplate('carte', parsed.carte),
      };
      setTemplates(next);
      saveDocumentTemplates(next);
      setImportMessage('');
    } catch {
      setImportMessage('Fichier invalide : JSON attendu.');
    } finally {
      e.target.value = '';
    }
  };

  useEffect(() => {
    const onAfterPrint = () => setPrintTargets(null);
    window.addEventListener('afterprint', onAfterPrint);
    return () => window.removeEventListener('afterprint', onAfterPrint);
  }, []);

  const triggerPrint = (target: DocumentKind) => {
    setPrintTargets(target);
    setTimeout(() => {
      window.print();
    }, 120);
  };

  const handleZoneSelect = (zone: DocumentZoneTarget) => {
    setActiveZone(zone);
    setInspectorTab(ZONE_TO_TAB[zone] ?? 'structure');
    if (kind !== 'certificat') {
      setPageSelection(null);
      return;
    }
    if (zone === 'header') {
      const lines = getResolvedHeaderLines(template.header);
      setPageSelection((prev) =>
        prev?.kind === 'headerLine' && lines.some((l) => l.id === prev.id)
          ? prev
          : lines[0]
            ? { kind: 'headerLine', id: lines[0].id }
            : null
      );
    } else if (
      zone === 'reference' ||
      zone === 'title' ||
      zone === 'body' ||
      zone === 'signature' ||
      zone === 'qr' ||
      zone === 'footer' ||
      zone === 'legalMention'
    ) {
      setPageSelection({ kind: zone });
    } else {
      setPageSelection(null);
    }
  };

  const resolvedHeaderLines = useMemo(
    () => getResolvedHeaderLines(template.header),
    [template.header]
  );

  const selectedHeaderLineId =
    pageSelection?.kind === 'headerLine' ? pageSelection.id : null;

  const selectedHeaderLineIndex = useMemo(
    () =>
      selectedHeaderLineId
        ? resolvedHeaderLines.findIndex((l) => l.id === selectedHeaderLineId)
        : -1,
    [resolvedHeaderLines, selectedHeaderLineId]
  );

  const selectedHeaderLine =
    selectedHeaderLineIndex >= 0
      ? resolvedHeaderLines[selectedHeaderLineIndex]
      : null;

  const updateHeaderLines = (nextLines: HeaderLineItem[]) => {
    patchSection('header', syncHeaderLegacyFields(template.header, nextLines));
  };

  const handleUpdateHeaderLine = (
    lineId: string,
    linePatch: Partial<HeaderLineItem>
  ) => {
    updateHeaderLines(
      resolvedHeaderLines.map((l) =>
        l.id === lineId ? { ...l, ...linePatch } : l
      )
    );
  };

  const handleMoveHeaderLine = (lineId: string, delta: -1 | 1) => {
    const idx = resolvedHeaderLines.findIndex((l) => l.id === lineId);
    const target = idx + delta;
    if (idx < 0 || target < 0 || target >= resolvedHeaderLines.length) return;
    const copy = [...resolvedHeaderLines];
    const [removed] = copy.splice(idx, 1);
    copy.splice(target, 0, removed);
    updateHeaderLines(copy);
  };

  const handleDeleteHeaderLine = (lineId: string) => {
    if (resolvedHeaderLines.length <= 1) return;
    const idx = resolvedHeaderLines.findIndex((l) => l.id === lineId);
    const next = resolvedHeaderLines.filter((l) => l.id !== lineId);
    updateHeaderLines(next);
    const fallbackId = next[Math.max(0, idx - 1)]?.id;
    setPageSelection(fallbackId ? { kind: 'headerLine', id: fallbackId } : null);
  };

  const handleAddHeaderLine = () => {
    const id = `hl_${Date.now().toString(36)}`;
    const align =
      (template.layout?.headerLayout ?? 'classic') === 'left'
        ? ('left' as const)
        : ('center' as const);
    const nextLines: HeaderLineItem[] = [
      ...resolvedHeaderLines,
      {
        id,
        label: `Ligne ${resolvedHeaderLines.length + 1}`,
        text: 'Nouvelle ligne d’en-tête',
        fontFamily: 'Arial',
        fontSize: 11,
        bold: false,
        italic: false,
        underline: false,
        align,
        uppercase: false,
        color: '#334155',
      },
    ];
    updateHeaderLines(nextLines);
    setPageSelection({ kind: 'headerLine', id });
    setActiveZone('header');
    setInspectorTab('structure');
  };

  const sectionOrder =
    template.layout?.sectionOrder && template.layout.sectionOrder.length > 0
      ? template.layout.sectionOrder
      : DEFAULT_SECTION_ORDER;

  const handleMoveSection = (secKey: CertificateSectionKey, delta: -1 | 1) => {
    const idx = sectionOrder.indexOf(secKey);
    const target = idx + delta;
    if (idx < 0 || target < 0 || target >= sectionOrder.length) return;
    const copy = [...sectionOrder];
    const [removed] = copy.splice(idx, 1);
    copy.splice(target, 0, removed);
    patchSection('layout', { sectionOrder: copy });
  };

  const handleHideSection = (secKey: CertificateSectionKey) => {
    if (secKey === 'body') return;
    if (secKey === 'footer') {
      patchSection('footer', { showFooter: false });
    } else if (secKey === 'signatureQr') {
      patchSection('blocks', { signature: false });
    } else {
      patchSection('blocks', { [secKey]: false });
    }
    setPageSelection(null);
    setActiveZone(null);
  };

  const handleRestoreSection = (secKey: CertificateSectionKey | 'qr') => {
    if (secKey === 'qr') {
      updateTemplate((current) => ({
        ...current,
        blocks: { ...current.blocks, qr: true },
        qr: { ...current.qr, enabled: true },
      }));
      setPageSelection({ kind: 'qr' });
      setActiveZone('qr');
      return;
    }
    if (secKey === 'footer') {
      patchSection('footer', { showFooter: true });
      setPageSelection({ kind: 'footer' });
      setActiveZone('footer');
      return;
    }
    if (secKey === 'signatureQr') {
      patchSection('blocks', { signature: true });
      setPageSelection({ kind: 'signature' });
      setActiveZone('signature');
      return;
    }
    patchSection('blocks', { [secKey]: true });
    if (
      secKey === 'reference' ||
      secKey === 'title' ||
      secKey === 'body' ||
      secKey === 'legalMention'
    ) {
      setPageSelection({ kind: secKey });
      setActiveZone(secKey);
    }
  };

  const handleUpdateZonePosition = (
    zoneKey: StyledZoneKey,
    offsetX: number,
    offsetY: number
  ) => {
    updateTemplate((current) => {
      const curLayout =
        current.layout ?? DEFAULT_DOCUMENT_TEMPLATES.certificat.layout;
      const curElementStyles = curLayout.elementStyles ?? {};
      return {
        ...current,
        layout: {
          ...curLayout,
          elementStyles: {
            ...curElementStyles,
            [zoneKey]: {
              ...(curElementStyles[zoneKey] ?? {}),
              offsetX: Math.round(offsetX),
              offsetY: Math.round(offsetY),
            },
          },
        },
      };
    });
  };

  const getZoneTypography = (zoneKey: StyledZoneKey): ElementTypography => {
    const layout = template.layout ?? DEFAULT_DOCUMENT_TEMPLATES.certificat.layout;
    const custom = layout.elementStyles?.[zoneKey];
    const baseFontSize = template.appearance.fontSize || 13;

    switch (zoneKey) {
      case 'reference':
        return {
          fontFamily: custom?.fontFamily || 'JetBrains Mono',
          fontSize:
            custom?.fontSize && custom.fontSize > 0
              ? custom.fontSize
              : Math.max(8, Math.round(baseFontSize * 0.78)),
          bold: custom?.bold ?? false,
          italic: custom?.italic ?? false,
          underline: custom?.underline ?? false,
          uppercase: custom?.uppercase ?? false,
          align: custom?.align ?? 'left',
          offsetX: custom?.offsetX ?? 0,
          offsetY: custom?.offsetY ?? 0,
        };
      case 'title':
        return {
          fontFamily: custom?.fontFamily || 'Plus Jakarta Sans',
          fontSize:
            custom?.fontSize && custom.fontSize > 0
              ? custom.fontSize
              : Math.round(baseFontSize * (layout.titleSizeEm || 1.65)),
          bold: custom?.bold ?? true,
          italic: custom?.italic ?? false,
          underline: custom?.underline ?? layout.titleUnderline ?? true,
          uppercase: custom?.uppercase ?? layout.titleUppercase ?? true,
          align: custom?.align ?? layout.titleAlign ?? 'center',
          offsetX: custom?.offsetX ?? 0,
          offsetY: custom?.offsetY ?? 0,
        };
      case 'body': {
        const bodyStyle =
          template.body.style ?? DEFAULT_DOCUMENT_TEMPLATES.certificat.body.style;
        return {
          fontFamily:
            custom?.fontFamily ||
            BODY_TO_TOOLBAR_FONT[bodyStyle.fontFamily] ||
            'Public Sans',
          fontSize:
            custom?.fontSize && custom.fontSize > 0
              ? custom.fontSize
              : bodyStyle.fontSize > 0
                ? bodyStyle.fontSize
                : Math.round(baseFontSize * 0.98),
          bold: custom?.bold ?? bodyStyle.bold ?? false,
          italic: custom?.italic ?? bodyStyle.italic ?? false,
          underline: custom?.underline ?? bodyStyle.underline ?? false,
          uppercase: custom?.uppercase ?? bodyStyle.uppercase ?? false,
          align: custom?.align ?? bodyStyle.align ?? 'justify',
          offsetX: custom?.offsetX ?? 0,
          offsetY: custom?.offsetY ?? 0,
        };
      }
      case 'signature':
        return {
          fontFamily: custom?.fontFamily || 'Public Sans',
          fontSize:
            custom?.fontSize && custom.fontSize > 0
              ? custom.fontSize
              : baseFontSize,
          bold: custom?.bold ?? false,
          italic: custom?.italic ?? false,
          underline: custom?.underline ?? false,
          uppercase: custom?.uppercase ?? false,
          align: custom?.align ?? layout.signatureAlign ?? 'center',
          offsetX: custom?.offsetX ?? 0,
          offsetY: custom?.offsetY ?? 0,
        };
      case 'qr':
        return {
          fontFamily: 'Public Sans',
          fontSize: 11,
          bold: false,
          italic: false,
          underline: false,
          uppercase: false,
          align: 'center',
          offsetX: custom?.offsetX ?? 0,
          offsetY: custom?.offsetY ?? 0,
        };
      case 'footer':
        return {
          fontFamily: custom?.fontFamily || 'Public Sans',
          fontSize:
            custom?.fontSize && custom.fontSize > 0
              ? custom.fontSize
              : Math.max(8, Math.round(baseFontSize * 0.65)),
          bold: custom?.bold ?? false,
          italic: custom?.italic ?? false,
          underline: custom?.underline ?? false,
          uppercase: custom?.uppercase ?? false,
          align: custom?.align ?? 'left',
          offsetX: custom?.offsetX ?? 0,
          offsetY: custom?.offsetY ?? 0,
        };
      case 'legalMention':
        return {
          fontFamily: custom?.fontFamily || 'Public Sans',
          fontSize:
            custom?.fontSize && custom.fontSize > 0
              ? custom.fontSize
              : Math.max(8, Math.round(baseFontSize * 0.68)),
          bold: custom?.bold ?? false,
          italic: custom?.italic ?? false,
          underline: custom?.underline ?? false,
          uppercase: custom?.uppercase ?? false,
          align: custom?.align ?? 'center',
          offsetX: custom?.offsetX ?? 0,
          offsetY: custom?.offsetY ?? 0,
        };
    }
  };

  const handleUpdateZoneTypography = (
    zoneKey: StyledZoneKey,
    typoPatch: Partial<ElementTypography>
  ) => {
    updateTemplate((current) => {
      const curLayout =
        current.layout ?? DEFAULT_DOCUMENT_TEMPLATES.certificat.layout;
      const curElementStyles = curLayout.elementStyles ?? {};
      const nextZoneStyle: Partial<ElementTypography> = {
        ...(curElementStyles[zoneKey] ?? {}),
        ...typoPatch,
      };
      if (
        zoneKey === 'signature' &&
        (typoPatch.align === 'left' ||
          typoPatch.align === 'center' ||
          typoPatch.align === 'right')
      ) {
        nextZoneStyle.offsetX = 0;
      }
      const nextLayout = {
        ...curLayout,
        elementStyles: {
          ...curElementStyles,
          [zoneKey]: nextZoneStyle,
        },
      };

      if (zoneKey === 'title') {
        if (
          typoPatch.align === 'left' ||
          typoPatch.align === 'center' ||
          typoPatch.align === 'right'
        ) {
          nextLayout.titleAlign = typoPatch.align;
        }
        if (typoPatch.underline !== undefined) {
          nextLayout.titleUnderline = typoPatch.underline;
        }
        if (typoPatch.uppercase !== undefined) {
          nextLayout.titleUppercase = typoPatch.uppercase;
        }
      }

      if (zoneKey === 'signature') {
        if (
          typoPatch.align === 'left' ||
          typoPatch.align === 'center' ||
          typoPatch.align === 'right'
        ) {
          nextLayout.signatureAlign = typoPatch.align;
        }
      }

      if (zoneKey === 'body') {
        const curBodyStyle =
          current.body.style ?? DEFAULT_DOCUMENT_TEMPLATES.certificat.body.style;
        const nextBodyStyle = { ...curBodyStyle };
        if (typoPatch.fontFamily !== undefined) {
          nextBodyStyle.fontFamily = toolbarFontToBody(typoPatch.fontFamily);
        }
        if (typoPatch.fontSize !== undefined) {
          nextBodyStyle.fontSize = typoPatch.fontSize;
        }
        if (typoPatch.bold !== undefined) nextBodyStyle.bold = typoPatch.bold;
        if (typoPatch.italic !== undefined)
          nextBodyStyle.italic = typoPatch.italic;
        if (typoPatch.underline !== undefined)
          nextBodyStyle.underline = typoPatch.underline;
        if (typoPatch.uppercase !== undefined)
          nextBodyStyle.uppercase = typoPatch.uppercase;
        if (
          typoPatch.align === 'left' ||
          typoPatch.align === 'center' ||
          typoPatch.align === 'justify'
        ) {
          nextBodyStyle.align = typoPatch.align;
        }
        return {
          ...current,
          layout: nextLayout,
          body: {
            ...current.body,
            style: nextBodyStyle,
          },
        };
      }

      return {
        ...current,
        layout: nextLayout,
      };
    });
  };

  const pageToolbarProps = (() => {
    if (kind !== 'certificat' || !pageSelection) return null;

    if (pageSelection.kind === 'headerLine' && selectedHeaderLine) {
      return {
        kicker: 'LIGNE D’EN-TÊTE',
        title: `${selectedHeaderLineIndex + 1} sur ${resolvedHeaderLines.length} — ${selectedHeaderLine.label || `Ligne ${selectedHeaderLineIndex + 1}`}`,
        value: {
          fontFamily: selectedHeaderLine.fontFamily,
          fontSize: selectedHeaderLine.fontSize,
          bold: selectedHeaderLine.bold,
          italic: selectedHeaderLine.italic,
          underline: selectedHeaderLine.underline,
          uppercase: Boolean(selectedHeaderLine.uppercase),
          align: selectedHeaderLine.align,
        } as ElementTypography,
        allowJustify: false,
        canMoveUp: selectedHeaderLineIndex > 0,
        canMoveDown: selectedHeaderLineIndex < resolvedHeaderLines.length - 1,
        canDelete: resolvedHeaderLines.length > 1,
        deleteTitle: 'Supprimer cette ligne d’en-tête',
        onUpdate: (typoPatch: Partial<ElementTypography>) => {
          const { align: nextAlign, ...rest } = typoPatch;
          const linePatch: Partial<HeaderLineItem> = { ...rest };
          if (nextAlign) {
            linePatch.align = nextAlign === 'justify' ? 'left' : nextAlign;
          }
          handleUpdateHeaderLine(selectedHeaderLine.id, linePatch);
        },
        onMove: (delta: -1 | 1) =>
          handleMoveHeaderLine(selectedHeaderLine.id, delta),
        onDelete: () => handleDeleteHeaderLine(selectedHeaderLine.id),
      };
    }

    if (pageSelection.kind === 'freeZone') {
      return null;
    }

    if (pageSelection.kind === 'qr') {
      const qrMeta = ZONE_LABELS.qr;
      const qrTypo = getZoneTypography('qr');
      const secIdx = sectionOrder.indexOf('signatureQr');
      return {
        kicker: qrMeta.kicker,
        title: qrMeta.title,
        canMoveUp: secIdx > 0,
        canMoveDown: secIdx >= 0 && secIdx < sectionOrder.length - 1,
        canDelete: true,
        deleteTitle: 'Masquer le QR code',
        qrControls: {
          position: template.qr.position,
          preset: template.qr.preset,
          onChangePosition: (position: QrPosition) => {
            updateTemplate((current) => {
              const curLayout =
                current.layout ?? DEFAULT_DOCUMENT_TEMPLATES.certificat.layout;
              const curElementStyles = curLayout.elementStyles ?? {};
              return {
                ...current,
                qr: { ...current.qr, position },
                layout: {
                  ...curLayout,
                  elementStyles: {
                    ...curElementStyles,
                    qr: {
                      ...(curElementStyles.qr ?? {}),
                      offsetX: 0,
                      offsetY: 0,
                    },
                  },
                },
              };
            });
          },
          onChangeSize: (preset: QrSize) =>
            patchSection('qr', { preset, size: QR_PIXEL_SIZES[preset] }),
        },
        positionControls: {
          x: qrTypo.offsetX ?? 0,
          y: qrTypo.offsetY ?? 0,
          onChange: (x: number, y: number) =>
            handleUpdateZonePosition('qr', x, y),
          onReset: () => handleUpdateZonePosition('qr', 0, 0),
        },
        onMove: (delta: -1 | 1) => handleMoveSection('signatureQr', delta),
        onDelete: () => {
          patchSection('blocks', { qr: false });
          setPageSelection(null);
          setActiveZone(null);
        },
      };
    }

    if (pageSelection.kind !== 'headerLine') {
      const zoneKey = pageSelection.kind;
      const meta = ZONE_LABELS[zoneKey];
      const secIdx = sectionOrder.indexOf(meta.sectionKey);
      const zoneTypo = getZoneTypography(zoneKey);
      return {
        kicker: meta.kicker,
        title: meta.title,
        value: zoneTypo,
        allowJustify: zoneKey === 'body',
        canMoveUp: secIdx > 0,
        canMoveDown: secIdx >= 0 && secIdx < sectionOrder.length - 1,
        canDelete: zoneKey !== 'body',
        deleteTitle:
          zoneKey === 'body'
            ? 'Le corps principal ne peut pas être supprimé'
            : `Masquer : ${meta.title}`,
        positionControls: {
          x: zoneTypo.offsetX ?? 0,
          y: zoneTypo.offsetY ?? 0,
          onChange: (x: number, y: number) =>
            handleUpdateZonePosition(zoneKey, x, y),
          onReset: () => handleUpdateZonePosition(zoneKey, 0, 0),
        },
        onUpdate: (typoPatch: Partial<ElementTypography>) =>
          handleUpdateZoneTypography(zoneKey, typoPatch),
        onMove: (delta: -1 | 1) => handleMoveSection(meta.sectionKey, delta),
        onDelete: () => handleHideSection(meta.sectionKey),
      };
    }

    return null;
  })();

  const previewBaseWidth =
    kind === 'certificat'
      ? showPrintSheets
        ? 794
        : 794
      : showPrintSheets
        ? 794
        : false
          ? 700
          : 340;
  const availableCanvasInner = Math.max(0, canvasWidth - 24);
  const autoFitZoom =
    availableCanvasInner > 0 && availableCanvasInner < previewBaseWidth
      ? Math.max(0.32, availableCanvasInner / previewBaseWidth)
      : 1;
  const effectivePreviewZoom = showPrintSheets
    ? Math.min(zoom * (kind === 'carte' ? 0.34 : 0.48), autoFitZoom)
    : Math.min(zoom, autoFitZoom);

  return (
    <div className="space-y-4 min-w-0 print:space-y-0">
      <div className="no-print space-y-4 min-w-0">
        {/* Barre supérieure du Studio */}
        <div className="bg-white border border-slate-200 rounded-lg px-3.5 sm:px-5 py-3 sm:py-3.5 flex flex-wrap items-center justify-between gap-3 sm:gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <div className="p-2 rounded-lg bg-blue-50 text-blue-700 shrink-0">
              <LayoutTemplate className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h2 className="text-base font-semibold text-slate-900 font-display truncate">
                Studio de Modèles
              </h2>
              <p className="text-xs text-slate-500 truncate">
                En-tête, texte, styles et mise en page
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {/* Annuler / Rétablir */}
            <div className="inline-flex items-center border border-slate-300 rounded-md overflow-hidden bg-white">
              <button
                type="button"
                disabled={undoStack[kind].length === 0}
                onClick={handleUndo}
                title="Annuler la dernière modification"
                className="px-2.5 py-1.5 text-xs text-slate-700 hover:bg-slate-50 disabled:opacity-35 inline-flex items-center gap-1 border-r border-slate-200 whitespace-nowrap shrink-0"
              >
                <Undo2 className="w-3.5 h-3.5" />
                Annuler
              </button>
              <button
                type="button"
                disabled={redoStack[kind].length === 0}
                onClick={handleRedo}
                title="Rétablir"
                className="px-2.5 py-1.5 text-xs text-slate-700 hover:bg-slate-50 disabled:opacity-35 inline-flex items-center gap-1 whitespace-nowrap shrink-0"
              >
                <Redo2 className="w-3.5 h-3.5" />
              </button>
            </div>

            <button
              type="button"
              onClick={handleExport}
              className="px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50 inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
            >
              <Download className="w-3.5 h-3.5" />
              Exporter
            </button>
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50 inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
            >
              <Upload className="w-3.5 h-3.5" />
              Importer
            </button>
            <input
              ref={fileInputRef}
              type="file"
              accept="application/json,.json"
              onChange={handleImport}
              className="hidden"
            />
            <button
              type="button"
              onClick={handleReset}
              className="px-3 py-1.5 text-xs font-medium text-amber-800 bg-amber-50 border border-amber-200 rounded-md hover:bg-amber-100 inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              Réinitialiser
            </button>
          </div>
        </div>

        {/* Sélecteur de document */}
        <div className="bg-white border border-slate-200 rounded-lg px-3 sm:px-4 py-2.5 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg w-full sm:w-auto overflow-x-auto no-scrollbar">
            {(
              [
                {
                  key: 'certificat' as DocumentKind,
                  label: 'Certificat de scolarité',
                  icon: FileBadge,
                },
                {
                  key: 'carte' as DocumentKind,
                  label: 'Carte étudiant',
                  icon: CreditCard,
                },
              ]
            ).map((tab) => {
              const Icon = tab.icon;
              const active = kind === tab.key;
              return (
                <button
                  key={tab.key}
                  type="button"
                  onClick={() => {
                    setKind(tab.key);
                    setActiveZone(tab.key === 'certificat' ? 'header' : null);
                    const firstId =
                      tab.key === 'certificat'
                        ? getResolvedHeaderLines(templates.certificat.header)[0]?.id
                        : undefined;
                    setPageSelection(
                      firstId ? { kind: 'headerLine', id: firstId } : null
                    );
                  }}
                  className={`flex-1 sm:flex-none justify-center px-3 py-1.5 rounded-md text-xs font-medium transition-colors inline-flex items-center gap-2 whitespace-nowrap shrink-0 ${
                    active
                      ? 'bg-white text-slate-900 shadow-sm'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  <Icon
                    className={`w-3.5 h-3.5 ${
                      active ? 'text-blue-600' : 'text-slate-400'
                    }`}
                  />
                  {tab.label}
                </button>
              );
            })}
          </div>
        </div>

        {/* Sélecteur mobile / tablette : bascule fluide entre Réglages et Aperçu */}
        <div className="xl:hidden grid grid-cols-2 gap-1 p-1 bg-slate-200/80 rounded-lg border border-slate-200">
          <button
            type="button"
            onClick={() => setMobilePane('preview')}
            className={`px-3 py-2 rounded-md text-xs font-semibold inline-flex items-center justify-center gap-1.5 transition-colors ${
              mobilePane === 'preview'
                ? 'bg-white text-blue-700 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <Eye className="w-3.5 h-3.5" />
            Aperçu en direct
          </button>
          <button
            type="button"
            onClick={() => setMobilePane('editor')}
            className={`px-3 py-2 rounded-md text-xs font-semibold inline-flex items-center justify-center gap-1.5 transition-colors ${
              mobilePane === 'editor'
                ? 'bg-white text-blue-700 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <SlidersHorizontal className="w-3.5 h-3.5" />
            Réglages du modèle
          </button>
        </div>

        {importMessage && (
          <div className="px-4 py-2 text-xs bg-blue-50 border border-blue-200 rounded-md text-blue-900 flex items-center justify-between gap-2">
            <span className="min-w-0 break-words">{importMessage}</span>
            <button
              type="button"
              onClick={() => setImportMessage('')}
              className="text-blue-700 hover:underline text-[11px] shrink-0"
            >
              Fermer
            </button>
          </div>
        )}

        {/* Espace principal : Inspecteur 440px + Aperçu interactif */}
        <div className="grid grid-cols-1 xl:grid-cols-[440px_minmax(0,1fr)] gap-5 items-start">
          {/* Panneau de réglages : aperçu de la carte en haut, réglages défilants en dessous */}
          <div
            className={`${
              mobilePane === 'editor' ? 'block' : 'hidden xl:block'
            } min-w-0 xl:sticky xl:top-4 space-y-3 xl:max-h-[calc(100dvh-2rem)] xl:flex xl:flex-col`}
          >
            {kind === 'carte' && (
              <div className="shrink-0 rounded-lg border border-slate-200 bg-white p-2.5">
                <div className="mb-2 flex items-center gap-1.5 text-[11px] font-semibold text-slate-700">
                  <CreditCard className="w-3.5 h-3.5 text-blue-600 shrink-0" />
                  Aperçu de la carte
                  <span className="font-normal text-slate-500">· temps réel</span>
                </div>
                <div className="rounded bg-slate-100/80 p-2">
                  <StudentCardPreview
                    record={sample}
                    template={template}
                    showBack
                    maxHeightPx={180}
                    activeSide={cardSide}
                    onSelectSide={setCardSide}
                  />
                </div>
                <p className="mt-1.5 text-[10px] text-slate-500">
                  {cardSide === 'front' ? 'Recto affiché' : 'Verso affiché'} · Cliquer sur le recto ou le verso
                </p>
              </div>
            )}

            <div className="min-w-0 xl:min-h-0 xl:flex-1 xl:overflow-y-auto xl:overscroll-contain xl:pr-1">
              <CertificateTemplateEditor
                kind={kind}
                tab={inspectorTab}
                onChangeTab={setInspectorTab}
                template={template}
                sample={sample}
                patchSection={patchSection}
                replaceTemplate={replaceTemplate}
                cardSide={cardSide}
              />
            </div>
          </div>

          {/* Aperçu interactif en direct */}
          <div
            className={`${
              mobilePane === 'preview' ? 'block' : 'hidden xl:block'
            } xl:sticky xl:top-4 space-y-3 min-w-0`}
          >
            <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
              {/* Barre d'outils aperçu */}
              <div className="px-3 sm:px-4 py-2.5 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-xs font-semibold text-slate-800">
                  <Eye className="w-4 h-4 text-blue-600 shrink-0" />
                  <span>Aperçu en direct</span>
                  <span className="font-normal text-slate-500">
                    · {anneeActive || sample.annee}
                  </span>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setShowPrintSheets((v) => !v)}
                    className={`px-2.5 py-1.5 text-[11px] font-medium rounded border inline-flex items-center gap-1 whitespace-nowrap shrink-0 ${
                      showPrintSheets
                        ? 'bg-blue-600 border-blue-600 text-white'
                        : 'bg-white border-slate-300 text-slate-700 hover:bg-slate-50'
                    }`}
                  >
                    <Printer className="w-3 h-3" />
                    {showPrintSheets
                      ? kind === 'carte'
                        ? 'Voir la carte'
                        : 'Voir le certificat'
                      : 'Feuille A4'}
                  </button>

                  {kind === 'carte' && !showPrintSheets && (
                    <button
                      type="button"
                      onClick={() => setLivePreview((v) => !v)}
                      className={`px-2.5 py-1.5 text-[11px] font-medium rounded border inline-flex items-center gap-1 whitespace-nowrap shrink-0 ${
                        livePreview
                          ? 'bg-emerald-600 border-emerald-600 text-white'
                          : 'bg-white border-slate-300 text-slate-700 hover:bg-slate-50'
                      }`}
                    >
                      <Eye className="w-3 h-3" />
                      Afficher en temps réel
                    </button>
                  )}

                  <div className="flex items-center gap-1.5 text-[11px] text-slate-600">
                    <input
                      type="range"
                      min={50}
                      max={110}
                      step={5}
                      value={Math.round(zoom * 100)}
                      onChange={(e) => setZoom(Number(e.target.value) / 100)}
                      aria-label="Zoom de l'aperçu"
                      className="w-20 accent-blue-600"
                    />
                    <span className="font-mono tabular-nums w-9 text-right">
                      {Math.round(zoom * 100)}%
                    </span>
                  </div>

                  <button
                    type="button"
                    onClick={() => triggerPrint(kind)}
                    className="px-3 py-1.5 text-xs font-semibold text-white bg-blue-600 rounded-md hover:bg-blue-700 inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
                  >
                    <Printer className="w-3.5 h-3.5" />
                    Imprimer
                  </button>
                </div>
              </div>

              {/* Sélecteur d'étudiant de test */}
              <div className="px-3 sm:px-4 py-2 border-b border-slate-200 bg-slate-50/70 flex flex-wrap items-center justify-between gap-2 text-xs">
                <div className="flex items-center gap-2 min-w-0 w-full sm:w-auto">
                  <UserCheck className="w-3.5 h-3.5 text-slate-500 shrink-0" />
                  <span className="text-[11px] font-medium text-slate-600 shrink-0 hidden sm:inline">
                    Données d’essai :
                  </span>
                  <select
                    value={sampleId}
                    onChange={(e) =>
                      setSampleId(
                        e.target.value === 'auto' ? 'auto' : Number(e.target.value)
                      )
                    }
                    aria-label="Étudiant affiché dans l'aperçu"
                    className="flex-1 sm:flex-none min-w-0 max-w-full sm:max-w-[260px] px-2 py-1 text-[11px] border border-slate-300 rounded bg-white"
                  >
                    <option value="auto">
                      Par défaut ({defaultSample.nom} {defaultSample.prenom})
                    </option>
                    {allEnriched.slice(0, 80).map((stu) => (
                      <option key={stu.idInscription} value={stu.idInscription}>
                        {stu.nom} {stu.prenom} · {stu.niveau} ({stu.sexeNormalized})
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {/* Canevas du document */}
              <div
                ref={previewCanvasRef}
                className="p-4 sm:p-6 bg-[radial-gradient(#cbd5e1_1px,transparent_1px)] [background-size:16px_16px] bg-slate-100/70 overflow-auto max-h-[78vh] min-h-[420px] space-y-3"
                onClick={() => {
                  setActiveZone(null);
                  setPageSelection(null);
                }}
              >
                {!showPrintSheets && pageToolbarProps && (
                  <div className="max-w-[794px] mx-auto">
                    <PageElementToolbar {...pageToolbarProps} />
                  </div>
                )}

                <div
                  style={{
                    zoom: kind === 'carte' && !showPrintSheets ? 1 : effectivePreviewZoom,
                  }}
                  className="mx-auto w-fit"
                >
                  {kind === 'certificat' ? (
                    showPrintSheets ? (
                      <CertificatePrintSheets
                        records={
                          allEnriched.length >= 2
                            ? [
                                sample,
                                allEnriched.find(
                                  (r) => r.idInscription !== sample.idInscription
                                ) ?? sample,
                              ]
                            : [sample, sample]
                        }
                        template={template}
                      />
                    ) : (
                      <CertificateDocument
                        record={sample}
                        template={template}
                        onSelectZone={handleZoneSelect}
                        activeZone={activeZone}
                        pageSelection={pageSelection}
                        onSelectPageElement={(sel) => setPageSelection(sel)}
                        onUpdateHeaderLineText={(id, text) =>
                          handleUpdateHeaderLine(id, { text })
                        }
                        onAddHeaderLine={handleAddHeaderLine}
                        onUpdateReference={(refPatch) =>
                          patchSection('layout', refPatch)
                        }
                        onUpdateTitleText={(title) =>
                          patchSection('texts', { title })
                        }
                        onUpdateBodyText={({ template: bodyTpl }) => {
                          if (bodyTpl !== undefined) {
                            patchSection('body', {
                              template: bodyTpl,
                              mode: 'phrase',
                            });
                          }
                        }}
                        onUpdateSignatureText={({
                          datePhraseTemplate,
                          title,
                          name,
                        }) => {
                          if (datePhraseTemplate !== undefined) {
                            patchSection('layout', { datePhraseTemplate });
                          }
                          if (title !== undefined || name !== undefined) {
                            patchSection('signature', {
                              ...(title !== undefined ? { title } : {}),
                              ...(name !== undefined ? { name } : {}),
                            });
                          }
                        }}
                        onUpdateFooterText={(footerPatch) =>
                          patchSection('footer', footerPatch)
                        }
                        onUpdateLegalMention={(legalMention) =>
                          patchSection('texts', { legalMention })
                        }
                        onUpdateZonePosition={handleUpdateZonePosition}
                        onRestoreSection={handleRestoreSection}
                      />
                    )
                  ) : showPrintSheets ? (
                    <StudentCardPrintSheets
                      records={
                        allEnriched.length >= 2
                          ? [
                              sample,
                              ...allEnriched
                                .filter(
                                  (r) => r.idInscription !== sample.idInscription
                                )
                                .slice(0, 9),
                            ]
                          : [sample]
                      }
                      template={template}
                      fillSheet
                    />
                  ) : (
                    (() => {
                      const targetWidth =
                        canvasWidth > 0 ? canvasWidth - 48 : 680;
                      const cardScale = Math.max(
                        1,
                        Math.min(3.5, targetWidth / 324)
                      );
                      return (
                        <div
                          style={{
                            width: `${324 * cardScale}px`,
                            height: `${204 * cardScale}px`,
                          }}
                          className="mx-auto shrink-0"
                        >
                          <StudentCardDocument
                            record={sample}
                            template={template}
                            side={cardSide}
                            scale={cardScale}
                            onSelectZone={handleZoneSelect}
                            activeZone={activeZone}
                          />
                        </div>
                      );
                    })()
                  )}
                </div>
              </div>
            </div>

            <p className="text-[11px] text-slate-500 px-1">
              Astuce : cliquez directement sur n’importe quel élément de la page (en-tête, référence, titre, texte, signature, pied de page) pour le modifier en direct.
            </p>
          </div>
        </div>
      </div>

      {/* Impression plein format */}
      {printTargets === 'certificat' && (
        <div className="hidden print:block print:mt-0">
          <CertificatePrintSheets
            records={[sample]}
            template={templates.certificat}
          />
        </div>
      )}
      {printTargets === 'carte' && (
        <div className="hidden print:block print:mt-0">
          <StudentCardPrintSheets records={[sample]} template={templates.carte} />
        </div>
      )}
    </div>
  );
}
