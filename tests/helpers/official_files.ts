import { crc32, deflateRawSync } from 'node:zlib'

/**
 * Values that the real files hold, and that must never leave the reader
 */
export const FORBIDDEN = {
  profession: 'PROFESSION-9999',
  formerSchool: 'ANCIEN-LYCEE-9999',
  iban: 'FR7699999999999999999999999',
  sex: 'SEXE-9999',
}

/**
 * Read on purpose
 */
export const OFFICIAL_NUMBERS = {
  pupil: '9912345678K',
  staff: '09A9912345XYZ',
  birthPlace: '69123',
}

interface Origin {
  school?: string
  year?: string
}

const siecle = (root: string, content: string, { school = '0699999Z', year = '2026' }: Origin) =>
  `<?xml version="1.0" encoding="ISO-8859-15"?>
<${root} VERSION="3.0"><PARAMETRES><UAJ>${school}</UAJ><ANNEE_SCOLAIRE>${year}</ANNEE_SCOLAIRE></PARAMETRES>
<DONNEES>${content}</DONNEES></${root}>`

/**
 * An invented school, written as the software of the ministry does
 */
export const officialFiles = {
  sts: ({ school = '0699999Z', year = '2026' }: Origin = {}) =>
    `<?xml version="1.0" encoding="UTF-8"?>
<STS_EDT><PARAMETRES><UAJ CODE="${school}"><SIGLE>LYC</SIGLE></UAJ><ANNEE_SCOLAIRE ANNEE="${year}"/></PARAMETRES>
<NOMENCLATURES><MATIERES><MATIERE CODE="030201"><CODE_GESTION>AGL1</CODE_GESTION><LIBELLE_COURT>ANGLAIS</LIBELLE_COURT><LIBELLE_LONG>ANGLAIS LV1</LIBELLE_LONG></MATIERE><MATIERE CODE="030202"><LIBELLE_LONG>ANGLAIS LV2</LIBELLE_LONG></MATIERE></MATIERES></NOMENCLATURES>
<DONNEES><STRUCTURE><DIVISIONS><DIVISION CODE="2A"><LIBELLE_LONG>Seconde A</LIBELLE_LONG><MEFS_APPARTENANCE><MEF_APPARTENANCE CODE="20010019110"/></MEFS_APPARTENANCE><SERVICES><SERVICE CODE_MATIERE="030201" CODE_MOD_COURS="CG"><ENSEIGNANTS><ENSEIGNANT ID="501" TYPE="epp"/></ENSEIGNANTS></SERVICE></SERVICES></DIVISION></DIVISIONS><GROUPES><GROUPE CODE="2ANG2"><LIBELLE_LONG>Anglais LV2</LIBELLE_LONG><SERVICES><SERVICE CODE_MATIERE="030202"><ENSEIGNANTS><ENSEIGNANT ID="501" TYPE="epp"/><ENSEIGNANT ID="502" TYPE="local"/></ENSEIGNANTS></SERVICE></SERVICES></GROUPE></GROUPES></STRUCTURE>
<INDIVIDUS><INDIVIDU ID="501" TYPE="epp"><NUMEN>${OFFICIAL_NUMBERS.staff}</NUMEN><SEXE>${FORBIDDEN.sex}</SEXE><NOM_USAGE>FAURE</NOM_USAGE><NOM_PATRONYMIQUE>FAURE</NOM_PATRONYMIQUE><PRENOM>Hélène</PRENOM><FONCTION>ENS</FONCTION><PROFS_PRINC><PROF_PRINC><CODE_STRUCTURE>2A</CODE_STRUCTURE></PROF_PRINC></PROFS_PRINC></INDIVIDU><INDIVIDU ID="502" TYPE="local"><NOM_USAGE>ROUX</NOM_USAGE><NOM_PATRONYMIQUE>BLANC</NOM_PATRONYMIQUE><PRENOM>Paule</PRENOM><FONCTION>ENS</FONCTION></INDIVIDU><INDIVIDU ID="503" TYPE="epp"><NOM_USAGE>DURAND</NOM_USAGE><PRENOM>Luc</PRENOM><FONCTION>DIR</FONCTION></INDIVIDU></INDIVIDUS></DONNEES></STS_EDT>`,

  nomenclature: (origin: Origin = {}) =>
    siecle(
      'BEE_NOMENCLATURES',
      `<MEFS><MEF CODE_MEF="20010019110"><FORMATION>2NDE</FORMATION><LIBELLE_LONG>SECONDE GENERALE</LIBELLE_LONG></MEF></MEFS>
<MATIERES><MATIERE CODE_MATIERE="030201"><CODE_GESTION>AGL1</CODE_GESTION><LIBELLE_LONG>ANGLAIS LV1</LIBELLE_LONG></MATIERE></MATIERES>`,
      origin
    ),

  structures: (origin: Origin = {}) =>
    siecle(
      'BEE_STRUCTURES',
      `<DIVISIONS><DIVISION CODE="2A"><LIBELLE_LONG>Seconde A</LIBELLE_LONG></DIVISION></DIVISIONS>`,
      origin
    ),

  pupils: (origin: Origin = {}) =>
    siecle(
      'BEE_ELEVES',
      `<ELEVES><ELEVE ELEVE_ID="1204" ELENOET="77"><ID_NATIONAL>${OFFICIAL_NUMBERS.pupil}</ID_NATIONAL><CODE_SEXE>${FORBIDDEN.sex}</CODE_SEXE><NOM_DE_FAMILLE>COLIN</NOM_DE_FAMILLE><PRENOM>Émile</PRENOM><DATE_NAISS>27/01/2011</DATE_NAISS><CODE_COMMUNE_INSEE_NAISS>${OFFICIAL_NUMBERS.birthPlace}</CODE_COMMUNE_INSEE_NAISS><SCOLARITE_AN_DERNIER><PRENOM>${FORBIDDEN.formerSchool}</PRENOM></SCOLARITE_AN_DERNIER></ELEVE><ELEVE ELEVE_ID="1205"><NOM>PETIT</NOM><PRENOM>Nour</PRENOM><DATE_NAISS>02/02/2011</DATE_NAISS><DATE_SORTIE>15/09/2026</DATE_SORTIE></ELEVE></ELEVES>
<STRUCTURES><STRUCTURES_ELEVE ELEVE_ID="1204"><STRUCTURE><CODE_STRUCTURE>2A</CODE_STRUCTURE><TYPE_STRUCTURE>D</TYPE_STRUCTURE></STRUCTURE><STRUCTURE><CODE_STRUCTURE>2ANG2</CODE_STRUCTURE><TYPE_STRUCTURE>G</TYPE_STRUCTURE></STRUCTURE></STRUCTURES_ELEVE></STRUCTURES>`,
      origin
    ),

  guardians: (origin: Origin = {}) =>
    siecle(
      'BEE_RESPONSABLES',
      `<PERSONNES><PERSONNE PERSONNE_ID="5310"><NOM_DE_FAMILLE>COLIN</NOM_DE_FAMILLE><PRENOM>Ana</PRENOM><CODE_PROFESSION>${FORBIDDEN.profession}</CODE_PROFESSION><TEL_PORTABLE>0199000001</TEL_PORTABLE></PERSONNE><PERSONNE PERSONNE_ID="5311"><NOM_DE_FAMILLE>MOREL</NOM_DE_FAMILLE><PRENOM>Jo</PRENOM></PERSONNE></PERSONNES>
<RESPONSABLES><RESPONSABLE_ELEVE><ELEVE_ID>1204</ELEVE_ID><PERSONNE_ID>5310</PERSONNE_ID><RESP_LEGAL>1</RESP_LEGAL><NIVEAU_RESPONSABILITE>1</NIVEAU_RESPONSABILITE><IBAN>${FORBIDDEN.iban}</IBAN></RESPONSABLE_ELEVE><RESPONSABLE_ELEVE><ELEVE_ID>1204</ELEVE_ID><PERSONNE_ID>5311</PERSONNE_ID><RESP_LEGAL>0</RESP_LEGAL><PERS_CONTACT>1</PERS_CONTACT></RESPONSABLE_ELEVE></RESPONSABLES>`,
      origin
    ),
}

