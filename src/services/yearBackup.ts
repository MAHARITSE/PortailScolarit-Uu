import {
  AnneeUniversitaire,
  Domaine,
  Etudiant,
  Faculte,
  Inscription,
  Mention,
  Niveau,
  Parcours,
  ScolariteDatabase,
} from '../types/scolarite';
import {
  SqlBackupScope,
  buildAcademicYearBackupFilename,
  detectSqlBackupMetadata,
  importDatabaseSql,
  serializeDatabaseToSql,
} from './sqlBackup';
import {
  StudentIdentityCandidate,
  StudentMatchReason,
  backfillEmptyStudentFields,
  buildStudentIdentityIndexFromDb,
  consolidateMultiYearDuplicates,
  normalizeIdentityText,
} from './studentDeduplication';

export interface AcademicYearSummary {
  annee: AnneeUniversitaire;
  inscriptionsCount: number;
  etudiantsCount: number;
  exclusiveEtudiantsCount: number;
  sharedEtudiantsCount: number;
}

export interface AcademicYearDeletionResult {
  nextDb: ScolariteDatabase;
  deletedAnnee: AnneeUniversitaire;
  removedInscriptions: number;
  removedEtudiants: number;
  keptSharedEtudiants: number;
}

export interface AcademicYearBackupPayload {
  annee: AnneeUniversitaire;
  backupDb: ScolariteDatabase;
  sql: string;
  fileName: string;
  sizeKB: number;
  etudiantsCount: number;
  inscriptionsCount: number;
}

export interface SqlMatchedStudentPreview {
  nom: string;
  prenom: string;
  reason: StudentMatchReason;
  existingAnnees: string[];
  incomingAnnees: string[];
}

export interface AcademicYearRestoreResult {
  nextDb: ScolariteDatabase;
  restoredAnneeLabels: string[];
  addedInscriptions: number;
  skippedDuplicateInscriptions: number;
  addedEtudiants: number;
  matchedEtudiants: number;
  consolidatedIntraFileStudents: number;
  consolidatedIntraFileInscriptions: number;
  matchedSamples: SqlMatchedStudentPreview[];
}

export type SqlImportMode =
  | 'merge_deduplicate'
  | 'replace_deduplicate'
  | 'replace_exact';

export interface SqlImportPreview {
  fileName: string;
  scope: SqlBackupScope;
  anneeLabel: string | null;
  recommendedMode: SqlImportMode;
  incomingAnnees: string[];
  incomingEtudiantsCount: number;
  incomingInscriptionsCount: number;
  intraFileDuplicateStudents: number;
  intraFileDuplicateInscriptions: number;
  matchedExistingStudents: number;
  addedStudentsInMerge: number;
  addedInscriptionsInMerge: number;
  skippedDuplicateInscriptionsInMerge: number;
  maxMultiYearSpan: number;
  matchedSamples: SqlMatchedStudentPreview[];
}

export interface SqlImportApplyResult {
  nextDb: ScolariteDatabase;
  mode: SqlImportMode;
  restoredAnneeLabels: string[];
  addedInscriptions: number;
  skippedDuplicateInscriptions: number;
  addedEtudiants: number;
  matchedEtudiants: number;
  consolidatedIntraFileStudents: number;
  consolidatedIntraFileInscriptions: number;
}

function normKey(raw: string | null | undefined): string {
  return normalizeIdentityText(raw);
}

function anneeOrderValue(label: string | null | undefined): number {
  const match = /\d{4}/.exec(label ?? '');
  return match ? Number(match[0]) : 0;
}

function sortYearLabelsAsc(labels: Iterable<string>): string[] {
  return Array.from(new Set(labels))
    .filter(Boolean)
    .sort((a, b) => {
      const diff = anneeOrderValue(a) - anneeOrderValue(b);
      return diff !== 0 ? diff : a.localeCompare(b);
    });
}

function allocateFreeId(usedIds: Set<number>, preferredId: number): number {
  const cleanPreferred = Math.trunc(Number(preferredId) || 0);
  if (cleanPreferred > 0 && !usedIds.has(cleanPreferred)) {
    usedIds.add(cleanPreferred);
    return cleanPreferred;
  }
  let max = 0;
  for (const id of usedIds) {
    if (id > max) max = id;
  }
  const next = max + 1;
  usedIds.add(next);
  return next;
}

