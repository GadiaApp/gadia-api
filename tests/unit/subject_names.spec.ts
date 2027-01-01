import { test } from '@japa/runner'
import { shorten } from '#services/subject_creation'

test.group('Short names of the subjects', () => {
  for (const [name, short] of [
    ['Spécialité LLCE anglais', 'Spé LLCE anglais'],
    ['Spécialité LLCE anglais monde contemporain', 'Spé LLCE AMC'],
    ['Éducation physique et sportive', 'Éducation physique e'],
  ])
    test(`shortens "${name}"`, ({ assert }) => assert.equal(shorten(name), short))
})