export const inLatin = (text: string) => Buffer.from(text, 'latin1')

/**
 * A ZIP archive. "declared" lies about the size of what it holds.
 */
export function zip(files: { name: string; content: Buffer; declared?: number }[]) {
  const parts: Buffer[] = []
  const directory: Buffer[] = []
  let offset = 0
  for (const { name, content, declared = content.length } of files) {
    const packed = deflateRawSync(content)
    const label = Buffer.from(name)
    const common = Buffer.alloc(26)
    common.writeUInt16LE(20, 0)
    common.writeUInt16LE(8, 4)
    common.writeUInt32LE(crc32(content), 10)
    common.writeUInt32LE(packed.length, 14)
    common.writeUInt32LE(declared, 18)
    common.writeUInt16LE(label.length, 22)
    const local = Buffer.concat([Buffer.from('PK\u0003\u0004'), common, label, packed])
    const tail = Buffer.alloc(14)
    tail.writeUInt32LE(offset, 10)
    directory.push(
      Buffer.concat([Buffer.from('PK\u0001\u0002'), Buffer.from([20, 0]), common, tail, label])
    )
    parts.push(local)
    offset += local.length
  }
  const listed = Buffer.concat(directory)
  const end = Buffer.alloc(18)
  end.writeUInt16LE(files.length, 4)
  end.writeUInt16LE(files.length, 6)
  end.writeUInt32LE(listed.length, 8)
  end.writeUInt32LE(offset, 12)
  return Buffer.concat([...parts, listed, Buffer.from('PK\u0005\u0006'), end])
}
