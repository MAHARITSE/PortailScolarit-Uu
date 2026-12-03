import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import * as XLSX from 'xlsx';
import {
  A4_MM,
  SHEET_HEIGHT_BUFFER_MM,
  buildCertificatePrintSheets,
  computeCertificatePrintLayout,
} from '../src/services/certificatePrintLayout';
import { resolveAssetUrl } from '../src/services/assetUrl';
import {
  SIDEBAR_VISIBLE_STORAGE_KEY,
  loadSidebarVisible,
  saveSidebarVisible,
} from '../src/services/sidebarPreference';
import {
  CARD_MM,
  CARD_PER_SHEET_OPTIONS,
  buildCardPrintPages,
  clampCardPerSheet,
  computeCardPrintMetrics,
  countCardSheets,
} from '../src/services/cardPrintLayout';
import {
  STUDENT_PHOTO_CROP_HEIGHT,
  STUDENT_PHOTO_CROP_MAX_ZOOM,
  STUDENT_PHOTO_CROP_WIDTH,
  STUDENT_PHOTO_MAX_FILE_BYTES,
  STUDENT_PHOTO_MAX_SIDE_PX,
  computePhotoCropLayout,
  computePhotoTargetDimensions,
  createDefaultPhotoCropState,
  nudgePhotoCropVertical,
  shouldUseNativeCameraCapture,
  validateStudentPhotoFileMeta,
} from '../src/services/studentPhoto';
import { scheduleWampSettingSave } from '../src/services/wampMySqlClient';
import {
  buildPreImportBackupArchive,
  isPreImportArchive,
} from '../src/services/yearArchiveStore';
import {
  MOBILE_SCREEN_MEDIA_QUERY,
  computeIsMobileScreen,
  isWindowPrinting,
  lockPrintViewport,
  resetPrintViewportLockForTests,
  schedulePrintViewportUnlock,
} from '../src/utils/mobileViewport';
import {
  CERTIFICATE_VARIABLES,
  DEFAULT_DOCUMENT_TEMPLATES,
  DEFAULT_NATIONALITE,
  NEW_INSCRIPTION_OPTIONAL_FIELDS,
  STANDARD_FIELD_DEFINITIONS,
  auditDatabase,
  buildAuditReportRows,
  buildStudentsExcelBuffer,
  DEFAULT_CERTIFICATE_PHRASE,
  DEFAULT_PRIMARY_LOGO_URL,
  buildCertificateQrPayload,
  buildCertificateVariables,
  buildDocumentQrPayload,
  buildDoubleFiliereCountMap,
  buildNiveauFilterOptions,
  buildStudentAssistedIndex,
  calculateAge,
  compareNiveauKeys,
  commitExcelImport,
  createEmptyDatabase,
  computeDashboardStats,
  createAcademicYear,
  createHomonymFormDefaults,
  enrichInscriptions,
  extractExcelSheetPhotos,
  findDuplicateFiliereInscription,
  formatCinDisplay,
  formatCinMask,
  formatDateFR,
  formatFieldValue,
  formatNationaliteInput,
  formatPhoneMask,
  generateNextInscriptionCodes,
  getBirthdateAnomalyReason,
  getCertificateFieldValue,
  getDefaultInitialAcademicSelection,
  getDependencyInfo,
  getDocumentRowValue,
  getLatestAnneeLabel,
  getLatestBaseAnneeId,
  getPrimaryLogoUrl,
  getQrPixelSize,
  getResolvedHeaderLines,
  getSampleInscription,
  getSeedDatabase,
  analyzeSqlImport,
  applySqlImport,
  buildAcademicYearBackup,
  consolidateMultiYearDuplicates,
  deleteAcademicYear,
  deleteReferentialWithReassignment,
  checkWampServerConnection,
  describeRemoteDbDiff,
  detectSingleStudentPhotoChange,
  detectSqlBackupMetadata,
  fetchWampBootstrap,
  fetchWampRevision,
  probeWampServerAvailability,
  getAcademicYearSummary,
  getStudentLastInscription,
  getVisibleCardBackFields,
  getVisibleCardFrontFields,
  DEFAULT_CARD_BACK_FIELDS,
  DEFAULT_CARD_FRONT_FIELDS,
  getVisibleDocumentRows,
  getWorkbookSheetNames,
  importDatabaseJson,
  importDatabaseSql,
  isDoubleFiliereInscription,
  isWampMySqlMode,
  inspectExcelHeaders,
  isEmptyDocumentValue,
  listAcademicYearSummaries,
  loadDatabase,
  savePrimaryLogoUrl,
  loadDocumentTemplates,
  migrateCardPrintDefaults,
  mergeDocumentTemplate,
  mergeDuplicateStudents,
  findAddedInscriptionIds,
  mergeSelectedInscriptionIds,
  saveWampStudentPhoto,
  setWampMySqlModeOverride,
  splitPinnedAndUnselectedInscriptions,
  syncWampDatabase,
  loadActiveAnnee,
  renderCertificateBody,
  resolveCardFacultyLogo,
  restoreAcademicYearSql,
  normalizeAllSexCodes,
  normalizeCin,
  normalizeNationalite,
  normalizeNiveauKey,
  normalizePhone,
  normalizeSex,
  searchStudentsForAssistedEntry,
  serializeDatabaseToSql,
  parseDateToISO,
  parseExcelWorkbook,
  previewExcelReferentialsToCreate,
  buildCardFieldGridRows,
  nextCardFieldCoordinate,
  parseCardFieldCoordinate,
  sortCardFieldIdsByPosition,
  sortAnneesDesc,
  validateNewInscriptionFields,
  suggestNextAnneeLabel,
  syncHeaderLegacyFields,
  getResolvedCardSignature,
  getResolvedCardTitleLines,
  updateTemplateCardTitleLines,
  updateStudentPhoto,
  verifyCertificateQuery,
} from '../src/services/database';
import type { ScolariteDatabase } from '../src/types/scolarite';

describe('Normalisation & Formatage', () => {
  it('normalise correctement les codes sexe (G/g/M -> M, f/F -> F, D -> Autre)', () => {
    assert.equal(normalizeSex('M'), 'M');
    assert.equal(normalizeSex('G'), 'M');
    assert.equal(normalizeSex('g'), 'M');
    assert.equal(normalizeSex('Garçon'), 'M');
    assert.equal(normalizeSex('F'), 'F');
    assert.equal(normalizeSex('f'), 'F');
    assert.equal(normalizeSex('Féminin'), 'F');
    assert.equal(normalizeSex('D'), 'Autre');
    assert.equal(normalizeSex(''), 'Autre');
  });

  it('restaure le zéro initial perdu par Excel sur les numéros malgaches à 9 chiffres', () => {
    assert.equal(normalizePhone('373024156'), '037 30 241 56');
    assert.equal(normalizePhone(341234567), '034 12 345 67');
    assert.equal(normalizePhone('0341234567'), '034 12 345 67');
    assert.equal(normalizePhone(''), '');
  });

  it('normalise CIN et convertit les dates FR/ISO/Excel', () => {
    assert.equal(normalizeCin('501 011 012 345'), '501011012345');
    assert.equal(formatDateFR('2004-05-14'), '14/05/2004');
    assert.equal(parseDateToISO('14/05/2004'), '2004-05-14');
    assert.equal(parseDateToISO('2004-05-14'), '2004-05-14');
  });

  it('détecte les dates de naissance aberrantes', () => {
    const ref = new Date('2026-11-27T00:00:00Z');
    assert.equal(getBirthdateAnomalyReason('2005-03-10', ref), null);
    assert.ok(getBirthdateAnomalyReason('5004-05-14', ref)?.includes('future'));
    assert.ok(getBirthdateAnomalyReason('2024-01-01', ref)?.includes('jeune'));
    assert.ok(getBirthdateAnomalyReason('2005-02-30', ref)?.includes('invalide'));
    assert.equal(calculateAge('2000-01-01', ref), 26);
  });
});

describe('Modèles de documents (administration)', () => {
  it('fournit un modèle par défaut pour le certificat et la carte', () => {
    const certificat = DEFAULT_DOCUMENT_TEMPLATES.certificat;
    const carte = DEFAULT_DOCUMENT_TEMPLATES.carte;
    assert.equal(certificat.kind, 'certificat');
    assert.equal(carte.kind, 'carte');
    assert.equal(certificat.texts.title, 'Certificat de Scolarité');
    assert.equal(carte.texts.title, 'Carte d’Étudiant');
    assert.ok(certificat.blocks.academicTable);
    assert.equal(carte.blocks.academicTable, false);
    assert.ok(certificat.rows.length >= 6);
    assert.ok(certificat.qr.includeName);
  });

  it('fusionne un modèle enregistré avec les valeurs par défaut sans perdre la personnalisation', () => {
    const merged = mergeDocumentTemplate('certificat', {
      texts: { title: 'ATTESTATION DE SCOLARITÉ' },
      appearance: { accentColor: '#7c3aed' },
      blocks: { watermark: true },
    } as never);

    assert.equal(merged.texts.title, 'ATTESTATION DE SCOLARITÉ');
    assert.equal(merged.appearance.accentColor, '#7c3aed');
    assert.equal(merged.blocks.watermark, true);
    // Les clés non fournies gardent la valeur par défaut
    assert.equal(
      merged.texts.closing,
      DEFAULT_DOCUMENT_TEMPLATES.certificat.texts.closing
    );
    assert.equal(merged.blocks.header, true);
    assert.equal(merged.rows.length, DEFAULT_DOCUMENT_TEMPLATES.certificat.rows.length);
  });

  it('construit le contenu du QR code selon les champs activés', () => {
    const db = getSeedDatabase();
    const record = getSampleInscription(db);
    const tpl = mergeDocumentTemplate('certificat', null);

    const full = buildDocumentQrPayload(record, tpl);
    assert.ok(full.includes(record.nom));
    assert.ok(full.includes(record.mention));
    assert.ok(full.includes(record.annee));

    const light = mergeDocumentTemplate('certificat', {
      qr: {
        header: '=== TEST ===',
        includeName: true,
        includeInstitution: false,
        includeMention: false,
        includeLevel: false,
        includeYear: false,
        includeReference: true,
      },
    } as never);
    const minimal = buildDocumentQrPayload(record, light);
    assert.ok(minimal.startsWith('=== TEST ==='));
    assert.ok(minimal.includes(record.nom));
    assert.ok(!minimal.includes(record.mention));
    assert.ok(!minimal.includes(record.annee));
    assert.ok(minimal.includes(record.reference));
  });

  it('associe chaque ligne de modèle à la bonne donnée et récupère la photo de l’étudiant', () => {
    const db = getSeedDatabase();
    db.etudiants[0].photo = 'data:image/jpeg;base64,AAAA';
    const record = enrichInscriptions(db).find(
      (row) => row.idEtudiant === db.etudiants[0].id
    );
    assert.ok(record);
    if (!record) return;
    assert.equal(getDocumentRowValue(record, 'mention'), record.mention);
    assert.equal(getDocumentRowValue(record, 'niveau'), record.niveau);
    assert.equal(getDocumentRowValue(record, 'annee'), record.annee);
    assert.equal(
      getDocumentRowValue(record, 'inconnu'),
      ''
    );
    assert.equal(record.photo, 'data:image/jpeg;base64,AAAA');
  });

  it('fournit un étudiant d’aperçu même avec une base vide', () => {
    const empty = {
      annees: [],
      facultes: [],
      domaines: [],
      mentions: [],
      niveaux: [],
      parcours: [],
      etudiants: [],
      inscriptions: [],
    };
    const sample = getSampleInscription(empty);
    assert.equal(sample.nom, 'RAKOTO');
    assert.ok(sample.numInscription.length > 0);
    assert.equal(sample.photo, '');
  });

  it('gère un modèle malléable (ordre des zones, zones libres, champs carte et champs personnalisés)', () => {
    const partialOrder = mergeDocumentTemplate('certificat', {
      layout: {
        sectionOrder: ['title', 'body'],
        headerLayout: 'left',
        freeZones: [
          {
            id: 'z1',
            label: 'Visa',
            text: 'Vu par {{signataire_titre}}',
            position: 'bottom',
            align: 'right',
            enabled: true,
          },
        ],
      },
    } as never);

    // L'ordre personnalisé commence bien par title puis body, tout en conservant les autres zones
    assert.equal(partialOrder.layout.sectionOrder[0], 'title');
    assert.equal(partialOrder.layout.sectionOrder[1], 'body');
    assert.equal(partialOrder.layout.sectionOrder.length, 6);
    assert.equal(partialOrder.layout.headerLayout, 'left');
    assert.equal(partialOrder.layout.freeZones.length, 1);

    const carte = mergeDocumentTemplate('carte', {
      card: {
        photoPosition: 'right',
        photoShape: 'circle',
        qrPlacement: 'back',
        frontFields: ['numInscription', 'mention'],
      },
    } as never);
    assert.equal(carte.card.photoPosition, 'right');
    assert.equal(carte.card.photoShape, 'circle');
    assert.equal(carte.card.qrPlacement, 'back');
    assert.deepEqual(carte.card.frontFields, ['numInscription', 'mention']);

    const db = getSeedDatabase();
    const rec = { ...getSampleInscription(db), customValues: { bourse: 'OUI' } };
    assert.equal(getDocumentRowValue(rec, 'bourse'), 'OUI');
  });

  it('gère les lignes d’en-tête dynamiques et la compatibilité avec line1..line5', () => {
    const defaultLines = getResolvedHeaderLines(
      DEFAULT_DOCUMENT_TEMPLATES.certificat.header
    );
    assert.equal(defaultLines.length, 5);
    assert.equal(defaultLines[3].text, 'Université de Toliara');

    // Migration d'un ancien modèle ne contenant que line1..line5
    const legacyMerged = mergeDocumentTemplate('certificat', {
      header: { line4: 'Institut Supérieur Test' },
    } as never);
    assert.equal(legacyMerged.header.lines?.length, 5);
    assert.equal(legacyMerged.header.lines?.[3].text, 'Institut Supérieur Test');

    // Ajout / personnalisation de lignes typographiques
    const customLines = [
      ...defaultLines,
      {
        id: 'h6',
        label: 'Contact',
        text: 'BP 185 · Toliara',
        fontFamily: 'Georgia',
        fontSize: 12,
        bold: true,
        italic: true,
        underline: false,
        align: 'right' as const,
      },
    ];
    const syncedHeader = syncHeaderLegacyFields(
      DEFAULT_DOCUMENT_TEMPLATES.certificat.header,
      customLines
    );
    const mergedCustom = mergeDocumentTemplate('certificat', {
      header: syncedHeader,
    } as never);
    assert.equal(mergedCustom.header.lines?.length, 6);
    assert.equal(mergedCustom.header.lines?.[5].fontFamily, 'Georgia');
    assert.equal(mergedCustom.header.lines?.[5].align, 'right');
    assert.equal(mergedCustom.header.lines?.[5].bold, true);
  });

  it('conserve les styles typographiques par zone (elementStyles), les décalages X/Y et les polices des blocs libres', () => {
    const merged = mergeDocumentTemplate('certificat', {
      layout: {
        elementStyles: {
          title: { fontFamily: 'Georgia', fontSize: 22, italic: true, align: 'left' },
          reference: { fontFamily: 'JetBrains Mono', fontSize: 10, uppercase: true },
          signature: { align: 'left', offsetX: 48, offsetY: -24 },
          qr: { offsetX: -16, offsetY: 12 },
          footer: { fontFamily: 'Arial', fontSize: 9, align: 'center' },
        },
        freeZones: [
          {
            id: 'fz1',
            label: 'Visa',
            text: 'Visé par le secrétariat',
            position: 'bottom',
            align: 'right',
            enabled: true,
            fontFamily: 'Times New Roman',
            fontSize: 11,
            bold: true,
            italic: true,
            underline: true,
            color: '#1e293b',
            offsetX: 20,
            offsetY: -10,
          },
        ],
      },
    } as never);

    assert.equal(merged.layout.elementStyles?.title?.fontFamily, 'Georgia');
    assert.equal(merged.layout.elementStyles?.title?.fontSize, 22);
    assert.equal(merged.layout.elementStyles?.title?.italic, true);
    assert.equal(merged.layout.elementStyles?.title?.align, 'left');
    assert.equal(merged.layout.elementStyles?.reference?.uppercase, true);
    assert.equal(merged.layout.elementStyles?.signature?.offsetX, 48);
    assert.equal(merged.layout.elementStyles?.signature?.offsetY, -24);
    assert.equal(merged.layout.elementStyles?.qr?.offsetX, -16);
    assert.equal(merged.layout.elementStyles?.qr?.offsetY, 12);
    assert.equal(merged.layout.elementStyles?.footer?.align, 'center');
    assert.equal(merged.layout.freeZones[0].fontFamily, 'Times New Roman');
    assert.equal(merged.layout.freeZones[0].underline, true);
    assert.equal(merged.layout.freeZones[0].color, '#1e293b');
    assert.equal(merged.layout.freeZones[0].offsetX, 20);
    assert.equal(merged.layout.freeZones[0].offsetY, -10);
  });
});


describe('Personnalisation du certificat (champs, corps, QR, impression)', () => {
  const db = getSeedDatabase();
  const record = getSampleInscription(db);
  const tpl = mergeDocumentTemplate('certificat', null);

  it('active seize champs standards (sans numeroCertificat ni dateDelivrance)', () => {
    assert.equal(tpl.fields.length, 16);
    const ids = tpl.fields.map((f) => f.id);
    assert.equal(ids.includes('numeroCertificat'), false);
    assert.equal(ids.includes('dateDelivrance'), false);
    const enabled = tpl.fields.filter((f) => f.enabled).map((f) => f.id);
    for (const id of [
      'nom',
      'prenom',
      'dateNaissance',
      'lieuNaissance',
      'niveau',
      'annee',
      'matricule',
    ]) {
      assert.ok(enabled.includes(id), `champ ${id} attendu actif`);
    }
    assert.equal(tpl.fields.filter((f) => f.id === 'reference')[0].enabled, false);
  });

  it('fusionne les champs standards et personnalisés par identifiant', () => {
    const custom = {
      ...tpl.fields[0],
      id: 'numero_table',
      label: 'Numéro de table',
      custom: true,
    };
    const merged = mergeDocumentTemplate('certificat', {
      fields: [{ ...tpl.fields[0], label: 'NOM DE FAMILLE', required: true }, custom],
    } as never);
    assert.equal(merged.fields.find((f) => f.id === 'nom')?.label, 'NOM DE FAMILLE');
    assert.equal(merged.fields.find((f) => f.id === 'numero_table')?.custom, true);
    assert.equal(merged.fields.length, 17);
  });

  it('formate les valeurs : majuscules, masque et dates', () => {
    const nom = tpl.fields.find((f) => f.id === 'nom')!;
    assert.equal(formatFieldValue(nom, 'rakoto jean'), 'RAKOTO JEAN');
    const cin = { ...nom, uppercase: false, mask: '999 999 999 999', type: 'text' as const };
    assert.equal(formatFieldValue(cin, '501011012345'), '501 011 012 345');
    const date = { ...nom, type: 'date' as const, dateFormat: 'JJ/MM/AAAA' as const };
    assert.equal(formatFieldValue(date, '2003-04-12'), '12/04/2003');
  });

  it('résout les variables du corps, y compris les champs personnalisés', () => {
    const withCustom = mergeDocumentTemplate('certificat', {
      fields: [
        {
          ...tpl.fields[0],
          id: 'numero_table',
          label: 'Numéro de table',
          custom: true,
          uppercase: false,
        },
      ],
    } as never);
    const sampleCustom: typeof record = {
      ...record,
      customValues: { numero_table: 'T-42' },
    };
    const vars = buildCertificateVariables(sampleCustom, withCustom);
    assert.equal(vars.nom, record.nom.toLocaleUpperCase('fr-FR'));
    assert.equal(vars.numero_table, 'T-42');
    assert.equal('numero_certificat' in vars, false);
    assert.equal('date_delivrance' in vars, false);
    assert.equal('token' in vars, false);
    const body = renderCertificateBody(
      'Certificat {{matricule}} pour {{nom_complet}} (table {{numero_table}})',
      vars
    );
    assert.ok(body.includes(record.numInscription));
    assert.ok(body.includes('T-42'));
    // Une variable inconnue est conservée telle quelle
    assert.equal(renderCertificateBody('{{inconnue}}', vars), '{{inconnue}}');
  });

  it('génère un QR URL ou structuré basé sur référence et matricule (sans jeton ni n° de certificat)', () => {
    const urlTpl = mergeDocumentTemplate('certificat', {
      qr: { mode: 'url', urlTemplate: 'https://exemple.mg/verifier?ref={{reference}}' },
    } as never);
    const url = buildCertificateQrPayload(record, urlTpl);
    const expectedRef = record.reference || record.numInscription || String(record.idInscription);
    assert.equal(url, `https://exemple.mg/verifier?ref=${expectedRef}`);

    const structured = mergeDocumentTemplate('certificat', { qr: { mode: 'structured' } } as never);
    const payload = buildCertificateQrPayload(record, structured);
    assert.ok(payload.includes(record.nom));
    assert.ok(payload.includes(expectedRef));
    assert.equal(payload.includes('Jeton'), false);
    assert.equal(payload.includes('N° certificat'), false);
    assert.equal(payload.includes('Émis le'), false);

    const both = mergeDocumentTemplate('certificat', { qr: { mode: 'both' } } as never);
    const mixed = buildCertificateQrPayload(record, both);
    assert.ok(mixed.includes('https://'));
    assert.ok(mixed.includes(record.nom));
  });

  it('imprime par défaut 2 certificats par page (économie de papier)', () => {
    assert.equal(tpl.print.perSheet, 2);
    assert.equal(tpl.print.orientation, 'portrait');
    assert.equal(tpl.print.twoUpLayout, 'stacked');
    assert.equal(tpl.print.duplicateSame, false);
    assert.equal(tpl.print.cutLine, true);
  });

  it('applique l’impression automatique : 1 personne = 1/A4, plusieurs = 2/A4', () => {
    const records = enrichInscriptions(getSeedDatabase());
    const single = records.slice(0, 1);
    const multi = records.slice(0, 3);
    const batch150 = Array.from({ length: 150 }, (_, i) => records[i % records.length]);

    const singleSheets = buildCertificatePrintSheets(single);
    assert.equal(singleSheets.length, 1);
    assert.equal(singleSheets[0].length, 1);

    const multiSheets = buildCertificatePrintSheets(multi);
    assert.equal(multiSheets.length, 2);
    assert.equal(multiSheets[0].length, 2);
    assert.equal(multiSheets[1].length, 1);

    const sheets150 = buildCertificatePrintSheets(batch150);
    assert.equal(sheets150.length, 75);
    assert.ok(sheets150.every((sheet) => sheet.length === 2));
  });

  it('dimensionne chaque feuille A4 pour faire tenir 2 certificats sans débordement de page', () => {
    // 1 destinataire → pleine page 1/A4 sans réduction
    const oneUp = computeCertificatePrintLayout(tpl, 1);
    assert.equal(oneUp.perSheet, 1);
    assert.equal(oneUp.scale, 1);
    assert.equal(oneUp.qrBoost, 1);
    assert.equal(oneUp.sheetWidthMm, A4_MM.width);
    assert.ok(SHEET_HEIGHT_BUFFER_MM >= 10);
    assert.ok(oneUp.sheetHeightMm <= A4_MM.height - 10);

    // 2+ destinataires (modèle phrase par défaut) → 2 demi-pages tenant largement dans A4
    const twoUpPhrase = computeCertificatePrintLayout(tpl, 150);
    assert.equal(twoUpPhrase.perSheet, 2);
    assert.equal(twoUpPhrase.sideBySide, false);
    assert.equal(twoUpPhrase.sheetWidthMm, A4_MM.width);
    assert.ok(twoUpPhrase.sheetHeightMm <= A4_MM.height - 10);
    assert.ok(
      twoUpPhrase.estimatedContentHeightPx * twoUpPhrase.scale <=
        twoUpPhrase.slotUsableHeightPx,
      'Le certificat en mode phrase doit tenir entièrement dans sa demi-page A4'
    );
    const phraseQrPx = Math.round(getQrPixelSize(tpl) * twoUpPhrase.qrBoost);
    assert.ok(phraseQrPx >= 64 && phraseQrPx <= 96);

    // Modèle très chargé (mode tableau + pied de page + police 18px + en-tête centré)
    const denseTpl = mergeDocumentTemplate('certificat', {
      body: { mode: 'table' },
      appearance: { fontSize: 18 },
      footer: { showFooter: true },
      layout: { headerLayout: 'centered' },
    } as never);
    const twoUpDense = computeCertificatePrintLayout(denseTpl, 20);
    assert.equal(twoUpDense.perSheet, 2);
    assert.ok(
      twoUpDense.scale < twoUpPhrase.scale,
      'Un modèle plus haut doit réduire automatiquement son échelle pour tenir en 2/page'
    );
    assert.ok(
      twoUpDense.estimatedContentHeightPx * twoUpDense.scale <=
        twoUpDense.slotUsableHeightPx,
      'Même un modèle tableau dense doit tenir entièrement dans sa demi-page A4'
    );
    const denseQrPx = Math.round(getQrPixelSize(denseTpl) * twoUpDense.qrBoost);
    assert.ok(denseQrPx >= 64, 'Le QR code doit rester lisible en 2/page');
  });

  it('migre les réglages d’impression jamais modifiés vers 2 par page', () => {
    const store = new Map<string, string>();
    store.set(
      'portail_scolarite_uu_doc_templates_v1',
      JSON.stringify({
        certificat: {
          print: {
            perSheet: 1,
            orientation: 'portrait',
            twoUpLayout: 'side-by-side',
            duplicateSame: true,
            cutLine: true,
            marginMm: 12,
          },
        },
      })
    );
    const original = (globalThis as Record<string, unknown>).localStorage;
    (globalThis as Record<string, unknown>).localStorage = {
      getItem: (k: string) => (store.has(k) ? store.get(k)! : null),
      setItem: (k: string, v: string) => void store.set(k, String(v)),
      removeItem: (k: string) => void store.delete(k),
    };
    try {
      const loaded = loadDocumentTemplates();
      assert.equal(loaded.certificat.print.perSheet, 2);
      assert.equal(loaded.certificat.print.twoUpLayout, 'stacked');
      assert.equal(loaded.certificat.print.duplicateSame, false);
      // la migration est persistée
      const persisted = JSON.parse(
        store.get('portail_scolarite_uu_doc_templates_v1')!
      );
      assert.equal(persisted.certificat.print.perSheet, 2);
    } finally {
      if (original === undefined) {
        delete (globalThis as Record<string, unknown>).localStorage;
      } else {
        (globalThis as Record<string, unknown>).localStorage = original;
      }
    }
  });

  it('respecte des réglages d’impression personnalisés (pas de migration)', () => {
    const store = new Map<string, string>();
    store.set(
      'portail_scolarite_uu_doc_templates_v1',
      JSON.stringify({
        certificat: {
          print: {
            perSheet: 1,
            orientation: 'portrait',
            twoUpLayout: 'stacked',
            duplicateSame: false,
            cutLine: false,
            marginMm: 8,
          },
        },
      })
    );
    const original = (globalThis as Record<string, unknown>).localStorage;
    (globalThis as Record<string, unknown>).localStorage = {
      getItem: (k: string) => (store.has(k) ? store.get(k)! : null),
      setItem: (k: string, v: string) => void store.set(k, String(v)),
      removeItem: (k: string) => void store.delete(k),
    };
    try {
      const loaded = loadDocumentTemplates();
      assert.equal(loaded.certificat.print.perSheet, 1);
      assert.equal(loaded.certificat.print.marginMm, 8);
      assert.equal(loaded.certificat.print.cutLine, false);
    } finally {
      if (original === undefined) {
        delete (globalThis as Record<string, unknown>).localStorage;
      } else {
        (globalThis as Record<string, unknown>).localStorage = original;
      }
    }
  });

  it('retrouve un certificat par référence, matricule ou contenu du QR code', () => {
    const byRef = verifyCertificateQuery(db, record.reference || record.numInscription);
    assert.ok(byRef.length >= 1);

    const qrStructured = buildCertificateQrPayload(record, tpl);
    const byQrLines = verifyCertificateQuery(db, qrStructured);
    assert.ok(byQrLines.some((r) => r.idInscription === record.idInscription));

    const urlRef = `https://scolarite.univ-toliara.mg/verifier?ref=${encodeURIComponent(
      record.reference || record.numInscription
    )}`;
    const byUrl = verifyCertificateQuery(db, urlRef);
    assert.ok(byUrl.some((r) => r.idInscription === record.idInscription));
  });

  it('applique les surcharges de signataire dans les variables du corps', () => {
    const vars = buildCertificateVariables(record, tpl, {
      signataireTitre: 'Le Doyen de la Faculté',
      signataireNom: 'Prof. TEST',
    });
    assert.equal(vars.signataire_titre, 'Le Doyen de la Faculté');
    assert.equal(vars.signataire_nom, 'Prof. TEST');
  });
});


