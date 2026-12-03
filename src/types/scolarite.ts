export interface AnneeUniversitaire {
  id: number;
  annee: string;
  chefScolariteNom?: string;
  chefScolariteSignature?: string;
}

export interface Faculte {
  id: number;
  faculte: string;
  logo?: string;
}

export interface Domaine {
  id: number;
  domaine: string;
  idFaculte: number;
}

export interface Mention {
  id: number;
  mention: string;
  idDomaine: number;
}

export interface Niveau {
  id: number;
  niveau: string;
  grade: string;
}

export interface Parcours {
  id: number;
  parcours: string;
  idMention: number;
  idNiveau: number;
}

export interface Etudiant {
  id: number;
  nom: string;
  prenom: string;
  dateNaissance: string; // YYYY-MM-DD or ''
  lieuNaissance: string;
  sexe: 'M' | 'F' | string;
  telephone: string;
  adresse?: string;
  email?: string;
  numeroCin: string;
  dateCin: string; // YYYY-MM-DD or ''
  lieuDelivrance: string;
  nationalite: string;
  nomPere: string;
  nomMere: string;
  /** Photo d'identité (data URL) utilisée sur la carte étudiant */
  photo?: string;
}

export interface Inscription {
  id: number;
  idEtudiant: number;
  idNiveau: number;
  idAnnee: number;
  idMention: number;
  idParcours: number | null;
  /** N° d'inscription administrative (matricule) */
  numInscription: string;
  /** N° d'inscription pédagogique */
  numInscriptionPedagogique?: string;
  reference: string;
  /** Valeurs des champs personnalisés définis dans l'administration */
  customValues?: Record<string, string>;
}

export interface ScolariteDatabase {
  annees: AnneeUniversitaire[];
  facultes: Faculte[];
  domaines: Domaine[];
  mentions: Mention[];
  niveaux: Niveau[];
  parcours: Parcours[];
  etudiants: Etudiant[];
  inscriptions: Inscription[];
}

export type NormalizedSex = 'M' | 'F' | 'Autre';

export interface EnrichedInscription {
  idInscription: number;
  idEtudiant: number;
  idAnnee: number;
  idFaculte: number;
  idDomaine: number;
  idMention: number;
  idNiveau: number;
  idParcours: number | null;
  reference: string;
  numInscription: string;
  numInscriptionPedagogique: string;
  nom: string;
  prenom: string;
  dateNaissance: string;
  lieuNaissance: string;
  sexe: string;
  sexeNormalized: NormalizedSex;
  telephone: string;
  adresse: string;
  email: string;
  numeroCin: string;
  dateCin: string;
  lieuDelivrance: string;
  nationalite: string;
  nomPere: string;
  nomMere: string;
  faculte: string;
  faculteLogo: string;
  domaine: string;
  mention: string;
  grade: string;
  niveau: string;
  parcours: string;
  annee: string;
  chefScolariteNom?: string;
  chefScolariteSignature?: string;
  photo: string;
  customValues: Record<string, string>;
}

export interface StudentAssistedAssignment {
  idFaculte: number;
  idDomaine: number;
  idMention: number;
  /** Niveau proposé par défaut (niveau supérieur si l'année cible est postérieure) */
  recommendedNiveauId: number;
  /** Niveau supérieur calculé (ex. L1 -> Licence 2) */
  idNiveauNext: number;
  /** Niveau identique à la dernière inscription (cas de maintien / redoublement) */
  idNiveauSame: number;
  /** Parcours compatible pour le niveau recommandé (null si aucun) */
  idParcours: number | null;
  faculteLabel: string;
  domaineLabel: string;
  mentionLabel: string;
  recommendedNiveauLabel: string;
  nextNiveauLabel: string;
  sameNiveauLabel: string;
  /** Vrai si un niveau supérieur distinct existe dans le référentiel */
  hasProgression: boolean;
}