/**
 * Calcule les statistiques détaillées d'une année scolaire (inscriptions,
 * étudiants exclusifs à cette année vs étudiants présents dans d'autres années).
 */
export function getAcademicYearSummary(
  db: ScolariteDatabase,
  anneeId: number
): AcademicYearSummary | null {
  const annee = db.annees.find((a) => a.id === anneeId);
  if (!annee) return null;

  const targetInscriptions = db.inscriptions.filter((i) => i.idAnnee === anneeId);
  const targetStudentIds = new Set(targetInscriptions.map((i) => i.idEtudiant));
  const otherStudentIds = new Set(
    db.inscriptions.filter((i) => i.idAnnee !== anneeId).map((i) => i.idEtudiant)
  );

  let exclusiveEtudiantsCount = 0;
  let sharedEtudiantsCount = 0;
  for (const e of db.etudiants) {
    if (!targetStudentIds.has(e.id)) continue;
    if (otherStudentIds.has(e.id)) {
      sharedEtudiantsCount++;
    } else {
      exclusiveEtudiantsCount++;
    }
  }

  return {
    annee,
    inscriptionsCount: targetInscriptions.length,
    etudiantsCount: exclusiveEtudiantsCount + sharedEtudiantsCount,
    exclusiveEtudiantsCount,
    sharedEtudiantsCount,
  };
}

/**
 * Liste toutes les années scolaires avec leur bilan, de la plus récente à la plus ancienne.
 */
export function listAcademicYearSummaries(
  db: ScolariteDatabase
): AcademicYearSummary[] {
  const sorted = [...db.annees].sort((a, b) => {
    const diff = anneeOrderValue(b.annee) - anneeOrderValue(a.annee);
    return diff !== 0 ? diff : b.annee.localeCompare(a.annee);
  });
  return sorted
    .map((a) => getAcademicYearSummary(db, a.id))
    .filter((s): s is AcademicYearSummary => s !== null);
}

/**
 * Extrait un sous-ensemble autonome et référentiellement intègre de la base
 * correspondant uniquement à l'année scolaire demandée (prêt pour export SQL).
 */
export function extractAcademicYearDatabase(
  db: ScolariteDatabase,
  anneeId: number
): { annee: AnneeUniversitaire; backupDb: ScolariteDatabase } {
  const annee = db.annees.find((a) => a.id === anneeId);
  if (!annee) {
    throw new Error(`Année scolaire introuvable (id=${anneeId}).`);
  }

  const inscriptions = db.inscriptions
    .filter((i) => i.idAnnee === anneeId)
    .map((i) => ({
      ...i,
      ...(i.customValues ? { customValues: { ...i.customValues } } : {}),
    }));

  const studentIds = new Set(inscriptions.map((i) => i.idEtudiant));
  const etudiants = db.etudiants
    .filter((e) => studentIds.has(e.id))
    .map((e) => ({ ...e }));

  const parcoursIds = new Set<number>();
  for (const i of inscriptions) {
    if (i.idParcours !== null && i.idParcours !== undefined) {
      parcoursIds.add(i.idParcours);
    }
  }
  const parcours = db.parcours
    .filter((p) => parcoursIds.has(p.id))
    .map((p) => ({ ...p }));

  const mentionIds = new Set<number>();
  for (const i of inscriptions) mentionIds.add(i.idMention);
  for (const p of parcours) mentionIds.add(p.idMention);
  const mentions = db.mentions
    .filter((m) => mentionIds.has(m.id))
    .map((m) => ({ ...m }));

  const niveauIds = new Set<number>();
  for (const i of inscriptions) niveauIds.add(i.idNiveau);
  for (const p of parcours) niveauIds.add(p.idNiveau);
  const niveaux = db.niveaux
    .filter((n) => niveauIds.has(n.id))
    .map((n) => ({ ...n }));

  const domaineIds = new Set(mentions.map((m) => m.idDomaine));
  const domaines = db.domaines
    .filter((d) => domaineIds.has(d.id))
    .map((d) => ({ ...d }));

  const faculteIds = new Set(domaines.map((d) => d.idFaculte));
  const facultes = db.facultes
    .filter((f) => faculteIds.has(f.id))
    .map((f) => ({ ...f }));

  return {
    annee: { ...annee },
    backupDb: {
      annees: [{ ...annee }],
      facultes,
      domaines,
      mentions,
      niveaux,
      parcours,
      etudiants,
      inscriptions,
    },
  };
}