describe('Certificat rédigé en phrase (sans tableau)', () => {
  const db = getSeedDatabase();
  const record = getSampleInscription(db);
  const tpl = mergeDocumentTemplate('certificat', null);

  it('utilise le mode « phrase » par défaut sans numéro de certificat ni date de délivrance', () => {
    assert.equal(tpl.body.mode, 'phrase');
    assert.ok(tpl.body.template.includes('{{nom_complet}}'));
    assert.equal(tpl.body.template.includes('{{numero_certificat}}'), false);
    assert.equal(tpl.body.template.includes('{{date_delivrance}}'), false);
    assert.equal(tpl.body.template.includes('{{token}}'), false);
    const varKeys = CERTIFICATE_VARIABLES.map((v) => v.key);
    assert.equal(varKeys.includes('numero_certificat'), false);
    assert.equal(varKeys.includes('date_delivrance'), false);
    assert.equal(varKeys.includes('token'), false);
  });

  it('nettoie automatiquement les anciennes lignes {{numero_certificat}} / {{token}} dans un modèle sauvegardé', () => {
    const legacyMerged = mergeDocumentTemplate('certificat', {
      body: {
        template:
          'Je certifie que {{nom_complet}} est inscrit.\n\nCertificat n° {{numero_certificat}}, délivré le {{date_delivrance}}.',
      },
      qr: {
        urlTemplate: 'https://scolarite.univ-toliara.mg/verifier?code={{token}}',
      },
    } as never);
    assert.equal(legacyMerged.body.template, 'Je certifie que {{nom_complet}} est inscrit.');
    assert.equal(
      legacyMerged.qr.urlTemplate,
      'https://scolarite.univ-toliara.mg/verifier?ref={{reference}}'
    );
  });

  it('remplit la phrase type avec les données de l’étudiant', () => {
    const vars = buildCertificateVariables(record, tpl);
    const phrase = renderCertificateBody(DEFAULT_CERTIFICATE_PHRASE, vars);
    assert.ok(phrase.includes(record.nom));
    assert.ok(phrase.includes(record.prenom));
    assert.ok(phrase.includes(formatDateFR(record.dateNaissance)) || phrase.includes(record.dateNaissance));
    assert.ok(phrase.includes(record.annee));
    assert.equal(phrase.includes('{{'), false, 'aucune variable ne doit rester visible');
  });

  it('accorde le texte au féminin via {{accord_e}}', () => {
    const female = { ...record, sexe: 'F', sexeNormalized: 'F' } as typeof record;
    const vars = buildCertificateVariables(female, tpl);
    assert.equal(vars.accord_e, 'e');
    const phrase = renderCertificateBody(DEFAULT_CERTIFICATE_PHRASE, vars);
    assert.ok(phrase.includes('née le'));
    assert.ok(phrase.includes('inscrite'));
    assert.equal(phrase.includes('{{'), false);
  });

  it('conserve le mode tableau si le modèle le précise', () => {
    const table = mergeDocumentTemplate('certificat', { body: { mode: 'table' } } as never);
    assert.equal(table.body.mode, 'table');
    assert.equal(table.body.template, DEFAULT_CERTIFICATE_PHRASE);
  });

  it('accepte un texte rédigé libre avec les variables de saisie', () => {
    const custom = mergeDocumentTemplate('certificat', {
      body: { template: 'Nous certifions que {{nom_complet}} suit les cours en {{classe}}.' },
      fields: [
        {
          ...tpl.fields[0],
          id: 'numero_table',
          label: 'Numéro de table',
          custom: true,
          uppercase: false,
        },
      ],
    } as never);
    const phrase = renderCertificateBody(
      custom.body.template,
      buildCertificateVariables({ ...record, customValues: { numero_table: 'T-7' } }, custom)
    );
    assert.equal(phrase, `Nous certifions que ${record.nom} ${record.prenom} suit les cours en ${record.niveau}.`);
  });

  it('préserve l’indentation, les tabulations, les espaces multiples et les sauts de ligne', () => {
    const vars = buildCertificateVariables(record, tpl);
    const formatted =
      '\tJe soussigné(e)  certifie que {{nom_complet}}.\n\n\n      Le présent certificat est délivré.';
    const rendered = renderCertificateBody(formatted, vars);
    assert.equal(
      rendered,
      `\tJe soussigné(e)  certifie que ${record.nom} ${record.prenom}.\n\n\n      Le présent certificat est délivré.`
    );
  });
});


describe('Impression multiple des cartes sur une feuille A4', () => {
  const carte = DEFAULT_DOCUMENT_TEMPLATES.carte;

  it('remplit la feuille A4 sans jamais déborder', () => {
    assert.equal(carte.card.sheetLayout, 'sheet');
    // Par défaut (recto/verso côte à côte), la feuille est remplie de rangées :
    // 5 cartes par feuille (maximum physique d'une A4), et non 2 ni 4.
    assert.equal(carte.card.perSheet, 5);

    for (const printMode of ['fold', 'side'] as const) {
      const tpl = mergeDocumentTemplate('carte', {
        card: { printMode },
      } as never);
      for (const perSheet of CARD_PER_SHEET_OPTIONS) {
        const metrics = computeCardPrintMetrics(tpl, perSheet);
        // Le nombre effectif ne dépasse jamais ce que la hauteur A4 accueille
        assert.ok(metrics.perSheet > 0);
        assert.ok(metrics.rows >= 1);
        assert.equal(
          metrics.columns * metrics.rows >= metrics.perSheet,
          true,
          'La planche doit offrir au moins autant de cases que de cartes'
        );

        // En mode pliage, une paire recto/verso (2 × 85,6 mm) par rangée :
        // on vérifie la largeur réellement occupée (recto + verso jointifs).
        const visualColumns =
          printMode === 'fold' ? metrics.columns * 2 : metrics.columns;
        // Les cartes peuvent être réduites homothétiquement pour tenir sur la
        // feuille : on mesure la taille réelle rendue.
        const blockWidth =
          visualColumns * metrics.cardWidthMm +
          (metrics.columns - 1) * metrics.gapXMm;
        const blockHeight =
          metrics.rows * metrics.cardHeightMm +
          (metrics.rows - 1) * metrics.gapYMm;
        assert.ok(
          blockWidth + metrics.paddingXMm * 2 <= metrics.sheetWidthMm + 0.01,
          `Les ${perSheet} cartes (${printMode}) doivent tenir en largeur sur une A4`
        );
        assert.ok(
          blockHeight + metrics.paddingYMm * 2 <= metrics.sheetHeightMm + 0.01,
          `Les ${perSheet} cartes (${printMode}) doivent tenir en hauteur sur une A4`
        );
      }
    }
  });

  it('garde une marge d’impression suffisante pour 5 cartes (pas de 5e carte perdue)', () => {
    // Régression : avec 5 cartes, il ne restait que 0,48 mm au-delà du minimum
    // garanti. L'arrondi au pixel du navigateur (et la zone non imprimable de
    // l'imprimante) faisait basculer la 5e rangée sur une 2e page : la feuille
    // semblait n'en contenir que 4.
    for (const perSheet of [5, 6, 8, 10] as const) {
      for (const printMode of ['fold', 'side'] as const) {
        const tpl = mergeDocumentTemplate('carte', {
          card: { printMode, perSheet },
        } as never);
        const m = computeCardPrintMetrics(tpl, perSheet);
        const blockHeight =
          m.rows * m.cardHeightMm + (m.rows - 1) * m.gapYMm;
        const blockWidth =
          (printMode === 'fold' ? 2 : 1) * m.columns * m.cardWidthMm +
          (m.columns - 1) * m.gapXMm;
        const marginY = (m.sheetHeightMm - blockHeight) / 2;
        const marginX = (m.sheetWidthMm - blockWidth) / 2;

        assert.ok(
          marginY >= 6,
          `Marge verticale insuffisante (${marginY.toFixed(2)} mm) pour ${perSheet} cartes en ${printMode}`
        );
        assert.ok(
          marginX >= 2,
          `Marge horizontale insuffisante (${marginX.toFixed(2)} mm) pour ${perSheet} cartes en ${printMode}`
        );
      }
    }
  });

  it('migre un modèle resté sur l’ancien défaut de 4 cartes vers 5', () => {
    // Régression : le défaut était 4 cartes/feuille. Un modèle déjà enregistré
    // sur cette valeur restait bloqué à 4 après mise à jour, l'aperçu comme
    // l'impression n'affichant que 4 cartes.
    const legacy = { ...DEFAULT_DOCUMENT_TEMPLATES.carte.card, perSheet: 4 };
    const migrated = migrateCardPrintDefaults(legacy);
    assert.equal(migrated.perSheet, 5, 'un modèle non personnalisé passe à 5');
    assert.equal(legacy.perSheet, 4, 'l’objet d’origine n’est pas muté');

    // Toute personnalisation explicite est respectée, à l'identique.
    const customized = [
      { sizeToSheet: false },
      { printMode: 'side' as const },
      { sheetLayout: 'pair' as const },
      { marginMm: 5 },
      { cutLine: false },
    ];
    for (const patch of customized) {
      const card = { ...DEFAULT_DOCUMENT_TEMPLATES.carte.card, perSheet: 4, ...patch };
      assert.equal(
        migrateCardPrintDefaults(card),
        card,
        `le réglage personnalisé ${JSON.stringify(patch)} ne doit pas être migré`
      );
    }

    // Un modèle déjà à 5 (ou à une autre valeur) n'est pas touché.
    for (const perSheet of [2, 5, 6, 10]) {
      const card = { ...DEFAULT_DOCUMENT_TEMPLATES.carte.card, perSheet };
      assert.equal(migrateCardPrintDefaults(card), card);
    }
  });

  it('imprime 5 cartes par feuille A4 (recto/verso côte à côte)', () => {
    const fold = mergeDocumentTemplate('carte', {
      card: { printMode: 'fold', perSheet: 5 },
    } as never);
    const metrics = computeCardPrintMetrics(fold, 5);
    assert.equal(metrics.perSheet, 5, '5 cartes par feuille');
    assert.equal(metrics.rows, 5);

    // Les cartes sont légèrement réduites (5 rangées ne tiennent pas en taille
    // réelle), mais restent très lisibles et les proportions sont conservées.
    assert.ok(metrics.scale < 1, 'Réduction nécessaire pour 5 rangées');
    assert.ok(metrics.scale > 0.9, 'Réduction minime : cartes toujours lisibles');
    assert.equal(
      Math.round((metrics.cardWidthMm / metrics.cardHeightMm) * 100),
      Math.round((CARD_MM.width / CARD_MM.height) * 100),
      'Les proportions CR80 sont conservées'
    );

    // Le bloc tient entièrement dans la feuille avec une marge de sécurité
    const blockWidth = 2 * metrics.cardWidthMm;
    const blockHeight =
      metrics.rows * metrics.cardHeightMm + (metrics.rows - 1) * metrics.gapYMm;
    assert.ok(blockWidth + metrics.paddingXMm * 2 <= metrics.sheetWidthMm);
    assert.ok(blockHeight + metrics.paddingYMm * 2 <= metrics.sheetHeightMm + 0.01);

    // 5 cartes tiennent sur une seule feuille
    const pages = buildCardPrintPages([1, 2, 3, 4, 5], 5, 'fold');
    assert.equal(pages.length, 1);
    assert.equal(pages[0].filter(Boolean).length, 10, '5 rectos + 5 versos');
  });

  it('remplit toujours 5 lignes par feuille quel que soit le mode d’impression (pliage ou recto/verso)', () => {
    const fold = mergeDocumentTemplate('carte', {
      card: { printMode: 'fold', perSheet: 4 },
    } as never);
    const foldMetrics = computeCardPrintMetrics(fold, 4);
    assert.equal(foldMetrics.rows, 5, '5 lignes en mode pliage');
    assert.equal(foldMetrics.columns, 1);
    assert.equal(foldMetrics.perSheet, 5, '5 paires recto/verso par feuille');

    const side = mergeDocumentTemplate('carte', {
      card: { printMode: 'side', perSheet: 5 },
    } as never);
    const sideMetrics = computeCardPrintMetrics(side, 5);
    assert.equal(sideMetrics.rows, 5, '5 lignes en mode Recto puis Verso (2 pages)');
    assert.equal(sideMetrics.columns, 2, '2 colonnes en mode Recto puis Verso');
    assert.equal(sideMetrics.perSheet, 10, '10 cartes (2 × 5) par paire de pages');

    // 10 cartes en mode Recto puis Verso => exactement 1 page de 10 rectos + 1 page de 10 versos
    const sidePages = buildCardPrintPages([1, 2, 3, 4, 5, 6, 7, 8, 9, 10], 5, 'side');
    assert.equal(sidePages.length, 2);
    assert.equal(sidePages[0].length, 10);
    assert.equal(sidePages[1].length, 10);
    assert.deepEqual(
      sidePages[1].map((slot) => slot?.record),
      [2, 1, 4, 3, 6, 5, 8, 7, 10, 9]
    );

    // 5 cartes en mode pliage => 1 seule feuille de 10 faces (5 rectos + 5 versos)
    const foldPages = buildCardPrintPages([1, 2, 3, 4, 5], 4, 'fold');
    assert.equal(foldPages.length, 1);
    assert.equal(foldPages[0].filter(Boolean).length, 10, '10 faces = 5 cartes');
  });

  it('respecte la marge d’impression demandée sans écraser le remplissage', () => {
    const narrow = mergeDocumentTemplate('carte', {
      card: { perSheet: 5, marginMm: 20 },
    } as never);
    const wide = mergeDocumentTemplate('carte', {
      card: { perSheet: 5, marginMm: 0 },
    } as never);
    // La marge verticale reste sûre sans jamais déborder
    assert.ok(computeCardPrintMetrics(narrow, 5).paddingYMm <= 20);
    // Le bloc reste centré horizontalement sur la feuille A4
    const centered = computeCardPrintMetrics(wide, 5);
    assert.ok(centered.paddingXMm > 15, 'Bloc centré horizontalement sur la feuille');
    assert.equal(computeCardPrintMetrics(narrow, 5).perSheet, 5);
  });

  it('rectos puis versos, versos en miroir pour l’impression recto/verso', () => {
    const records = [1, 2, 3, 4];
    const pages = buildCardPrintPages(records, 4, 'side');
    // 4 cartes sur 4 cases → 1 page de rectos + 1 page de versos
    assert.equal(pages.length, 2);
    assert.ok(pages[0].every((slot) => slot?.side === 'front'));
    assert.ok(pages[1].every((slot) => slot?.side === 'back'));
    assert.deepEqual(
      pages[0].map((slot) => slot?.record),
      [1, 2, 3, 4]
    );
    // Le verso est mis en miroir : colonne de gauche ↔ colonne de droite
    assert.deepEqual(
      pages[1].map((slot) => slot?.record),
      [2, 1, 4, 3]
    );
  });

  it('ne décale pas les versos quand la dernière feuille est incomplète', () => {
    const pages = buildCardPrintPages([1, 2, 3], 4, 'side');
    assert.equal(pages.length, 2);
    // Rangée 1 complète : miroir 2 / 1 — Rangée 2 incomplète : case vide / 3
    assert.deepEqual(
      pages[1].map((slot) => slot?.record ?? null),
      [2, 1, null, 3]
    );
  });

  it('recto et verso côte à côte quand la feuille est pliée en 2', () => {
    // Avec 2 cartes par feuille (une colonne, deux rangées), les deux cartes
    // pliées tiennent sur une même feuille : recto et verso toujours jointifs.
    const single = buildCardPrintPages([7, 8], 2, 'fold');
    assert.equal(single.length, 1);
    assert.deepEqual(
      single[0].map((slot) => `${slot?.record}:${slot?.side}`),
      ['7:front', '7:back', '8:front', '8:back']
    );
    // Avec 4 cartes par feuille, deux cartes pliées par feuille.
    const pages = buildCardPrintPages([7, 8], 4, 'fold');
    assert.equal(pages.length, 1);
    assert.deepEqual(
      pages[0].map((slot) => `${slot?.record}:${slot?.side}`),
      ['7:front', '7:back', '8:front', '8:back']
    );
  });

  it('compte les feuilles A4 nécessaires', () => {
    assert.equal(countCardSheets(0, carte), 0);
    // Par défaut (recto/verso côte à côte) : 5 cartes tiennent sur une seule
    // feuille, rectos et versos joints par rangée.
    assert.equal(countCardSheets(4, carte), 1);
    assert.equal(countCardSheets(5, carte), 1, '5 cartes sur une seule feuille');
    assert.equal(countCardSheets(10, carte), 2, '5 + 5 cartes');
    assert.equal(countCardSheets(11, carte), 3, '5 + 5 + 1 carte');
    const sideCard = mergeDocumentTemplate('carte', {
      card: { printMode: 'side', perSheet: 5 },
    } as never);
    assert.equal(countCardSheets(10, sideCard), 2, '10 cartes en 5 lignes × 2 colonnes = 1 recto + 1 verso');
    assert.equal(countCardSheets(11, sideCard), 4, '11 cartes = 2 paires recto/verso');
    const pair = mergeDocumentTemplate('carte', {
      card: { sheetLayout: 'pair' },
    } as never);
    assert.equal(countCardSheets(5, pair), 5);
  });

  it('imprime plusieurs exemplaires du même certificat (impression multiple)', () => {
    const one = buildCertificatePrintSheets([1]);
    assert.equal(one.length, 1);
    assert.equal(one[0].length, 1);

    const duplicated = buildCertificatePrintSheets([1, 2], true);
    assert.equal(duplicated.length, 2);
    assert.deepEqual(duplicated[0], [1, 1]);
    assert.deepEqual(duplicated[1], [2, 2]);

    // Un seul destinataire avec duplication = 2 exemplaires sur une feuille A4
    const tplDuplicate = mergeDocumentTemplate('certificat', {
      print: { duplicateSame: true },
    } as never);
    assert.equal(computeCertificatePrintLayout(tplDuplicate, 1).perSheet, 2);
    assert.equal(computeCertificatePrintLayout(DEFAULT_DOCUMENT_TEMPLATES.certificat, 1).perSheet, 1);
  });

  it('normalise le nombre de cartes par feuille', () => {
    assert.equal(clampCardPerSheet(4), 4);
    assert.equal(clampCardPerSheet(999), 4);
    assert.equal(clampCardPerSheet(undefined), 4);
    assert.equal(clampCardPerSheet(8), 8);
  });
});

describe('Impression des cartes & choix de la fiche à conserver', () => {
  it('imprime recto/verso côte à côte par défaut (feuille pliée en 2)', () => {
    assert.equal(DEFAULT_DOCUMENT_TEMPLATES.carte.card.printMode, 'fold');
    const side = mergeDocumentTemplate('carte', { card: { printMode: 'side' } } as never);
    assert.equal(side.card.printMode, 'side');
    // Les autres réglages de la carte sont conservés
    const fold = mergeDocumentTemplate('carte', { card: { printMode: 'fold' } } as never);
    assert.equal(fold.card.showPhoto, DEFAULT_DOCUMENT_TEMPLATES.carte.card.showPhoto);
  });

  it('fusionne dans la fiche choisie, même s’il ne s’agit pas de la première', () => {
    const db = getSeedDatabase();
    const group = auditDatabase(db).duplicateStudents[0];
    const [first, second] = group.etudiants;
    const inscriptionsBefore = db.inscriptions.filter(
      (i) => i.idEtudiant === first.id || i.idEtudiant === second.id
    ).length;

    // On conserve la SECONDE fiche et on supprime la première
    const next = mergeDuplicateStudents(db, second.id, first.id);
    assert.equal(next.etudiants.some((e) => e.id === first.id), false);
    assert.equal(next.etudiants.some((e) => e.id === second.id), true);
    const relinked = next.inscriptions.filter((i) => i.idEtudiant === second.id).length;
    assert.equal(relinked, inscriptionsBefore);
  });

  it('remplit les champs vides de la fiche conservée', () => {
    const db = getSeedDatabase();
    const base = db.etudiants[0];
    const next = mergeDuplicateStudents(
      {
        ...db,
        etudiants: [
          { ...base, id: 9001, telephone: '', numeroCin: '' },
          { ...base, id: 9002, telephone: '034 00 000 00', numeroCin: '123456789012' },
        ],
        inscriptions: [],
      },
      9001,
      9002
    );
    assert.equal(next.etudiants[0].telephone, '034 00 000 00');
    assert.equal(next.etudiants[0].numeroCin, '123456789012');
  });
});


describe('Typographie du corps du certificat', () => {
  it('fournit un style par défaut', () => {
    const style = DEFAULT_DOCUMENT_TEMPLATES.certificat.body.style;
    assert.equal(style.fontFamily, 'sans');
    assert.equal(style.fontSize, 0);
    assert.equal(style.align, 'justify');
    assert.equal(style.bold, false);
    assert.equal(style.lineHeight, 1.5);
  });

  it('fusionne partiellement le style enregistré', () => {
    const merged = mergeDocumentTemplate('certificat', {
      body: { style: { fontFamily: 'serif', bold: true, align: 'center' } },
    } as never);
    assert.equal(merged.body.style.fontFamily, 'serif');
    assert.equal(merged.body.style.bold, true);
    assert.equal(merged.body.style.align, 'center');
    // Les clés non fournies gardent la valeur par défaut
    assert.equal(merged.body.style.lineHeight, 1.5);
    assert.equal(merged.body.template, DEFAULT_CERTIFICATE_PHRASE);
  });
});

describe('Rapport d’audit exportable (Excel)', () => {
  it('produit les lignes structurées complètes (une ligne par anomalie, sans CSV)', () => {
    const db = getSeedDatabase();
    const audit = auditDatabase(db, new Date('2026-11-27T00:00:00Z'));
    const rows = buildAuditReportRows(audit);

    const expectedRows =
      audit.duplicateStudents.reduce((n, g) => n + g.etudiants.length, 0) +
      audit.suspiciousBirthdates.length +
      audit.nonStandardSex.length +
      audit.missingCin.length +
      audit.missingTelephone.length +
      audit.duplicateReferences.length +
      audit.duplicateNumInscriptions.length +
      audit.orphanInscriptions.length;
    assert.equal(rows.length, expectedRows);

    const categories = new Set(rows.map((r) => r['Catégorie']));
    assert.ok(categories.has('Doublon étudiant'));
    assert.ok(categories.has('Date de naissance'));
    assert.ok(categories.has('Code sexe non standard'));
    assert.ok(categories.has('CIN manquant'));
    assert.ok(categories.has('Téléphone manquant'));
  });
});

describe('Année universitaire de travail', () => {
  it('choisit par défaut l’année la plus récente, quel que soit l’ordre du référentiel', () => {
    const db = getSeedDatabase();
    assert.equal(getLatestAnneeLabel(db.annees), '2024-2025');
    assert.equal(
      getLatestAnneeLabel([
        { annee: '2019-2020' },
        { annee: '2025-2026' },
        { annee: '2021-2022' },
      ]),
      '2025-2026'
    );
    assert.equal(getLatestAnneeLabel([]), '');
  });

  it('trie les années de la plus récente à la plus ancienne', () => {
    const sorted = sortAnneesDesc([
      { id: 1, annee: '2021-2022' },
      { id: 2, annee: '2024-2025' },
      { id: 3, annee: '2019-2020' },
    ]).map((a) => a.annee);
    assert.deepEqual(sorted, ['2024-2025', '2021-2022', '2019-2020']);
  });

  it('démarre sur la dernière année et ignore une préférence obsolète', () => {
    const db = getSeedDatabase();
    assert.equal(loadActiveAnnee(db.annees), '2024-2025');
  });

  it('les inscriptions d’une année sont bien cloisonnées', () => {
    const db = getSeedDatabase();
    const rows = enrichInscriptions(db);
    assert.equal(rows.filter((r) => r.annee === '2024-2025').length, 727);
    assert.equal(rows.filter((r) => r.annee === '2023-2024').length, 0);
  });
});

describe('Filtre niveau (Certificats de scolarité)', () => {
  it('fusionne les alias de niveau (L1, Licence 1, 1ère année Licence)', () => {
    assert.equal(normalizeNiveauKey('L1'), 'licence 1');
    assert.equal(normalizeNiveauKey('l1'), 'licence 1');
    assert.equal(normalizeNiveauKey('Licence 1'), 'licence 1');
    assert.equal(normalizeNiveauKey('LICENCE  1'), 'licence 1');
    assert.equal(normalizeNiveauKey('Licence1'), 'licence 1');
    assert.equal(normalizeNiveauKey('1ère année Licence'), 'licence 1');
    assert.equal(normalizeNiveauKey('M2'), 'master 2');
    assert.equal(normalizeNiveauKey('Master 2'), 'master 2');
    assert.equal(normalizeNiveauKey('D3'), 'doctorat 3');
    assert.equal(normalizeNiveauKey('Doctorat 3'), 'doctorat 3');
    assert.equal(normalizeNiveauKey(''), '');
  });

  it('trie les niveaux dans un ordre lisible (Licence -> Master -> Doctorat)', () => {
    const sorted = ['L1', 'Master 1', 'Licence 3', 'Doctorat 2']
      .map((label) => normalizeNiveauKey(label))
      .sort(compareNiveauKeys);
    assert.deepEqual(sorted, [
      'licence 1',
      'licence 3',
      'master 1',
      'doctorat 2',
    ]);
  });

  it('ne propose que les niveaux réellement présents, sans doublon d’alias', () => {
    const options = buildNiveauFilterOptions([
      'L1',
      'L1',
      'Licence 1',
      'Master 2',
    ]);
    assert.deepEqual(
      options.map((option) => [option.key, option.label, option.count]),
      [
        ['licence 1', 'Licence 1', 3],
        ['master 2', 'Master 2', 1],
      ]
    );
  });

  it('le filtre "Licence 1" retrouve les inscriptions saisies en "L1"', () => {
    const db = getSeedDatabase();
    const rows = enrichInscriptions(db);
    // Le jeu de données contient le niveau "L1" (id 92) et un niveau "Licence 1" (id 5)
    assert.ok(db.niveaux.some((n) => n.niveau === 'L1'));
    assert.ok(db.niveaux.some((n) => n.niveau === 'Licence 1'));

    const options = buildNiveauFilterOptions(rows.map((row) => row.niveau));
    const licence1 = options.find((option) => option.key === 'licence 1');
    assert.ok(licence1);
    assert.equal(licence1?.label, 'Licence 1');
    assert.equal(
      rows.filter((row) => normalizeNiveauKey(row.niveau) === 'licence 1').length,
      727
    );
    // Aucun niveau mort dans la liste des options
    for (const option of options) {
      assert.ok(
        rows.some((row) => normalizeNiveauKey(row.niveau) === option.key),
        `niveau sans inscription proposé : ${option.key}`
      );
    }
  });
});

describe('Audit, Nettoyage & Statistiques sur seedData.json', () => {
  it('audite fidèlement le jeu de données initial (727 étudiants / 727 inscriptions)', () => {
    const db = getSeedDatabase();
    assert.equal(db.etudiants.length, 727);
    assert.equal(db.inscriptions.length, 727);

    const audit = auditDatabase(db, new Date('2026-11-27T00:00:00Z'));
    assert.equal(audit.orphanInscriptions.length, 0);
    assert.equal(audit.duplicateStudents.length, 3);
    assert.equal(audit.suspiciousBirthdates.length, 7);
    assert.equal(audit.missingCin.length, 159);
    assert.equal(audit.missingTelephone.length, 9);
    // Non-standard sex: 348 'G' + 8 'g' + 4 'f' + 1 'D' = 361
    assert.equal(audit.nonStandardSex.length, 361);
  });

  it('normalise les codes sexe en masse et fusionne les doublons sans créer d’orphelins', () => {
    const db = getSeedDatabase();
    const { nextDb, updatedCount } = normalizeAllSexCodes(db);
    // 348 G + 8 g + 4 f = 360 normalized; 1 'D' remains non-standard
    assert.equal(updatedCount, 360);

    const afterNormAudit = auditDatabase(nextDb, new Date('2026-11-27T00:00:00Z'));
    assert.equal(afterNormAudit.nonStandardSex.length, 1);

    const merged = mergeDuplicateStudents(nextDb, 66334, 66466);
    assert.equal(merged.etudiants.length, 726);
    assert.equal(merged.inscriptions.length, 727);
    assert.equal(
      merged.inscriptions.filter((i) => i.idEtudiant === 66334).length,
      2
    );
    assert.equal(
      auditDatabase(merged, new Date('2026-11-27T00:00:00Z')).orphanInscriptions
        .length,
      0
    );
  });

  it('calcule correctement les statistiques du tableau de bord', () => {
    const db = getSeedDatabase();
    const stats = computeDashboardStats(db, '2024-2025');
    assert.equal(stats.totalInscriptions, 727);
    assert.equal(stats.uniqueStudents, 727);
    assert.equal(stats.maleCount + stats.femaleCount + stats.otherSexCount, 727);
    assert.equal(stats.maleCount, 394); // 38 M + 348 G + 8 g
    assert.equal(stats.femaleCount, 332); // 328 F + 4 f
    assert.equal(stats.otherSexCount, 1); // 1 D
    assert.equal(stats.withCinCount, 568); // 727 - 159
    assert.equal(stats.byMention.length, 4);
  });
});