export interface StudentAssistedSuggestion {
  etudiant: Etudiant;
  /** Dernière inscription connue servant de base (hors année cible en priorité) */
  lastInscription: EnrichedInscription | null;
  /** Première inscription déjà enregistrée dans l'année cible sélectionnée, le cas échéant */
  targetYearInscription: EnrichedInscription | null;
  /** Toutes les inscriptions déjà enregistrées dans l'année cible (ex. double filière) */
  targetYearInscriptions: EnrichedInscription[];
  /** Proposition d'affectation académique calculée sur la base de la dernière inscription */
  suggestedAssignment: StudentAssistedAssignment | null;
}

export type NavigationView =
  | 'accueil'
  | 'dashboard'
  | 'administration'
  | 'importation'
  | 'tables'
  | 'sauvegarde';

export type TableEntityKey =
  | 'facultes'
  | 'domaines'
  | 'mentions'
  | 'niveaux'
  | 'parcours'
  | 'annees'
  | 'etudiants'
  | 'inscriptions';

export interface SaveResult {
  ok: boolean;
  error?: string;
}

export interface CertificateSettings {
  issueDate: string; // YYYY-MM-DD or '' (means today)
  signatoryTitle: string;
  signatoryName: string;
  showFiliation: boolean;
}

export type ImportDuplicateMode =
  | 'skip_existing_inscription'
  | 'update_student'
  | 'create_new';

export interface DuplicateStudentGroup {
  key: string;
  reason: string;
  etudiants: Etudiant[];
}

export interface BirthdateAnomaly {
  etudiant: Etudiant;
  reason: string;
}

export interface DuplicateCodeEntry {
  value: string;
  annee: string;
  inscriptionIds: number[];
}

export interface DoubleFiliereEntry {
  etudiant: Etudiant;
  idAnnee: number;
  annee: string;
  inscriptions: EnrichedInscription[];
}

export interface DatabaseAuditReport {
  duplicateStudents: DuplicateStudentGroup[];
  doubleFiliereEntries: DoubleFiliereEntry[];
  suspiciousBirthdates: BirthdateAnomaly[];
  nonStandardSex: Etudiant[];
  missingCin: Etudiant[];
  missingTelephone: Etudiant[];
  duplicateReferences: DuplicateCodeEntry[];
  duplicateNumInscriptions: DuplicateCodeEntry[];
  orphanInscriptions: Inscription[];
  totalAnomalies: number;
}

export interface BreakdownItem {
  label: string;
  total: number;
  male: number;
  female: number;
  other: number;
}

export interface DashboardStats {
  totalInscriptions: number;
  uniqueStudents: number;
  multiYearStudents: number;
  doubleFiliereStudents: number;
  maleCount: number;
  femaleCount: number;
  otherSexCount: number;
  cinCompletionRate: number;
  withCinCount: number;
  byMention: BreakdownItem[];
  byFaculte: BreakdownItem[];
  byNiveau: BreakdownItem[];
  byGrade: BreakdownItem[];
  byAnnee: BreakdownItem[];
  topLieuxDelivrance: { label: string; count: number }[];
}

/* ------------------------------------------------------------------ */
/* Modèles de documents (certificat de scolarité & carte étudiant)     */
/* ------------------------------------------------------------------ */

export type DocumentKind = 'certificat' | 'carte';

/* ----------------------------- Champs de saisie ------------------------------ */

export type FieldInputType = 'text' | 'textarea' | 'date' | 'number' | 'select';

/** Présentation du corps du certificat : phrase rédigée ou tableau. */
export type CertificateBodyMode = 'phrase' | 'table';

/** Impression de la carte étudiant : pliage recto/verso ou deux pages. */
export type CardPrintMode = 'fold' | 'side';

/**
 * Disposition des cartes sur la feuille A4 :
 * - `sheet` : plusieurs cartes par feuille A4, en grille (impression multiple)
 * - `pair`  : une seule carte (recto + verso côte à côte) par feuille A4
 */
export type CardSheetLayout = 'sheet' | 'pair';

/* --------------------------- Typographie du corps --------------------------- */

