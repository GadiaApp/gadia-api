import db from '@adonisjs/lucid/services/db'
import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import ClosedPeriod from '#models/closed_period'
import Course from '#models/course'
import DaySlot from '#models/day_slot'
import Enrolment from '#models/enrolment'
import Group from '#models/group'
import Guardianship from '#models/guardianship'
import HeadTeacher from '#models/head_teacher'
import Lesson from '#models/lesson'
import Level from '#models/level'
import Person from '#models/person'
import Room from '#models/room'
import RoomType from '#models/room_type'
import SchoolYear from '#models/school_year'
import Site from '#models/site'
import StaffRole from '#models/staff_role'
import Subject from '#models/subject'
import Teaching from '#models/teaching'
import Term from '#models/term'
import TermPlan from '#models/term_plan'
import LoadLimit from '#models/load_limit'
import LunchRule from '#models/lunch_rule'
import Timetable from '#models/timetable'
import WeekKind from '#models/week_kind'
import AccountService from '#services/account_service'
import { bulkInsert } from '#services/bulk_insert'
import { buildDemoSchool } from '#services/demo_school/build'
import type { DemoStructure } from '#services/demo_school/structure'
import { publishDemoTimetable } from '#services/demo_school/publish'
import type { DemoTimetable } from '#services/demo_school/timetable'

async function saveStructure(structure: DemoStructure, trx: TransactionClientContract) {
  await bulkInsert(TermPlan, structure.termPlans, trx)
  await bulkInsert(Term, structure.terms, trx)
  await bulkInsert(ClosedPeriod, structure.closures, trx)
  await bulkInsert(Site, structure.sites, trx)
  await bulkInsert(RoomType, structure.roomTypes, trx)
  await bulkInsert(Room, structure.rooms, trx)
  await bulkInsert(Subject, structure.subjects, trx)
  await trx.table('term_plan_levels').multiInsert(
    structure.termPlanLevels.map(({ termPlanId, schoolYearId, levelId }) => ({
      term_plan_id: termPlanId,
      school_year_id: schoolYearId,
      level_id: levelId,
    }))
  )
  await trx.table('room_type_links').multiInsert(
    structure.roomTypeLinks.map(({ roomId, roomTypeId }) => ({
      room_id: roomId,
      room_type_id: roomTypeId,
    }))
  )
}

async function saveTimetable(timetable: DemoTimetable, trx: TransactionClientContract) {
  await bulkInsert(DaySlot, timetable.slots, trx)
  await bulkInsert(WeekKind, timetable.weekKinds, trx)
  await bulkInsert(LoadLimit, timetable.loadLimits, trx)
  await bulkInsert(LunchRule, timetable.lunchRules, trx)
  await bulkInsert(Timetable, timetable.timetables, trx)
  await bulkInsert(Lesson, timetable.lessons, trx)
}

/**
 * Saves the fictional school in an empty database, with an account for each
 * person. Returns the accounts worth trying.
 */
export async function saveDemoSchool(day: string) {
  const school = buildDemoSchool(day)
  return db.transaction(async (trx) => {
    if (await Person.query({ client: trx }).first()) {
      throw new Error('The database already contains people: nothing was added')
    }
    await bulkInsert(SchoolYear, [school.schoolYear], trx)
    await bulkInsert(Level, school.levels, trx)
    await saveStructure(school.structure, trx)
    await bulkInsert(Group, school.groups, trx)
    await bulkInsert(Person, school.people, trx)
    await bulkInsert(Enrolment, school.enrolments, trx)
    await bulkInsert(Course, school.courses, trx)
    await trx.table('course_groups').multiInsert(
      school.courseGroups.map(({ courseId, groupId }) => ({
        course_id: courseId,
        group_id: groupId,
        school_year_id: school.schoolYear.id,
      }))
    )
    await saveTimetable(school.timetable, trx)
    await bulkInsert(Teaching, school.teachings, trx)
    const subjectOf = new Map(school.courses.map(({ id, subjectId }) => [id, subjectId]))
    const pairs = school.teachings.map(({ courseId, teacherId }) => ({
      subject_id: subjectOf.get(courseId)!,
      teacher_id: teacherId,
    }))
    await trx.knexQuery().table('subject_teachers').insert(pairs).onConflict().ignore()
    await bulkInsert(HeadTeacher, school.headTeachers, trx)
    await bulkInsert(Guardianship, school.guardianships, trx)
    await bulkInsert(StaffRole, school.staffRoles, trx)
    await trx.table('staff_role_levels').multiInsert(
      school.staffRoleLevels.map(({ staffRoleId, levelId }) => ({
        staff_role_id: staffRoleId,
        level_id: levelId,
      }))
    )

    const manager = school.staffRoles.find(({ role }) => role === 'management')!
    await publishDemoTimetable(school.timetable.timetables[0].id, manager.personId, trx)

    const ids = school.people.map(({ id }) => id)
    const accounts = await new AccountService().create(ids, trx)
    const logins = new Map(accounts.map(({ personId, login }) => [personId, login]))
    return school.notable.map(({ label, personId }) => ({ label, login: logins.get(personId)! }))
  })
}
