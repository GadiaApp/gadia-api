import { copyFile, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import app from '@adonisjs/core/services/app'
import type { LetterContent } from '#contracts/letters'
import { compileTypst, type Logo, withTypstFolder, writeLogo } from '#services/typst'

/**
 * Makes one PDF with all these letters. What they say goes through a file of data: Typst never
 * reads it as a part of its program.
 */
export const printLetters = (letters: LetterContent[], logo: Logo | null): Promise<Buffer> =>
  withTypstFolder(async (folder) => {
    const data = {
      title: letters.length === 1 ? letters[0].subject : 'Courriers',
      author: letters[0].school || 'Gadia',
      logo: await writeLogo(folder, logo),
      letters,
    }
    await writeFile(join(folder, 'letters.json'), JSON.stringify(data))
    await copyFile(app.makePath('resources/letters/letter.typ'), join(folder, 'letter.typ'))
    await compileTypst(folder, 'letter.typ', 'letters.pdf')
    return readFile(join(folder, 'letters.pdf'))
  })