export type BodyFontFamily = 'sans' | 'serif' | 'display' | 'mono';
export type BodyTextAlign = 'left' | 'center' | 'justify';
export type PageTextAlign = 'left' | 'center' | 'right' | 'justify';

export interface ElementTypography {
  fontFamily: string;
  /** Taille en px (0 = taille héritée) */
  fontSize: number;
  bold: boolean;
  italic: boolean;
  underline: boolean;
  uppercase: boolean;
  align: PageTextAlign;
  color?: string;
  /** Décalage libre sur la page (en px) */
  offsetX?: number;
  offsetY?: number;
  /** Dimensions personnalisées de la zone (en px, 0 ou absent = automatique) */
  width?: number;
  height?: number;
}

export type StyledZoneKey =
  | 'reference'
  | 'title'
  | 'body'
  | 'signature'
  | 'qr'
  | 'footer'
  | 'legalMention';

export type CardStyledZoneKey =
  | 'headerYear'
  | 'primaryLogo'
  | 'facultyLogo'
  | 'studentName'
  | 'footer'
  | 'backId'
  | 'backNote'
  | 'legalMention'
  | 'validity'
  | 'signature'
  | 'photo'
  | 'qr';

export interface CardEditableLine extends ElementTypography {
  id: string;
  side: 'front' | 'back';
  text: string;
  color?: string;
}

export type PageElementSelection =
  | { kind: 'headerLine'; id: string }
  | { kind: 'reference' }
  | { kind: 'title' }
  | { kind: 'body' }
  | { kind: 'freeZone'; id: string }
  | { kind: 'signature' }
  | { kind: 'qr' }
  | { kind: 'footer' }
  | { kind: 'legalMention' }
  | { kind: 'cardTitleLine'; side: 'front' | 'back'; id: string }
  | { kind: 'cardExtraLine'; side: 'front' | 'back'; id: string }
  | { kind: 'cardZone'; zone: CardStyledZoneKey };

export interface BodyTypography {
  fontFamily: BodyFontFamily;
  /** Taille en px (0 = taille héritée du document) */
  fontSize: number;
  bold: boolean;
  italic: boolean;
  underline: boolean;
  align: BodyTextAlign;
  /** Casse forcée en majuscules */
  uppercase: boolean;
  /** Interligne (1 = normal) */
  lineHeight: number;
}
export type FieldDateFormat = 'JJ/MM/AAAA' | 'AAAA-MM-JJ';

export interface FieldDefinition {
  /** Identifiant stable utilisé dans les variables {{id}} */
  id: string;
  label: string;
  type: FieldInputType;
  enabled: boolean;
  required: boolean;
  /** Champ d'origine (état civil / inscription) ou personnalisé */
  custom: boolean;
  /** Texte transformé en majuscules (noms, lieux…) */
  uppercase: boolean;
  /** Format d'affichage des dates */
  dateFormat: FieldDateFormat;
  /** Masque de saisie simple (ex. 999 999 999 999) */
  mask: string;
  /** Options pour les listes déroulantes */
  options: string[];
  /** Aide affichée sous le champ du formulaire */
  help: string;
  /** Colonne pleine largeur dans le formulaire */
  fullWidth: boolean;
}

/* --------------------------------- QR Code ---------------------------------- */

export type QrContentMode = 'structured' | 'url' | 'both';
export type QrPosition =
  | 'bottom-left'
  | 'bottom-right'
  | 'beside-signature'
  | 'header'
  | 'footer';
export type QrSize = 'small' | 'medium' | 'large';

/* -------------------------------- Impression -------------------------------- */

export type PrintOrientation = 'portrait' | 'landscape';
export type TwoUpLayout = 'side-by-side' | 'stacked';

export interface CertificatePrintSettings {
  perSheet: 1 | 2;
  orientation: PrintOrientation;
  twoUpLayout: TwoUpLayout;
  /** En mode 2/feuille : dupliquer le même certificat (souche / archive) */
  duplicateSame: boolean;
  cutLine: boolean;
  marginMm: number;
}