/**
 * Construit le fichier SQL de sauvegarde complet pour une année scolaire donnée.
 */
export function buildAcademicYearBackup(
  db: ScolariteDatabase,
  anneeId: number,
  options?: { generatedAt?: Date }
): AcademicYearBackupPayload {
  const now = options?.generatedAt ?? new Date();
  const { annee, backupDb } = extractAcademicYearDatabase(db, anneeId);
  const sql = serializeDatabaseToSql(backupDb, {
    generatedAt: now,
    scope: 'annee',
    anneeLabel: annee.annee,
  });
  const fileName = buildAcademicYearBackupFilename(annee.annee, now);
  const bytes = new TextEncoder().encode(sql).length;
  const sizeKB = Math.max(1, Math.round(bytes / 1024));

  return {
    annee,
    backupDb,
    sql,
    fileName,
    sizeKB,
    etudiantsCount: backupDb.etudiants.length,
    inscriptionsCount: backupDb.inscriptions.length,
  };
}

/**
 * Supprime uniquement une année scolaire, ses inscriptions et les étudiants qui
 * n'ont aucune inscription dans une autre année. Les autres années et tous les
 * référentiels (facultés, domaines, mentions, niveaux, parcours) sont préservés.
 */
export function deleteAcademicYear(
  db: ScolariteDatabase,
  anneeId: number
): AcademicYearDeletionResult {
  const deletedAnnee = db.annees.find((a) => a.id === anneeId);
  if (!deletedAnnee) {
    throw new Error(`Année scolaire introuvable (id=${anneeId}).`);
  }

  const targetInscriptions = db.inscriptions.filter((i) => i.idAnnee === anneeId);
  const remainingInscriptions = db.inscriptions.filter((i) => i.idAnnee !== anneeId);

  const studentIdsInTarget = new Set(targetInscriptions.map((i) => i.idEtudiant));
  const studentIdsInOtherYears = new Set(
    remainingInscriptions.map((i) => i.idEtudiant)
  );

  let removedEtudiants = 0;
  let keptSharedEtudiants = 0;
  const remainingEtudiants: Etudiant[] = [];

  for (const e of db.etudiants) {
    if (!studentIdsInTarget.has(e.id)) {
      remainingEtudiants.push(e);
    } else if (studentIdsInOtherYears.has(e.id)) {
      keptSharedEtudiants++;
      remainingEtudiants.push(e);
    } else {
      removedEtudiants++;
    }
  }

  const nextDb: ScolariteDatabase = {
    annees: db.annees.filter((a) => a.id !== anneeId),
    facultes: db.facultes,
    domaines: db.domaines,
    mentions: db.mentions,
    niveaux: db.niveaux,
    parcours: db.parcours,
    etudiants: remainingEtudiants,
    inscriptions: remainingInscriptions,
  };

  return {
    nextDb,
    deletedAnnee,
    removedInscriptions: targetInscriptions.length,
    removedEtudiants,
    keptSharedEtudiants,
  };
}

/**
 * Fusionne une sauvegarde SQL (une ou plusieurs années scolaires) dans la base
 * existante sans effacer les autres années. Utilise le moteur unifié de détection
 * des doublons multi-années (CIN, matricule conservé sur 5-10 ans, identité
 * insensible aux accents + date de naissance ou filiation) et enrichit les champs
 * vides des fiches existantes.
 */
