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
