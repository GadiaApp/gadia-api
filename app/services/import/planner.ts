import { ChoicePlanner } from '#services/import/plan_choices'
import { LessonPlanner } from '#services/import/plan_lessons'
import { PlanDraft } from '#services/import/plan_draft'
import { PeoplePlanner } from '#services/import/plan_people'
import { StructurePlanner } from '#services/import/plan_structure'
import type { Decisions, ImportPlan, SchoolState, Sheets } from '#services/import/plan_types'

/**
 * Compares the files with the school, and tells what the import would do. It
 * reads and writes nothing: the preview and the import call it with the same
 * values, and must get the same answer.
 */
export function planImport(sheets: Sheets, state: SchoolState, decisions: Decisions): ImportPlan {
  const draft = new PlanDraft(state, decisions)
  const structure = new StructurePlanner(draft)
  const people = new PeoplePlanner(draft, structure)

  structure.planSubjects(sheets.subjects ?? [])
  structure.planGroups(sheets.groups ?? [])
  people.planPupils(sheets.pupils ?? [])
  people.planGuardians(sheets.guardians ?? [])
  people.planTeachers(sheets.teachers ?? [])
  people.planMemberships(sheets.memberships ?? [])
  new ChoicePlanner(draft, structure, people).plan(sheets.choices ?? [])
  structure.planCourses(sheets.courses ?? [], people.people, people.waitingTeachers)
  structure.planRooms(sheets.rooms ?? [])
  const lessons = new LessonPlanner(draft, structure, people)
  lessons.read(sheets.lessons ?? [])
  structure.addCourses()
  lessons.add()
  people.planHeadTeachers(sheets.headTeachers ?? [])
  return { items: draft.items, memory: draft.memory }
}
