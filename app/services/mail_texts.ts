interface MailText {
  subject: string
  text: string
}

const write = (subject: string, ...paragraphs: string[]): MailText => ({
  subject,
  text: `${['Bonjour,', ...paragraphs].join('\n\n')}\n`,
})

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