export type DocumentBorderStyle = 'none' | 'thin' | 'double';
export type DocumentFontFamily = 'sans' | 'display' | 'mono';

export type CertificateSectionKey =
  | 'reference'
  | 'title'
  | 'body'
  | 'signatureQr'
  | 'footer'
  | 'legalMention';

export type HeaderLayoutMode = 'classic' | 'left' | 'centered' | 'minimal';
export type HorizontalAlign = 'left' | 'center' | 'right';
export type CardPhotoPosition = 'left' | 'right';
export type CardPhotoShape = 'rect' | 'rounded' | 'circle';
export type CardQrPlacement = 'front' | 'back' | 'both' | 'none';
export type CardHeaderStyle = 'solid' | 'gradient' | 'minimal';

/**
 * Nombre de cartes imprimées par feuille A4 en mode grille.
 * Valeurs proposées dans l'interface : 2, 4, 5, 6, 8 et 10.
 */
export type CardPerSheetCount = number;

/** Colonnes et lignes d'une planche de cartes sur une feuille A4. */
export interface CardSheetGrid {
  columns: number;
  rows: number;
}

export interface DocumentFreeZone {
  id: string;
  label: string;
  text: string;
  position: 'top' | 'body' | 'bottom';
  align: HorizontalAlign;
  enabled: boolean;
  fontFamily?: string;
  bold?: boolean;
  italic?: boolean;
  underline?: boolean;
  uppercase?: boolean;
  fontSize?: number;
  boxed?: boolean;
  color?: string;
  offsetX?: number;
  offsetY?: number;
  width?: number;
  height?: number;
}

export interface DocumentLayoutConfig {
  sectionOrder: CertificateSectionKey[];
  headerLayout: HeaderLayoutMode;
  logoSizePx: number;
  secondaryLogoSizePx: number;
  showHeaderDivider: boolean;
  headerDividerColor: string;
  titleAlign: HorizontalAlign;
  titleUnderline: boolean;
  titleUppercase: boolean;
  titleSizeEm: number;
  referenceTemplate: string;
  matriculeLabel: string;
  signatureAlign: HorizontalAlign;
  datePhraseTemplate: string;
  signatureImageHeightPx: number;
  pagePaddingPx: number;
  borderWidthPx: number;
  borderRadiusPx: number;
  backgroundColor: string;
  freeZones: DocumentFreeZone[];
  elementStyles?: Partial<Record<StyledZoneKey, Partial<ElementTypography>>>;
}

export interface DocumentTemplateRow {
  id: string;
  label: string;
  enabled: boolean;
}

export interface HeaderLineItem {
  id: string;
  label: string;
  text: string;
  fontFamily: string;
  fontSize: number;
  bold: boolean;
  italic: boolean;
  underline: boolean;
  align: HorizontalAlign;
  uppercase?: boolean;
  color?: string;
}