export function mergeAcademicYearBackup(
  currentDb: ScolariteDatabase,
  rawIncomingDb: ScolariteDatabase,
  options?: { consolidateIncomingMultiYear?: boolean }
): AcademicYearRestoreResult {
  const shouldConsolidate = options?.consolidateIncomingMultiYear ?? true;
  const consolidation = shouldConsolidate
    ? consolidateMultiYearDuplicates(rawIncomingDb)
    : {
        nextDb: rawIncomingDb,
        mergedStudentCount: 0,
        removedDuplicateInscriptions: 0,
        consolidatedGroups: 0,
      };
  const yearBackupDb = consolidation.nextDb;

  const annees: AnneeUniversitaire[] = currentDb.annees.map((a) => ({ ...a }));
  const facultes: Faculte[] = currentDb.facultes.map((f) => ({ ...f }));
  const domaines: Domaine[] = currentDb.domaines.map((d) => ({ ...d }));
  const mentions: Mention[] = currentDb.mentions.map((m) => ({ ...m }));
  const niveaux: Niveau[] = currentDb.niveaux.map((n) => ({ ...n }));
  const parcours: Parcours[] = currentDb.parcours.map((p) => ({ ...p }));
  const etudiants: Etudiant[] = currentDb.etudiants.map((e) => ({ ...e }));
  const inscriptions: Inscription[] = currentDb.inscriptions.map((i) => ({
    ...i,
    ...(i.customValues ? { customValues: { ...i.customValues } } : {}),
  }));

  // 1. Années universitaires
  const anneeIdMap = new Map<number, number>();
  const usedAnneeIds = new Set(annees.map((a) => a.id));
  const restoredAnneeLabels: string[] = [];
  for (const a of yearBackupDb.annees) {
    const existing = annees.find((x) => normKey(x.annee) === normKey(a.annee));
    if (existing) {
      if (!existing.chefScolariteNom && a.chefScolariteNom) {
        existing.chefScolariteNom = a.chefScolariteNom;
      }
      if (!existing.chefScolariteSignature && a.chefScolariteSignature) {
        existing.chefScolariteSignature = a.chefScolariteSignature;
      }
      anneeIdMap.set(a.id, existing.id);
      restoredAnneeLabels.push(existing.annee);
    } else {
      const id = allocateFreeId(usedAnneeIds, a.id);
      annees.push({
        id,
        annee: a.annee,
        ...(a.chefScolariteNom ? { chefScolariteNom: a.chefScolariteNom } : {}),
        ...(a.chefScolariteSignature
          ? { chefScolariteSignature: a.chefScolariteSignature }
          : {}),
      });
      anneeIdMap.set(a.id, id);
      restoredAnneeLabels.push(a.annee);
    }
  }

  // 2. Facultés
  const faculteIdMap = new Map<number, number>();
  const usedFaculteIds = new Set(facultes.map((f) => f.id));
  for (const f of yearBackupDb.facultes) {
    const existing = facultes.find(
      (x) => normKey(x.faculte) === normKey(f.faculte)
    );
    if (existing) {
      if (!existing.logo && f.logo) existing.logo = f.logo;
      faculteIdMap.set(f.id, existing.id);
    } else {
      const id = allocateFreeId(usedFaculteIds, f.id);
      facultes.push({
        id,
        faculte: f.faculte,
        ...(f.logo ? { logo: f.logo } : {}),
      });
      faculteIdMap.set(f.id, id);
    }
  }

  // 3. Domaines
  const domaineIdMap = new Map<number, number>();
  const usedDomaineIds = new Set(domaines.map((d) => d.id));
  for (const d of yearBackupDb.domaines) {
    const mappedFacId = faculteIdMap.get(d.idFaculte) ?? d.idFaculte;
    const existing = domaines.find(
      (x) =>
        x.idFaculte === mappedFacId && normKey(x.domaine) === normKey(d.domaine)
    );
    if (existing) {
      domaineIdMap.set(d.id, existing.id);
    } else {
      const id = allocateFreeId(usedDomaineIds, d.id);
      domaines.push({ id, domaine: d.domaine, idFaculte: mappedFacId });
      domaineIdMap.set(d.id, id);
    }
  }

  // 4. Mentions
  const mentionIdMap = new Map<number, number>();
  const usedMentionIds = new Set(mentions.map((m) => m.id));
  for (const m of yearBackupDb.mentions) {
    const mappedDomId = domaineIdMap.get(m.idDomaine) ?? m.idDomaine;
    const existing = mentions.find(
      (x) =>
        x.idDomaine === mappedDomId && normKey(x.mention) === normKey(m.mention)
    );
    if (existing) {
      mentionIdMap.set(m.id, existing.id);
    } else {
      const id = allocateFreeId(usedMentionIds, m.id);
      mentions.push({ id, mention: m.mention, idDomaine: mappedDomId });
      mentionIdMap.set(m.id, id);
    }
  }

  // 5. Niveaux
  const niveauIdMap = new Map<number, number>();
  const usedNiveauIds = new Set(niveaux.map((n) => n.id));
  for (const n of yearBackupDb.niveaux) {
    const existing = niveaux.find(
      (x) => normKey(x.niveau) === normKey(n.niveau)
    );
    if (existing) {
      niveauIdMap.set(n.id, existing.id);
    } else {
      const id = allocateFreeId(usedNiveauIds, n.id);
      niveaux.push({ id, niveau: n.niveau, grade: n.grade });
      niveauIdMap.set(n.id, id);
    }
  }

  // 6. Parcours
  const parcoursIdMap = new Map<number, number>();
  const usedParcoursIds = new Set(parcours.map((p) => p.id));
  for (const p of yearBackupDb.parcours) {
    const mappedMentionId = mentionIdMap.get(p.idMention) ?? p.idMention;
    const mappedNiveauId = niveauIdMap.get(p.idNiveau) ?? p.idNiveau;
    const existing = parcours.find(
      (x) =>
        x.idMention === mappedMentionId &&
        x.idNiveau === mappedNiveauId &&
        normKey(x.parcours) === normKey(p.parcours)
    );
    if (existing) {
      parcoursIdMap.set(p.id, existing.id);
    } else {
      const id = allocateFreeId(usedParcoursIds, p.id);
      parcours.push({
        id,
        parcours: p.parcours,
        idMention: mappedMentionId,
        idNiveau: mappedNiveauId,
      });
      parcoursIdMap.set(p.id, id);
    }
  }

  // 7. Étudiants : réconciliation multi-années via StudentIdentityIndex (CIN,
  // matricule conservé sur 5-10 ans, identité + naissance ou filiation)
  const incomingAnneeLabelById = new Map(
    yearBackupDb.annees.map((a) => [a.id, a.annee.trim()])
  );
  const incomingMatsByStudent = new Map<number, Set<string>>();
  const incomingAnneesByStudent = new Map<number, Set<string>>();
  for (const ins of yearBackupDb.inscriptions) {
    if (ins.numInscription?.trim()) {
      let set = incomingMatsByStudent.get(ins.idEtudiant);
      if (!set) {
        set = new Set();
        incomingMatsByStudent.set(ins.idEtudiant, set);
      }
      set.add(ins.numInscription.trim());
    }
    const label = incomingAnneeLabelById.get(ins.idAnnee);
    if (label) {
      let set = incomingAnneesByStudent.get(ins.idEtudiant);
      if (!set) {
        set = new Set();
        incomingAnneesByStudent.set(ins.idEtudiant, set);
      }
      set.add(label);
    }
  }

  const preExistingIndex = buildStudentIdentityIndexFromDb(currentDb);
  const etudiantById = new Map(etudiants.map((e) => [e.id, e]));
  const matchedPreExistingIds = new Set<number>();
  const studentIdMap = new Map<number, number>();
  const usedStudentIds = new Set(etudiants.map((e) => e.id));
  const matchedSamples: SqlMatchedStudentPreview[] = [];
  let addedEtudiants = 0;
  let matchedEtudiants = 0;

  for (const incoming of yearBackupDb.etudiants) {
    const candidate: StudentIdentityCandidate = {
      id: incoming.id,
      nom: incoming.nom,
      prenom: incoming.prenom,
      dateNaissance: incoming.dateNaissance,
      lieuNaissance: incoming.lieuNaissance,
      numeroCin: incoming.numeroCin,
      nomPere: incoming.nomPere,
      nomMere: incoming.nomMere,
      numInscriptions: Array.from(incomingMatsByStudent.get(incoming.id) ?? []),
    };

    const match = preExistingIndex.findMatch(candidate, {
      allowIdMatch: true,
      excludeKeys: matchedPreExistingIds,
    });

    if (match) {
      const targetId = match.record.key;
      const targetStudent = etudiantById.get(targetId)!;
      matchedPreExistingIds.add(targetId);

      // Enrichissement non destructif (CIN, photo, téléphone, e-mail, filiation...)
      backfillEmptyStudentFields(targetStudent, incoming);
      studentIdMap.set(incoming.id, targetId);
      matchedEtudiants++;

      if (matchedSamples.length < 12) {
        matchedSamples.push({
          nom: targetStudent.nom,
          prenom: targetStudent.prenom,
          reason: match.reason,
          existingAnnees: sortYearLabelsAsc(match.record.annees),
          incomingAnnees: sortYearLabelsAsc(
            incomingAnneesByStudent.get(incoming.id) ?? []
          ),
        });
      }
    } else {
      const id = allocateFreeId(usedStudentIds, incoming.id);
      const created: Etudiant = { ...incoming, id };
      etudiants.push(created);
      etudiantById.set(id, created);
      studentIdMap.set(incoming.id, id);
      addedEtudiants++;
    }
  }

  // 8. Inscriptions (dédoublonnage sur la clé d'unicité filière)
  const usedInscriptionIds = new Set(inscriptions.map((i) => i.id));
  const existingKeys = new Set(
    inscriptions.map(
      (i) =>
        `${i.idEtudiant}|${i.idAnnee}|${i.idMention}|${i.idNiveau}|${i.idParcours ?? ''}`
    )
  );
  let addedInscriptions = 0;
  let skippedDuplicateInscriptions = 0;

  for (const incoming of yearBackupDb.inscriptions) {
    const mappedEtudiantId = studentIdMap.get(incoming.idEtudiant);
    const mappedAnneeId = anneeIdMap.get(incoming.idAnnee);
    const mappedMentionId = mentionIdMap.get(incoming.idMention);
    const mappedNiveauId = niveauIdMap.get(incoming.idNiveau);
    if (
      mappedEtudiantId === undefined ||
      mappedAnneeId === undefined ||
      mappedMentionId === undefined ||
      mappedNiveauId === undefined
    ) {
      continue;
    }
    const mappedParcoursId =
      incoming.idParcours !== null && incoming.idParcours !== undefined
        ? (parcoursIdMap.get(incoming.idParcours) ?? null)
        : null;

    const dedupeKey = `${mappedEtudiantId}|${mappedAnneeId}|${mappedMentionId}|${mappedNiveauId}|${mappedParcoursId ?? ''}`;
    if (existingKeys.has(dedupeKey)) {
      skippedDuplicateInscriptions++;
      continue;
    }

    const id = allocateFreeId(usedInscriptionIds, incoming.id);
    inscriptions.push({
      id,
      idEtudiant: mappedEtudiantId,
      idNiveau: mappedNiveauId,
      idAnnee: mappedAnneeId,
      idMention: mappedMentionId,
      idParcours: mappedParcoursId,
      numInscription: incoming.numInscription,
      ...(incoming.numInscriptionPedagogique
        ? { numInscriptionPedagogique: incoming.numInscriptionPedagogique }
        : {}),
      reference: incoming.reference,
      ...(incoming.customValues
        ? { customValues: { ...incoming.customValues } }
        : {}),
    });
    existingKeys.add(dedupeKey);
    addedInscriptions++;
  }

  return {
    nextDb: {
      annees,
      facultes,
      domaines,
      mentions,
      niveaux,
      parcours,
      etudiants,
      inscriptions,
    },
    restoredAnneeLabels,
    addedInscriptions,
    skippedDuplicateInscriptions,
    addedEtudiants,
    matchedEtudiants,
    consolidatedIntraFileStudents: consolidation.mergedStudentCount,
    consolidatedIntraFileInscriptions: consolidation.removedDuplicateInscriptions,
    matchedSamples,
  };
}

