/**
 * The only elements and attributes that Gadia reads in the files of the French
 * ministry. Attributes start with "@". "true" keeps a text, and an object keeps
 * a list of elements. Anything else is skipped while reading: these files also
 * hold professions and payments.
 *
 * The names come from what GEPI reads. They are to be checked on recent files.
 */
export interface Wanted {
  [name: string]: true | Wanted
}

export const OFFICIAL_KINDS = [
  'sts',
  'siecle_nomenclature',
  'siecle_structures',
  'siecle_pupils',
  'siecle_guardians',
] as const
export type OfficialKind = (typeof OFFICIAL_KINDS)[number]

const ORIGIN: Wanted = {
  UAJ: true,
  ANNEE_SCOLAIRE: true,
}

const ADDRESSES: Wanted = {
  ADRESSE: {
    '@ADRESSE_ID': true,
    'LIGNE1_ADRESSE': true,
    'LIGNE2_ADRESSE': true,
    'LIGNE3_ADRESSE': true,
    'LIGNE4_ADRESSE': true,
    'CODE_POSTAL': true,
    'LIBELLE_POSTAL': true,
    'COMMUNE_ETRANGERE': true,
    'LL_PAYS': true,
  },
}

const SUBJECT: Wanted = {
  '@CODE': true,
  '@CODE_MATIERE': true,
  'CODE_GESTION': true,
  'LIBELLE_COURT': true,
  'LIBELLE_LONG': true,
  'LIBELLE_EDITION': true,
}

const SERVICES: Wanted = {
  SERVICE: {
    '@CODE_MATIERE': true,
    'ENSEIGNANTS': { ENSEIGNANT: { '@ID': true, '@TYPE': true } },
  },
}

const PLACES: Wanted = {
  DIVISIONS: {
    DIVISION: {
      '@CODE': true,
      'LIBELLE_LONG': true,
      'MEFS_APPARTENANCE': { MEF_APPARTENANCE: { '@CODE': true } },
      'SERVICES': SERVICES,
    },
  },
  GROUPES: {
    GROUPE: {
      '@CODE': true,
      'LIBELLE_LONG': true,
      'DIVISIONS_APPARTENANCE': { DIVISION_APPARTENANCE: { '@CODE': true } },
      'SERVICES': SERVICES,
    },
  },
}

const STS: Wanted = {
  PARAMETRES: {
    UAJ: { '@CODE': true },
    ANNEE_SCOLAIRE: { '@ANNEE': true },
  },
  NOMENCLATURES: { MATIERES: { MATIERE: SUBJECT } },
  DONNEES: {
    STRUCTURE: PLACES,
    INDIVIDUS: {
      INDIVIDU: {
        '@ID': true,
        '@TYPE': true,
        'NUMEN': true,
        'NOM_USAGE': true,
        'NOM_PATRONYMIQUE': true,
        'PRENOM': true,
        'FONCTION': true,
        'PROFS_PRINC': { PROF_PRINC: { CODE_STRUCTURE: true } },
      },
    },
  },
}

const NOMENCLATURE: Wanted = {
  PARAMETRES: ORIGIN,
  DONNEES: {
    MATIERES: { MATIERE: SUBJECT },
    MEFS: { MEF: { '@CODE_MEF': true, 'FORMATION': true, 'LIBELLE_LONG': true } },
  },
}

const STRUCTURES: Wanted = {
  PARAMETRES: ORIGIN,
  DONNEES: { ...PLACES, STRUCTURE: PLACES },
}

const PUPILS: Wanted = {
  PARAMETRES: ORIGIN,
  DONNEES: {
    ELEVES: {
      ELEVE: {
        '@ELEVE_ID': true,
        'ID_NATIONAL': true,
        'NOM': true,
        'NOM_DE_FAMILLE': true,
        'NOM_USAGE': true,
        'PRENOM': true,
        'DATE_NAISS': true,
        'CODE_COMMUNE_INSEE_NAISS': true,
        'VILLE_NAISS': true,
        'DATE_ENTREE': true,
        'DATE_SORTIE': true,
        'CODE_MEF': true,
        'TEL_PERSONNEL': true,
        'TEL_PORTABLE': true,
        'MEL': true,
        'ADRESSE_ID': true,
      },
    },
    STRUCTURES: {
      STRUCTURES_ELEVE: {
        '@ELEVE_ID': true,
        'STRUCTURE': { CODE_STRUCTURE: true, TYPE_STRUCTURE: true },
      },
    },
    ADRESSES: ADDRESSES,
  },
}

const GUARDIANS: Wanted = {
  PARAMETRES: ORIGIN,
  DONNEES: {
    PERSONNES: {
      PERSONNE: {
        '@PERSONNE_ID': true,
        'NOM': true,
        'NOM_DE_FAMILLE': true,
        'NOM_USAGE': true,
        'PRENOM': true,
        'TEL_PERSONNEL': true,
        'TEL_PORTABLE': true,
        'MEL': true,
        'ADRESSE_ID': true,
      },
    },
    RESPONSABLES: {
      RESPONSABLE_ELEVE: {
        ELEVE_ID: true,
        PERSONNE_ID: true,
        RESP_LEGAL: true,
        NIVEAU_RESPONSABILITE: true,
        PERS_CONTACT: true,
      },
    },
    ADRESSES: ADDRESSES,
  },
}

/**
 * The first element tells which file it is
 */
export const ROOTS: Record<string, { kind: OfficialKind; wanted: Wanted }> = {
  STS_EDT: { kind: 'sts', wanted: STS },
  EDT_STS: { kind: 'sts', wanted: STS },
  BEE_NOMENCLATURES: { kind: 'siecle_nomenclature', wanted: NOMENCLATURE },
  BEE_STRUCTURES: { kind: 'siecle_structures', wanted: STRUCTURES },
  BEE_ELEVES: { kind: 'siecle_pupils', wanted: PUPILS },
  BEE_RESPONSABLES: { kind: 'siecle_guardians', wanted: GUARDIANS },
}