describe('Intégrité référentielle & Création d’année universitaire', () => {
  it('bloque la suppression d’entités référencées et autorise les entités libres', () => {
    const db = getSeedDatabase();
    const yearDep = getDependencyInfo(db, 'annees', 20);
    assert.equal(yearDep.blocked, true);
    assert.equal(yearDep.count, 727);

    const freeYearDep = getDependencyInfo(db, 'annees', 19);
    assert.equal(freeYearDep.blocked, false);
    assert.equal(freeYearDep.count, 0);
  });

  it('ne propose jamais de réinscription en lot dans l’application', () => {
    const accueilSrc = fs.readFileSync(
      path.resolve(process.cwd(), 'src/components/AccueilView.tsx'),
      'utf8'
    );
    assert.equal(
      fs.existsSync(
        path.resolve(process.cwd(), 'src/components/BatchReinscriptionModal.tsx')
      ),
      false,
      'BatchReinscriptionModal.tsx ne doit plus exister'
    );
    assert.doesNotMatch(accueilSrc, /Réinscrire en lot|BatchReinscriptionModal/i);
  });

  it('crée une nouvelle année universitaire vide sans dupliquer une année existante', () => {
    const db = getSeedDatabase();
    assert.equal(suggestNextAnneeLabel(db.annees), '2025-2026');
    const baseId = getLatestBaseAnneeId(db);
    const baseAnnee = db.annees.find((a) => a.id === baseId);
    assert.equal(baseAnnee?.annee, '2024-2025');

    const created = createAcademicYear(db, ' 2025 - 2026 ');
    assert.equal(created.created, true);
    assert.equal(created.annee.annee, '2025-2026');
    assert.equal(created.nextDb.annees.length, db.annees.length + 1);
    // L'année est créée vide : aucune copie aveugle d'inscriptions
    assert.equal(created.nextDb.inscriptions.length, db.inscriptions.length);
    assert.equal(suggestNextAnneeLabel(created.nextDb.annees), '2026-2027');

    // Re-créer la même année retourne l'existante sans doublon
    const existing = createAcademicYear(created.nextDb, '2025-2026');
    assert.equal(existing.created, false);
    assert.equal(existing.annee.id, created.annee.id);
    assert.equal(existing.nextDb.annees.length, created.nextDb.annees.length);
  });

  it('propose la saisie assistée sur le nom à partir de la dernière inscription chronologique et avance le niveau', () => {
    const seed = getSeedDatabase();
    const { nextDb: dbWithNewYear, annee: annee2025 } = createAcademicYear(
      seed,
      '2025-2026'
    );

    // Recherche par préfixe du nom (insensible à la casse)
    const results = searchStudentsForAssistedEntry(dbWithNewYear, 'elanir', {
      targetAnneeId: annee2025.id,
    });
    assert.ok(results.length >= 1);
    const match = results[0];
    assert.equal(match.etudiant.nom, 'ELANIRIKO');
    assert.ok(match.lastInscription);
    assert.equal(match.lastInscription.annee, '2024-2025');
    assert.equal(match.lastInscription.niveau, 'L1');
    assert.equal(match.targetYearInscription, null);

    // Le niveau proposé passe automatiquement de L1 à Licence 2
    assert.ok(match.suggestedAssignment);
    assert.equal(match.suggestedAssignment.hasProgression, true);
    assert.equal(match.suggestedAssignment.sameNiveauLabel, 'L1');
    assert.equal(match.suggestedAssignment.nextNiveauLabel, 'Licence 2');
    assert.equal(
      match.suggestedAssignment.recommendedNiveauLabel,
      'Licence 2'
    );
    assert.equal(
      match.suggestedAssignment.mentionLabel,
      match.lastInscription.mention
    );

    // Vérifie le tri chronologique même si une inscription plus ancienne est ajoutée après dans le tableau
    const annee2023 = dbWithNewYear.annees.find(
      (a) => a.annee === '2023-2024'
    )!;
    const dbOutOfOrder = structuredClone(dbWithNewYear);
    dbOutOfOrder.inscriptions.push({
      id: 999999,
      idEtudiant: match.etudiant.id,
      idAnnee: annee2023.id,
      idMention: match.lastInscription.idMention,
      idNiveau: match.lastInscription.idNiveau,
      idParcours: null,
      reference: 'OLD23',
      numInscription: 'OLD23',
    });
    const lastIns = getStudentLastInscription(
      dbOutOfOrder,
      match.etudiant.id,
      annee2025.id
    );
    assert.equal(lastIns?.annee, '2024-2025');

    // Une fois l'étudiant inscrit en 2025-2026, targetYearInscription est détectée
    const codes = generateNextInscriptionCodes(dbWithNewYear, annee2025.id);
    assert.ok(codes.reference.startsWith('25'));
    dbOutOfOrder.inscriptions.push({
      id: 1000000,
      idEtudiant: match.etudiant.id,
      idAnnee: annee2025.id,
      idMention: match.suggestedAssignment.idMention,
      idNiveau: match.suggestedAssignment.recommendedNiveauId,
      idParcours: null,
      reference: codes.reference,
      numInscription: codes.numInscription,
    });
    const refreshedIndex = buildStudentAssistedIndex(
      dbOutOfOrder,
      annee2025.id
    );
    const updatedProfile = refreshedIndex.get(match.etudiant.id)!;
    assert.equal(updatedProfile.lastInscription?.annee, '2024-2025');
    assert.equal(updatedProfile.targetYearInscription?.annee, '2025-2026');
    assert.equal(updatedProfile.targetYearInscription?.niveau, 'Licence 2');

    // Vérifie les valeurs par défaut pour un tout nouvel étudiant
    const defaults = getDefaultInitialAcademicSelection(dbWithNewYear);
    assert.ok(defaults.idFaculte > 0);
    assert.ok(defaults.idDomaine > 0);
    assert.ok(defaults.idMention > 0);
    const niv = dbWithNewYear.niveaux.find((n) => n.id === defaults.idNiveau);
    assert.equal(normalizeNiveauKey(niv?.niveau ?? ''), 'licence 1');
  });
});

describe('Importation Excel multi-feuilles & Vérification QR', () => {
  it('lit les feuilles et colonnes réelles de IMPORTATION_Format.xlsx (y compris colonne H téléphone)', () => {
    const xlsxPath = path.resolve(
      process.cwd(),
      'public/assets/IMPORTATION_Format.xlsx'
    );
    const buf = fs.readFileSync(xlsxPath);
    const arrayBuffer = buf.buffer.slice(
      buf.byteOffset,
      buf.byteOffset + buf.byteLength
    );

    const sheets = getWorkbookSheetNames(arrayBuffer);
    assert.deepEqual(sheets, ['L1', 'Feuil1']);

    const db = getSeedDatabase();
    const parsed = parseExcelWorkbook(arrayBuffer, 'L1', db);
    assert.ok(parsed.length >= 720);
    // Check that phone numbers from unnamed column H were captured and zero-padded
    const withPhone = parsed.filter((r) => r.telephone.startsWith('03'));
    assert.ok(withPhone.length >= 700);
  });

  it('importe de nouvelles lignes Excel et réinscrit automatiquement un étudiant existant', () => {
    const db = getSeedDatabase();
    const existing = db.etudiants[0];

    const ws = XLSX.utils.json_to_sheet([
      {
        Ref: '259001',
        'Num Inscr': '990001',
        NOM: existing.nom,
        PRÉNOMS: existing.prenom,
        'DATE DE NAISSANCE': formatDateFR(existing.dateNaissance),
        SEXE: 'M',
        Téléphone: '341122334',
        CIN: existing.numeroCin,
        Faculte: 'DEGS',
        Domaine: 'Sciences de la Société',
        Mention: 'DROIT',
        Grade: 'Licence',
        Niveau: 'L2',
        Annee: '2025-2026',
      },
      {
        Ref: '259002',
        'Num Inscr': '990002',
        NOM: 'TESTNEW',
        PRÉNOMS: 'Student',
        'DATE DE NAISSANCE': '10/10/2004',
        SEXE: 'f',
        Téléphone: '321234567',
        CIN: '501999888777',
        Faculte: 'DEGS',
        Domaine: 'Sciences de la Société',
        Mention: 'GESTION',
        Grade: 'Licence',
        Niveau: 'L1',
        Annee: '2025-2026',
      },
    ]);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Import');
    const u8 = XLSX.write(wb, { type: 'array', bookType: 'xlsx' }) as ArrayBuffer;

    const rows = parseExcelWorkbook(u8, 'Import', db);
    assert.equal(rows.length, 2);
    assert.equal(rows[0].status, 'reinscription');
    assert.equal(rows[0].matchedEtudiantId, existing.id);
    assert.equal(rows[1].status, 'new');
    assert.equal(rows[1].sexe, 'F');
    assert.equal(rows[1].telephone, '032 12 345 67');

    const commitRes = commitExcelImport(db, rows, 'skip_existing_inscription');
    assert.equal(commitRes.importedCount, 2);
    assert.equal(commitRes.nextDb.etudiants.length, 728); // only 1 new student created
    assert.equal(commitRes.nextDb.inscriptions.length, 729); // 2 new inscriptions
  });

  it('importe les 23 colonnes complètes (y compris adresse, e-mail, N° pédagogique et alias Drade) sans collision avec la nationalité', () => {
    const db = getSeedDatabase();
    const ws = XLSX.utils.json_to_sheet([
      {
        'N° de référence': 'REF-2025-8801',
        'N° inscription pédagogique': 'PED-2025-0042',
        'N° inscription administrative': 'ADM-2025-0042',
        Nom: 'RAKOTOARISOA',
        Prenom: 'Miora Nirina',
        'Date de naissance': '15/06/2003',
        'Lieu de naissance': 'Toliara',
        Sexe: 'F',
        CIN: '501012345678',
        'Date de delivrance': '20/07/2021',
        'Lieu de delivrance': 'Toliara I',
        Téléphone: '034 11 223 34',
        'Adresse exacte': 'Lot 45 B, Sanfily, Toliara',
        'E-mail': 'miora.rakoto@univ-toliara.mg',
        'Nom de Pere': 'RAKOTO Jean',
        'Nom de mere': 'RASOA Marie',
        'Faculté/Institut': 'Faculté des Sciences',
        Domaine: 'Sciences et Technologies',
        Mention: 'INFORMATIQUE',
        Parcours: 'Génie Logiciel',
        Drade: 'Licence',
        Niveau: 'L2',
        'Année Universitaire': '2025-2026',
      },
    ]);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Complet23');
    const u8 = XLSX.write(wb, { type: 'array', bookType: 'xlsx' }) as ArrayBuffer;

    const inspection = inspectExcelHeaders(u8, 'Complet23');
    assert.equal(inspection.looksLikeHeader, true);
    assert.equal(inspection.detectedFields.length, 23);
    assert.equal(inspection.unrecognizedHeaders.length, 0);

    const parsed = parseExcelWorkbook(u8, 'Complet23', db);
    assert.equal(parsed.length, 1);
    const row = parsed[0];
    assert.equal(row.status, 'new');
    assert.equal(row.reference, 'REF-2025-8801');
    assert.equal(row.numInscriptionPedagogique, 'PED-2025-0042');
    assert.equal(row.numInscription, 'ADM-2025-0042');
    assert.equal(row.nom, 'RAKOTOARISOA');
    assert.equal(row.prenom, 'Miora Nirina');
    assert.equal(row.dateNaissance, '2003-06-15');
    assert.equal(row.lieuNaissance, 'Toliara');
    assert.equal(row.sexe, 'F');
    assert.equal(row.numeroCin, '501012345678');
    assert.equal(row.dateCin, '2021-07-20');
    assert.equal(row.lieuDelivrance, 'Toliara I');
    assert.equal(row.telephone, '034 11 223 34');
    assert.equal(row.adresse, 'Lot 45 B, Sanfily, Toliara');
    assert.equal(row.email, 'miora.rakoto@univ-toliara.mg');
    assert.equal(row.nomPere, 'RAKOTO Jean');
    assert.equal(row.nomMere, 'RASOA Marie');
    // Crucial: nationalite must default to MALAGASY and NEVER grab Téléphone at col index 11
    assert.equal(row.nationalite, 'MALAGASY');
    assert.equal(row.faculte, 'Faculté des Sciences');
    assert.equal(row.domaine, 'Sciences et Technologies');
    assert.equal(row.mention, 'INFORMATIQUE');
    assert.equal(row.parcours, 'Génie Logiciel');
    assert.equal(row.grade, 'Licence');
    assert.equal(row.niveau, 'L2');
    assert.equal(row.annee, '2025-2026');

    const { nextDb, importedCount } = commitExcelImport(
      db,
      parsed,
      'skip_existing_inscription'
    );
    assert.equal(importedCount, 1);

    const enriched = enrichInscriptions(nextDb).find(
      (r) => r.numInscriptionPedagogique === 'PED-2025-0042'
    );
    assert.ok(enriched, 'Inscription enrichie introuvable');
    assert.equal(enriched.reference, 'REF-2025-8801');
    assert.equal(enriched.numInscription, 'ADM-2025-0042');
    assert.equal(enriched.adresse, 'Lot 45 B, Sanfily, Toliara');
    assert.equal(enriched.email, 'miora.rakoto@univ-toliara.mg');
    assert.equal(enriched.nomPere, 'RAKOTO Jean');
    assert.equal(enriched.nomMere, 'RASOA Marie');
    assert.equal(enriched.grade, 'Licence');
    assert.equal(enriched.parcours, 'Génie Logiciel');

    // Certificate variables & document row values expose the new fields
    const vars = buildCertificateVariables(
      enriched,
      DEFAULT_DOCUMENT_TEMPLATES.certificat
    );
    assert.equal(vars.num_inscription_pedagogique, 'PED-2025-0042');
    assert.equal(vars.num_inscription_administrative, 'ADM-2025-0042');
    assert.equal(vars.adresse, 'Lot 45 B, Sanfily, Toliara');
    assert.equal(vars.email, 'miora.rakoto@univ-toliara.mg');
    assert.equal(
      getDocumentRowValue(enriched, 'numInscriptionPedagogique'),
      'PED-2025-0042'
    );
    assert.equal(getDocumentRowValue(enriched, 'adresse'), 'Lot 45 B, Sanfily, Toliara');
    assert.equal(getDocumentRowValue(enriched, 'email'), 'miora.rakoto@univ-toliara.mg');

    // Verification query matches numInscriptionPedagogique
    const verified = verifyCertificateQuery(nextDb, 'PED-2025-0042');
    assert.ok(verified.some((r) => r.idInscription === enriched.idInscription));

    // Re-importing with update_student fills blank student fields & updates numInscriptionPedagogique
    const seedStudent = nextDb.etudiants[0];
    const seedIns = nextDb.inscriptions.find(
      (i) => i.idEtudiant === seedStudent.id
    )!;
    const seedEnriched = enrichInscriptions(nextDb).find(
      (r) => r.idInscription === seedIns.id
    )!;
    const wsUpdate = XLSX.utils.json_to_sheet([
      {
        'N° de référence': seedEnriched.reference,
        'N° inscription pédagogique': 'PED-2025-0099',
        'N° inscription administrative': seedEnriched.numInscription,
        Nom: seedStudent.nom,
        Prenom: seedStudent.prenom,
        'Date de naissance': seedStudent.dateNaissance,
        Sexe: seedStudent.sexe,
        CIN: seedStudent.numeroCin,
        'Adresse exacte': 'Lot 99, Tsianengea, Toliara',
        'E-mail': 'etudiant.seed@univ-toliara.mg',
        'Nom de Pere': 'PERE SEED',
        'Nom de mere': 'MERE SEED',
        'Faculté/Institut': seedEnriched.faculte,
        Domaine: seedEnriched.domaine,
        Mention: seedEnriched.mention,
        Parcours:
          seedEnriched.parcours === '— Aucun —' ? '' : seedEnriched.parcours,
        Grade: seedEnriched.grade,
        Niveau: seedEnriched.niveau,
        'Année Universitaire': seedEnriched.annee,
      },
    ]);
    const wbUpdate = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wbUpdate, wsUpdate, 'Maj');
    const u8Update = XLSX.write(wbUpdate, {
      type: 'array',
      bookType: 'xlsx',
    }) as ArrayBuffer;

    const parsedUpdate = parseExcelWorkbook(u8Update, 'Maj', nextDb);
    assert.equal(parsedUpdate[0].status, 'duplicate_inscription');
    const updatedRes = commitExcelImport(nextDb, parsedUpdate, 'update_student');
    assert.equal(updatedRes.updatedCount, 1);

    const afterUpdate = enrichInscriptions(updatedRes.nextDb).find(
      (r) => r.idInscription === seedIns.id
    );
    assert.ok(afterUpdate);
    assert.equal(afterUpdate.adresse, 'Lot 99, Tsianengea, Toliara');
    assert.equal(afterUpdate.email, 'etudiant.seed@univ-toliara.mg');
    assert.equal(afterUpdate.numInscriptionPedagogique, 'PED-2025-0099');
  });

  it('vérifie un certificat par référence, numéro inscription ou payload QR complet', () => {
    const db = getSeedDatabase();
    const enriched = enrichInscriptions(db);
    const sample = enriched[0];
    const qrPayload = [
      '===== SCOLARITE LOG =====',
      `NOM        : ${sample.nom} ${sample.prenom}`.trim(),
      `Institution : ${sample.faculte}`,
      `Mention     : ${sample.mention}`,
      `Année       : ${sample.annee}`,
      `Référence   : ${sample.reference || sample.numInscription}`,
      '====================',
    ].join('\n');

    const byQr = verifyCertificateQuery(db, qrPayload);
    assert.ok(byQr.some((r) => r.idInscription === sample.idInscription));

    if (sample.reference) {
      const byRef = verifyCertificateQuery(db, sample.reference);
      assert.ok(byRef.some((r) => r.idInscription === sample.idInscription));
    }

    assert.equal(verifyCertificateQuery(db, 'REF_INEXISTANTE_999999').length, 0);
  });

  it('valide la structure lors de la restauration JSON', () => {
    const db = getSeedDatabase();
    const okDb = importDatabaseJson(JSON.stringify(db));
    assert.equal(okDb.etudiants.length, 727);
    assert.throws(() => importDatabaseJson('{"etudiants":[]}'), /manquante/);
  });

  it('supprime les anciens champs numeroCertificat, dateDelivrance et certificateToken à l’import JSON', () => {
    const legacy = structuredClone(getSeedDatabase()) as unknown as Record<string, unknown>;
    const inscriptions = legacy.inscriptions as Array<Record<string, unknown>>;
    inscriptions[0] = {
      ...inscriptions[0],
      numeroCertificat: 'CERT/2024-2025/000001',
      dateDelivrance: '2025-05-01',
      certificateToken: 'ABCDEF1234567890',
    };
    const cleaned = importDatabaseJson(JSON.stringify(legacy));
    const first = cleaned.inscriptions[0] as unknown as Record<string, unknown>;
    assert.equal('numeroCertificat' in first, false);
    assert.equal('dateDelivrance' in first, false);
    assert.equal('certificateToken' in first, false);
  });
});

describe("Photo d'identité de l'étudiant", () => {
  it('valide le type MIME, le repli par extension mobile et la limite de taille', () => {
    assert.equal(
      validateStudentPhotoFileMeta({ type: 'image/jpeg', name: 'id.jpg', size: 120_000 }),
      null
    );
    // Certains navigateurs mobiles laissent file.type vide pour les photos caméra
    assert.equal(
      validateStudentPhotoFileMeta({ type: '', name: 'IMG_20261129.JPG', size: 500_000 }),
      null
    );
    assert.ok(
      validateStudentPhotoFileMeta({ type: 'application/pdf', name: 'doc.pdf', size: 50_000 })
    );
    assert.ok(
      validateStudentPhotoFileMeta({
        type: 'image/png',
        name: 'huge.png',
        size: STUDENT_PHOTO_MAX_FILE_BYTES + 1,
      })
    );
  });

  it('calcule les dimensions cibles sans déformer ni agrandir une petite image', () => {
    assert.deepEqual(computePhotoTargetDimensions(1200, 1600), {
      width: Math.round((1200 / 1600) * STUDENT_PHOTO_MAX_SIDE_PX),
      height: STUDENT_PHOTO_MAX_SIDE_PX,
    });
    assert.deepEqual(computePhotoTargetDimensions(1600, 800), {
      width: STUDENT_PHOTO_MAX_SIDE_PX,
      height: Math.round((800 / 1600) * STUDENT_PHOTO_MAX_SIDE_PX),
    });
    assert.deepEqual(computePhotoTargetDimensions(200, 260), {
      width: 200,
      height: 260,
    });
  });

  it('ajoute, modifie et supprime la photo d’un étudiant et la conserve lors d’une fusion', () => {
    const db = getSeedDatabase();
    const first = db.etudiants[0];
    const second = db.etudiants[1];
    const samplePhoto = 'data:image/jpeg;base64,/9j/4AAQSkZJRg==';

    // Ajout
    const withPhoto = updateStudentPhoto(db, first.id, samplePhoto);
    assert.equal(
      withPhoto.etudiants.find((e) => e.id === first.id)?.photo,
      samplePhoto
    );
    const enriched = enrichInscriptions(withPhoto).find(
      (r) => r.idEtudiant === first.id
    );
    assert.equal(enriched?.photo, samplePhoto);

    // Fusion : si la fiche conservée n'a pas de photo, elle récupère celle du doublon
    const merged = mergeDuplicateStudents(withPhoto, second.id, first.id);
    assert.equal(
      merged.etudiants.find((e) => e.id === second.id)?.photo,
      samplePhoto
    );

    // Suppression
    const cleared = updateStudentPhoto(merged, second.id, '');
    assert.equal(
      cleared.etudiants.find((e) => e.id === second.id)?.photo,
      undefined
    );
  });
});

describe('Masque téléphone 037 43 001 41, nationalité MALAGASY majuscules et omission des champs vides', () => {
  it('applique progressivement le masque 037 43 001 41 pendant la saisie sans bloquer l’effacement', () => {
    assert.equal(formatPhoneMask(''), '');
    assert.equal(formatPhoneMask('0'), '0');
    assert.equal(formatPhoneMask('03'), '03');
    assert.equal(formatPhoneMask('037'), '037');
    assert.equal(formatPhoneMask('0374'), '037 4');
    assert.equal(formatPhoneMask('03743'), '037 43');
    assert.equal(formatPhoneMask('037430'), '037 43 0');
    assert.equal(formatPhoneMask('03743001'), '037 43 001');
    assert.equal(formatPhoneMask('037430014'), '037 43 001 4');
    assert.equal(formatPhoneMask('0374300141'), '037 43 001 41');
    // Ignore les caractères non numériques et plafonne à 10 chiffres
    assert.equal(formatPhoneMask('037-43.001/41999'), '037 43 001 41');
    // Effacement fluide : retirer le dernier chiffre après un espace ne laisse aucun espace final
    assert.equal(formatPhoneMask('037 '), '037');
    assert.equal(formatPhoneMask('037 43 '), '037 43');
    assert.equal(formatPhoneMask('037 43 001 '), '037 43 001');
    // Accepte le collage au format international malgache
    assert.equal(formatPhoneMask('+261 37 43 001 41'), '037 43 001 41');
    assert.equal(normalizePhone('+261374300141'), '037 43 001 41');
    assert.equal(normalizePhone('00261 38 54 175 70'), '038 54 175 70');
    assert.equal(normalizePhone('+261 034 12 345 67'), '034 12 345 67');
    assert.equal(normalizePhone('10341234567'), '034 12 345 67');
    assert.equal(normalizePhone(261341234567), '034 12 345 67');
    assert.equal(normalizePhone('374300141'), '037 43 001 41');
    assert.equal(normalizePhone('0374300141'), '037 43 001 41');
  });

  it('met la nationalité à MALAGASY par défaut et toujours en majuscules', () => {
    assert.equal(DEFAULT_NATIONALITE, 'MALAGASY');
    assert.equal(normalizeNationalite(''), 'MALAGASY');
    assert.equal(normalizeNationalite('   '), 'MALAGASY');
    assert.equal(normalizeNationalite(undefined), 'MALAGASY');
    assert.equal(normalizeNationalite('malagasy'), 'MALAGASY');
    assert.equal(normalizeNationalite('  Française '), 'FRANÇAISE');
    assert.equal(formatNationaliteInput('comorienne'), 'COMORIENNE');

    // enrichInscriptions normalise aussi les fiches existantes en minuscules ou vides
    const db = getSeedDatabase();
    const mutated = {
      ...db,
      etudiants: db.etudiants.map((e, i) =>
        i === 0
          ? { ...e, nationalite: 'malagasy' }
          : i === 1
            ? { ...e, nationalite: '' }
            : i === 2
              ? { ...e, nationalite: 'française' }
              : e
      ),
    };
    const enriched = enrichInscriptions(mutated);
    assert.equal(
      enriched.find((r) => r.idEtudiant === db.etudiants[0].id)?.nationalite,
      'MALAGASY'
    );
    assert.equal(
      enriched.find((r) => r.idEtudiant === db.etudiants[1].id)?.nationalite,
      'MALAGASY'
    );
    assert.equal(
      enriched.find((r) => r.idEtudiant === db.etudiants[2].id)?.nationalite,
      'FRANÇAISE'
    );

    // Import Excel : normalise la nationalité vide ou en minuscules
    const ws = XLSX.utils.aoa_to_sheet([
      ['N° Inscription', 'Nom', 'Prénom', 'Date Naissance', 'Sexe', 'Nationalité', 'Faculté', 'Domaine', 'Mention', 'Niveau', 'Année'],
      ['NAT-001', 'RABE', 'Solo', '2003-05-12', 'M', '', 'Faculté des Sciences', 'Sciences', 'Informatique', 'L1', '2025-2026'],
      ['NAT-002', 'DUPONT', 'Claire', '2003-06-14', 'F', 'française', 'Faculté des Sciences', 'Sciences', 'Informatique', 'L1', '2025-2026'],
    ]);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Etudiants');
    const buf = XLSX.write(wb, { type: 'array', bookType: 'xlsx' }) as ArrayBuffer;
    const rows = parseExcelWorkbook(buf, 'Etudiants', db);
    assert.equal(rows[0]?.nationalite, 'MALAGASY');
    assert.equal(rows[1]?.nationalite, 'FRANÇAISE');
  });

  it('omet les champs académiques vides ou « — Aucun — » sur la carte et le certificat', () => {
    const db = getSeedDatabase();
    const base = getSampleInscription(db);
    const sparse = {
      ...base,
      faculte: 'Non renseignée',
      domaine: '',
      mention: 'Informatique',
      niveau: 'L1',
      parcours: '— Aucun —',
      grade: '',
    };

    assert.equal(isEmptyDocumentValue(''), true);
    assert.equal(isEmptyDocumentValue('—'), true);
    assert.equal(isEmptyDocumentValue('— Aucun —'), true);
    assert.equal(isEmptyDocumentValue('Non renseignée'), true);
    assert.equal(isEmptyDocumentValue('Non renseigné'), true);
    assert.equal(isEmptyDocumentValue('Informatique'), false);

    // getDocumentRowValue ne renvoie jamais « — Aucun — » ni « Non renseignée »
    assert.equal(getDocumentRowValue(sparse, 'parcours'), '');
    assert.equal(getDocumentRowValue(sparse, 'faculte'), '');
    assert.equal(getDocumentRowValue(sparse, 'institution'), '');
    assert.equal(getDocumentRowValue(sparse, 'domaine'), '');
    assert.equal(getDocumentRowValue(sparse, 'grade'), '');
    assert.equal(getDocumentRowValue(sparse, 'mention'), 'Informatique');
    assert.equal(getDocumentRowValue(sparse, 'niveau'), 'L1');

    // Verso carte & tableau académique du certificat : seules les lignes non vides apparaissent
    const visibleRows = getVisibleDocumentRows(
      sparse,
      DEFAULT_DOCUMENT_TEMPLATES.carte.rows
    );
    const visibleRowIds = visibleRows.map((r) => r.id);
    assert.equal(visibleRowIds.includes('parcours'), false);
    assert.equal(visibleRowIds.includes('institution'), false);
    assert.equal(visibleRowIds.includes('domaine'), false);
    assert.equal(visibleRowIds.includes('grade'), false);
    assert.equal(visibleRowIds.includes('mention'), true);
    assert.equal(visibleRowIds.includes('niveau'), true);

    // Recto carte : omet Parcours, Faculté et Domaine vides
    const visibleFront = getVisibleCardFrontFields(sparse, [
      'numInscription',
      'faculte',
      'domaine',
      'mention',
      'niveau',
      'parcours',
    ]);
    assert.deepEqual(
      visibleFront.map((f) => f.id),
      ['numInscription', 'mention', 'niveau']
    );

    // Champs du certificat en mode tableau : valeur vide pour Parcours / Faculté / Domaine
    const parcoursField = STANDARD_FIELD_DEFINITIONS.find((f) => f.id === 'parcours')!;
    const faculteField = STANDARD_FIELD_DEFINITIONS.find((f) => f.id === 'faculte')!;
    const domaineField = STANDARD_FIELD_DEFINITIONS.find((f) => f.id === 'domaine')!;
    assert.equal(getCertificateFieldValue(sparse, parcoursField), '');
    assert.equal(getCertificateFieldValue(sparse, faculteField), '');
    assert.equal(getCertificateFieldValue(sparse, domaineField), '');

    // Corps du certificat en mode phrase : supprime les lignes/clauses académiques vides
    const vars = buildCertificateVariables(sparse, DEFAULT_DOCUMENT_TEMPLATES.certificat);
    const multiLineTemplate = [
      'Faculté / Établissement : {{faculte}}',
      'Domaine : {{domaine}}',
      'Mention : {{mention}}',
      'Niveau : {{niveau}}',
      'Parcours : {{parcours}}',
    ].join('\n');
    assert.equal(
      renderCertificateBody(multiLineTemplate, vars),
      'Mention : Informatique\nNiveau : L1'
    );

    const inlineTemplate =
      'Inscrit en {{classe}}, mention {{mention}}, parcours {{parcours}} (domaine : {{domaine}}) au titre de {{annee_scolaire}}.';
    assert.equal(
      renderCertificateBody(inlineTemplate, vars),
      `Inscrit en L1, mention Informatique au titre de ${sparse.annee}.`
    );

    // QR codes : pas de ligne Institution lorsque la faculté est vide
    const docQr = buildDocumentQrPayload(sparse, DEFAULT_DOCUMENT_TEMPLATES.carte);
    assert.equal(docQr.includes('Institution'), false);
    assert.equal(docQr.includes('Non renseignée'), false);
    assert.equal(docQr.includes('Mention     : Informatique'), true);
  });
});