/**
 * Restaure directement un fichier SQL de sauvegarde d'année scolaire dans la base
 * courante sans effacer les autres années.
 */
export function restoreAcademicYearSql(
  currentDb: ScolariteDatabase,
  sqlText: string
): AcademicYearRestoreResult {
  const parsed = importDatabaseSql(sqlText);
  if (parsed.annees.length === 0) {
    throw new Error(
      "Cette sauvegarde SQL ne contient aucune année scolaire à restaurer."
    );
  }
  return mergeAcademicYearBackup(currentDb, parsed);
}

/**
 * Analyse un fichier SQL avant importation afin d'afficher à l'utilisateur un
 * rapport complet de détection des doublons (étudiants multi-années sur 5 à 10 ans,
 * inscriptions déjà présentes et doublons multi-années à l'intérieur du fichier).
 */
export function analyzeSqlImport(
  currentDb: ScolariteDatabase,
  sqlText: string,
  fileName = 'sauvegarde.sql'
): SqlImportPreview {
  const meta = detectSqlBackupMetadata(sqlText);
  const parsed = importDatabaseSql(sqlText);
  const mergeSim = mergeAcademicYearBackup(currentDb, parsed, {
    consolidateIncomingMultiYear: true,
  });

  // Calcule la durée maximale en années d'un étudiant après fusion
  const yearsByStudent = new Map<number, Set<number>>();
  for (const ins of mergeSim.nextDb.inscriptions) {
    let set = yearsByStudent.get(ins.idEtudiant);
    if (!set) {
      set = new Set();
      yearsByStudent.set(ins.idEtudiant, set);
    }
    set.add(ins.idAnnee);
  }
  let maxMultiYearSpan = 0;
  for (const set of yearsByStudent.values()) {
    if (set.size > maxMultiYearSpan) maxMultiYearSpan = set.size;
  }

  const hasCurrentData =
    currentDb.etudiants.length > 0 || currentDb.inscriptions.length > 0;
  const recommendedMode: SqlImportMode =
    meta.scope === 'annee' || hasCurrentData
      ? 'merge_deduplicate'
      : mergeSim.consolidatedIntraFileStudents > 0
        ? 'replace_deduplicate'
        : 'replace_exact';

  return {
    fileName,
    scope: meta.scope,
    anneeLabel: meta.anneeLabel,
    recommendedMode,
    incomingAnnees: sortYearLabelsAsc(parsed.annees.map((a) => a.annee)),
    incomingEtudiantsCount: parsed.etudiants.length,
    incomingInscriptionsCount: parsed.inscriptions.length,
    intraFileDuplicateStudents: mergeSim.consolidatedIntraFileStudents,
    intraFileDuplicateInscriptions: mergeSim.consolidatedIntraFileInscriptions,
    matchedExistingStudents: mergeSim.matchedEtudiants,
    addedStudentsInMerge: mergeSim.addedEtudiants,
    addedInscriptionsInMerge: mergeSim.addedInscriptions,
    skippedDuplicateInscriptionsInMerge: mergeSim.skippedDuplicateInscriptions,
    maxMultiYearSpan,
    matchedSamples: mergeSim.matchedSamples,
  };
}

