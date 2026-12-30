import type { StaffRoleName } from '#models/staff_role'

interface MailText {
  subject: string
  text: string
}

const write = (subject: string, ...paragraphs: string[]): MailText => ({
  subject,
  text: `${['Bonjour,', ...paragraphs].join('\n\n')}\n`,
})

const WARNING = 'Si vous n’y êtes pour rien, prévenez tout de suite votre établissement.'

/**
 * Whoever owns the address may not know Gadia: nothing tells whose account it is.
 */
export const emailCheckText = (code: string) =>
  write(
    'Vérifiez votre adresse e-mail',
    `Voici le code à saisir dans Gadia pour enregistrer cette adresse : ${code}`,
    'Il est valable 30 minutes. Si vous n’avez rien demandé, ignorez ce message.'
  )

export const passwordLinkText = (login: string, link: string) =>
  write(
    'Choisissez un nouveau mot de passe',
    `Vous avez demandé un nouveau mot de passe pour le compte ${login}. Ouvrez ce lien pour le choisir :`,
    link,
    'Il est valable une heure et ne sert qu’une fois.',
    'Si vous n’avez rien demandé, ignorez ce message : votre mot de passe ne change pas.'
  )

/**
 * What is told about an account to the person who has it
 */
export const ACCOUNT_NOTICES = {
  password_changed: (login: string) =>
    write(
      'Votre mot de passe a été changé',
      `Le mot de passe du compte ${login} vient d’être changé.`,
      WARNING
    ),
  provider_linked: (login: string) =>
    write(
      'Votre compte a été relié',
      `Le compte ${login} s’ouvre maintenant aussi avec un autre service de connexion.`,
      WARNING
    ),
  provider_unlinked: (login: string) =>
    write(
      'Un lien de votre compte a été retiré',
      `Le compte ${login} ne s’ouvre plus avec l’un de ses services de connexion.`,
      WARNING
    ),
  second_step_added: (login: string) =>
    write(
      'La double authentification a été ajoutée',
      `Le compte ${login} demande maintenant un code à la connexion.`,
      WARNING
    ),
  backup_codes_renewed: (login: string) =>
    write(
      'De nouveaux codes de secours ont été créés',
      `Les anciens codes de secours du compte ${login} ne marchent plus.`,
      WARNING
    ),
  second_step_removed: (login: string) =>
    write(
      'La double authentification a été retirée',
      `Le compte ${login} ne demande plus de code à la connexion.`,
      WARNING
    ),
  recovery_email_removed: (login: string) =>
    write(
      'Votre adresse de récupération a été retirée',
      `Cette adresse ne permet plus de retrouver le compte ${login}.`,
      WARNING
    ),
  second_step_abandoned: (login: string) =>
    write(
      'Votre mot de passe a été utilisé sans le code',
      `Quelqu’un a donné le bon mot de passe du compte ${login}, mais pas le code de double authentification. Il n’a rien pu voir.`,
      'Si ce n’est pas vous, changez votre mot de passe dans Gadia.'
    ),
}

export type AccountNotice = keyof typeof ACCOUNT_NOTICES

const ROLE_NAMES: Record<StaffRoleName, string> = {
  supervisor: 'surveillant',
  school_life: 'vie scolaire',
  management: 'direction',
  admin: 'administrateur',
}

/**
 * The mail leaves the school: the names stay in Gadia.
 */
export const roleGivenText = (role: StaffRoleName) =>
  write(
    'Un rôle a été donné dans Gadia',
    `Le rôle « ${ROLE_NAMES[role]} » vient d’être donné à une personne.`,
    'Votre accueil dans Gadia montre à qui, et par qui.'
  )

export const signInChangedText = () =>
  write(
    'La connexion à Gadia a été modifiée',
    'Les moyens de connexion de votre établissement viennent d’être changés.',
    'Votre accueil dans Gadia montre par qui.',
    WARNING
  )

/**
 * The address can be read by somebody else: nothing tells which child it is, nor why.
 */
export const familyNoticeText = () =>
  write(
    'Une information vous attend dans Gadia',
    'Une information sur la scolarité de votre enfant vous attend dans Gadia.',
    'Connectez-vous pour la lire.'
  )