describe('Masque CIN 509 132 011 877, homonyme épuré et alternative double filière', () => {
  it('applique progressivement le masque CIN 509 132 011 877 (groupes 3-3-3-3) sans bloquer l’effacement', () => {
    assert.equal(formatCinMask(''), '');
    assert.equal(formatCinMask('5'), '5');
    assert.equal(formatCinMask('509'), '509');
    assert.equal(formatCinMask('5091'), '509 1');
    assert.equal(formatCinMask('509132'), '509 132');
    assert.equal(formatCinMask('5091320'), '509 132 0');
    assert.equal(formatCinMask('509132011'), '509 132 011');
    assert.equal(formatCinMask('5091320118'), '509 132 011 8');
    assert.equal(formatCinMask('509132011877'), '509 132 011 877');
    // Ignore les caractères non numériques et plafonne à 12 chiffres
    assert.equal(formatCinMask('509-132.011/877999'), '509 132 011 877');
    // Effacement fluide sans espace final
    assert.equal(formatCinMask('509 '), '509');
    assert.equal(formatCinMask('509 132 '), '509 132');
    assert.equal(formatCinMask('509 132 011 '), '509 132 011');
    // Affichage unifié & compatibilité normalizeCin
    assert.equal(formatCinDisplay('509132011877'), '509 132 011 877');
    assert.equal(formatCinDisplay('509 132 011 877'), '509 132 011 877');
    assert.equal(normalizeCin('509 132 011 877'), '509132011877');
    // Documents (carte / certificat) formatent aussi un CIN stocké sans espaces
    const db = getSeedDatabase();
    const rec = { ...getSampleInscription(db), numeroCin: '509132011877' };
    assert.equal(getDocumentRowValue(rec, 'numeroCin'), '509 132 011 877');
    const cinField = STANDARD_FIELD_DEFINITIONS.find((f) => f.id === 'numeroCin')!;
    assert.equal(getCertificateFieldValue(rec, cinField), '509 132 011 877');
  });

  it('ne conserve que le nom et le prénom lors de « Créer homonyme »', () => {
    const db = getSeedDatabase();
    const reset = createHomonymFormDefaults('RAKOTO', 'Jean Michel', db);
    assert.equal(reset.nom, 'RAKOTO');
    assert.equal(reset.prenom, 'Jean Michel');
    assert.equal(reset.dateNaissance, '');
    assert.equal(reset.lieuNaissance, '');
    assert.equal(reset.sexe, 'M');
    assert.equal(reset.telephone, '');
    assert.equal(reset.adresse, '');
    assert.equal(reset.email, '');
    assert.equal(reset.numeroCin, '');
    assert.equal(reset.dateCin, '');
    assert.equal(reset.lieuDelivrance, '');
    assert.equal(reset.nationalite, 'MALAGASY');
    assert.equal(reset.nomPere, '');
    assert.equal(reset.nomMere, '');
    assert.equal(reset.photo, '');
    assert.deepEqual(reset.customValues, {});
    assert.equal(reset.reference, '');
    assert.equal(reset.numInscription, '');
    assert.equal(reset.numInscriptionPedagogique, '');
    assert.equal(reset.idParcours, '');
  });

  it('autorise une double filière sur la même fiche étudiant sans doublon et détecte une filière strictement identique', () => {
    const db = getSeedDatabase();
    const firstIns = db.inscriptions[0];
    const otherMention = db.mentions.find((m) => m.id !== firstIns.idMention);
    assert.ok(otherMention, 'une autre mention existe dans la base de test');
    if (!otherMention) return;

    // 1. Avant double filière : 1 inscription pour l'étudiant dans l'année cible
    const indexBefore = buildStudentAssistedIndex(db, firstIns.idAnnee);
    const beforeProfile = indexBefore.get(firstIns.idEtudiant);
    assert.ok(beforeProfile);
    assert.equal(beforeProfile?.targetYearInscriptions.length, 1);

    // 2. Même année + même mention + même niveau + même parcours => doublon exact bloqué
    const exactDup = findDuplicateFiliereInscription(
      beforeProfile!.targetYearInscriptions,
      {
        idEtudiant: firstIns.idEtudiant,
        idAnnee: firstIns.idAnnee,
        idMention: firstIns.idMention,
        idNiveau: firstIns.idNiveau,
        idParcours: firstIns.idParcours,
      }
    );
    assert.ok(exactDup, 'une filière strictement identique doit être détectée');

    // 3. Même étudiant + même année + autre mention => autorisé (double filière)
    const doubleFiliereAllowed = findDuplicateFiliereInscription(
      beforeProfile!.targetYearInscriptions,
      {
        idEtudiant: firstIns.idEtudiant,
        idAnnee: firstIns.idAnnee,
        idMention: otherMention.id,
        idNiveau: firstIns.idNiveau,
        idParcours: null,
      }
    );
    assert.equal(doubleFiliereAllowed, null);

    // 4. Ajout de la 2e filière sur la MÊME fiche étudiant (aucun doublon dans db.etudiants)
    const withDouble = {
      ...db,
      inscriptions: [
        ...db.inscriptions,
        {
          ...firstIns,
          id: Math.max(...db.inscriptions.map((i) => i.id)) + 1,
          idMention: otherMention.id,
          idParcours: null,
          reference: 'DF-REF-001',
          numInscription: 'DF-NUM-001',
        },
      ],
    };
    assert.equal(withDouble.etudiants.length, db.etudiants.length);
    const indexAfter = buildStudentAssistedIndex(withDouble, firstIns.idAnnee);
    const afterProfile = indexAfter.get(firstIns.idEtudiant);
    assert.equal(afterProfile?.targetYearInscriptions.length, 2);
    assert.equal(
      auditDatabase(withDouble).duplicateStudents.length,
      auditDatabase(db).duplicateStudents.length
    );
  });
});

describe('Cohérence des dépendances et du lockfile', () => {
  const root = process.cwd();
  const pkg = JSON.parse(
    fs.readFileSync(path.join(root, 'package.json'), 'utf8')
  ) as {
    dependencies?: Record<string, string>;
    devDependencies?: Record<string, string>;
  };

  it('ne versionne aucun bun.lock (builder Cloudflare)', () => {
    // Cloudflare Workers Builds installe avec `bun install --frozen-lockfile`.
    // Un bun.lock versionné, même synchronisé, casse le déploiement dès que le
    // builder en restaure une version obsolète (cache de dépendances ou
    // branche de fonctionnalité) : « lockfile had changes, but lockfile is
    // frozen ». Sans bun.lock, bun résout les dépendances normalement.
    assert.equal(
      fs.existsSync(path.join(root, 'bun.lock')),
      false,
      'bun.lock ne doit pas être présent dans le dépôt'
    );
    assert.equal(
      fs.existsSync(path.join(root, 'bun.lockb')),
      false,
      'bun.lockb ne doit pas être présent dans le dépôt'
    );
    const gitignore = fs.readFileSync(path.join(root, '.gitignore'), 'utf8');
    assert.match(
      gitignore,
      /^bun\.lockb?$/m,
      'bun.lock doit être ignoré par git pour ne pas être recommité'
    );
  });

  it('conserve package-lock.json synchronisé avec package.json', () => {
    const lock = JSON.parse(
      fs.readFileSync(path.join(root, 'package-lock.json'), 'utf8')
    ) as {
      packages?: Record<
        string,
        {
          dependencies?: Record<string, string>;
          devDependencies?: Record<string, string>;
        }
      >;
    };
    const workspace = lock.packages?.[''];
    assert.ok(workspace, 'package-lock.json doit décrire le workspace racine');
    assert.deepEqual(
      workspace?.dependencies ?? {},
      pkg.dependencies ?? {},
      'dependencies de package.json et package-lock.json doivent être identiques'
    );
    assert.deepEqual(
      workspace?.devDependencies ?? {},
      pkg.devDependencies ?? {},
      'devDependencies de package.json et package-lock.json doivent être identiques'
    );
  });
});

describe('Carte étudiant (QR Page 2 uniquement) et résolution d’assets WAMP', () => {
  it('place par défaut le QR code de la carte sur le verso (Page 2) uniquement', () => {
    assert.equal(DEFAULT_DOCUMENT_TEMPLATES.carte.card.qrPlacement, 'back');
    const merged = mergeDocumentTemplate('carte', {});
    assert.equal(merged.card.qrPlacement, 'back');
  });

  it('résout les URLs d’assets en relatif pour le build deploy/wamp/ et conserve data:/https:', () => {
    assert.equal(resolveAssetUrl('/assets/logo-uu.jpg', './'), './assets/logo-uu.jpg');
    assert.equal(resolveAssetUrl('./assets/phoenix-logo.png', './'), './assets/phoenix-logo.png');
    assert.equal(resolveAssetUrl('/assets/logo-uu.jpg', '/'), '/assets/logo-uu.jpg');
    assert.equal(
      resolveAssetUrl('data:image/jpeg;base64,ABC', './'),
      'data:image/jpeg;base64,ABC'
    );
    assert.equal(
      resolveAssetUrl('https://example.com/logo.png', './'),
      'https://example.com/logo.png'
    );
  });
});

