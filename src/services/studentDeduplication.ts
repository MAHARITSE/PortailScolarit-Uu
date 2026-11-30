import {
  Etudiant,
  ScolariteDatabase,
} from '../types/scolarite';

export type StudentMatchReason =
  | 'id'
  | 'cin'
  | 'matricule'
  | 'identity_dob'
  | 'identity_filiation';

export interface StudentIdentityCandidate {
  id?: number;
  nom: string;
  prenom: string;
  dateNaissance?: string;
  lieuNaissance?: string;
  numeroCin?: string;
  nomPere?: string;
  nomMere?: string;
  numInscriptions?: string[];
}

export interface IndexedStudentRecord<TKey extends string | number = number> {
  key: TKey;
  id?: number;
  nom: string;
  prenom: string;
  dateNaissance: string;
  lieuNaissance: string;
  numeroCin: string;
  nomPere: string;
  nomMere: string;
  matricules: Set<string>;
  annees: Set<string>;
}

export interface StudentMatchResult<TKey extends string | number = number> {
  record: IndexedStudentRecord<TKey>;
  reason: StudentMatchReason;
}

export function normalizeIdentityText(raw: string | null | undefined): string {
  return (raw ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/['’`\-_.,/\\]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function normalizeCinKey(raw: string | null | undefined): string {
  const cleaned = (raw ?? '')
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, '')
    .trim();
  return cleaned.length >= 6 ? cleaned : '';
}

export function normalizeMatriculeKey(raw: string | null | undefined): string {
  const cleaned = (raw ?? '')
    .toUpperCase()
    .replace(/[\s.\-_/]+/g, '')
    .trim();
  return cleaned.length >= 3 ? cleaned : '';
}

export function buildNameKey(
  nom: string | null | undefined,
  prenom: string | null | undefined
): string {
  const n = normalizeIdentityText(nom);
  const p = normalizeIdentityText(prenom);
  if (!n) return '';
  return `${n}|${p}`;
}

export function formatMatchReasonLabel(reason: StudentMatchReason): string {
  switch (reason) {
    case 'id':
      return 'Identifiant fiche';
    case 'cin':
      return 'CIN';
    case 'matricule':
      return 'Matricule';
    case 'identity_dob':
      return 'Nom + Prénom + Naissance';
    case 'identity_filiation':
      return 'Nom + Prénom + Filiation';
  }
}

function hasConflictingCin(cinA: string, cinB: string): boolean {
  const a = normalizeCinKey(cinA);
  const b = normalizeCinKey(cinB);
  return Boolean(a && b && a !== b);
}

function hasConflictingDob(dobA: string, dobB: string): boolean {
  const a = (dobA ?? '').trim();
  const b = (dobB ?? '').trim();
  return Boolean(a && b && a !== b);
}

function namesLookCompatibleForCin(
  nomA: string,
  prenomA: string,
  nomB: string,
  prenomB: string
): boolean {
  const nA = normalizeIdentityText(nomA);
  const nB = normalizeIdentityText(nomB);
  const pA = normalizeIdentityText(prenomA);
  const pB = normalizeIdentityText(prenomB);
  if (!nA || !nB) return true;
  if (nA === nB) return true;
  if (pA && pB && pA === pB) return true;
  if (nA.includes(nB) || nB.includes(nA)) return true;
  const fullA = `${nA} ${pA}`.trim();
  const fullB = `${nB} ${pB}`.trim();
  const tokensA = new Set(fullA.split(' ').filter((t) => t.length >= 2));
  for (const token of fullB.split(' ')) {
    if (token.length >= 2 && tokensA.has(token)) return true;
  }
  return false;
}

function isCompatibleForNameMatch(
  existing: Pick<
    IndexedStudentRecord<string | number>,
    'numeroCin' | 'lieuNaissance' | 'nomMere'
  >,
  incoming: StudentIdentityCandidate
): boolean {
  if (hasConflictingCin(existing.numeroCin, incoming.numeroCin ?? '')) {
    return false;
  }
  const mereA = normalizeIdentityText(existing.nomMere);
  const mereB = normalizeIdentityText(incoming.nomMere);
  if (mereA && mereB && mereA !== mereB) {
    // Tolère qu'un nom de mère soit un sous-ensemble de l'autre (ex. "RASOA" vs "RASOA Marie")
    if (!mereA.includes(mereB) && !mereB.includes(mereA)) {
      return false;
    }
  }
  const lieuA = normalizeIdentityText(existing.lieuNaissance);
  const lieuB = normalizeIdentityText(incoming.lieuNaissance);
  if (lieuA && lieuB && lieuA !== lieuB) {
    if (!lieuA.includes(lieuB) && !lieuB.includes(lieuA)) {
      return false;
    }
  }
  return true;
}

/**
 * Index multi-critères rapide (O(1)) pour reconnaître un même étudiant sur 5 à 10 ans
 * d'études universitaires lors des importations Excel et SQL.
 */
export class StudentIdentityIndex<TKey extends string | number = number> {
  private readonly records = new Map<TKey, IndexedStudentRecord<TKey>>();
  private readonly byId = new Map<number, IndexedStudentRecord<TKey>>();
  private readonly byCin = new Map<string, IndexedStudentRecord<TKey>[]>();
  private readonly byMatricule = new Map<string, IndexedStudentRecord<TKey>[]>();
  private readonly byName = new Map<string, IndexedStudentRecord<TKey>[]>();

  private pushToBucket(
    map: Map<string, IndexedStudentRecord<TKey>[]>,
    bucketKey: string,
    rec: IndexedStudentRecord<TKey>
  ): void {
    if (!bucketKey) return;
    let list = map.get(bucketKey);
    if (!list) {
      list = [];
      map.set(bucketKey, list);
    }
    if (!list.includes(rec)) {
      list.push(rec);
    }
  }

  addRecord(
    key: TKey,
    data: StudentIdentityCandidate,
    annees: Iterable<string> = []
  ): IndexedStudentRecord<TKey> {
    const matricules = new Set<string>();
    for (const rawMat of data.numInscriptions ?? []) {
      const m = normalizeMatriculeKey(rawMat);
      if (m) matricules.add(m);
    }

    const rec: IndexedStudentRecord<TKey> = {
      key,
      id: data.id,
      nom: data.nom ?? '',
      prenom: data.prenom ?? '',
      dateNaissance: (data.dateNaissance ?? '').trim(),
      lieuNaissance: (data.lieuNaissance ?? '').trim(),
      numeroCin: (data.numeroCin ?? '').trim(),
      nomPere: (data.nomPere ?? '').trim(),
      nomMere: (data.nomMere ?? '').trim(),
      matricules,
      annees: new Set(
        Array.from(annees)
          .map((a) => a.trim())
          .filter(Boolean)
      ),
    };

    this.records.set(key, rec);
    if (rec.id !== undefined) {
      this.byId.set(rec.id, rec);
    }
    const cinKey = normalizeCinKey(rec.numeroCin);
    if (cinKey) this.pushToBucket(this.byCin, cinKey, rec);
    for (const m of rec.matricules) {
      this.pushToBucket(this.byMatricule, m, rec);
    }
    const nameKey = buildNameKey(rec.nom, rec.prenom);
    if (nameKey) this.pushToBucket(this.byName, nameKey, rec);

    return rec;
  }

  get(key: TKey): IndexedStudentRecord<TKey> | undefined {
    return this.records.get(key);
  }

  /**
   * Enrichit les métadonnées indexées d'un étudiant existant lorsqu'une nouvelle
   * année apporte un CIN, une date de naissance, une filiation ou un matricule.
   */
  enrichRecord(
    key: TKey,
    incoming: StudentIdentityCandidate,
    anneeLabel?: string
  ): void {
    const rec = this.records.get(key);
    if (!rec) return;

    if (!rec.dateNaissance && incoming.dateNaissance?.trim()) {
      rec.dateNaissance = incoming.dateNaissance.trim();
    }
    if (!rec.lieuNaissance && incoming.lieuNaissance?.trim()) {
      rec.lieuNaissance = incoming.lieuNaissance.trim();
    }
    if (!rec.nomPere && incoming.nomPere?.trim()) {
      rec.nomPere = incoming.nomPere.trim();
    }
    if (!rec.nomMere && incoming.nomMere?.trim()) {
      rec.nomMere = incoming.nomMere.trim();
    }
    if (!normalizeCinKey(rec.numeroCin) && normalizeCinKey(incoming.numeroCin)) {
      rec.numeroCin = (incoming.numeroCin ?? '').trim();
      this.pushToBucket(this.byCin, normalizeCinKey(rec.numeroCin), rec);
    }
    for (const rawMat of incoming.numInscriptions ?? []) {
      const m = normalizeMatriculeKey(rawMat);
      if (m && !rec.matricules.has(m)) {
        rec.matricules.add(m);
        this.pushToBucket(this.byMatricule, m, rec);
      }
    }
    if (anneeLabel?.trim()) {
      rec.annees.add(anneeLabel.trim());
    }
  }

  findMatch(
    incoming: StudentIdentityCandidate,
    options?: { allowIdMatch?: boolean; excludeKeys?: Set<TKey> }
  ): StudentMatchResult<TKey> | null {
    const excluded = options?.excludeKeys;
    const isAllowed = (rec: IndexedStudentRecord<TKey>) =>
      !excluded || !excluded.has(rec.key);

    const incomingNameKey = buildNameKey(incoming.nom, incoming.prenom);
    const incomingCin = normalizeCinKey(incoming.numeroCin);
    const incomingDob = (incoming.dateNaissance ?? '').trim();
    const incomingMats = (incoming.numInscriptions ?? [])
      .map((m) => normalizeMatriculeKey(m))
      .filter(Boolean);

    // 1. Correspondance par ID (uniquement fusion SQL) si même nom+prénom sans conflit dur
    if (options?.allowIdMatch && incoming.id !== undefined) {
      const byIdRec = this.byId.get(incoming.id);
      if (
        byIdRec &&
        isAllowed(byIdRec) &&
        incomingNameKey &&
        buildNameKey(byIdRec.nom, byIdRec.prenom) === incomingNameKey &&
        !hasConflictingCin(byIdRec.numeroCin, incoming.numeroCin ?? '') &&
        !hasConflictingDob(byIdRec.dateNaissance, incomingDob)
      ) {
        return { record: byIdRec, reason: 'id' };
      }
    }

    // 2. Correspondance par CIN (>= 6 caractères)
    if (incomingCin) {
      const cinCandidates = this.byCin.get(incomingCin) ?? [];
      for (const rec of cinCandidates) {
        if (!isAllowed(rec)) continue;
        if (
          hasConflictingDob(rec.dateNaissance, incomingDob) &&
          normalizeIdentityText(rec.nom) !== normalizeIdentityText(incoming.nom)
        ) {
          continue;
        }
        if (
          namesLookCompatibleForCin(
            rec.nom,
            rec.prenom,
            incoming.nom,
            incoming.prenom
          )
        ) {
          return { record: rec, reason: 'cin' };
        }
      }
    }

    // 3. Correspondance par Matricule (numInscription) conservé sur plusieurs années + nom compatible
    for (const mat of incomingMats) {
      const matCandidates = this.byMatricule.get(mat) ?? [];
      for (const rec of matCandidates) {
        if (!isAllowed(rec)) continue;
        if (hasConflictingCin(rec.numeroCin, incoming.numeroCin ?? '')) continue;
        if (hasConflictingDob(rec.dateNaissance, incomingDob)) continue;

        const sameFullName =
          incomingNameKey !== '' &&
          buildNameKey(rec.nom, rec.prenom) === incomingNameKey;
        const sameLastNameAndDob =
          normalizeIdentityText(rec.nom) !== '' &&
          normalizeIdentityText(rec.nom) ===
            normalizeIdentityText(incoming.nom) &&
          Boolean(rec.dateNaissance && incomingDob && rec.dateNaissance === incomingDob);

        if (sameFullName || sameLastNameAndDob) {
          return { record: rec, reason: 'matricule' };
        }
      }
    }

    // 4. Correspondance par Nom + Prénom normalisés (insensible aux accents/espaces) + Date de naissance
    if (incomingNameKey) {
      const nameCandidates = this.byName.get(incomingNameKey) ?? [];

      if (incomingDob) {
        for (const rec of nameCandidates) {
          if (!isAllowed(rec)) continue;
          if (!rec.dateNaissance || rec.dateNaissance !== incomingDob) continue;
          if (!isCompatibleForNameMatch(rec, incoming)) continue;
          return { record: rec, reason: 'identity_dob' };
        }
      }

      // 5. Si la date de naissance manque sur l'une des années : Nom + Prénom + Filiation (Mère + Lieu ou Père)
      const incomingMere = normalizeIdentityText(incoming.nomMere);
      const incomingPere = normalizeIdentityText(incoming.nomPere);
      const incomingLieu = normalizeIdentityText(incoming.lieuNaissance);
      if (incomingMere || (incomingPere && incomingLieu)) {
        for (const rec of nameCandidates) {
          if (!isAllowed(rec)) continue;
          if (hasConflictingDob(rec.dateNaissance, incomingDob)) continue;
          if (hasConflictingCin(rec.numeroCin, incoming.numeroCin ?? '')) continue;

          const recMere = normalizeIdentityText(rec.nomMere);
          const recPere = normalizeIdentityText(rec.nomPere);
          const recLieu = normalizeIdentityText(rec.lieuNaissance);

          const mereMatch =
            Boolean(recMere && incomingMere) &&
            (recMere === incomingMere ||
              recMere.includes(incomingMere) ||
              incomingMere.includes(recMere));
          const pereMatch =
            Boolean(recPere && incomingPere) &&
            (recPere === incomingPere ||
              recPere.includes(incomingPere) ||
              incomingPere.includes(recPere));
          const lieuMatch =
            Boolean(recLieu && incomingLieu) &&
            (recLieu === incomingLieu ||
              recLieu.includes(incomingLieu) ||
              incomingLieu.includes(recLieu));

          if (mereMatch && (lieuMatch || pereMatch || (!recLieu && !incomingLieu))) {
            return { record: rec, reason: 'identity_filiation' };
          }
          if (pereMatch && lieuMatch) {
            return { record: rec, reason: 'identity_filiation' };
          }
        }
      }
    }

    return null;
  }
}

/**
 * Construit un StudentIdentityIndex complet à partir d'une base existante,
 * incluant tous les matricules et toutes les années historiques de chaque étudiant.
 */
export function buildStudentIdentityIndexFromDb(
  db: ScolariteDatabase
): StudentIdentityIndex<number> {
  const anneeById = new Map(db.annees.map((a) => [a.id, a.annee.trim()]));
  const matsByStudent = new Map<number, Set<string>>();
  const anneesByStudent = new Map<number, Set<string>>();

  for (const ins of db.inscriptions) {
    if (ins.numInscription?.trim()) {
      let set = matsByStudent.get(ins.idEtudiant);
      if (!set) {
        set = new Set();
        matsByStudent.set(ins.idEtudiant, set);
      }
      set.add(ins.numInscription.trim());
    }
    const label = anneeById.get(ins.idAnnee);
    if (label) {
      let set = anneesByStudent.get(ins.idEtudiant);
      if (!set) {
        set = new Set();
        anneesByStudent.set(ins.idEtudiant, set);
      }
      set.add(label);
    }
  }

  const index = new StudentIdentityIndex<number>();
  for (const e of db.etudiants) {
    index.addRecord(
      e.id,
      {
        id: e.id,
        nom: e.nom,
        prenom: e.prenom,
        dateNaissance: e.dateNaissance,
        lieuNaissance: e.lieuNaissance,
        numeroCin: e.numeroCin,
        nomPere: e.nomPere,
        nomMere: e.nomMere,
        numInscriptions: Array.from(matsByStudent.get(e.id) ?? []),
      },
      anneesByStudent.get(e.id) ?? []
    );
  }
  return index;
}

/**
 * Complète les champs vides d'une fiche étudiant existante avec les informations
 * d'une nouvelle inscription (ex. CIN obtenu en L2, téléphone, e-mail, photo)
 * sans écraser les valeurs déjà renseignées.
 */
export function backfillEmptyStudentFields(
  target: Etudiant,
  incoming: Partial<Etudiant>
): boolean {
  let changed = false;
  const fill = <K extends keyof Etudiant>(field: K) => {
    const currentVal = target[field];
    const incomingVal = incoming[field];
    if (
      (currentVal === undefined ||
        currentVal === null ||
        String(currentVal).trim() === '') &&
      incomingVal !== undefined &&
      incomingVal !== null &&
      String(incomingVal).trim() !== ''
    ) {
      target[field] = incomingVal;
      changed = true;
    }
  };

  fill('dateNaissance');
  fill('lieuNaissance');
  fill('telephone');
  fill('adresse');
  fill('email');
  fill('numeroCin');
  fill('dateCin');
  fill('lieuDelivrance');
  fill('nomPere');
  fill('nomMere');
  fill('photo');

  return changed;
}

export interface MultiYearConsolidationResult {
  nextDb: ScolariteDatabase;
  mergedStudentCount: number;
  removedDuplicateInscriptions: number;
  consolidatedGroups: number;
}

/**
 * Détecte et consolide automatiquement les fiches étudiant dupliquées sur plusieurs
 * années universitaires à l'intérieur d'une même base/sauvegarde SQL (ex. même étudiant
 * recréé sous des IDs différents entre L1, L2, L3, M1, M2 sur 5 à 10 ans).
 *
 * Préserve les fiches distinctes d'une même année ayant des matricules différents
 * et sans CIN partagé (homonymes ou anomalies signalées dans l'Audit).
 */
export function consolidateMultiYearDuplicates(
  db: ScolariteDatabase
): MultiYearConsolidationResult {
  const anneeIdsByStudent = new Map<number, Set<number>>();
  const matsByStudent = new Map<number, Set<string>>();
  const anneeLabelById = new Map(db.annees.map((a) => [a.id, a.annee.trim()]));

  for (const ins of db.inscriptions) {
    let annSet = anneeIdsByStudent.get(ins.idEtudiant);
    if (!annSet) {
      annSet = new Set();
      anneeIdsByStudent.set(ins.idEtudiant, annSet);
    }
    annSet.add(ins.idAnnee);

    const mat = normalizeMatriculeKey(ins.numInscription);
    if (mat) {
      let matSet = matsByStudent.get(ins.idEtudiant);
      if (!matSet) {
        matSet = new Set();
        matsByStudent.set(ins.idEtudiant, matSet);
      }
      matSet.add(mat);
    }
  }

  const index = new StudentIdentityIndex<number>();
  const keptStudents: Etudiant[] = [];
  const keptById = new Map<number, Etudiant>();
  const idRemap = new Map<number, number>();
  const mergedTargetIds = new Set<number>();
  let mergedStudentCount = 0;

  for (const rawStudent of db.etudiants) {
    const sYears = anneeIdsByStudent.get(rawStudent.id) ?? new Set<number>();
    const sMats = Array.from(matsByStudent.get(rawStudent.id) ?? []);
    const sYearLabels = Array.from(sYears)
      .map((id) => anneeLabelById.get(id) ?? '')
      .filter(Boolean);

    const candidate: StudentIdentityCandidate = {
      nom: rawStudent.nom,
      prenom: rawStudent.prenom,
      dateNaissance: rawStudent.dateNaissance,
      lieuNaissance: rawStudent.lieuNaissance,
      numeroCin: rawStudent.numeroCin,
      nomPere: rawStudent.nomPere,
      nomMere: rawStudent.nomMere,
      numInscriptions: sMats,
    };

    const match = index.findMatch(candidate, { allowIdMatch: false });
    let shouldConsolidate = false;

    if (match) {
      const targetId = match.record.key;
      const targetYears = anneeIdsByStudent.get(targetId) ?? new Set<number>();

      // Détermine si les deux fiches couvrent des années différentes (parcours multi-années)
      const spansDifferentYears =
        sYears.size > 0 &&
        targetYears.size > 0 &&
        Array.from(sYears).some((y) => !targetYears.has(y));

      if (
        match.reason === 'cin' ||
        match.reason === 'matricule' ||
        spansDifferentYears
      ) {
        shouldConsolidate = true;
      }
    }

    if (shouldConsolidate && match) {
      const canonicalId = match.record.key;
      const canonical = keptById.get(canonicalId)!;
      backfillEmptyStudentFields(canonical, rawStudent);
      index.enrichRecord(canonicalId, candidate);
      for (const y of sYears) {
        let tSet = anneeIdsByStudent.get(canonicalId);
        if (!tSet) {
          tSet = new Set();
          anneeIdsByStudent.set(canonicalId, tSet);
        }
        tSet.add(y);
      }
      idRemap.set(rawStudent.id, canonicalId);
      mergedTargetIds.add(canonicalId);
      mergedStudentCount++;
    } else {
      const copy: Etudiant = { ...rawStudent };
      keptStudents.push(copy);
      keptById.set(copy.id, copy);
      idRemap.set(copy.id, copy.id);
      index.addRecord(copy.id, { ...candidate, id: copy.id }, sYearLabels);
    }
  }

  if (mergedStudentCount === 0) {
    return {
      nextDb: db,
      mergedStudentCount: 0,
      removedDuplicateInscriptions: 0,
      consolidatedGroups: 0,
    };
  }

  const seenFiliereKeys = new Set<string>();
  const dedupedInscriptions = [];
  let removedDuplicateInscriptions = 0;

  for (const ins of db.inscriptions) {
    const mappedStudentId = idRemap.get(ins.idEtudiant) ?? ins.idEtudiant;
    const key = `${mappedStudentId}|${ins.idAnnee}|${ins.idMention}|${ins.idNiveau}|${ins.idParcours ?? ''}`;
    if (seenFiliereKeys.has(key)) {
      removedDuplicateInscriptions++;
      continue;
    }
    seenFiliereKeys.add(key);
    dedupedInscriptions.push({
      ...ins,
      idEtudiant: mappedStudentId,
      ...(ins.customValues ? { customValues: { ...ins.customValues } } : {}),
    });
  }

  return {
    nextDb: {
      ...db,
      etudiants: keptStudents,
      inscriptions: dedupedInscriptions,
    },
    mergedStudentCount,
    removedDuplicateInscriptions,
    consolidatedGroups: mergedTargetIds.size,
  };
}