export interface DocumentTemplate {
  version: number;
  kind: DocumentKind;
  updatedAt: string;
  header: {
    showLogo: boolean;
    logoUrl: string;
    showSecondaryLogo: boolean;
    secondaryLogoUrl: string;
    line1: string;
    line2: string;
    line3: string;
    line4: string;
    line5: string;
    lines?: HeaderLineItem[];
  };
  texts: {
    title: string;
    intro: string;
    closing: string;
    legalMention: string;
  };
  signature: {
    title: string;
    name: string;
    place: string;
    showDate: boolean;
    /** Image de signature / cachet (data URL) */
    imageUrl: string;
    showImage: boolean;
  };
  /** Bloc de pied de page (adresse, contacts, note) */
  footer: {
    showFooter: boolean;
    address: string;
    contacts: string;
    note: string;
  };
  /** Corps du texte avec variables {{...}} */
  body: {
    template: string;
    /**
     * `phrase` : certificat rédigé sous forme de phrase à compléter (aucun
     * tableau de données) · `table` : champs présentés en tableau.
     */
    mode: CertificateBodyMode;
    /** Police et caractère du texte rédigé */
    style: BodyTypography;
  };
  /** Champs affichés sur le certificat / saisis dans le formulaire */
  fields: FieldDefinition[];
  blocks: {
    header: boolean;
    reference: boolean;
    title: boolean;
    identity: boolean;
    filiation: boolean;
    academicTable: boolean;
    qr: boolean;
    signature: boolean;
    watermark: boolean;
    legalMention: boolean;
  };
  rows: DocumentTemplateRow[];
  qr: {
    enabled: boolean;
    size: number;
    preset: QrSize;
    mode: QrContentMode;
    /** Gabarit d'URL de vérification, ex. https://…/verifier?code={{token}} */
    urlTemplate: string;
    position: QrPosition;
    label: string;
    showLabel: boolean;
    includeName: boolean;
    includeInstitution: boolean;
    includeMention: boolean;
    includeLevel: boolean;
    includeYear: boolean;
    includeReference: boolean;
    header: string;
  };
  print: CertificatePrintSettings;
  appearance: {
    accentColor: string;
    textColor: string;
    borderStyle: DocumentBorderStyle;
    watermarkText: string;
    watermarkOpacity: number;
    fontFamily: DocumentFontFamily;
    fontSize: number;
  };
  layout: DocumentLayoutConfig;
  card: {
    /** `fold` : recto et verso côte à côte sur une A4 à plier en 2 · `side` : 2 pages */
    printMode: CardPrintMode;
    /** Impression multiple : plusieurs cartes en grille sur une même feuille A4 */
    sheetLayout: CardSheetLayout;
    /** Nombre de cartes (recto ou verso) par feuille A4 en mode grille */
    perSheet: CardPerSheetCount;
    /** Ligne de coupe pointillée autour de chaque carte */
    cutLine: boolean;
    /** Marges d'impression de la feuille (mm) */
    marginMm: number;
    /**
     * Réduit automatiquement les cartes pour les faire tenir sur la feuille
     * (nécessaire pour 5 cartes et plus). `false` = taille réelle CR80.
     */
    sizeToSheet: boolean;
    showPhoto: boolean;
    photoHint: string;
    photoPosition: CardPhotoPosition;
    photoShape: CardPhotoShape;
    qrPlacement: CardQrPlacement;
    headerStyle: CardHeaderStyle;
    headerColor: string;
    showValidity: boolean;
    validityYears: number;
    backTitle: string;
    backNote: string;
    footerText: string;
    frontFields: string[];
    backFields: string[];
    /** Libellés personnalisés des champs de la carte (ex. studentName, dateNaissance, headerYearLabel...) */
    fieldLabels?: Record<string, string>;
    frontFieldPositions?: Record<string, string>;
    backFieldPositions?: Record<string, string>;
    frontLayout?: '2col' | '1col';
    backLayout?: '2col' | '1col';
    fieldsFontFamily?: string;
    fieldsFontSizePt?: number;
    fieldsLabelSizePt?: number;
    backFieldsFontFamily?: string;
    backFieldsFontSizePt?: number;
    backFieldsLabelSizePt?: number;
    frontTitleLines?: CardEditableLine[];
    backTitleLines?: CardEditableLine[];
    extraLines?: CardEditableLine[];
    elementStyles?: Partial<Record<CardStyledZoneKey, Partial<ElementTypography>>>;
    showHeaderYear?: boolean;
    /** Taille du logo principal sur la carte (en mm, 4 à 14, défaut 7) */
    primaryLogoSizeMm?: number;
    /** Afficher le logo de la faculté sur la carte étudiant */
    showFacultyLogo?: boolean;
    /** Taille du logo de la faculté sur la carte (en mm, 4 à 14, défaut 7) */
    facultyLogoSizeMm?: number;
    showStudentName?: boolean;
    showFooter?: boolean;
    showBackNote?: boolean;
    showBackId?: boolean;
    showEmptyFields?: boolean;
    rounded: boolean;
  };
}

export type DocumentTemplates = Record<DocumentKind, DocumentTemplate>;