describe('Paquet de déploiement WAMP', () => {
  const root = process.cwd();
  const deploy = path.join(root, 'deploy', 'wamp');

  it('fournit le paquet unifié deploy/wamp (front compilé, schéma, API et guide) sans doublon wamp/', () => {
    assert.equal(
      fs.existsSync(path.join(root, 'wamp')),
      false,
      'l’ancien dossier racine wamp/ ne doit plus exister après fusion dans deploy/wamp/'
    );

    const pkg = JSON.parse(
      fs.readFileSync(path.join(root, 'package.json'), 'utf8')
    ) as { scripts?: Record<string, string> };
    assert.match(
      pkg.scripts?.['build:wamp'] ?? '',
      /--outDir=deploy\/wamp\b.*--emptyOutDir=false/,
      'npm run build:wamp doit cibler deploy/wamp sans effacer api/ ni schema.sql'
    );

    for (const file of [
      'index.html',
      '.htaccess',
      path.join('assets', 'logo-uu.jpg'),
      'schema.sql',
      'apache-vhost.conf',
      'GUIDE-DEPLOIEMENT.md',
      path.join('api', 'index.php'),
      path.join('api', 'config.example.php'),
      path.join('api', '.htaccess'),
      path.join('scripts', 'backup.bat'),
      path.join('scripts', 'verifier-restauration.sql'),
    ]) {
      assert.equal(
        fs.existsSync(path.join(deploy, file)),
        true,
        `fichier de déploiement manquant : ${file}`
      );
    }

    // Les bundles référencés par deploy/wamp/index.html existent bien dans deploy/wamp/assets/
    const html = fs.readFileSync(path.join(deploy, 'index.html'), 'utf8');
    const assetRefs = [...html.matchAll(/\.\/(assets\/[^"']+)/g)].map((m) => m[1]);
    assert.ok(assetRefs.length >= 2, 'deploy/wamp/index.html doit référencer le JS et le CSS');
    for (const rel of assetRefs) {
      assert.equal(
        fs.existsSync(path.join(deploy, rel)),
        true,
        `asset compilé manquant dans deploy/wamp/ : ${rel}`
      );
    }

    // .htaccess protège les fichiers serveur et exclut /api/ du repli SPA
    const htaccess = fs.readFileSync(path.join(deploy, '.htaccess'), 'utf8');
    assert.match(htaccess, /api\(\/\|\$\)/i);
    assert.match(htaccess, /sql\|bat\|conf\|md/i);
    assert.match(htaccess, /Require all denied/i);
  });

  it('stocke les photos en MEDIUMBLOB, jamais en TEXT ni base64', () => {
    // On analyse uniquement les instructions SQL, pas les commentaires
    // d'explication (qui mentionnent légitimement « base64 » et « TEXT »).
    const schema = fs
      .readFileSync(path.join(deploy, 'schema.sql'), 'utf8')
      .split('\n')
      .filter((line) => !line.trim().startsWith('--'))
      .join('\n');

    assert.match(schema, /data\s+MEDIUMBLOB\s+NOT NULL/);
    // Une photo en TEXT casserait silencieusement à 65 535 octets.
    assert.doesNotMatch(
      schema,
      /data\s+(TINY|MEDIUM|LONG)?TEXT/i,
      'la colonne photo ne doit pas être un type TEXT'
    );
    // Le base64 est un format d'échange, pas de stockage : on retire les
    // COMMENT (qui documentent justement cette règle) avant de vérifier.
    const withoutComments = schema.replace(/COMMENT\s+'(?:[^']|'')*'/gi, '');
    assert.doesNotMatch(
      withoutComments,
      /base64/i,
      'aucune donnée base64 ne doit être stockée en base'
    );
  });

  it('ne versionne jamais la configuration contenant les identifiants', () => {
    const gitignore = fs.readFileSync(path.join(root, '.gitignore'), 'utf8');
    assert.match(gitignore, /^deploy\/wamp\/api\/config\.php$/m);
    assert.equal(
      fs.existsSync(path.join(deploy, 'api', 'config.php')),
      false,
      'config.php (identifiants) ne doit pas être dans le dépôt'
    );
  });

  it('autorise les doubles filières au même niveau dans le schéma MySQL', () => {
    const schema = fs.readFileSync(path.join(deploy, 'schema.sql'), 'utf8');
    assert.match(
      schema,
      /UNIQUE KEY uq_inscription_filiere\s*\(\s*id_etudiant,\s*id_annee,\s*id_mention,\s*id_niveau,\s*id_parcours\s*\)/
    );
  });

  it('ne contient plus les colonnes numero_certificat, date_delivrance ni certificate_token dans le schéma ni l’API PHP', () => {
    const ddl = fs
      .readFileSync(path.join(deploy, 'schema.sql'), 'utf8')
      .split('\n')
      .filter((line) => !line.trim().startsWith('--'))
      .join('\n')
      .replace(/INSERT IGNORE INTO schema_version[\s\S]*?;/gi, '');
    assert.doesNotMatch(ddl, /\bnumero_certificat\b/i);
    assert.doesNotMatch(ddl, /\bdate_delivrance\b/i);
    assert.doesNotMatch(ddl, /\bcertificate_token\b/i);

    const api = fs.readFileSync(path.join(deploy, 'api', 'index.php'), 'utf8');
    assert.doesNotMatch(api, /\bnumero_certificat\b|\bnumeroCertificat\b/i);
    assert.doesNotMatch(api, /\bdate_delivrance\b|\bdateDelivrance\b/i);
    assert.doesNotMatch(api, /\bcertificate_token\b|\bcertificateToken\b/i);
  });

  it('force le serveur MySQL (refuse MariaDB) et garde la base initiale des étudiants vide dans deploy/wamp/', () => {
    const configExample = fs.readFileSync(
      path.join(deploy, 'api', 'config.example.php'),
      'utf8'
    );
    assert.match(configExample, /'driver'\s*=>\s*'mysql'/);
    assert.match(configExample, /'require_mysql'\s*=>\s*true/);
    assert.match(configExample, /'auto_init_schema'\s*=>\s*true/);

    const api = fs.readFileSync(path.join(deploy, 'api', 'index.php'), 'utf8');
    assert.match(api, /MARIADB_REJECTED/);
    assert.match(api, /\/api\/health/);
    assert.match(api, /\/api\/bootstrap/);
    assert.match(api, /\/api\/database/);
    assert.match(api, /\/api\/settings\//);
    assert.match(api, /\$_GET\['route'\]/);

    // Le schéma WAMP ne doit insérer aucun étudiant ni aucune inscription (base étudiants vide)
    const schemaNoComments = fs
      .readFileSync(path.join(deploy, 'schema.sql'), 'utf8')
      .split('\n')
      .filter((line) => !line.trim().startsWith('--'))
      .join('\n');
    assert.doesNotMatch(schemaNoComments, /INSERT\s+(?:IGNORE\s+)?INTO\s+`?etudiant`?/i);
    assert.doesNotMatch(schemaNoComments, /INSERT\s+(?:IGNORE\s+)?INTO\s+`?inscription`?/i);
    assert.doesNotMatch(schemaNoComments, /INSERT\s+(?:IGNORE\s+)?INTO\s+`?student_photo`?/i);

    // Le bundle compilé deploy/wamp/ embarque le mode serveur forcé sans exposer WAMP/MySQL dans l'interface
    const html = fs.readFileSync(path.join(deploy, 'index.html'), 'utf8');
    const jsMatch = html.match(/\.\/(assets\/index-[^"']+\.js)/);
    assert.ok(jsMatch, 'deploy/wamp/index.html doit référencer le bundle JS');
    const bundle = fs.readFileSync(path.join(deploy, jsMatch[1]), 'utf8');
    assert.match(bundle, /\/api\/bootstrap/);
    assert.match(bundle, /\/api\/database/);
    assert.doesNotMatch(bundle, /WampServer|phpMyAdmin|Serveur MySQL|Connexion au serveur MySQL|MySQL connecté|Synchro MySQL/i);
  });

  it('en mode WAMP MySQL forcé, loadDatabase() démarre vide (0 étudiant) et le client exige MySQL avec repli sans mod_rewrite', async () => {
    const origFetch = globalThis.fetch;
    try {
      setWampMySqlModeOverride(true);
      assert.equal(isWampMySqlMode(), true);

      // Jamais les 727 étudiants de démonstration en mode WAMP
      const initial = loadDatabase();
      assert.equal(initial.etudiants.length, 0);
      assert.equal(initial.inscriptions.length, 0);
      assert.equal(initial.annees.length, 0);

      // Cas 1 : Apache sans mod_rewrite (404 HTML sur ./api/bootstrap) -> repli ./api/index.php?route=... avec base MySQL vide
      const calledUrls: string[] = [];
      globalThis.fetch = (async (input: RequestInfo | URL) => {
        const url = String(input);
        calledUrls.push(url);
        if (!url.includes('index.php')) {
          return new Response('<html>404 Not Found</html>', { status: 404 });
        }
        return new Response(
          JSON.stringify({
            annees: [],
            facultes: [],
            domaines: [],
            mentions: [],
            niveaux: [],
            parcours: [],
            etudiants: [],
            inscriptions: [],
            settings: {},
            _meta: {
              engine: 'MySQL',
              version: '8.4.0',
              host: '127.0.0.1',
              port: '3306',
              database: 'portail_scolarite',
            },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }) as typeof fetch;

      const boot = await fetchWampBootstrap();
      assert.equal(calledUrls.length, 2);
      assert.match(calledUrls[1], /api\/index\.php\?route=%2Fapi%2Fbootstrap/);
      assert.equal(boot.server.engine, 'MySQL');
      assert.equal(boot.server.version, '8.4.0');
      assert.equal(boot.database.etudiants.length, 0);
      assert.equal(boot.database.inscriptions.length, 0);

      // Cas 2 : un serveur MariaDB est refusé côté client aussi
      globalThis.fetch = (async () =>
        new Response(
          JSON.stringify({
            annees: [],
            facultes: [],
            domaines: [],
            mentions: [],
            niveaux: [],
            parcours: [],
            etudiants: [],
            inscriptions: [],
            _meta: {
              engine: 'MySQL',
              version: '11.3.2-MariaDB',
              host: '127.0.0.1',
              port: '3306',
              database: 'portail_scolarite',
            },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        )) as typeof fetch;

      await assert.rejects(() => fetchWampBootstrap(), (err: unknown) => {
        assert.ok(err instanceof Error);
        assert.match(err.message, /incompatible/i);
        assert.doesNotMatch(err.message, /wamp|mysql|mariadb|phpmyadmin|apache|php/i);
        return true;
      });

      // Cas 3 : synchronisation vers /api/database
      let syncedPayload: string | null = null;
      globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
        syncedPayload = typeof init?.body === 'string' ? init.body : null;
        return new Response(
          JSON.stringify({
            ok: true,
            _meta: {
              engine: 'MySQL',
              version: '8.4.0',
              host: '127.0.0.1',
              port: '3306',
              database: 'portail_scolarite',
            },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }) as typeof fetch;

      const syncRes = await syncWampDatabase(initial);
      assert.equal(syncRes.ok, true);
      assert.ok(syncedPayload);
      const parsedBody = JSON.parse(syncedPayload) as { database: { etudiants: unknown[] } };
      assert.equal(parsedBody.database.etudiants.length, 0);
    } finally {
      globalThis.fetch = origFetch;
      setWampMySqlModeOverride(null);
    }
  });
});

describe('Gestion complète des étudiants en double filière (Import Excel, Audit & Stats)', () => {
  it('importe une double filière Excel (étudiant existant et double filière dans le même fichier) sans doublonner db.etudiants', () => {
    const db = getSeedDatabase();
    const existingEnriched = enrichInscriptions(db)[0];
    const existingStudent = db.etudiants.find(
      (e) => e.id === existingEnriched.idEtudiant
    )!;
    const otherMention = db.mentions.find(
      (m) => m.id !== existingEnriched.idMention
    )!;
    const otherDomaine = db.domaines.find((d) => d.id === otherMention.idDomaine)!;
    const otherFaculte = db.facultes.find((f) => f.id === otherDomaine.idFaculte)!;

    const ws = XLSX.utils.json_to_sheet([
      // 1. Étudiant déjà inscrit cette année dans une AUTRE mention (même niveau) -> double_filiere
      {
        'N° de référence': 'REF-DF-01',
        'N° inscription administrative': existingEnriched.numInscription,
        Nom: existingStudent.nom,
        Prenom: existingStudent.prenom,
        'Date de naissance': existingStudent.dateNaissance,
        Sexe: existingStudent.sexe,
        CIN: existingStudent.numeroCin,
        'Faculté/Institut': otherFaculte.faculte,
        Domaine: otherDomaine.domaine,
        Mention: otherMention.mention,
        Grade: existingEnriched.grade,
        Niveau: existingEnriched.niveau,
        'Année Universitaire': existingEnriched.annee,
      },
      // 2. Même étudiant, MÊME filière exacte -> duplicate_inscription (ignoré en skip_existing_inscription)
      {
        'N° de référence': 'REF-DF-DUP',
        'N° inscription administrative': existingEnriched.numInscription,
        Nom: existingStudent.nom,
        Prenom: existingStudent.prenom,
        'Date de naissance': existingStudent.dateNaissance,
        Sexe: existingStudent.sexe,
        CIN: existingStudent.numeroCin,
        'Faculté/Institut': existingEnriched.faculte,
        Domaine: existingEnriched.domaine,
        Mention: existingEnriched.mention,
        Parcours:
          existingEnriched.parcours === '— Aucun —' ? '' : existingEnriched.parcours,
        Grade: existingEnriched.grade,
        Niveau: existingEnriched.niveau,
        'Année Universitaire': existingEnriched.annee,
      },
      // 3 & 4. Nouvel étudiant apparaissant sur 2 lignes du même fichier Excel (2 mentions la même année)
      {
        'N° de référence': 'REF-NEW-DF-1',
        'N° inscription administrative': 'ADM-DF-9001',
        Nom: 'RANDRIAMALALA',
        Prenom: 'Sitraka Double',
        'Date de naissance': '12/03/2004',
        Sexe: 'M',
        CIN: '501 777 888 999',
        'Faculté/Institut': 'DEGS',
        Domaine: 'Sciences de la Société',
        Mention: 'DROIT',
        Grade: 'Licence',
        Niveau: 'L1',
        'Année Universitaire': existingEnriched.annee,
      },
      {
        'N° de référence': 'REF-NEW-DF-2',
        'N° inscription administrative': 'ADM-DF-9001',
        Nom: 'RANDRIAMALALA',
        Prenom: 'Sitraka Double',
        'Date de naissance': '12/03/2004',
        Sexe: 'M',
        CIN: '501 777 888 999',
        'Faculté/Institut': 'DEGS',
        Domaine: 'Sciences de la Société',
        Mention: 'GESTION',
        Grade: 'Licence',
        Niveau: 'L1',
        'Année Universitaire': existingEnriched.annee,
      },
    ]);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'DoubleFiliere');
    const buf = XLSX.write(wb, { type: 'array', bookType: 'xlsx' }) as ArrayBuffer;

    const parsed = parseExcelWorkbook(buf, 'DoubleFiliere', db);
    assert.equal(parsed.length, 4);
    assert.equal(parsed[0].status, 'double_filiere');
    assert.equal(parsed[0].matchedEtudiantId, existingStudent.id);
    assert.equal(parsed[1].status, 'duplicate_inscription');
    assert.equal(parsed[2].status, 'new');
    assert.equal(parsed[3].status, 'double_filiere');

    const res = commitExcelImport(db, parsed, 'skip_existing_inscription');
    assert.equal(res.importedCount, 3); // 1 double filière existant + 2 inscriptions du nouvel étudiant
    assert.equal(res.doubleFiliereCount, 2);
    assert.equal(res.skippedCount, 1); // la filière strictement identique
    // Un seul nouvel étudiant créé (RANDRIAMALALA), aucun doublon pour les doubles filières
    assert.equal(res.nextDb.etudiants.length, db.etudiants.length + 1);
    assert.equal(res.nextDb.inscriptions.length, db.inscriptions.length + 3);

    // Vérification du compteur, des statistiques et de l'audit
    const countMap = buildDoubleFiliereCountMap(res.nextDb.inscriptions);
    const newStudent = res.nextDb.etudiants.find(
      (e) => e.nom === 'RANDRIAMALALA' && e.prenom === 'Sitraka Double'
    )!;
    assert.ok(newStudent);
    const newStudentIns = res.nextDb.inscriptions.filter(
      (i) => i.idEtudiant === newStudent.id
    );
    assert.equal(newStudentIns.length, 2);
    assert.equal(isDoubleFiliereInscription(countMap, newStudentIns[0]), true);

    const stats = computeDashboardStats(res.nextDb, existingEnriched.annee);
    assert.ok(stats.doubleFiliereStudents >= 2);

    const auditBefore = auditDatabase(db, new Date('2026-11-27T00:00:00Z'));
    const auditAfter = auditDatabase(res.nextDb, new Date('2026-11-27T00:00:00Z'));
    // La double filière apparaît dans l'audit informatif sans créer de doublon étudiant
    // ni de faux doublon de matricule administratif (même étudiant avec ADM-DF-9001 sur ses 2 filières)
    assert.ok(
      auditAfter.doubleFiliereEntries.some(
        (entry) => entry.etudiant.id === newStudent.id && entry.inscriptions.length === 2
      )
    );
    assert.equal(
      auditAfter.duplicateStudents.length,
      auditBefore.duplicateStudents.length
    );
    assert.equal(
      auditAfter.duplicateNumInscriptions.some((d) => d.value === 'adm-df-9001'),
      false
    );
    assert.equal(auditAfter.totalAnomalies, auditBefore.totalAnomalies);
  });

  it('signale toujours un doublon de N° d’inscription lorsqu’il concerne deux étudiants distincts', () => {
    const db = getSeedDatabase();
    const first = db.inscriptions[0];
    const second = db.inscriptions.find(
      (i) => i.idEtudiant !== first.idEtudiant && i.idAnnee === first.idAnnee
    )!;
    const mutated: typeof db = structuredClone(db);
    mutated.inscriptions.find((i) => i.id === first.id)!.numInscription = 'MAT-CONFLIT-99';
    mutated.inscriptions.find((i) => i.id === second.id)!.numInscription = 'MAT-CONFLIT-99';

    const audit = auditDatabase(mutated, new Date('2026-11-27T00:00:00Z'));
    assert.equal(
      audit.duplicateNumInscriptions.some((d) => d.value === 'mat-conflit-99'),
      true
    );
  });
});

describe('Validation « Nouvelle inscription » (champs obligatoires)', () => {
  const validPayload = {
    photo: 'data:image/jpeg;base64,/9j/4AAQSkZJRg==',
    nom: 'RAKOTO',
    prenom: 'Jean',
    dateNaissance: '2004-05-12',
    lieuNaissance: 'TOLIARA',
    sexe: 'M',
    telephone: '034 12 345 67',
    email: 'jean.rakoto@univ-toliara.mg',
    adresse: 'Lot II A 14, Toliara',
    nationalite: 'MALAGASY',
    nomMere: 'RASOA Marie',
    reference: '250001',
    numInscription: '000728',
    numInscriptionPedagogique: 'PED-2025-0001',
    idAnnee: 1,
    idFaculte: 1,
    idDomaine: 1,
    idMention: 1,
    idNiveau: 1,
  };

  it('liste exactement les 5 champs facultatifs autorisés', () => {
    assert.deepEqual([...NEW_INSCRIPTION_OPTIONAL_FIELDS], [
      'numeroCin',
      'dateCin',
      'lieuDelivrance',
      'nomPere',
      'idParcours',
    ]);
  });

  it('valide une nouvelle inscription lorsque seuls les 5 champs facultatifs sont vides', () => {
    const res = validateNewInscriptionFields(validPayload);
    assert.equal(res.valid, true);
    assert.deepEqual(res.missingKeys, []);
    assert.deepEqual(res.missingLabels, []);
  });

  it('refuse toute nouvelle inscription dès qu’un des 19 champs obligatoires est manquant', () => {
    const stringFields = [
      'photo',
      'nom',
      'prenom',
      'dateNaissance',
      'lieuNaissance',
      'sexe',
      'telephone',
      'email',
      'adresse',
      'nationalite',
      'nomMere',
      'reference',
      'numInscription',
      'numInscriptionPedagogique',
    ] as const;

    for (const key of stringFields) {
      const res = validateNewInscriptionFields({ ...validPayload, [key]: '   ' });
      assert.equal(res.valid, false, `le champ ${key} doit être obligatoire`);
      assert.deepEqual(res.missingKeys, [key]);
      assert.equal(res.missingLabels.length, 1);
    }

    const numericFields = [
      'idAnnee',
      'idFaculte',
      'idDomaine',
      'idMention',
      'idNiveau',
    ] as const;

    for (const key of numericFields) {
      const res = validateNewInscriptionFields({ ...validPayload, [key]: 0 });
      assert.equal(res.valid, false, `le champ ${key} doit être obligatoire`);
      assert.deepEqual(res.missingKeys, [key]);
      assert.equal(res.missingLabels.length, 1);
    }
  });
});

describe('Sauvegarde & Restauration SQL (WAMP / MySQL 8)', () => {
  it('exporte puis restaure sans perte l’intégralité de la base initiale (727 étudiants)', () => {
    const db = getSeedDatabase();
    const sql = serializeDatabaseToSql(db, {
      generatedAt: new Date('2026-11-30T08:00:00Z'),
    });

    assert.match(sql, /CREATE DATABASE IF NOT EXISTS `portail_scolarite`/);
    assert.match(sql, /USE `portail_scolarite`;/);
    assert.match(sql, /`data`\s+MEDIUMBLOB\s+NOT NULL/);
    assert.match(sql, /UNIQUE KEY `uq_inscription_filiere`/);
    assert.match(sql, /SET FOREIGN_KEY_CHECKS = 0;/);
    assert.match(sql, /SET FOREIGN_KEY_CHECKS = 1;/);

    const ddlAndInserts = sql
      .split('\n')
      .filter((line) => !line.trim().startsWith('--'))
      .join('\n')
      .replace(/INSERT IGNORE INTO `schema_version`[\s\S]*?;/gi, '');
    assert.doesNotMatch(ddlAndInserts, /\bnumero_certificat\b/i);
    assert.doesNotMatch(ddlAndInserts, /\bdate_delivrance\b/i);
    assert.doesNotMatch(ddlAndInserts, /\bcertificate_token\b/i);

    const restored = importDatabaseSql(sql);
    assert.deepEqual(restored, db);
  });

  it('préserve les caractères spéciaux, dates nulles, customValues et photos binaires MEDIUMBLOB (0x...)', () => {
    const sampleBytes = Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46]);
    const photoDataUrl = `data:image/jpeg;base64,${Buffer.from(sampleBytes).toString('base64')}`;

    const db: ScolariteDatabase = {
      annees: [{ id: 1, annee: '2025-2026' }],
      facultes: [
        { id: 1, faculte: "Faculté des Lettres & Sciences d'Aujourd'hui", logo: '/assets/logo-uu.jpg' },
      ],
      domaines: [{ id: 1, domaine: 'Arts, Lettres & Sciences Humaines', idFaculte: 1 }],
      mentions: [{ id: 1, mention: "Droit & Sciences Politiques (Option 'A')", idDomaine: 1 }],
      niveaux: [{ id: 1, niveau: 'L1', grade: 'Licence' }],
      parcours: [{ id: 2, parcours: 'Parcours Droit Public; Interne', idMention: 1, idNiveau: 1 }],
      etudiants: [
        {
          id: 10,
          nom: "D'ALMEIDA",
          prenom: 'Jean-Luc \\ "Test"',
          dateNaissance: '2003-04-15',
          lieuNaissance: "Toliara (Sud-Ouest); Lot II\nLigne 2",
          sexe: 'M',
          telephone: '034 12 345 67',
          adresse: "Quartier d'Andaboly",
          email: 'jean@univ-toliara.mg',
          numeroCin: '501 011 012 345',
          dateCin: '',
          lieuDelivrance: '',
          nationalite: 'MALAGASY',
          nomPere: "RABE d'Anosy",
          nomMere: 'RASOA Marie',
          photo: photoDataUrl,
        },
      ],
      inscriptions: [
        {
          id: 20,
          idEtudiant: 10,
          idNiveau: 1,
          idAnnee: 1,
          idMention: 1,
          idParcours: 2,
          numInscription: '250010',
          numInscriptionPedagogique: 'PED-2025-10',
          reference: 'REF-10',
          customValues: { bourse: "Oui (n° 12; 'national')" },
        },
        {
          id: 21,
          idEtudiant: 10,
          idNiveau: 1,
          idAnnee: 1,
          idMention: 1,
          idParcours: null,
          numInscription: '250011',
          reference: 'REF-11',
        },
      ],
    };

    const sql = serializeDatabaseToSql(db);
    assert.match(sql, /0xFFD8FFE000104A464946/);
    assert.doesNotMatch(sql, /data:image\/jpeg;base64/);

    const restored = importDatabaseSql(sql);
    assert.deepEqual(restored, db);
  });

  it('importe un dump mysqldump / phpMyAdmin (sans liste de colonnes, commentaires, X hex et FROM_BASE64)', () => {
    const rawBytes = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    const hex = Buffer.from(rawBytes).toString('hex').toUpperCase();
    const expectedPhoto = `data:image/png;base64,${Buffer.from(rawBytes).toString('base64')}`;

    const dump = `
-- phpMyAdmin SQL Dump
# Commentaire hash MySQL
/*!40101 SET NAMES utf8mb4 */;
INSERT INTO \`portail_scolarite\`.\`annee_universitaire\` VALUES (1,'2025-2026');
INSERT INTO \`faculte\` VALUES (1,'DEGS','/assets/logo-uu.jpg');
INSERT INTO \`domaine\` VALUES (1,'Sciences de la Société',1);
INSERT INTO \`mention\` VALUES (1,'Économie',1);
INSERT INTO \`niveau\` VALUES (1,'L1','Licence');
INSERT INTO \`etudiant\` VALUES (7,'RAKOTO','Hery''s','2004-01-20','Toliara','M','034 00 000 01','Toliara','hery@example.mg','',NULL,'','MALAGASY','','RASOA','2026-11-30 08:00:00','2026-11-30 08:00:00');
INSERT INTO \`student_photo\` VALUES (7, X'${hex}', 'image/png', 100, 100, 8, '2026-11-30 08:00:00');
INSERT INTO \`inscription\` VALUES (99,7,1,1,1,NULL,'250099','PED-99','REF-99',NULL,'2026-11-30 08:00:00','2026-11-30 08:00:00');
`;

    const restored = importDatabaseSql(dump);
    assert.equal(restored.annees.length, 1);
    assert.equal(restored.etudiants.length, 1);
    assert.equal(restored.etudiants[0].prenom, "Hery's");
    assert.equal(restored.etudiants[0].dateCin, '');
    assert.equal(restored.etudiants[0].photo, expectedPhoto);
    assert.equal(restored.inscriptions.length, 1);
    assert.equal(restored.inscriptions[0].idParcours, null);
    assert.equal(restored.inscriptions[0].numInscription, '250099');
  });

  it('accepte une sauvegarde SQL vide valide et rejette un fichier non reconnu', () => {
    const emptySql = serializeDatabaseToSql(createEmptyDatabase());
    const restored = importDatabaseSql(emptySql);
    assert.deepEqual(restored, createEmptyDatabase());

    assert.throws(() => importDatabaseSql(''), /vide/i);
    assert.throws(
      () => importDatabaseSql('SELECT 1; INSERT INTO autre_table VALUES (1);'),
      /invalide/i
    );
  });
});

describe('Affichage / masquage du menu latéral', () => {
  it('affiche le menu latéral par défaut et mémorise son état dans localStorage', () => {
    const prevStorage = globalThis.localStorage;
    const store = new Map<string, string>();
    Object.defineProperty(globalThis, 'localStorage', {
      configurable: true,
      writable: true,
      value: {
        getItem: (key: string) => (store.has(key) ? store.get(key)! : null),
        setItem: (key: string, value: string) => {
          store.set(key, String(value));
        },
        removeItem: (key: string) => {
          store.delete(key);
        },
      },
    });

    try {
      assert.equal(loadSidebarVisible(), true);

      saveSidebarVisible(false);
      assert.equal(store.get(SIDEBAR_VISIBLE_STORAGE_KEY), '0');
      assert.equal(loadSidebarVisible(), false);

      saveSidebarVisible(true);
      assert.equal(store.get(SIDEBAR_VISIBLE_STORAGE_KEY), '1');
      assert.equal(loadSidebarVisible(), true);

      store.set(SIDEBAR_VISIBLE_STORAGE_KEY, 'valeur-inattendue');
      assert.equal(loadSidebarVisible(), true);
    } finally {
      Object.defineProperty(globalThis, 'localStorage', {
        configurable: true,
        writable: true,
        value: prevStorage,
      });
    }
  });
});

describe('Suppression par année scolaire avec sauvegarde et restauration ultérieure', () => {
  const buildMultiYearDb = (): ScolariteDatabase => {
    const samplePhoto = `data:image/jpeg;base64,${Buffer.from([
      0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46,
    ]).toString('base64')}`;

    return {
      annees: [
        { id: 1, annee: '2024-2025' },
        { id: 2, annee: '2025-2026' },
      ],
      facultes: [{ id: 1, faculte: 'DEGS', logo: '/assets/logo-uu.jpg' }],
      domaines: [{ id: 1, domaine: 'Sciences de la Société', idFaculte: 1 }],
      mentions: [{ id: 1, mention: 'Économie', idDomaine: 1 }],
      niveaux: [
        { id: 1, niveau: 'L1', grade: 'Licence' },
        { id: 2, niveau: 'L2', grade: 'Licence' },
      ],
      parcours: [
        { id: 1, parcours: 'Économie Générale', idMention: 1, idNiveau: 1 },
        { id: 2, parcours: 'Économie Générale', idMention: 1, idNiveau: 2 },
      ],
      etudiants: [
        {
          id: 1,
          nom: 'RAKOTO',
          prenom: 'Aina',
          dateNaissance: '2003-04-12',
          lieuNaissance: 'Toliara',
          sexe: 'F',
          telephone: '034 11 222 33',
          adresse: 'Toliara',
          email: 'aina@example.mg',
          numeroCin: '501 111 222 333',
          dateCin: '2021-06-15',
          lieuDelivrance: 'Toliara',
          nationalite: 'MALAGASY',
          nomPere: 'RAKOTO Paul',
          nomMere: 'RASOA Claire',
          photo: samplePhoto,
        },
        {
          id: 2,
          nom: 'RABE',
          prenom: 'Solo',
          dateNaissance: '2002-09-01',
          lieuNaissance: 'Toliara',
          sexe: 'M',
          telephone: '034 44 555 66',
          adresse: 'Toliara',
          email: 'solo@example.mg',
          numeroCin: '501 444 555 666',
          dateCin: '2020-05-10',
          lieuDelivrance: 'Toliara',
          nationalite: 'MALAGASY',
          nomPere: 'RABE Jean',
          nomMere: 'RAVA Marie',
        },
        {
          id: 3,
          nom: 'RANDRIA',
          prenom: 'Feno',
          dateNaissance: '2004-02-18',
          lieuNaissance: 'Sakaraha',
          sexe: 'M',
          telephone: '033 12 345 67',
          adresse: 'Toliara',
          email: '',
          numeroCin: '',
          dateCin: '',
          lieuDelivrance: '',
          nationalite: 'MALAGASY',
          nomPere: 'RANDRIA Luc',
          nomMere: 'RANAIVO Lala',
        },
        // Deux homonymes distincts dans 2024-2025
        {
          id: 4,
          nom: 'RAZAFY',
          prenom: 'Miora',
          dateNaissance: '2003-01-10',
          lieuNaissance: 'Toliara',
          sexe: 'F',
          telephone: '032 00 000 01',
          adresse: '',
          email: '',
          numeroCin: '',
          dateCin: '',
          lieuDelivrance: '',
          nationalite: 'MALAGASY',
          nomPere: 'RAZAFY A',
          nomMere: 'RASOA A',
        },
        {
          id: 5,
          nom: 'RAZAFY',
          prenom: 'Miora',
          dateNaissance: '2004-11-22',
          lieuNaissance: 'Betioky',
          sexe: 'F',
          telephone: '032 00 000 02',
          adresse: '',
          email: '',
          numeroCin: '',
          dateCin: '',
          lieuDelivrance: '',
          nationalite: 'MALAGASY',
          nomPere: 'RAZAFY B',
          nomMere: 'RASOA B',
        },
      ],
      inscriptions: [
        {
          id: 10,
          idEtudiant: 1,
          idNiveau: 1,
          idAnnee: 1,
          idMention: 1,
          idParcours: 1,
          numInscription: '240001',
          numInscriptionPedagogique: 'PED-24-01',
          reference: 'REF-2024-01',
          customValues: { bourse: 'Oui' },
        },
        {
          id: 11,
          idEtudiant: 2,
          idNiveau: 1,
          idAnnee: 1,
          idMention: 1,
          idParcours: 1,
          numInscription: '240002',
          reference: 'REF-2024-02',
        },
        {
          id: 12,
          idEtudiant: 4,
          idNiveau: 1,
          idAnnee: 1,
          idMention: 1,
          idParcours: 1,
          numInscription: '240003',
          reference: 'REF-2024-03',
        },
        {
          id: 13,
          idEtudiant: 5,
          idNiveau: 1,
          idAnnee: 1,
          idMention: 1,
          idParcours: 1,
          numInscription: '240004',
          reference: 'REF-2024-04',
        },
        // Année 2025-2026 : RABE Solo (partagé) + RANDRIA Feno (exclusif 2025-2026)
        {
          id: 20,
          idEtudiant: 2,
          idNiveau: 2,
          idAnnee: 2,
          idMention: 1,
          idParcours: 2,
          numInscription: '250001',
          reference: 'REF-2025-01',
        },
        {
          id: 21,
          idEtudiant: 3,
          idNiveau: 1,
          idAnnee: 2,
          idMention: 1,
          idParcours: 1,
          numInscription: '250002',
          reference: 'REF-2025-02',
        },
      ],
    };
  };

  it('calcule le bilan par année, crée une sauvegarde SQL ciblée sans DELETE FROM, puis supprime uniquement cette année', () => {
    const db = buildMultiYearDb();

    const summaries = listAcademicYearSummaries(db);
    assert.deepEqual(
      summaries.map((s) => s.annee.annee),
      ['2025-2026', '2024-2025']
    );

    const sum2024 = getAcademicYearSummary(db, 1);
    assert.ok(sum2024);
    assert.equal(sum2024.inscriptionsCount, 4);
    assert.equal(sum2024.etudiantsCount, 4);
    assert.equal(sum2024.exclusiveEtudiantsCount, 3);
    assert.equal(sum2024.sharedEtudiantsCount, 1);

    const backup = buildAcademicYearBackup(db, 1, {
      generatedAt: new Date('2026-11-30T08:00:00Z'),
    });
    assert.equal(backup.fileName, 'Sauvegarde_Annee_2024-2025_2026-11-30.sql');
    assert.equal(backup.etudiantsCount, 4);
    assert.equal(backup.inscriptionsCount, 4);

    const meta = detectSqlBackupMetadata(backup.sql);
    assert.equal(meta.scope, 'annee');
    assert.equal(meta.anneeLabel, '2024-2025');
    assert.doesNotMatch(backup.sql, /\bDELETE FROM\b/i);
    assert.match(backup.sql, /INSERT IGNORE INTO `inscription`/);

    const deleted = deleteAcademicYear(db, 1);
    assert.equal(deleted.deletedAnnee.annee, '2024-2025');
    assert.equal(deleted.removedInscriptions, 4);
    assert.equal(deleted.removedEtudiants, 3);
    assert.equal(deleted.keptSharedEtudiants, 1);

    // Seule 2025-2026 subsiste, avec les référentiels intacts et RABE Solo conservé
    assert.deepEqual(
      deleted.nextDb.annees.map((a) => a.annee),
      ['2025-2026']
    );
    assert.equal(deleted.nextDb.inscriptions.length, 2);
    assert.deepEqual(
      deleted.nextDb.etudiants.map((e) => e.id).sort((a, b) => a - b),
      [2, 3]
    );
    assert.equal(deleted.nextDb.facultes.length, 1);
    assert.equal(deleted.nextDb.mentions.length, 1);
    assert.equal(deleted.nextDb.parcours.length, 2);
  });

  it('restaure ultérieurement une année supprimée sans effacer les autres années ni fusionner les homonymes', () => {
    const db = buildMultiYearDb();
    const originalPhoto = db.etudiants[0].photo;

    const backup2024 = buildAcademicYearBackup(db, 1);
    const afterDelete = deleteAcademicYear(db, 1).nextDb;

    // Simule un nouvel étudiant ajouté après coup en 2025-2026 avec collision d'ID possible (id=4)
    const dbWithNewStudent: ScolariteDatabase = {
      ...afterDelete,
      etudiants: [
        ...afterDelete.etudiants,
        {
          id: 4,
          nom: 'NOUVEAU',
          prenom: 'Etudiant',
          dateNaissance: '2005-07-07',
          lieuNaissance: 'Toliara',
          sexe: 'M',
          telephone: '034 99 888 77',
          adresse: '',
          email: '',
          numeroCin: '',
          dateCin: '',
          lieuDelivrance: '',
          nationalite: 'MALAGASY',
          nomPere: 'P',
          nomMere: 'M',
        },
      ],
      inscriptions: [
        ...afterDelete.inscriptions,
        {
          id: 22,
          idEtudiant: 4,
          idNiveau: 1,
          idAnnee: 2,
          idMention: 1,
          idParcours: 1,
          numInscription: '250099',
          reference: 'REF-2025-99',
        },
      ],
    };

    const restored = restoreAcademicYearSql(dbWithNewStudent, backup2024.sql);
    assert.deepEqual(restored.restoredAnneeLabels, ['2024-2025']);
    assert.equal(restored.addedInscriptions, 4);
    assert.equal(restored.skippedDuplicateInscriptions, 0);
    assert.equal(restored.addedEtudiants, 3); // Aina + 2 homonymes Miora
    assert.equal(restored.matchedEtudiants, 1); // RABE Solo rattaché sans doublon

    // Les deux années coexistent et le nouvel étudiant de 2025-2026 est intact
    assert.equal(restored.nextDb.annees.length, 2);
    assert.equal(restored.nextDb.etudiants.length, 6);
    assert.equal(restored.nextDb.inscriptions.length, 7);

    // Photo et customValues de RAKOTO Aina restaurés sans perte
    const aina = restored.nextDb.etudiants.find((e) => e.nom === 'RAKOTO');
    assert.ok(aina);
    assert.equal(aina.photo, originalPhoto);
    const insAina = restored.nextDb.inscriptions.find(
      (i) => i.idEtudiant === aina.id
    );
    assert.deepEqual(insAina?.customValues, { bourse: 'Oui' });

    // Les deux homonymes RAZAFY Miora restent bien distincts et n'écrasent pas NOUVEAU Etudiant
    const mioras = restored.nextDb.etudiants.filter(
      (e) => e.nom === 'RAZAFY' && e.prenom === 'Miora'
    );
    assert.equal(mioras.length, 2);
    assert.ok(
      restored.nextDb.etudiants.some(
        (e) => e.nom === 'NOUVEAU' && e.prenom === 'Etudiant'
      )
    );

    // Une seconde restauration de la même sauvegarde est idempotente (aucun doublon)
    const restoredAgain = restoreAcademicYearSql(restored.nextDb, backup2024.sql);
    assert.equal(restoredAgain.addedInscriptions, 0);
    assert.equal(restoredAgain.skippedDuplicateInscriptions, 4);
    assert.equal(restoredAgain.nextDb.etudiants.length, 6);
    assert.equal(restoredAgain.nextDb.inscriptions.length, 7);
  });

  it('permet de supprimer puis restaurer toutes les années du jeu initial (727 étudiants) tout en conservant les référentiels', () => {
    const initialDb = getSeedDatabase();
    assert.ok(initialDb.annees.length >= 1);

    const backups: string[] = [];
    let current = initialDb;
    for (const annee of initialDb.annees) {
      const backup = buildAcademicYearBackup(current, annee.id);
      backups.push(backup.sql);
      current = deleteAcademicYear(current, annee.id).nextDb;
    }

    assert.equal(current.annees.length, 0);
    assert.equal(current.inscriptions.length, 0);
    assert.equal(current.etudiants.length, 0);
    assert.equal(current.facultes.length, initialDb.facultes.length);
    assert.equal(current.mentions.length, initialDb.mentions.length);

    for (const sql of backups) {
      current = restoreAcademicYearSql(current, sql).nextDb;
    }

    assert.equal(current.annees.length, initialDb.annees.length);
    assert.equal(current.inscriptions.length, initialDb.inscriptions.length);
    assert.equal(current.etudiants.length, initialDb.etudiants.length);
  });
});

describe('Cohérence multi-années (5 à 10 ans) & détection automatique des doublons (Excel et SQL)', () => {
  const makeExcelBuffer = (rows: Record<string, string>[]): ArrayBuffer => {
    const ws = XLSX.utils.json_to_sheet(rows);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Import');
    return XLSX.write(wb, { type: 'array', bookType: 'xlsx' }) as ArrayBuffer;
  };

  it('suit un même étudiant sur 10 ans via Excel (accents, CIN obtenu plus tard, matricule, filiation) sans jamais créer de doublon', () => {
    let db = createEmptyDatabase();

    // Année 1 (2016-2017) : pas encore de CIN, nom avec accent
    const bufY1 = makeExcelBuffer([
      {
        Ref: 'REF-16-01',
        'Num Inscr': '16-0042',
        Nom: 'RAKOTO',
        Prénoms: 'Éric',
        'Date de naissance': '10/03/1999',
        'Lieu de naissance': 'Toliara',
        Sexe: 'M',
        'Nom de mère': 'RASOA Claire',
        Faculté: 'DEGS',
        Domaine: 'Sciences de la Société',
        Mention: 'Économie',
        Grade: 'Licence',
        Niveau: 'L1',
        'Année Universitaire': '2016-2017',
      },
    ]);
    const parsedY1 = parseExcelWorkbook(bufY1, 'Import', db);
    assert.equal(parsedY1[0].status, 'new');
    db = commitExcelImport(db, parsedY1, 'skip_existing_inscription').nextDb;
    assert.equal(db.etudiants.length, 1);
    assert.equal(db.etudiants[0].numeroCin, '');

    // Années 2 à 7 dans un classeur consolidé multi-années + un doublon exact
    const bufY2to7 = makeExcelBuffer([
      // Année 2 : sans accent et matricule changé -> match identity_dob + enrichit CIN
      {
        Ref: 'REF-17-01',
        'Num Inscr': '17-0099',
        Nom: 'RAKOTO',
        Prénoms: 'Eric',
        'Date de naissance': '10/03/1999',
        CIN: '501 123 456 789',
        Téléphone: '034 11 222 33',
        Sexe: 'M',
        Faculté: 'DEGS',
        Domaine: 'Sciences de la Societe',
        Mention: 'Economie',
        Grade: 'Licence',
        Niveau: 'L2',
        'Année Universitaire': '2017-2018',
      },
      // Année 3 : redoublement L2, date de naissance omise -> match via CIN appris en année 2
      {
        Ref: 'REF-18-01',
        'Num Inscr': '18-9999',
        Nom: 'RAKOTO',
        Prénoms: 'Eric',
        CIN: '501123456789',
        Sexe: 'M',
        Faculté: 'DEGS',
        Domaine: 'Sciences de la Société',
        Mention: 'Économie',
        Grade: 'Licence',
        Niveau: 'L2',
        'Année Universitaire': '2018-2019',
      },
      // Année 4 : L3, matricule d'origine conservé, CIN & date omis -> match matricule
      {
        Ref: 'REF-19-01',
        'Num Inscr': '16-0042',
        Nom: 'RAKOTO',
        Prénoms: 'Éric',
        Sexe: 'M',
        Faculté: 'DEGS',
        Domaine: 'Sciences de la Société',
        Mention: 'Économie',
        Grade: 'Licence',
        Niveau: 'L3',
        'Année Universitaire': '2019-2020',
      },
      // Année 5 : M1, reconnu via filiation (mère + lieu de naissance) sans CIN ni date ni matricule
      {
        Ref: 'REF-20-01',
        'Num Inscr': '20-5555',
        Nom: 'RAKOTO',
        Prénoms: 'Eric',
        'Lieu de naissance': 'Toliara',
        'Nom de mère': 'RASOA Claire',
        Sexe: 'M',
        Faculté: 'DEGS',
        Domaine: 'Sciences de la Société',
        Mention: 'Économie',
        Grade: 'Master',
        Niveau: 'M1',
        'Année Universitaire': '2020-2021',
      },
      // Année 6 : M2
      {
        Ref: 'REF-21-01',
        'Num Inscr': '16-0042',
        Nom: 'RAKOTO',
        Prénoms: 'Eric',
        CIN: '501 123 456 789',
        Sexe: 'M',
        Faculté: 'DEGS',
        Domaine: 'Sciences de la Société',
        Mention: 'Économie',
        Grade: 'Master',
        Niveau: 'M2',
        'Année Universitaire': '2021-2022',
      },
      // Année 7 : M2 redoublement + doublon exact juste après
      {
        Ref: 'REF-22-01',
        'Num Inscr': '16-0042',
        Nom: 'RAKOTO',
        Prénoms: 'Eric',
        CIN: '501 123 456 789',
        Sexe: 'M',
        Faculté: 'DEGS',
        Domaine: 'Sciences de la Société',
        Mention: 'Économie',
        Grade: 'Master',
        Niveau: 'M2',
        'Année Universitaire': '2022-2023',
      },
      {
        Ref: 'REF-22-01-DUP',
        'Num Inscr': '16-0042',
        Nom: 'RAKOTO',
        Prénoms: 'Eric',
        CIN: '501 123 456 789',
        Sexe: 'M',
        Faculté: 'DEGS',
        Domaine: 'Sciences de la Société',
        Mention: 'Économie',
        Grade: 'Master',
        Niveau: 'M2',
        'Année Universitaire': '2022-2023',
      },
    ]);

    const parsedY2to7 = parseExcelWorkbook(bufY2to7, 'Import', db);
    assert.equal(parsedY2to7[0].status, 'reinscription');
    assert.equal(parsedY2to7[0].matchReason, 'identity_dob');
    assert.equal(parsedY2to7[1].status, 'reinscription');
    assert.equal(parsedY2to7[1].matchReason, 'cin');
    assert.equal(parsedY2to7[2].status, 'reinscription');
    assert.equal(parsedY2to7[2].matchReason, 'matricule');
    assert.equal(parsedY2to7[3].status, 'reinscription');
    assert.equal(parsedY2to7[3].matchReason, 'identity_filiation');
    assert.equal(parsedY2to7[6].status, 'duplicate_inscription');

    const commit2 = commitExcelImport(db, parsedY2to7, 'skip_existing_inscription');
    assert.equal(commit2.importedCount, 6);
    assert.equal(commit2.reinscriptionCount, 6);
    assert.equal(commit2.skippedCount, 1);
    db = commit2.nextDb;
    assert.equal(db.etudiants.length, 1);
    assert.equal(db.etudiants[0].numeroCin, '501 123 456 789');
    assert.equal(db.etudiants[0].telephone, '034 11 222 33');
    // Aucun doublon de mention/domaine créé malgré les accents différents
    assert.equal(db.mentions.length, 1);
    assert.equal(db.domaines.length, 1);

    // Années 8 à 10 (Doctorat 2023-2024 à 2025-2026) -> 10 ans complets à l'université
    const bufY8to10 = makeExcelBuffer([
      {
        Ref: 'REF-23-01',
        'Num Inscr': '16-0042',
        Nom: 'RAKOTO',
        Prénoms: 'Eric',
        Sexe: 'M',
        Faculté: 'DEGS',
        Domaine: 'Sciences de la Société',
        Mention: 'Économie',
        Grade: 'Doctorat',
        Niveau: 'D1',
        'Année Universitaire': '2023-2024',
      },
      {
        Ref: 'REF-24-01',
        'Num Inscr': '16-0042',
        Nom: 'RAKOTO',
        Prénoms: 'Eric',
        Sexe: 'M',
        Faculté: 'DEGS',
        Domaine: 'Sciences de la Société',
        Mention: 'Économie',
        Grade: 'Doctorat',
        Niveau: 'D2',
        'Année Universitaire': '2024-2025',
      },
      {
        Ref: 'REF-25-01',
        'Num Inscr': '16-0042',
        Nom: 'RAKOTO',
        Prénoms: 'Eric',
        Sexe: 'M',
        Faculté: 'DEGS',
        Domaine: 'Sciences de la Société',
        Mention: 'Économie',
        Grade: 'Doctorat',
        Niveau: 'D3',
        'Année Universitaire': '2025-2026',
      },
    ]);
    const parsedY8to10 = parseExcelWorkbook(bufY8to10, 'Import', db);
    assert.equal(parsedY8to10[2].status, 'reinscription');
    assert.equal(parsedY8to10[2].existingAnnees?.length, 9);
    db = commitExcelImport(db, parsedY8to10, 'skip_existing_inscription').nextDb;

    assert.equal(db.etudiants.length, 1);
    assert.equal(db.inscriptions.length, 10);
    assert.equal(db.annees.length, 10);
  });

  it('détecte et consolide les doublons multi-années (8 ans) lors de l’analyse et de l’importation SQL', () => {
    // Base actuelle : années 2018-2019 à 2021-2022 (4 ans) pour RAKOTO Éric
    const currentDb: ScolariteDatabase = {
      annees: [
        { id: 1, annee: '2018-2019' },
        { id: 2, annee: '2019-2020' },
        { id: 3, annee: '2020-2021' },
        { id: 4, annee: '2021-2022' },
      ],
      facultes: [{ id: 1, faculte: 'DEGS', logo: '/assets/logo-uu.jpg' }],
      domaines: [{ id: 1, domaine: 'Sciences de la Société', idFaculte: 1 }],
      mentions: [{ id: 1, mention: 'Économie', idDomaine: 1 }],
      niveaux: [
        { id: 1, niveau: 'L1', grade: 'Licence' },
        { id: 2, niveau: 'L2', grade: 'Licence' },
        { id: 3, niveau: 'L3', grade: 'Licence' },
        { id: 4, niveau: 'M1', grade: 'Master' },
      ],
      parcours: [],
      etudiants: [
        {
          id: 10,
          nom: 'RAKOTO',
          prenom: 'Éric',
          dateNaissance: '2000-05-14',
          lieuNaissance: 'Toliara',
          sexe: 'M',
          telephone: '034 10 000 01',
          adresse: '',
          email: '',
          numeroCin: '',
          dateCin: '',
          lieuDelivrance: '',
          nationalite: 'MALAGASY',
          nomPere: 'RAKOTO Paul',
          nomMere: 'RASOA Claire',
        },
      ],
      inscriptions: [
        { id: 1, idEtudiant: 10, idNiveau: 1, idAnnee: 1, idMention: 1, idParcours: null, numInscription: '180077', reference: 'R18' },
        { id: 2, idEtudiant: 10, idNiveau: 2, idAnnee: 2, idMention: 1, idParcours: null, numInscription: '180077', reference: 'R19' },
        { id: 3, idEtudiant: 10, idNiveau: 3, idAnnee: 3, idMention: 1, idParcours: null, numInscription: '180077', reference: 'R20' },
        { id: 4, idEtudiant: 10, idNiveau: 4, idAnnee: 4, idMention: 1, idParcours: null, numInscription: '180077', reference: 'R21' },
      ],
    };

    // Dump SQL entrant couvrant 2021-2022 (chevauchement doublon) + 2022-2023 à 2025-2026
    // avec le MÊME étudiant recréé sous 3 IDs différents + un homonyme distinct
    const incomingDb: ScolariteDatabase = {
      annees: [
        { id: 101, annee: '2021-2022' },
        { id: 102, annee: '2022-2023' },
        { id: 103, annee: '2023-2024' },
        { id: 104, annee: '2024-2025' },
        { id: 105, annee: '2025-2026' },
      ],
      facultes: [{ id: 10, faculte: 'DEGS', logo: '/assets/logo-uu.jpg' }],
      domaines: [{ id: 10, domaine: 'Sciences de la Societe', idFaculte: 10 }],
      mentions: [{ id: 10, mention: 'Economie', idDomaine: 10 }],
      niveaux: [
        { id: 10, niveau: 'M1', grade: 'Master' },
        { id: 11, niveau: 'M2', grade: 'Master' },
        { id: 12, niveau: 'D1', grade: 'Doctorat' },
        { id: 13, niveau: 'D2', grade: 'Doctorat' },
        { id: 14, niveau: 'D3', grade: 'Doctorat' },
      ],
      parcours: [],
      etudiants: [
        // Fiche 501 (2021-2022 + 2022-2023) : obtient son CIN + e-mail
        {
          id: 501,
          nom: 'RAKOTO',
          prenom: 'Eric',
          dateNaissance: '2000-05-14',
          lieuNaissance: 'Toliara',
          sexe: 'M',
          telephone: '034 10 000 01',
          adresse: 'Toliara Centre',
          email: 'eric@univ-toliara.mg',
          numeroCin: '501 777 888 999',
          dateCin: '2020-02-01',
          lieuDelivrance: 'Toliara',
          nationalite: 'MALAGASY',
          nomPere: 'RAKOTO Paul',
          nomMere: 'RASOA Claire',
        },
        // Fiche 502 (2023-2024) : doublon interne reconnu par CIN (date manquante)
        {
          id: 502,
          nom: 'RAKOTO',
          prenom: 'Eric',
          dateNaissance: '',
          lieuNaissance: '',
          sexe: 'M',
          telephone: '',
          adresse: '',
          email: '',
          numeroCin: '501777888999',
          dateCin: '',
          lieuDelivrance: '',
          nationalite: 'MALAGASY',
          nomPere: '',
          nomMere: '',
        },
        // Fiche 503 (2024-2025 + 2025-2026) : doublon interne reconnu par matricule 180077
        {
          id: 503,
          nom: 'RAKOTO',
          prenom: 'Éric',
          dateNaissance: '',
          lieuNaissance: '',
          sexe: 'M',
          telephone: '',
          adresse: '',
          email: '',
          numeroCin: '',
          dateCin: '',
          lieuDelivrance: '',
          nationalite: 'MALAGASY',
          nomPere: '',
          nomMere: '',
        },
        // Vrai homonyme distinct (date de naissance différente, matricule différent)
        {
          id: 504,
          nom: 'RAKOTO',
          prenom: 'Eric',
          dateNaissance: '2004-12-01',
          lieuNaissance: 'Morondava',
          sexe: 'M',
          telephone: '032 99 000 00',
          adresse: '',
          email: '',
          numeroCin: '509 000 111 222',
          dateCin: '',
          lieuDelivrance: '',
          nationalite: 'MALAGASY',
          nomPere: 'RAKOTO Autre',
          nomMere: 'RABE Autre',
        },
      ],
      inscriptions: [
        // Doublon exact avec currentDb (2021-2022 M1)
        { id: 1001, idEtudiant: 501, idNiveau: 10, idAnnee: 101, idMention: 10, idParcours: null, numInscription: '180077', reference: 'R21' },
        // Nouvelles années 2022-2023 à 2025-2026
        { id: 1002, idEtudiant: 501, idNiveau: 11, idAnnee: 102, idMention: 10, idParcours: null, numInscription: '180077', reference: 'R22' },
        { id: 1003, idEtudiant: 502, idNiveau: 12, idAnnee: 103, idMention: 10, idParcours: null, numInscription: '230099', reference: 'R23' },
        { id: 1004, idEtudiant: 503, idNiveau: 13, idAnnee: 104, idMention: 10, idParcours: null, numInscription: '180077', reference: 'R24' },
        { id: 1005, idEtudiant: 503, idNiveau: 14, idAnnee: 105, idMention: 10, idParcours: null, numInscription: '180077', reference: 'R25' },
        // Homonyme en 2025-2026
        { id: 1006, idEtudiant: 504, idNiveau: 10, idAnnee: 105, idMention: 10, idParcours: null, numInscription: '250888', reference: 'R25-H' },
      ],
    };

    const incomingSql = serializeDatabaseToSql(incomingDb);
    const preview = analyzeSqlImport(currentDb, incomingSql, 'dump_2021_2026.sql');

    assert.equal(preview.recommendedMode, 'merge_deduplicate');
    assert.equal(preview.intraFileDuplicateStudents, 2); // 502 et 503 consolidés sur 501
    assert.equal(preview.matchedExistingStudents, 1); // rattaché à l'étudiant #10 existant
    assert.equal(preview.addedStudentsInMerge, 1); // seul le vrai homonyme est ajouté
    assert.equal(preview.skippedDuplicateInscriptionsInMerge, 1); // 2021-2022 M1 ignoré
    assert.equal(preview.addedInscriptionsInMerge, 5); // 4 nouvelles années d'Éric + 1 homonyme
    assert.equal(preview.maxMultiYearSpan, 8); // 2018-2019 -> 2025-2026 = 8 ans continus

    const applied = applySqlImport(currentDb, incomingSql, 'merge_deduplicate');
    assert.equal(applied.nextDb.etudiants.length, 2); // Éric + son homonyme uniquement
    assert.equal(applied.nextDb.inscriptions.length, 9); // 8 pour Éric + 1 pour l'homonyme
    assert.equal(applied.nextDb.annees.length, 8);

    // La fiche d'Éric a été enrichie automatiquement avec son CIN et son e-mail
    const eric = applied.nextDb.etudiants.find((e) => e.id === 10);
    assert.ok(eric);
    assert.equal(eric.numeroCin, '501 777 888 999');
    assert.equal(eric.email, 'eric@univ-toliara.mg');
    assert.equal(
      applied.nextDb.inscriptions.filter((i) => i.idEtudiant === 10).length,
      8
    );

    // Mode replace_deduplicate sur base vide consolide également les doublons multi-années internes
    const replaced = applySqlImport(
      createEmptyDatabase(),
      incomingSql,
      'replace_deduplicate'
    );
    assert.equal(replaced.consolidatedIntraFileStudents, 2);
    assert.equal(replaced.nextDb.etudiants.length, 2);
    assert.equal(replaced.nextDb.inscriptions.length, 6);

    // Vérifie aussi consolidateMultiYearDuplicates directement
    const direct = consolidateMultiYearDuplicates(incomingDb);
    assert.equal(direct.mergedStudentCount, 2);
    assert.equal(direct.nextDb.etudiants.length, 2);
  });

  it('ne fusionne jamais deux vrais homonymes (dates de naissance ou CIN différents) ni en Excel ni en SQL', () => {
    let db = createEmptyDatabase();

    // Import Excel avec deux homonymes RAZAFY Miora ayant des dates de naissance différentes
    const buf = makeExcelBuffer([
      {
        Ref: 'H-1',
        'Num Inscr': '24-1001',
        Nom: 'RAZAFY',
        Prénoms: 'Miora',
        'Date de naissance': '01/02/2001',
        'Lieu de naissance': 'Toliara',
        CIN: '501 111 111 111',
        Sexe: 'F',
        'Nom de mère': 'RABE Solo',
        Faculté: 'DEGS',
        Domaine: 'Sciences de la Société',
        Mention: 'Gestion',
        Grade: 'Licence',
        Niveau: 'L1',
        'Année Universitaire': '2024-2025',
      },
      {
        Ref: 'H-2',
        'Num Inscr': '24-1002',
        Nom: 'RAZAFY',
        Prénoms: 'Miora',
        'Date de naissance': '15/09/2003',
        'Lieu de naissance': 'Fianarantsoa',
        CIN: '501 222 222 222',
        Sexe: 'F',
        'Nom de mère': 'RANDRIA Voahangy',
        Faculté: 'DEGS',
        Domaine: 'Sciences de la Société',
        Mention: 'Gestion',
        Grade: 'Licence',
        Niveau: 'L1',
        'Année Universitaire': '2024-2025',
      },
    ]);

    const parsed = parseExcelWorkbook(buf, 'Import', db);
    assert.equal(parsed[0].status, 'new');
    assert.equal(parsed[1].status, 'new');
    db = commitExcelImport(db, parsed, 'skip_existing_inscription').nextDb;
    assert.equal(db.etudiants.length, 2);
    assert.equal(db.inscriptions.length, 2);

    // Import SQL de l'année suivante : seul le 2e homonyme se réinscrit -> 2 étudiants conservés, 3 inscriptions
    const nextYearDb: ScolariteDatabase = {
      ...db,
      annees: [{ id: 99, annee: '2025-2026' }],
      etudiants: [{ ...db.etudiants[1], id: 900 }],
      inscriptions: [
        {
          id: 900,
          idEtudiant: 900,
          idNiveau: db.niveaux[0].id,
          idAnnee: 99,
          idMention: db.mentions[0].id,
          idParcours: null,
          numInscription: '24-1002',
          reference: 'H-2-2025',
        },
      ],
    };
    const sql = serializeDatabaseToSql(nextYearDb);
    const preview = analyzeSqlImport(db, sql, 'homonymes_2025.sql');
    assert.equal(preview.matchedExistingStudents, 1);
    assert.equal(preview.addedStudentsInMerge, 0);
    assert.equal(preview.addedInscriptionsInMerge, 1);

    const applied = applySqlImport(db, sql, 'merge_deduplicate');
    assert.equal(applied.nextDb.etudiants.length, 2);
    assert.equal(applied.nextDb.inscriptions.length, 3);
    assert.equal(
      applied.nextDb.inscriptions.filter((i) => i.idEtudiant === db.etudiants[0].id).length,
      1
    );
    assert.equal(
      applied.nextDb.inscriptions.filter((i) => i.idEtudiant === db.etudiants[1].id).length,
      2
    );
  });
});

describe('Import auto-création (faculté/filière/parcours vides) & suppression avec réaffectation ou création', () => {
  const makeSheetBuffer = (rows: Record<string, string>[]): ArrayBuffer => {
    const ws = XLSX.utils.json_to_sheet(rows);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Feuille1');
    return XLSX.write(wb, { type: 'array', bookType: 'xlsx' }) as ArrayBuffer;
  };

  it('crée automatiquement faculté, domaine, filière/mention, niveau, parcours et année même sur base vide ou colonnes vides', () => {
    // Cas A : base vide (WAMP) + colonnes Faculté/Filière/Parcours présentes mais Domaine vide
    const emptyDb = createEmptyDatabase();
    const bufA = makeSheetBuffer([
      {
        Nom: 'RABE',
        Prénoms: 'Jean',
        Sexe: 'M',
        Faculté: 'DEGS',
        Filière: 'Gestion',
        Parcours: 'Finance & Audit',
        Niveau: 'L3',
        'Année Universitaire': '2025-2026',
      },
    ]);
    const parsedA = parseExcelWorkbook(bufA, 'Feuille1', emptyDb, {
      autoCreateEmptyReferentials: true,
    });
    assert.equal(parsedA.length, 1);
    assert.equal(parsedA[0].valid, true);
    assert.equal(parsedA[0].domaine, 'Domaine DEGS');
    assert.deepEqual(parsedA[0].autoFilledFields, ['Domaine']);

    const previewA = previewExcelReferentialsToCreate(emptyDb, parsedA);
    assert.deepEqual(previewA.facultes, ['DEGS']);
    assert.deepEqual(previewA.domaines, ['Domaine DEGS']);
    assert.deepEqual(previewA.mentions, ['Gestion']);
    assert.deepEqual(previewA.parcours, ['Finance & Audit']);
    assert.deepEqual(previewA.niveaux, ['L3']);
    assert.deepEqual(previewA.annees, ['2025-2026']);
    assert.equal(previewA.totalNew, 6);

    const resA = commitExcelImport(emptyDb, parsedA, 'skip_existing_inscription');
    assert.equal(resA.importedCount, 1);
    assert.equal(resA.createdReferentials.facultes, 1);
    assert.equal(resA.createdReferentials.domaines, 1);
    assert.equal(resA.createdReferentials.mentions, 1);
    assert.equal(resA.createdReferentials.parcours, 1);
    assert.equal(resA.nextDb.facultes[0].faculte, 'DEGS');
    assert.equal(resA.nextDb.mentions[0].mention, 'Gestion');
    assert.equal(resA.nextDb.parcours[0].parcours, 'Finance & Audit');

    // Cas B : fichier minimal où Faculté, Domaine, Filière, Parcours, Niveau et Année sont vides
    const bufB = makeSheetBuffer([
      {
        Nom: 'RASOA',
        Prénoms: 'Fanja',
        Sexe: 'F',
      },
    ]);
    const parsedB = parseExcelWorkbook(bufB, 'Feuille1', emptyDb, {
      autoCreateEmptyReferentials: true,
      autoCreateEmptyParcours: true,
    });
    assert.equal(parsedB.length, 1);
    assert.equal(parsedB[0].valid, true);
    assert.equal(parsedB[0].faculte, 'Faculté à définir');
    assert.equal(parsedB[0].domaine, 'Domaine à définir');
    assert.equal(parsedB[0].mention, 'Filière à définir');
    assert.equal(parsedB[0].parcours, 'Parcours général');
    assert.equal(parsedB[0].niveau, 'Niveau à définir');
    assert.ok(parsedB[0].annee.length >= 9);

    const resB = commitExcelImport(emptyDb, parsedB, 'skip_existing_inscription');
    assert.equal(resB.importedCount, 1);
    assert.equal(resB.nextDb.facultes.length, 1);
    assert.equal(resB.nextDb.mentions.length, 1);
    assert.equal(resB.nextDb.parcours.length, 1);
    assert.equal(resB.nextDb.inscriptions[0].idParcours, resB.nextDb.parcours[0].id);
  });

  it('supprime faculté, filière/mention et parcours en réaffectant à un existant ou en créant un nouveau pour rattacher les inscrits', () => {
    const db: ScolariteDatabase = {
      annees: [{ id: 1, annee: '2025-2026' }],
      facultes: [
        { id: 1, faculte: 'Faculté à définir', logo: '/assets/logo-uu.jpg' },
        { id: 2, faculte: 'DEGS', logo: '/assets/logo-uu.jpg' },
      ],
      domaines: [
        { id: 10, domaine: 'Domaine à définir', idFaculte: 1 },
        { id: 11, domaine: 'Sciences de la Société', idFaculte: 2 },
      ],
      mentions: [
        { id: 20, mention: 'Filière à définir', idDomaine: 10 },
        { id: 21, mention: 'Gestion', idDomaine: 11 },
      ],
      niveaux: [{ id: 30, niveau: 'L1', grade: 'Licence' }],
      parcours: [
        { id: 40, parcours: 'Parcours général', idMention: 20, idNiveau: 30 },
        { id: 41, parcours: 'Finance', idMention: 21, idNiveau: 30 },
      ],
      etudiants: [
        {
          id: 100,
          nom: 'RAKOTO',
          prenom: 'Mamy',
          dateNaissance: '2004-01-10',
          lieuNaissance: 'Toliara',
          sexe: 'M',
          telephone: '',
          adresse: '',
          email: '',
          numeroCin: '',
          dateCin: '',
          lieuDelivrance: '',
          nationalite: 'MALAGASY',
          nomPere: '',
          nomMere: '',
        },
        {
          id: 101,
          nom: 'RASOA',
          prenom: 'Niry',
          dateNaissance: '2005-03-20',
          lieuNaissance: 'Toliara',
          sexe: 'F',
          telephone: '',
          adresse: '',
          email: '',
          numeroCin: '',
          dateCin: '',
          lieuDelivrance: '',
          nationalite: 'MALAGASY',
          nomPere: '',
          nomMere: '',
        },
      ],
      inscriptions: [
        {
          id: 500,
          idEtudiant: 100,
          idNiveau: 30,
          idAnnee: 1,
          idMention: 20,
          idParcours: 40,
          numInscription: '25-001',
          reference: 'REF-1',
        },
        {
          id: 501,
          idEtudiant: 101,
          idNiveau: 30,
          idAnnee: 1,
          idMention: 20,
          idParcours: 40,
          numInscription: '25-002',
          reference: 'REF-2',
        },
      ],
    };

    // 1. Supprimer la faculté temporaire #1 en créant une nouvelle faculté « Sciences »
    const facRes = deleteReferentialWithReassignment(db, 'facultes', 1, {
      mode: 'create',
      label: 'Faculté des Sciences',
    });
    assert.equal(facRes.createdNewTarget, true);
    assert.equal(facRes.reassignedCount, 1);
    assert.equal(facRes.nextDb.facultes.some((f) => f.id === 1), false);
    assert.equal(
      facRes.nextDb.domaines.find((d) => d.id === 10)?.idFaculte,
      facRes.targetId
    );

    // 2. Supprimer la filière/mention #20 en rattachant parcours + inscriptions à la mention existante #21 (Gestion)
    const menRes = deleteReferentialWithReassignment(
      facRes.nextDb,
      'mentions',
      20,
      { mode: 'existing', targetId: 21 }
    );
    assert.equal(menRes.createdNewTarget, false);
    assert.equal(menRes.reassignedCount, 2);
    assert.equal(menRes.reassignedSecondaryCount, 1);
    assert.equal(menRes.nextDb.mentions.some((m) => m.id === 20), false);
    assert.ok(menRes.nextDb.inscriptions.every((i) => i.idMention === 21));
    assert.equal(
      menRes.nextDb.parcours.find((p) => p.id === 40)?.idMention,
      21
    );

    // 3. Supprimer le parcours #40 en créant un nouveau parcours « Comptabilité »
    const parCreateRes = deleteReferentialWithReassignment(
      menRes.nextDb,
      'parcours',
      40,
      {
        mode: 'create',
        label: 'Comptabilité',
        idMention: 21,
        idNiveau: 30,
      }
    );
    assert.equal(parCreateRes.createdNewTarget, true);
    assert.equal(parCreateRes.reassignedCount, 2);
    assert.equal(parCreateRes.nextDb.parcours.some((p) => p.id === 40), false);
    assert.ok(
      parCreateRes.nextDb.inscriptions.every(
        (i) => i.idParcours === parCreateRes.targetId
      )
    );

    // 4. Supprimer le nouveau parcours en détachant les inscriptions (« Aucun parcours »)
    const parDetachRes = deleteReferentialWithReassignment(
      parCreateRes.nextDb,
      'parcours',
      parCreateRes.targetId!,
      { mode: 'existing', targetId: null }
    );
    assert.equal(parDetachRes.reassignedCount, 2);
    assert.ok(
      parDetachRes.nextDb.inscriptions.every((i) => i.idParcours === null)
    );
  });
});

describe('Synchronisation temps réel WAMP (téléphone <-> PC) & envoi direct de photo', () => {
  it('détecte une modification unique de photo étudiant pour emprunter /api/students/{id}/photo', () => {
    const db = getSeedDatabase();
    const target = db.etudiants[0];
    const photoUrl = 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/';

    const withPhoto = updateStudentPhoto(db, target.id, photoUrl);
    const detected = detectSingleStudentPhotoChange(db, withPhoto);
    assert.deepEqual(detected, { studentId: target.id, photo: photoUrl });

    const removed = updateStudentPhoto(withPhoto, target.id, '');
    assert.deepEqual(detectSingleStudentPhotoChange(withPhoto, removed), {
      studentId: target.id,
      photo: '',
    });

    // Si un autre champ change en même temps, bascule sur la synchro complète
    const modifiedName: ScolariteDatabase = {
      ...db,
      etudiants: db.etudiants.map((e) =>
        e.id === target.id ? { ...e, nom: 'AUTRE', photo: photoUrl } : e
      ),
    };
    assert.equal(detectSingleStudentPhotoChange(db, modifiedName), null);

    // Messages informatifs lors d'une réception distante
    assert.match(describeRemoteDbDiff(db, withPhoto), /Nouvelle photo reçue/i);
    assert.match(describeRemoteDbDiff(withPhoto, removed), /Suppression de photo/i);
  });

  it('interroge GET /api/version et envoie/supprime la photo via /api/students/{id}/photo avec révision', async () => {
    const calls: Array<{ url: string; method: string; body?: string }> = [];
    const originalFetch = globalThis.fetch;
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? 'GET';
      calls.push({ url, method, body: typeof init?.body === 'string' ? init.body : undefined });

      if (url.includes('/api/version')) {
        return new Response(
          JSON.stringify({ ok: true, revision: 'rev-abc-123' }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url.includes('/api/students/2/photo') && method === 'POST') {
        return new Response(
          JSON.stringify({
            ok: true,
            bytes: 21300,
            revision: 'rev-photo-2',
            _meta: { engine: 'MySQL', version: '8.0.36', host: '127.0.0.1', port: '3306', database: 'portail_scolarite' },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url.includes('/api/students/2/photo') && method === 'DELETE') {
        return new Response(
          JSON.stringify({ ok: true, revision: 'rev-photo-del-2' }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return new Response('Not found', { status: 404 });
    }) as typeof fetch;

    try {
      const rev = await fetchWampRevision();
      assert.equal(rev, 'rev-abc-123');

      const uploadRes = await saveWampStudentPhoto(2, 'data:image/jpeg;base64,AAAA');
      assert.equal(uploadRes.ok, true);
      assert.equal(uploadRes.revision, 'rev-photo-2');
      assert.equal(calls[1].method, 'POST');
      assert.match(calls[1].url, /\/api\/students\/2\/photo/);

      const delRes = await saveWampStudentPhoto(2, '');
      assert.equal(delRes.ok, true);
      assert.equal(delRes.revision, 'rev-photo-del-2');
      assert.equal(calls[2].method, 'DELETE');
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it("expose GET /api/version, computeDatabaseRevision et no-cache sur les photos dans deploy/wamp/api/index.php", () => {
    const php = fs.readFileSync(
      path.resolve('deploy/wamp/api/index.php'),
      'utf8'
    );
    assert.ok(php.includes('function computeDatabaseRevision(PDO $pdo): string'));
    assert.ok(php.includes("$path === '/api/version'"));
    assert.ok(php.includes("'revision' => computeDatabaseRevision($pdo)"));
    assert.ok(php.includes("header('Cache-Control: no-cache, must-revalidate');"));
  });
});

describe('Recadrage de photo d’identité (format 3:4, zoom, remontée & rotation)', () => {
  it('remplit le cadre 3:4 sans bordures blanches et borne les décalages X/Y selon le zoom et la rotation', () => {
    // Photo portrait haute (600x1000) dans cadre 300x400 : marge verticale disponible dès zoom=1
    const base = computePhotoCropLayout(
      600,
      1000,
      STUDENT_PHOTO_CROP_WIDTH,
      STUDENT_PHOTO_CROP_HEIGHT,
      createDefaultPhotoCropState()
    );
    assert.equal(base.drawW, 300);
    assert.equal(base.drawH, 500);
    assert.equal(base.maxOffsetX, 0);
    assert.ok(Math.abs(base.maxOffsetY - 50 / 400) < 1e-6);

    // Décalage excessif borné exactement au bord de l'image
    const clamped = computePhotoCropLayout(
      600,
      1000,
      STUDENT_PHOTO_CROP_WIDTH,
      STUDENT_PHOTO_CROP_HEIGHT,
      { zoom: 1, offsetX: 0.9, offsetY: -0.9, rotation: 0 }
    );
    assert.equal(clamped.dx, 0);
    assert.equal(clamped.dy, -50);

    // Rotation 90° sur photo paysage (1000x600) -> devient portrait (600x1000)
    const rotated = computePhotoCropLayout(
      1000,
      600,
      STUDENT_PHOTO_CROP_WIDTH,
      STUDENT_PHOTO_CROP_HEIGHT,
      { zoom: 1, offsetX: 0, offsetY: 0, rotation: 90 }
    );
    assert.equal(rotated.drawW, 300);
    assert.equal(rotated.drawH, 500);
    assert.equal(rotated.rotation, 90);

    // Zoom borné au maximum autorisé
    const maxZoomed = computePhotoCropLayout(
      300,
      400,
      STUDENT_PHOTO_CROP_WIDTH,
      STUDENT_PHOTO_CROP_HEIGHT,
      { zoom: 10, offsetX: 0, offsetY: 0, rotation: 0 }
    );
    assert.equal(maxZoomed.scale, STUDENT_PHOTO_CROP_MAX_ZOOM);
  });

  it('permet de remonter une photo déjà cadrée trop bas (zoom automatique si la photo est déjà au ratio 3:4)', () => {
    // Photo déjà exactement 300x400 avec le visage trop bas
    const initial = createDefaultPhotoCropState();
    const lifted = nudgePhotoCropVertical(
      300,
      400,
      STUDENT_PHOTO_CROP_WIDTH,
      STUDENT_PHOTO_CROP_HEIGHT,
      initial,
      'up'
    );
    assert.ok(lifted.zoom > 1, 'Doit zoomer légèrement pour offrir de la marge verticale');
    assert.ok(lifted.offsetY < 0, 'offsetY négatif décale l’image vers le haut pour remonter le visage');

    const lowered = nudgePhotoCropVertical(
      300,
      400,
      STUDENT_PHOTO_CROP_WIDTH,
      STUDENT_PHOTO_CROP_HEIGHT,
      lifted,
      'down'
    );
    assert.ok(lowered.offsetY > lifted.offsetY);
  });
});

describe('Export & import Excel avec photos intégrées dans la colonne Photo (sans CSV)', () => {
  it('intègre réellement les photos dans la colonne Photo (.xlsx OOXML valide) et les réimporte sans perte', () => {
    const base = getSeedDatabase();
    const tinyJpeg =
      'data:image/jpeg;base64,' +
      Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0xff, 0xd9]).toString('base64');
    const tinyPng =
      'data:image/png;base64,' +
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x00]).toString('base64');

    const enriched = enrichInscriptions(base).slice(0, 3);
    enriched[0] = { ...enriched[0], photo: tinyJpeg };
    enriched[1] = { ...enriched[1], photo: '' };
    enriched[2] = { ...enriched[2], photo: tinyPng };

    const xlsxBytes = buildStudentsExcelBuffer(enriched, formatDateFR);
    const arrayBuf = xlsxBytes.buffer.slice(
      xlsxBytes.byteOffset,
      xlsxBytes.byteOffset + xlsxBytes.byteLength
    ) as ArrayBuffer;

    // 1. Vérifie la structure OOXML interne (médias, drawing, rels, ordre ECMA-376)
    const CFB = (XLSX as unknown as { CFB?: typeof XLSX.CFB; default?: { CFB?: typeof XLSX.CFB } }).CFB
      ?? (XLSX as unknown as { default?: { CFB?: typeof XLSX.CFB } }).default!.CFB!;
    const cfb = CFB.read(xlsxBytes, { type: 'array' });
    assert.ok(CFB.find(cfb, '/xl/media/image1.jpg'));
    assert.ok(CFB.find(cfb, '/xl/media/image2.png'));
    const drawingXml = Buffer.from(
      CFB.find(cfb, '/xl/drawings/drawing1.xml').content
    ).toString('utf8');
    assert.ok(drawingXml.includes('<xdr:col>0</xdr:col>'));
    assert.ok(drawingXml.includes('<xdr:row>1</xdr:row>')); // ligne 2 Excel (étudiant 0)
    assert.ok(drawingXml.includes('<xdr:row>3</xdr:row>')); // ligne 4 Excel (étudiant 2)
    assert.ok(!drawingXml.includes('<xdr:row>2</xdr:row>')); // étudiant 1 sans photo

    const sheetXml = Buffer.from(
      CFB.find(cfb, '/xl/worksheets/sheet1.xml').content
    ).toString('utf8');
    const drawingPos = sheetXml.indexOf('<drawing r:id="');
    const ignoredPos = sheetXml.indexOf('</ignoredErrors>');
    assert.ok(drawingPos > 0);
    if (ignoredPos > 0) {
      assert.ok(
        drawingPos > ignoredPos,
        '<drawing> doit apparaître après </ignoredErrors> (ordre strict ECMA-376)'
      );
    }

    const contentTypes = Buffer.from(
      CFB.find(cfb, '/[Content_Types].xml').content
    ).toString('utf8');
    assert.ok(contentTypes.includes('/xl/drawings/drawing1.xml'));

    // 2. Vérifie l'extraction directe des photos par ligne
    const extracted = extractExcelSheetPhotos(arrayBuf, 'Etudiants');
    assert.equal(extracted.get(1), tinyJpeg);
    assert.equal(extracted.has(2), false);
    assert.equal(extracted.get(3), tinyPng);

    // 3. Vérifie le round-trip complet Export Excel -> Import Excel sur base vide
    const emptyDb = createEmptyDatabase();
    const parsed = parseExcelWorkbook(arrayBuf, 'Etudiants', emptyDb);
    assert.equal(parsed.length, 3);
    assert.equal(parsed[0].photo, tinyJpeg);
    assert.equal(parsed[1].photo, undefined);
    assert.equal(parsed[2].photo, tinyPng);

    const imported = commitExcelImport(emptyDb, parsed, 'skip_existing_inscription');
    assert.equal(imported.importedCount, 3);
    assert.equal(imported.nextDb.etudiants[0].photo, tinyJpeg);
    assert.equal(imported.nextDb.etudiants[1].photo, undefined);
    assert.equal(imported.nextDb.etudiants[2].photo, tinyPng);
  });

  it("ne contient plus aucune option d'import/export CSV dans le code source", () => {
    const walk = (dir: string): string[] => {
      const files: string[] = [];
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) files.push(...walk(full));
        else if (/\.(ts|tsx)$/.test(entry.name)) files.push(full);
      }
      return files;
    };
    const srcFiles = walk(path.resolve('src'));
    for (const file of srcFiles) {
      const content = fs.readFileSync(file, 'utf8');
      assert.equal(
        /\bcsv\b|\.csv/i.test(content),
        false,
        `Référence CSV inattendue dans ${file}`
      );
    }
  });
});

describe('Mode silencieux (sans notifications de changement) & masquage WAMP/MySQL dans l’interface', () => {
  it('ne déclenche aucune notification toast de succès lors des ajouts, modifications ou synchronisations', () => {
    const appSrc = fs.readFileSync(path.resolve('src/App.tsx'), 'utf8');
    assert.equal(
      /pushToast\(\s*['"]success['"]/.test(appSrc),
      false,
      'App.tsx ne doit déclencher aucun toast de succès lors des changements/ajouts/modifications'
    );
  });

  it("n'affiche nulle part WAMP, MySQL, phpMyAdmin, MariaDB ou Apache dans l'interface utilisateur ni dans les erreurs API", () => {
    const uiFiles = [
      path.resolve('src/App.tsx'),
      path.resolve('index.html'),
      ...fs
        .readdirSync(path.resolve('src/components'))
        .filter((f) => /\.(ts|tsx)$/.test(f))
        .map((f) => path.resolve('src/components', f)),
    ];

    // Vérifie les textes JSX et chaînes littérales affichables dans l'UI
    const forbiddenVisible = /\b(WampServer|WAMP|MySQL|phpMyAdmin|MariaDB|Apache)\b/i;
    for (const file of uiFiles) {
      const src = fs.readFileSync(file, 'utf8');
      const stringLiterals =
        src.match(/'[^'\n\\]*(?:\\.[^'\n\\]*)*'|"[^"\n\\]*(?:\\.[^"\n\\]*)*"|`[^`\n\\]*(?:\\.[^`\n\\]*)*`/g) ??
        [];
      for (const lit of stringLiterals) {
        assert.equal(
          forbiddenVisible.test(lit),
          false,
          `Texte technique exposé (${lit}) dans ${file}`
        );
      }
      const jsxTagRe = /<[A-Za-z][A-Za-z0-9.]*(?:\s[^<>]*)?>([^<>{}]+)<\//g;
      let jsxMatch: RegExpExecArray | null;
      while ((jsxMatch = jsxTagRe.exec(src)) !== null) {
        const text = jsxMatch[1];
        assert.equal(
          forbiddenVisible.test(text),
          false,
          `Texte JSX technique exposé (${text.trim()}) dans ${file}`
        );
      }
    }

    // Vérifie le durcissement anti-fingerprinting de l'API PHP
    const php = fs.readFileSync(path.resolve('deploy/wamp/api/index.php'), 'utf8');
    assert.ok(php.includes("header_remove('X-Powered-By')"));
    assert.ok(php.includes("header('X-Content-Type-Options: nosniff')"));
    assert.equal(
      /fail\([^;]*(WampServer|phpMyAdmin|getMessage\(\))/.test(php),
      false,
      "deploy/wamp/api/index.php ne doit jamais renvoyer WampServer, phpMyAdmin ou getMessage() dans fail()"
    );
  });
});

describe('Surveillance continue de la connexion & page de blocage dédiée (partie WAMP uniquement)', () => {
  it('détecte la disponibilité ou indisponibilité serveur (503, erreur réseau, timeout, reprise sur retry)', async () => {
    const origFetch = globalThis.fetch;
    try {
      // 1. Serveur joignable -> ok: true + revision
      globalThis.fetch = (async () =>
        new Response(JSON.stringify({ ok: true, revision: 'rev-live-1' }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        })) as typeof fetch;

      const alive = await checkWampServerConnection(1000);
      assert.deepEqual(alive, { ok: true, revision: 'rev-live-1' });

      // 2. Serveur / base indisponible (HTTP 503) -> ok: false
      globalThis.fetch = (async () =>
        new Response(JSON.stringify({ ok: false, error: 'Service indisponible' }), {
          status: 503,
          headers: { 'Content-Type': 'application/json' },
        })) as typeof fetch;

      const down503 = await probeWampServerAvailability({
        retries: 1,
        retryDelayMs: 5,
        timeoutMs: 500,
      });
      assert.deepEqual(down503, { ok: false });

      // 3. Coupure réseau (fetch rejette) -> ok: false
      globalThis.fetch = (async () => {
        throw new TypeError('Failed to fetch');
      }) as typeof fetch;

      const downNet = await probeWampServerAvailability({
        retries: 1,
        retryDelayMs: 5,
        timeoutMs: 500,
      });
      assert.deepEqual(downNet, { ok: false });

      // 4. Micro-coupure transitoire (1er essai échoue, 2e réussit) -> ok: true
      let calls = 0;
      globalThis.fetch = (async () => {
        calls++;
        if (calls === 1) {
          throw new TypeError('Temporary glitch');
        }
        return new Response(JSON.stringify({ ok: true, revision: 'rev-recovered' }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }) as typeof fetch;

      const recovered = await probeWampServerAvailability({
        retries: 1,
        retryDelayMs: 5,
        timeoutMs: 500,
      });
      assert.deepEqual(recovered, { ok: true, revision: 'rev-recovered' });
      assert.equal(calls, 2);
    } finally {
      globalThis.fetch = origFetch;
    }
  });

  it("verrouille l'accès dans App.tsx sur perte de connexion et génère indisponible.html + sw.js dans deploy/wamp uniquement", () => {
    const appSrc = fs.readFileSync(path.resolve('src/App.tsx'), 'utf8');
    assert.ok(appSrc.includes('lockAccessForServerOutage'));
    assert.ok(appSrc.includes("window.addEventListener('offline', handleOffline)"));
    assert.ok(appSrc.includes('probeWampServerAvailability'));
    assert.ok(appSrc.includes('<ServerUnavailablePage'));
    assert.ok(appSrc.includes("navigator.serviceWorker.register('./sw.js'"));

    const unavailablePath = path.resolve('deploy/wamp/indisponible.html');
    const swPath = path.resolve('deploy/wamp/sw.js');
    assert.ok(fs.existsSync(unavailablePath), 'deploy/wamp/indisponible.html doit exister');
    assert.ok(fs.existsSync(swPath), 'deploy/wamp/sw.js doit exister');

    // Partie WAMP uniquement : ne doit pas être copié dans dist/
    assert.equal(fs.existsSync(path.resolve('dist/indisponible.html')), false);
    assert.equal(fs.existsSync(path.resolve('dist/sw.js')), false);

    const unavailableHtml = fs.readFileSync(unavailablePath, 'utf8');
    const swJs = fs.readFileSync(swPath, 'utf8');
    const forbidden = /\b(WampServer|WAMP|MySQL|phpMyAdmin|MariaDB|Apache)\b/i;

    assert.equal(forbidden.test(unavailableHtml), false);
    assert.equal(forbidden.test(swJs), false);
    assert.ok(unavailableHtml.includes('./api/version'));
    assert.ok(unavailableHtml.includes("window.location.replace('./')"));
    assert.ok(swJs.includes("if (url.pathname.includes('/api/')) return;"));
    assert.ok(swJs.includes("const FALLBACK_PAGE = './indisponible.html';"));
  });
});

describe('Options Excel : export et import avec ou sans photos', () => {
  it('exporte sans colonne Photo ni média quand includePhotos=false, et ignore les photos à l’import quand includePhotos=false', () => {
    const db = loadDatabase();
    const enriched = enrichInscriptions(db).slice(0, 2);
    const pngBase64 =
      'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
    enriched[0] = { ...enriched[0], photo: pngBase64 };

    // 1. Export avec photos (défaut = true)
    const bytesWithPhotos = buildStudentsExcelBuffer(enriched, formatDateFR, true);
    const abWithPhotos = bytesWithPhotos.buffer.slice(
      bytesWithPhotos.byteOffset,
      bytesWithPhotos.byteOffset + bytesWithPhotos.byteLength
    ) as ArrayBuffer;
    const wbWithPhotos = XLSX.read(abWithPhotos, { type: 'array' });
    const headersWithPhotos = XLSX.utils.sheet_to_json<unknown[]>(
      wbWithPhotos.Sheets[wbWithPhotos.SheetNames[0]],
      { header: 1 }
    )[0] as string[];
    assert.equal(headersWithPhotos[0], 'Photo');

    // Vérifie l'alignement vertical centré dans xl/styles.xml et sheet1.xml
    const cfbApi =
      (XLSX as unknown as { CFB?: typeof XLSX.CFB; default?: { CFB?: typeof XLSX.CFB } }).CFB ??
      (XLSX as unknown as { default?: { CFB?: typeof XLSX.CFB } }).default?.CFB;
    assert.ok(cfbApi, 'CFB doit être disponible');
    const cfb = cfbApi.read(bytesWithPhotos, { type: 'array' });
    const stylesEntry = cfbApi.find(cfb, '/xl/styles.xml');
    const sheetEntry = cfbApi.find(cfb, '/xl/worksheets/sheet1.xml');
    const stylesText = new TextDecoder().decode(stylesEntry?.content as Uint8Array);
    const sheetText = new TextDecoder().decode(sheetEntry?.content as Uint8Array);
    assert.ok(stylesText.includes('<alignment vertical="center"/>'));
    assert.ok(sheetText.includes('s="1"'));

    // 2. Export sans photos (includePhotos = false)
    const bytesWithoutPhotos = buildStudentsExcelBuffer(enriched, formatDateFR, false);
    const abWithoutPhotos = bytesWithoutPhotos.buffer.slice(
      bytesWithoutPhotos.byteOffset,
      bytesWithoutPhotos.byteOffset + bytesWithoutPhotos.byteLength
    ) as ArrayBuffer;
    const wbWithoutPhotos = XLSX.read(abWithoutPhotos, { type: 'array' });
    const headersWithoutPhotos = XLSX.utils.sheet_to_json<unknown[]>(
      wbWithoutPhotos.Sheets[wbWithoutPhotos.SheetNames[0]],
      { header: 1 }
    )[0] as string[];
    assert.notEqual(headersWithoutPhotos[0], 'Photo');
    assert.equal(headersWithoutPhotos.includes('Photo'), false);

    // 3. Import avec photos vs sans photos sur le classeur contenant une photo
    const parsedWithPhotos = parseExcelWorkbook(abWithPhotos, undefined, createEmptyDatabase(), {
      includePhotos: true,
    });
    assert.ok(parsedWithPhotos[0].photo?.startsWith('data:image/png;base64,'));

    const parsedWithoutPhotos = parseExcelWorkbook(abWithPhotos, undefined, createEmptyDatabase(), {
      includePhotos: false,
    });
    assert.equal(parsedWithoutPhotos[0].photo, undefined);
  });
});

describe('Paramétrage Carte étudiant Recto / Verso (grille 2 par ligne & données verso)', () => {
  it('fournit les réglages par défaut recto/verso et respecte l’ordre exact ligne.colonne', () => {
    const tpl = mergeDocumentTemplate('carte', {});
    assert.equal(tpl.card.frontLayout, '2col');
    assert.equal(tpl.card.backLayout, '1col');
    assert.deepEqual(tpl.card.frontFields, DEFAULT_CARD_FRONT_FIELDS);
    assert.deepEqual(tpl.card.backFields, DEFAULT_CARD_BACK_FIELDS);
    assert.ok(tpl.card.frontFields.length >= 8);
    assert.ok(tpl.card.backFields.length >= 9);

    const db = getSeedDatabase();
    const record = {
      ...enrichInscriptions(db)[0],
      numeroCin: '501 000 000 001',
      dateNaissance: '2003-05-12',
      lieuNaissance: 'Toliara',
      telephone: '034 11 222 33',
      email: 'etudiant@univ-toliara.mg',
      adresse: 'Maninday, Toliara',
    };

    // Inversion d'un champ de 3e ligne (index 4 -> 3.1) vers la 1re ligne (index 0 -> 1.1)
    const reorderedBack = [...DEFAULT_CARD_BACK_FIELDS];
    [reorderedBack[0], reorderedBack[4]] = [reorderedBack[4], reorderedBack[0]];

    const visibleBack = getVisibleCardBackFields(record, reorderedBack);
    assert.ok(visibleBack.length >= 2);
    assert.equal(visibleBack[0].id, reorderedBack[0]);

    const visibleFront = getVisibleCardFrontFields(record, [
      'mention',
      'niveau',
      'numInscription',
      'annee',
    ]);
    assert.deepEqual(
      visibleFront.map((f) => f.id),
      ['mention', 'niveau', 'numInscription', 'annee']
    );
  });

  it('respecte les coordonnées saisies manuellement (ex. 3.3) sans faire remonter les champs dans les espaces libres au-dessus', () => {
    const db = getSeedDatabase();
    const record = {
      ...enrichInscriptions(db)[0],
      numeroCin: '',
      numInscription: '250099',
      dateNaissance: '2003-05-12',
      lieuNaissance: 'Toliara',
      telephone: '034 11 222 33',
      email: 'etudiant@univ-toliara.mg',
      adresse: 'Maninday, Toliara',
    };

    assert.deepEqual(parseCardFieldCoordinate('3.3', 0, '2col'), { row: 3, col: 3 });
    assert.deepEqual(parseCardFieldCoordinate('2,1', 0, '2col'), { row: 2, col: 1 });

    const fieldIds = [
      'numInscription',
      'numeroCin',
      'telephone',
      'email',
      'adresse',
    ];
    const positions: Record<string, string> = {
      numInscription: '1.1',
      numeroCin: '1.2', // vide pour cet étudiant -> la case 1.2 reste vide
      // ligne 2 volontairement laissée vide
      telephone: '3.1',
      email: '3.2',
      adresse: '3.3',
    };

    const rows = buildCardFieldGridRows(record, fieldIds, positions, '2col');
    assert.equal(rows.length, 3);
    assert.equal(rows[0].columnCount, 2);
    assert.equal(rows[0].cellsByCol[0].items[0].id, 'numInscription');
    assert.equal(rows[0].cellsByCol[0].items[0].empty, false);
    assert.equal(rows[0].cellsByCol[1].items[0].id, 'numeroCin');
    assert.equal(rows[0].cellsByCol[1].items[0].empty, true);

    // Ligne 2 vide préservée : les champs de la ligne 3 ne remontent pas en ligne 2
    assert.equal(rows[1].rowNumber, 2);
    assert.equal(
      rows[1].cellsByCol.every((c) => c.items.length === 0),
      true
    );

    // Ligne 3 étendue à 3 colonnes (3.1, 3.2, 3.3)
    assert.equal(rows[2].rowNumber, 3);
    assert.equal(rows[2].columnCount, 3);
    assert.equal(rows[2].cellsByCol[0].items[0].id, 'telephone');
    assert.equal(rows[2].cellsByCol[1].items[0].id, 'email');
    assert.equal(rows[2].cellsByCol[2].items[0].id, 'adresse');

    assert.deepEqual(
      sortCardFieldIdsByPosition(
        ['adresse', 'telephone', 'numeroCin', 'numInscription', 'email'],
        positions,
        '2col'
      ),
      ['numInscription', 'numeroCin', 'telephone', 'email', 'adresse']
    );

    assert.equal(nextCardFieldCoordinate(fieldIds, positions, '2col'), '4.1');
  });

  it('gère les titres déplacables/supprimables, lignes modifiables et styles libres sur la carte étudiant (Recto / Verso)', () => {
    const base = mergeDocumentTemplate('carte', {});

    // 1. Titres résolus par défaut : 2 lignes au recto, 1 ligne au verso
    const frontDefaults = getResolvedCardTitleLines(base, 'front');
    assert.equal(frontDefaults.length, 2);
    assert.equal(frontDefaults[0].id, 'ct_front_1');
    assert.equal(frontDefaults[1].id, 'ct_front_2');
    const backDefaults = getResolvedCardTitleLines(base, 'back');
    assert.equal(backDefaults.length, 1);
    assert.equal(backDefaults[0].id, 'ct_back_1');

    // 2. Modification, déplacement X/Y, réordonnancement et ajout d'une ligne titre recto
    const reorderedFront = [
      { ...frontDefaults[1], text: 'CARTE ÉTUDIANT PRO', offsetX: 12, offsetY: -4 },
      { ...frontDefaults[0], text: 'Université de Toliara' },
      {
        id: 'ctl_custom_1',
        side: 'front' as const,
        text: 'Année {{annee_scolaire}}',
        fontFamily: 'Arial',
        fontSize: 7,
        bold: false,
        italic: true,
        underline: false,
        uppercase: false,
        align: 'left' as const,
        offsetX: 4,
        offsetY: 2,
      },
    ];
    const withUpdatedFront = updateTemplateCardTitleLines(base, 'front', reorderedFront);
    assert.equal(withUpdatedFront.header.line4, 'Université de Toliara');
    assert.equal(withUpdatedFront.texts.title, 'CARTE ÉTUDIANT PRO');
    assert.equal(getResolvedCardTitleLines(withUpdatedFront, 'front').length, 3);

    // 3. Suppression complète des titres recto conservée après mergeDocumentTemplate
    const withoutFrontTitles = updateTemplateCardTitleLines(withUpdatedFront, 'front', []);
    assert.deepEqual(getResolvedCardTitleLines(withoutFrontTitles, 'front'), []);
    const mergedEmpty = mergeDocumentTemplate('carte', withoutFrontTitles);
    assert.deepEqual(getResolvedCardTitleLines(mergedEmpty, 'front'), []);

    // 4. Lignes modifiables (extraLines) et styles/positions libres (elementStyles) conservés au merge
    const withExtras = {
      ...withUpdatedFront,
      card: {
        ...withUpdatedFront.card,
        showFooter: false,
        extraLines: [
          {
            id: 'cel_1',
            side: 'front' as const,
            text: 'Boursier : Oui',
            fontFamily: 'Arial',
            fontSize: 7,
            bold: true,
            italic: false,
            underline: false,
            uppercase: false,
            align: 'left' as const,
            offsetX: 6,
            offsetY: -2,
          },
        ],
        elementStyles: {
          studentName: { fontSize: 12, uppercase: true, offsetX: 10, offsetY: 4 },
        },
      },
    };
    const mergedWithExtras = mergeDocumentTemplate('carte', withExtras);
    assert.equal(mergedWithExtras.card.showFooter, false);
    assert.equal(mergedWithExtras.card.extraLines?.length, 1);
    assert.equal(mergedWithExtras.card.extraLines?.[0].offsetX, 6);
    assert.equal(mergedWithExtras.card.elementStyles?.studentName?.offsetX, 10);
  });

  it('résout automatiquement le nom et la signature du Chef de la Scolarité depuis la table Années pour chaque carte', () => {
    const db = getSeedDatabase();
    const firstAnnee = db.annees[0];
    assert.ok(firstAnnee);
    const sigPng = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
    const secondAnneeId = Math.max(...db.annees.map((a) => a.id)) + 1;
    const secondAnneeLabel = '2099-2100';

    const nextDb = {
      ...db,
      annees: [
        ...db.annees.map((a) =>
          a.id === firstAnnee.id
            ? { ...a, chefScolariteNom: 'ANDRIA Paul', chefScolariteSignature: sigPng }
            : a
        ),
        { id: secondAnneeId, annee: secondAnneeLabel },
      ],
      inscriptions: [
        ...db.inscriptions,
        {
          ...db.inscriptions[0],
          id: Math.max(...db.inscriptions.map((i) => i.id)) + 1,
          idAnnee: secondAnneeId,
          reference: 'REF-2099-1',
          numInscription: '2099-001',
        },
      ],
    };

    const enrichedFirst = enrichInscriptions(nextDb, firstAnnee.annee)[0];
    assert.equal(enrichedFirst.chefScolariteNom, 'ANDRIA Paul');
    assert.equal(enrichedFirst.chefScolariteSignature, sigPng);

    // Le modèle a un repli, mais l'année renseignée dans Tables de saisie -> Années reste prioritaire
    const tplWithFallback = mergeDocumentTemplate('carte', {
      signature: {
        ...DEFAULT_DOCUMENT_TEMPLATES.carte.signature,
        name: 'Repli Modèle',
        imageUrl: '/assets/fallback-sig.png',
      },
    });

    const resolvedFromYear = getResolvedCardSignature(enrichedFirst, tplWithFallback);
    assert.equal(resolvedFromYear.name, 'ANDRIA Paul');
    assert.equal(resolvedFromYear.imageUrl, sigPng);
    assert.equal(resolvedFromYear.nameSource, 'annee');
    assert.equal(resolvedFromYear.imageSource, 'annee');

    // Pour une année sans signataire configuré, le repli du modèle s'applique
    const enrichedSecond = enrichInscriptions(nextDb, secondAnneeLabel)[0];
    assert.equal(enrichedSecond.chefScolariteNom, '');
    const resolvedFallback = getResolvedCardSignature(enrichedSecond, tplWithFallback);
    assert.equal(resolvedFallback.name, 'Repli Modèle');
    assert.equal(resolvedFallback.imageUrl, '/assets/fallback-sig.png');
    assert.equal(resolvedFallback.nameSource, 'template');
    assert.equal(resolvedFallback.imageSource, 'template');

    // getSampleInscription(db, anneeActive) sélectionne l'année active
    const sampleFirst = getSampleInscription(nextDb, firstAnnee.annee);
    assert.equal(sampleFirst.annee, firstAnnee.annee);
    assert.equal(sampleFirst.chefScolariteNom, 'ANDRIA Paul');
  });

  it('gère l’alignement justifié / remplissage forcé et le maintien des champs vides configurés sur la carte', () => {
    const tpl = mergeDocumentTemplate('carte', {});
    assert.equal(tpl.card.showEmptyFields, true);

    const db = getSeedDatabase();
    const enriched = enrichInscriptions(db)[0];
    // Étudiant sans CIN ni téléphone
    const recordEmpty = {
      ...enriched,
      numeroCin: '',
      telephone: '',
    };

    const rows = buildCardFieldGridRows(
      recordEmpty,
      ['numeroCin', 'telephone', 'dateNaissance'],
      { numeroCin: '1.1', telephone: '1.2', dateNaissance: '2.1' },
      '2col'
    );

    assert.equal(rows.length, 2);
    const col1 = rows[0].cellsByCol[0];
    const col2 = rows[0].cellsByCol[1];
    assert.equal(col1.items[0].id, 'numeroCin');
    assert.equal(col1.items[0].empty, true);
    assert.equal(col2.items[0].id, 'telephone');
    assert.equal(col2.items[0].empty, true);

    // Titres de carte avec alignement 'justify'
    const tplWithJustify = mergeDocumentTemplate('carte', {
      card: {
        ...DEFAULT_DOCUMENT_TEMPLATES.carte.card,
        frontTitleLines: [
          {
            id: 'ct_front_1',
            text: 'UNIVERSITÉ DE TOLIARA',
            side: 'front',
            fontFamily: 'Arial',
            fontSize: 9,
            bold: true,
            italic: false,
            underline: false,
            uppercase: true,
            align: 'justify',
          },
        ],
      },
    });

    const lines = getResolvedCardTitleLines(tplWithJustify, 'front');
    assert.equal(lines[0].align, 'justify');

    // Création d'année universitaire avec signataire et signature
    const createdYearRes = createAcademicYear(db, '2029-2030', {
      chefScolariteNom: 'RAKOTO Jean',
      chefScolariteSignature: 'data:image/png;base64,AA==',
    });
    assert.equal(createdYearRes.created, true);
    assert.equal(createdYearRes.annee.chefScolariteNom, 'RAKOTO Jean');
    assert.equal(
      createdYearRes.annee.chefScolariteSignature,
      'data:image/png;base64,AA=='
    );
  });
});

describe('Redimensionnement des zones (width / height)', () => {
  it('conserve les dimensions personnalisées des zones de la carte et du certificat après fusion', () => {
    const mergedCard = mergeDocumentTemplate('carte', {
      card: {
        ...DEFAULT_DOCUMENT_TEMPLATES.carte.card,
        elementStyles: {
          signature: {
            offsetX: -12,
            offsetY: 4,
            width: 148,
            height: 62,
          },
          photo: {
            width: 96,
            height: 118,
          },
        },
        extraLines: [
          {
            id: 'extra_1',
            text: 'Mention spéciale',
            side: 'back',
            fontFamily: 'Arial',
            fontSize: 7,
            bold: false,
            italic: false,
            underline: false,
            uppercase: false,
            align: 'left',
            offsetX: 6,
            offsetY: -2,
            width: 160,
            height: 24,
          },
        ],
      },
    });

    assert.equal(mergedCard.card.elementStyles?.signature?.width, 148);
    assert.equal(mergedCard.card.elementStyles?.signature?.height, 62);
    assert.equal(mergedCard.card.elementStyles?.signature?.offsetX, -12);
    assert.equal(mergedCard.card.elementStyles?.photo?.width, 96);
    assert.equal(mergedCard.card.elementStyles?.photo?.height, 118);
    assert.equal(mergedCard.card.extraLines?.[0]?.width, 160);
    assert.equal(mergedCard.card.extraLines?.[0]?.height, 24);

    const mergedCert = mergeDocumentTemplate('certificat', {
      layout: {
        ...DEFAULT_DOCUMENT_TEMPLATES.certificat.layout,
        elementStyles: {
          signature: {
            offsetX: -20,
            offsetY: 10,
            width: 310,
            height: 145,
          },
        },
        freeZones: [
          {
            id: 'fz_1',
            label: 'Note libre',
            text: 'Texte test',
            position: 'body',
            align: 'left',
            enabled: true,
            width: 420,
            height: 90,
          },
        ],
      },
    });

    assert.equal(mergedCert.layout.elementStyles?.signature?.width, 310);
    assert.equal(mergedCert.layout.elementStyles?.signature?.height, 145);
    assert.equal(mergedCert.layout.freeZones?.[0]?.width, 420);
    assert.equal(mergedCert.layout.freeZones?.[0]?.height, 90);

    const mergedCardLabels = mergeDocumentTemplate('carte', {
      card: {
        ...DEFAULT_DOCUMENT_TEMPLATES.carte.card,
        fieldLabels: {
          studentName: 'Nom & Prénoms',
          dateNaissance: 'Né(e) le',
          headerYearLabel: 'A.U.',
        },
      },
    });
    assert.equal(mergedCardLabels.card.fieldLabels?.studentName, 'Nom & Prénoms');
    assert.equal(mergedCardLabels.card.fieldLabels?.dateNaissance, 'Né(e) le');
    assert.equal(mergedCardLabels.card.fieldLabels?.headerYearLabel, 'A.U.');
  });
});

describe('Sélection épinglée en tête de liste pendant la recherche', () => {
  it('garde les étudiants cochés en tête dans leur ordre exact même quand une recherche ne les inclut plus', () => {
    const db = getSeedDatabase();
    const all = enrichInscriptions(db);
    assert.ok(all.length >= 10);

    const first = all[5];
    const second = all[2];
    const selected = new Set<number>([first.idInscription, second.idInscription]);

    // Recherche qui exclut complètement `first` et `second`
    const filteredOther = all.slice(0, 2);
    const res1 = splitPinnedAndUnselectedInscriptions(all, filteredOther, selected);
    assert.deepEqual(
      res1.pinnedSelectedRows.map((r) => r.idInscription),
      [first.idInscription, second.idInscription]
    );
    assert.deepEqual(
      res1.unselectedFilteredRows.map((r) => r.idInscription),
      filteredOther.map((r) => r.idInscription)
    );

    // Recherche qui inclut aussi `second` : aucun doublon et l'ordre épinglé ne bouge pas
    const filteredMixed = [all[0], second, all[1]];
    const res2 = splitPinnedAndUnselectedInscriptions(all, filteredMixed, selected);
    assert.deepEqual(
      res2.pinnedSelectedRows.map((r) => r.idInscription),
      [first.idInscription, second.idInscription]
    );
    assert.deepEqual(
      res2.unselectedFilteredRows.map((r) => r.idInscription),
      [all[0].idInscription, all[1].idInscription]
    );

    // Recherche sans aucun résultat : les cochés restent épinglés en tête
    const resEmpty = splitPinnedAndUnselectedInscriptions(all, [], selected);
    assert.deepEqual(
      resEmpty.pinnedSelectedRows.map((r) => r.idInscription),
      [first.idInscription, second.idInscription]
    );
    assert.equal(resEmpty.unselectedFilteredRows.length, 0);
  });

  it('conserve la sélection active et ajoute automatiquement le dernier ajout', () => {
    const db = getSeedDatabase();
    const existingSelection = new Set<number>([
      db.inscriptions[0].id,
      db.inscriptions[1].id,
    ]);

    // Ajout d'une nouvelle inscription : détectée et ajoutée à la sélection sans perdre les précédentes
    const nextDb = structuredClone(db);
    const newId = Math.max(...db.inscriptions.map((i) => i.id)) + 1;
    nextDb.inscriptions.push({
      ...db.inscriptions[0],
      id: newId,
      reference: '999999',
    });
    const addedIds = findAddedInscriptionIds(db, nextDb);
    assert.deepEqual(addedIds, [newId]);

    const afterAdd = mergeSelectedInscriptionIds(existingSelection, addedIds);
    assert.deepEqual(Array.from(afterAdd), [
      db.inscriptions[0].id,
      db.inscriptions[1].id,
      newId,
    ]);
  });
});

describe("Capture photo native sur téléphone (caméra arrière / dos et selfie)", () => {
  it("détecte les smartphones et tablettes pour ouvrir directement l'appareil photo natif", () => {
    // Smartphone Android classique
    assert.equal(
      shouldUseNativeCameraCapture({
        userAgent:
          'Mozilla/5.0 (Linux; Android 14; SM-S918B) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36',
        maxTouchPoints: 5,
        coarsePointer: true,
        viewportWidth: 390,
      }),
      true
    );

    // Smartphone Android en mode « Version ordinateur » (UA desktop mais pointeur tactile grossier)
    assert.equal(
      shouldUseNativeCameraCapture({
        userAgent:
          'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
        maxTouchPoints: 5,
        coarsePointer: true,
        viewportWidth: 980,
      }),
      true
    );

    // iPhone Safari
    assert.equal(
      shouldUseNativeCameraCapture({
        userAgent:
          'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1',
        maxTouchPoints: 5,
        coarsePointer: true,
        viewportWidth: 390,
      }),
      true
    );

    // iPadOS (UA Macintosh + tactile)
    assert.equal(
      shouldUseNativeCameraCapture({
        userAgent:
          'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Safari/605.1.15',
        maxTouchPoints: 5,
        coarsePointer: true,
        viewportWidth: 1024,
      }),
      true
    );

    // Smartphone Android avec UA réduit (Client Hints navigator.userAgentData.mobile = true)
    assert.equal(
      shouldUseNativeCameraCapture({
        userAgent:
          'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
        userAgentDataMobile: true,
        maxTouchPoints: 0,
        coarsePointer: false,
        viewportWidth: 980,
      }),
      true
    );

    // Smartphone en mode desktop avec souris Bluetooth (any-pointer: coarse + écran < 1024)
    assert.equal(
      shouldUseNativeCameraCapture({
        userAgent:
          'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
        userAgentDataMobile: false,
        maxTouchPoints: 0,
        coarsePointer: false,
        anyCoarsePointer: true,
        viewportWidth: 980,
      }),
      true
    );

    // PC de bureau / portable Windows classique (souris / pavé tactile)
    assert.equal(
      shouldUseNativeCameraCapture({
        userAgent:
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
        maxTouchPoints: 0,
        coarsePointer: false,
        viewportWidth: 1366,
      }),
      false
    );

    // PC portable Windows avec écran tactile mais pointeur principal précis (souris/touchpad)
    assert.equal(
      shouldUseNativeCameraCapture({
        userAgent:
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
        maxTouchPoints: 10,
        coarsePointer: false,
        viewportWidth: 1366,
      }),
      false
    );
  });

  it("expose un seul bouton 'Prendre une photo' ouvrant directement l'appareil photo natif (dos/selfie gérés dans l'application système) sans modale webcam sur téléphone", () => {
    const src = fs.readFileSync(
      path.resolve(process.cwd(), 'src/components/StudentPhotoField.tsx'),
      'utf8'
    );
    assert.ok(
      src.includes('capture="environment"'),
      "StudentPhotoField doit ouvrir directement l'appareil photo natif du système"
    );
    assert.ok(
      !src.includes('<span>Selfie</span>'),
      'Un seul bouton Prendre une photo doit être affiché (le choix dos/selfie est dans l’application appareil photo)'
    );
    assert.ok(
      src.includes('{!useNativeCamera && webcamOpen && ('),
      'La petite fenêtre webcam intégrée ne doit jamais être affichée sur téléphone/tablette'
    );
  });

  it("n'affiche ni tranches (150/tranche) ni pagination sur la liste des inscriptions", () => {
    const accueilSrc = fs.readFileSync(
      path.resolve(process.cwd(), 'src/components/AccueilView.tsx'),
      'utf8'
    );
    assert.doesNotMatch(
      accueilSrc,
      /Lot volumineux|CERT_CHUNK_SIZE|25 \/ page|Page \{safePage\}/
    );
  });

  it("n'expose ni la table Étudiants ni la table Inscriptions dans Tables de Saisie", () => {
    const tablesSrc = fs.readFileSync(
      path.resolve(process.cwd(), 'src/components/TablesSaisieView.tsx'),
      'utf8'
    );
    assert.doesNotMatch(
      tablesSrc,
      /\{\s*key:\s*'(?:etudiants|inscriptions)'/
    );
    assert.ok(tablesSrc.includes("{ key: 'annees', label: 'Années' }"));
    assert.ok(tablesSrc.includes("{ key: 'parcours', label: 'Parcours' }"));
  });
});

describe("Optimisation des requêtes réseau et SQL (suppression des requêtes inutiles)", () => {
  it("supprime les routes API inutilisées (/api/import, CRUD /api/students) et n'interroge plus OCTET_LENGTH(data) sur les MEDIUMBLOB", () => {
    const php = fs.readFileSync(
      path.resolve(process.cwd(), 'deploy/wamp/api/index.php'),
      'utf8'
    );
    assert.doesNotMatch(php, /\/api\/import\b/);
    assert.doesNotMatch(php, /\$path === '\/api\/students'/);
    assert.doesNotMatch(php, /#\/\^\/api\/students\/\(\\d\+\)\$#/);
    assert.doesNotMatch(php, /OCTET_LENGTH\(data\)/i);
    assert.ok(php.includes('function fetchDatabaseRevisionSnapshot(PDO $pdo): array'));
  });

  it("mémorise le repli index.php?route=... après un 404 pour éviter de doubler chaque requête", async () => {
    const origFetch = globalThis.fetch;
    const calledUrls: string[] = [];
    try {
      setWampMySqlModeOverride(true);
      globalThis.fetch = (async (input: RequestInfo | URL) => {
        const url = String(input);
        calledUrls.push(url);
        if (!url.includes('index.php')) {
          return new Response('<html>404 Not Found</html>', { status: 404 });
        }
        return new Response(JSON.stringify({ ok: true, revision: 'rev-memo-1' }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }) as typeof fetch;

      const rev1 = await fetchWampRevision(2000);
      assert.equal(rev1, 'rev-memo-1');
      // 1er appel : primaire (404) + repli (200) = 2 appels
      assert.equal(calledUrls.length, 2);

      const rev2 = await fetchWampRevision(2000);
      assert.equal(rev2, 'rev-memo-1');
      // 2e appel : va directement sur index.php?route=... = 1 seul appel supplémentaire
      assert.equal(calledUrls.length, 3);
      assert.ok(calledUrls[2].includes('index.php'));
    } finally {
      globalThis.fetch = origFetch;
      setWampMySqlModeOverride(null);
    }
  });

  it("regroupe les écritures rapides de réglages (scheduleWampSettingSave) en une seule requête POST", async () => {
    const origFetch = globalThis.fetch;
    const bodies: string[] = [];
    try {
      setWampMySqlModeOverride(true);
      globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
        bodies.push(String(init?.body ?? ''));
        return new Response(JSON.stringify({ ok: true }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }) as typeof fetch;

      scheduleWampSettingSave('active_annee', { annee: '2023-2024' }, 40);
      scheduleWampSettingSave('active_annee', { annee: '2024-2025' }, 40);
      scheduleWampSettingSave('active_annee', { annee: '2025-2026' }, 40);

      await new Promise((resolve) => setTimeout(resolve, 110));
      assert.equal(bodies.length, 1);
      assert.deepEqual(JSON.parse(bodies[0]), { annee: '2025-2026' });
    } finally {
      globalThis.fetch = origFetch;
      setWampMySqlModeOverride(null);
    }
  });

  it("suspend la surveillance réseau quand l'onglet est masqué et ne sauvegarde pas l'année avant connexion serveur", () => {
    const appSrc = fs.readFileSync(
      path.resolve(process.cwd(), 'src/App.tsx'),
      'utf8'
    );
    assert.ok(appSrc.includes("document.visibilityState === 'hidden'"));
    assert.ok(appSrc.includes("if (wampMode && wampStatus !== 'connected') return;"));
  });

  it("ne bascule pas la page active vers Inscriptions & Certificats lors d'un clic sur Imprimer (media print A4 < 1024px)", () => {
    assert.equal(MOBILE_SCREEN_MEDIA_QUERY, 'screen and (max-width: 1023px)');

    // Sur PC (previous=false), passer en aperçu d'impression ne doit jamais activer isMobile
    assert.equal(
      computeIsMobileScreen({
        screenMatches: true,
        printMatches: true,
        isPrinting: false,
        previous: false,
      }),
      false
    );
    assert.equal(
      computeIsMobileScreen({
        screenMatches: true,
        printMatches: false,
        isPrinting: true,
        previous: false,
      }),
      false
    );

    // Sur téléphone (previous=true), l'impression conserve isMobile=true
    assert.equal(
      computeIsMobileScreen({
        screenMatches: false,
        printMatches: true,
        isPrinting: true,
        previous: true,
      }),
      true
    );

    // Hors impression, la taille d'écran est respectée normalement
    assert.equal(
      computeIsMobileScreen({
        screenMatches: true,
        printMatches: false,
        isPrinting: false,
        previous: false,
      }),
      true
    );
    assert.equal(
      computeIsMobileScreen({
        screenMatches: false,
        printMatches: false,
        isPrinting: false,
        previous: true,
      }),
      false
    );

    const appSrc = fs.readFileSync(
      path.resolve(process.cwd(), 'src/App.tsx'),
      'utf8'
    );
    const accueilSrc = fs.readFileSync(
      path.resolve(process.cwd(), 'src/components/AccueilView.tsx'),
      'utf8'
    );
    const adminSrc = fs.readFileSync(
      path.resolve(process.cwd(), 'src/components/AdministrationView.tsx'),
      'utf8'
    );
    const tablesSrc = fs.readFileSync(
      path.resolve(process.cwd(), 'src/components/TablesSaisieView.tsx'),
      'utf8'
    );
    assert.ok(appSrc.includes('useIsMobileScreen'));
    assert.ok(appSrc.includes("const effectiveView: NavigationView = isMobile ? 'accueil' : activeView;"));
    assert.ok(appSrc.includes("ACTIVE_VIEW_STORAGE_KEY = 'portail_scolarite_uu_active_view_v1'"));
    assert.ok(appSrc.includes('if (isWindowPrinting()) return;'));
    assert.ok(appSrc.includes('getRegistrations'));
    assert.doesNotMatch(appSrc, /if \(isMobile\)[\s\S]{0,120}setActiveView\('accueil'\)/);
    assert.ok(accueilSrc.includes('useIsMobileScreen'));
    assert.ok(adminSrc.includes('triggerWindowPrint'));
    assert.ok(tablesSrc.includes('triggerWindowPrint'));
    assert.doesNotMatch(adminSrc, /window\.print\(/);
    assert.doesNotMatch(tablesSrc, /window\.print\(/);
    assert.doesNotMatch(appSrc, /matchMedia\(['"]\(max-width:\s*1023px\)['"]\)/);
    assert.doesNotMatch(accueilSrc, /matchMedia\(['"]\(max-width:\s*1023px\)['"]\)/);
  });

  it("maintient le verrou d'impression actif pendant la période de stabilisation post-afterprint", async () => {
    try {
      resetPrintViewportLockForTests();
      assert.equal(isWindowPrinting(), false);

      lockPrintViewport();
      assert.equal(isWindowPrinting(), true);

      schedulePrintViewportUnlock(45);
      // Immédiatement après afterprint, le verrou reste actif (évite le flash 794px -> 1440px de Chrome)
      assert.equal(isWindowPrinting(), true);

      await new Promise((resolve) => setTimeout(resolve, 90));
      assert.equal(isWindowPrinting(), false);
    } finally {
      resetPrintViewportLockForTests();
    }
  });
});

describe("Sauvegarde automatique avant importation (Excel & SQL) et logo de faculté sur la carte", () => {
  it("crée une archive pré-importation complète (Excel/SQL) et permet une restauration rapide annulant tous les ajouts", () => {
    const baseDb = getSeedDatabase();
    const initialStudents = baseDb.etudiants.length;
    const initialInscriptions = baseDb.inscriptions.length;

    const excelArchive = buildPreImportBackupArchive(baseDb, {
      kind: 'pre-import-excel',
      sourceFileName: 'etudiants_L1_2025.xlsx',
      anneeActive: '2025-2026',
      now: new Date('2026-12-03T10:30:00Z'),
    });
    assert.equal(excelArchive.scope, 'full');
    assert.equal(excelArchive.kind, 'pre-import-excel');
    assert.equal(excelArchive.sourceLabel, 'etudiants_L1_2025.xlsx');
    assert.equal(excelArchive.etudiantsCount, initialStudents);
    assert.equal(excelArchive.inscriptionsCount, initialInscriptions);
    assert.equal(isPreImportArchive(excelArchive), true);
    assert.match(excelArchive.fileName, /^auto-avant-import-excel-.*\.sql$/);

    const sqlArchive = buildPreImportBackupArchive(baseDb, {
      kind: 'pre-import-sql',
      sourceFileName: 'dump_externe.sql',
      anneeActive: '2025-2026',
    });
    assert.equal(sqlArchive.scope, 'full');
    assert.equal(sqlArchive.kind, 'pre-import-sql');
    assert.equal(isPreImportArchive(sqlArchive), true);

    // Simule l'ajout d'un étudiant importé par erreur puis la restauration rapide
    const mutatedDb = {
      ...baseDb,
      etudiants: [
        ...baseDb.etudiants,
        {
          id: 999999,
          nom: 'IMPORT_ERREUR',
          prenom: 'Test',
          dateNaissance: '2004-01-01',
          lieuNaissance: 'Toliara',
          sexe: 'M',
          telephone: '0340000000',
          numeroCin: '',
          dateCin: '',
          lieuDelivrance: '',
          nationalite: 'Malagasy',
          nomPere: '',
          nomMere: '',
        },
      ],
    };
    assert.equal(mutatedDb.etudiants.length, initialStudents + 1);

    const restored = importDatabaseSql(excelArchive.sql);
    assert.equal(restored.etudiants.length, initialStudents);
    assert.equal(restored.inscriptions.length, initialInscriptions);
    assert.equal(
      restored.etudiants.some((e) => e.nom === 'IMPORT_ERREUR'),
      false,
      "L'étudiant ajouté par erreur doit disparaître d'un seul clic à la restauration"
    );

    const importViewSrc = fs.readFileSync(
      path.resolve(process.cwd(), 'src/components/ImportationView.tsx'),
      'utf8'
    );
    const saveViewSrc = fs.readFileSync(
      path.resolve(process.cwd(), 'src/components/SauvegardeView.tsx'),
      'utf8'
    );
    assert.ok(importViewSrc.includes("kind: 'pre-import-excel'"));
    assert.ok(saveViewSrc.includes("kind: 'pre-import-sql'"));
    assert.ok(saveViewSrc.includes('isPreImportArchive'));
  });

  it("permet d'afficher et personnaliser le logo de la faculté sur la carte étudiant", () => {
    // 1. Logo spécifique défini sur la faculté dans Tables de saisie -> prioritaire
    assert.equal(
      resolveCardFacultyLogo(
        { faculteLogo: 'data:image/png;base64,FAC_CUSTOM' },
        { logoUrl: '/assets/logo-uu.jpg', secondaryLogoUrl: 'data:image/png;base64,FALLBACK' }
      ),
      'data:image/png;base64,FAC_CUSTOM'
    );

    // 2. Faculté sans logo propre (logo-uu par défaut) -> utilise le logo de secours du modèle carte
    assert.equal(
      resolveCardFacultyLogo(
        { faculteLogo: '/assets/logo-uu.jpg' },
        { logoUrl: '/assets/logo-uu.jpg', secondaryLogoUrl: 'data:image/png;base64,CARD_FAC' }
      ),
      'data:image/png;base64,CARD_FAC'
    );

    // 3. Fusion du modèle carte conserve primaryLogoSizeMm, showFacultyLogo et facultyLogoSizeMm
    const merged = mergeDocumentTemplate('carte', {
      header: { secondaryLogoUrl: 'data:image/png;base64,CARD_FAC' },
      card: {
        primaryLogoSizeMm: 8.5,
        showFacultyLogo: true,
        facultyLogoSizeMm: 9.5,
      },
    } as never);
    assert.equal(merged.card.primaryLogoSizeMm, 8.5);
    assert.equal(merged.card.showFacultyLogo, true);
    assert.equal(merged.card.facultyLogoSizeMm, 9.5);
    assert.equal(merged.header.secondaryLogoUrl, 'data:image/png;base64,CARD_FAC');

    const cardDocSrc = fs.readFileSync(
      path.resolve(process.cwd(), 'src/components/StudentCardDocument.tsx'),
      'utf8'
    );
    const editorSrc = fs.readFileSync(
      path.resolve(process.cwd(), 'src/components/CertificateTemplateEditor.tsx'),
      'utf8'
    );
    assert.ok(cardDocSrc.includes('card.showFacultyLogo'));
    assert.ok(cardDocSrc.includes("zone: 'primaryLogo'"));
    assert.ok(cardDocSrc.includes("zone: 'facultyLogo'"));
    assert.ok(editorSrc.includes('Taille logo 1 ({template.card.primaryLogoSizeMm ?? 7} mm)'));
    assert.ok(editorSrc.includes('Taille logo 2 ({template.card.facultyLogoSizeMm ?? 7} mm)'));
    assert.ok(!editorSrc.includes('Logo de la faculté (secours'));
    assert.ok(!editorSrc.includes('<Field label="Logo principal">'));
  });

  it("permet de configurer le logo principal dans Tables de saisie et le synchronise sur certificat, carte et portail", () => {
    const store = new Map<string, string>();
    const prevStorage = (globalThis as unknown as { localStorage?: Storage })
      .localStorage;
    Object.defineProperty(globalThis, 'localStorage', {
      configurable: true,
      value: {
        getItem: (k: string) => store.get(k) ?? null,
        setItem: (k: string, v: string) => {
          store.set(k, v);
        },
        removeItem: (k: string) => {
          store.delete(k);
        },
        clear: () => {
          store.clear();
        },
      },
    });

    try {
      assert.equal(getPrimaryLogoUrl(), DEFAULT_PRIMARY_LOGO_URL);

      const customLogo = 'data:image/webp;base64,CUSTOM_PRIMARY_LOGO';
      const updated = savePrimaryLogoUrl(customLogo);
      assert.equal(updated.certificat.header.logoUrl, customLogo);
      assert.equal(updated.carte.header.logoUrl, customLogo);
      assert.equal(updated.certificat.header.showLogo, true);
      assert.equal(updated.carte.header.showLogo, true);
      assert.equal(getPrimaryLogoUrl(), customLogo);

      const reloaded = loadDocumentTemplates();
      assert.equal(reloaded.certificat.header.logoUrl, customLogo);
      assert.equal(reloaded.carte.header.logoUrl, customLogo);

      savePrimaryLogoUrl(DEFAULT_PRIMARY_LOGO_URL);
      assert.equal(getPrimaryLogoUrl(), DEFAULT_PRIMARY_LOGO_URL);
    } finally {
      Object.defineProperty(globalThis, 'localStorage', {
        configurable: true,
        value: prevStorage,
      });
    }

    const tablesSrc = fs.readFileSync(
      path.resolve(process.cwd(), 'src/components/TablesSaisieView.tsx'),
      'utf8'
    );
    const appSrc = fs.readFileSync(
      path.resolve(process.cwd(), 'src/App.tsx'),
      'utf8'
    );
    assert.ok(tablesSrc.includes("setActiveTab('logoPrincipal')"));
    assert.ok(tablesSrc.includes('savePrimaryLogoUrl'));
    assert.ok(appSrc.includes('getPrimaryLogoUrl'));
    assert.ok(appSrc.includes('PRIMARY_LOGO_UPDATED_EVENT'));
  });
});




