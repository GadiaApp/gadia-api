import { test } from '@japa/runner'
import type { ClassSettingContent, PlannedPupil } from '#contracts/class_plan'
import ClassQuestion from '#services/year_plan/class_question'
import { countTraits, type TraitValues } from '#services/year_plan/trait_counts'

const SETTING: ClassSettingContent = {
  classes: [
    { classId: 'A', maxSize: 30 },
    { classId: 'B', maxSize: 30 },
  ],
  ...{ rules: [], maxElectives: null, gathered: [], planTypes: [] },
  priorities: ['options', 'apart', 'together', 'behaviour', 'sizes'],
}

const pupil = (id: string, optionIds: string[] = []): PlannedPupil => ({
  ...{ id, classId: null, isKept: false, subjectIds: [], optionIds },
})

const values = (known: Record<string, string[]>): TraitValues => new Map(Object.entries(known))

const NOTHING = {
  ...{ repeaters: values({}), ages: values({}) },
  ...{ formerClasses: values({}), supportPlans: values({}) },
}

const ask = (setting: Partial<ClassSettingContent>, pupils: PlannedPupil[], traits = {}) =>
  new ClassQuestion({ ...SETTING, ...setting }, pupils, [], () => 1, [], traits).ask()

test.group('Question about classes', () => {
  test('puts the options to spread just after the other options', ({ assert }) => {
    const rule = { classIds: [], maxClasses: null, isSpread: true }
    const rules = ['latin', 'greek', 'music'].map((subjectId) => ({ ...rule, subjectId }))
    const pupils = [pupil('1', ['latin']), pupil('2', ['latin', 'greek']), pupil('3')]
    const { traits, priorities, classes } = ask({ rules }, pupils)
    assert.deepEqual(
      traits!.map(({ kind, sets }) => [kind, sets.map((set) => set.length)]),
      [['spread', [2, 1]]]
    )
    assert.deepEqual(priorities.slice(0, 3), ['options', { traitId: traits![0].id }, 'apart'])
    assert.isTrue(classes.every(({ optionIds }) => optionIds.length === 3))
  })

  test('leaves out a trait that nobody has among these pupils', ({ assert }) => {
    const priorities = ['repeaters', 'options', 'sizes'] as const
    const repeaters = values({ elsewhere: ['repeater'], 1: [] })
    const question = ask({ priorities: [...priorities] }, [pupil('1')], { repeaters })
    assert.notProperty(question, 'traits')
    assert.deepEqual(question.priorities, ['options', 'sizes', 'apart', 'together', 'bands'])
  })
})

test.group('Traits of each class', () => {
  test('counts the pupils of another age, and the former classes', ({ assert }) => {
    const ages = values({ 1: ['2010'], 2: ['2010'], 3: ['2009'], 4: [] })
    const formerClasses = values({ 1: ['x'], 2: ['y'], 3: ['x'], 4: [] })
    const placed = ['1', '2', '3', '4'].map((id) => ({ id, classId: id < '3' ? 'A' : 'B' }))
    const counts = countTraits(
      { ...NOTHING, ages, formerClasses },
      ['ages', 'formerClasses', 'options'],
      ['A', 'B'],
      placed
    )
    assert.deepEqual(counts, [
      { code: 'ages', classId: 'A', count: 0 },
      { code: 'ages', classId: 'B', count: 1 },
      { code: 'formerClasses', classId: 'A', count: 2 },
      { code: 'formerClasses', classId: 'B', count: 1 },
    ])
  })
})