/**
 * Applique l'importation d'un fichier SQL selon la stratégie choisie :
 * - `merge_deduplicate` : fusionne en rattachant automatiquement les étudiants
 *   multi-années (5-10 ans) et en ignorant les doublons d'inscriptions.
 * - `replace_deduplicate` : remplace la base locale tout en consolidant les
 *   doublons d'étudiants multi-années présents dans le dump SQL.
 * - `replace_exact` : remplace la base locale à l'identique.
 */
export function applySqlImport(
  currentDb: ScolariteDatabase,
  sqlText: string,
  mode: SqlImportMode
): SqlImportApplyResult {
  const parsed = importDatabaseSql(sqlText);

  if (mode === 'merge_deduplicate') {
    const merged = mergeAcademicYearBackup(currentDb, parsed, {
      consolidateIncomingMultiYear: true,
    });
    return {
      nextDb: merged.nextDb,
      mode,
      restoredAnneeLabels: merged.restoredAnneeLabels,
      addedInscriptions: merged.addedInscriptions,
      skippedDuplicateInscriptions: merged.skippedDuplicateInscriptions,
      addedEtudiants: merged.addedEtudiants,
      matchedEtudiants: merged.matchedEtudiants,
      consolidatedIntraFileStudents: merged.consolidatedIntraFileStudents,
      consolidatedIntraFileInscriptions:
        merged.consolidatedIntraFileInscriptions,
    };
  }

  if (mode === 'replace_deduplicate') {
    const consolidated = consolidateMultiYearDuplicates(parsed);
    return {
      nextDb: consolidated.nextDb,
      mode,
      restoredAnneeLabels: sortYearLabelsAsc(
        consolidated.nextDb.annees.map((a) => a.annee)
      ),
      addedInscriptions: consolidated.nextDb.inscriptions.length,
      skippedDuplicateInscriptions: consolidated.removedDuplicateInscriptions,
      addedEtudiants: consolidated.nextDb.etudiants.length,
      matchedEtudiants: 0,
      consolidatedIntraFileStudents: consolidated.mergedStudentCount,
      consolidatedIntraFileInscriptions:
        consolidated.removedDuplicateInscriptions,
    };
  }

  return {
    nextDb: parsed,
    mode,
    restoredAnneeLabels: sortYearLabelsAsc(parsed.annees.map((a) => a.annee)),
    addedInscriptions: parsed.inscriptions.length,
    skippedDuplicateInscriptions: 0,
    addedEtudiants: parsed.etudiants.length,
    matchedEtudiants: 0,
    consolidatedIntraFileStudents: 0,
    consolidatedIntraFileInscriptions: 0,
  };
}
