/**
 * Every route lives under /api: the frontend is served from the same address.
 * Each one says who can use it, or the server refuses to start. Run "bun run
 * api:types" after a change: it updates the types used by the frontend.
 */
import { HEALTH_PATHS } from '#contracts/health'
import router from '@adonisjs/core/services/router'
import { middleware } from '#start/kernel'

const AbsenceReasonsController = () => import('#controllers/absence_reasons_controller')
const LetterTemplatesController = () => import('#controllers/letter_templates_controller')
const LettersController = () => import('#controllers/letters_controller')
const AbsenceStatementsController = () => import('#controllers/absence_statements_controller')
const StudyController = () => import('#controllers/study_controller')
const FormScansController = () => import('#controllers/form_scans_controller')
const FormsController = () => import('#controllers/forms_controller')
const FamilyAttendanceController = () => import('#controllers/family_attendance_controller')
const AttendanceController = () => import('#controllers/attendance_controller')
const OrientationsController = () => import('#controllers/orientations_controller')
const PupilFollowUpController = () => import('#controllers/pupil_follow_up_controller')
const PupilAbsencesController = () => import('#controllers/pupil_absences_controller')
const InfoController = () => import('#controllers/info_controller')
const SignInController = () => import('#controllers/sign_in_controller')
const SecondStepController = () => import('#controllers/second_step_controller')
const MfaController = () => import('#controllers/mfa_controller')
const ActivationController = () => import('#controllers/activation_controller')
const MyAccountController = () => import('#controllers/my_account_controller')
const HealthController = () => import('#controllers/health_controller')
const CoursesController = () => import('#controllers/courses_controller')
const ChoicesController = () => import('#controllers/choices_controller')
const WishesController = () => import('#controllers/wishes_controller')
const PhotosController = () => import('#controllers/photos_controller')
const ClassesController = () => import('#controllers/classes_controller')
const ElectivesController = () => import('#controllers/electives_controller')
const EnrolmentsController = () => import('#controllers/enrolments_controller')
const TeachersController = () => import('#controllers/teachers_controller')
const ExportsController = () => import('#controllers/exports_controller')
const GroupsController = () => import('#controllers/groups_controller')
const NextYearController = () => import('#controllers/next_year_controller')
const PeopleController = () => import('#controllers/people_controller')
const AccountsController = () => import('#controllers/accounts_controller')
const GuardiansController = () => import('#controllers/guardians_controller')
const LevelsController = () => import('#controllers/levels_controller')
const SolverController = () => import('#controllers/solver_controller')
const StaffController = () => import('#controllers/staff_controller')
const DelegationsController = () => import('#controllers/delegations_controller')
const AccountLinksController = () => import('#controllers/account_links_controller')
const OutsideSignInController = () => import('#controllers/outside_sign_in_controller')
const SignInSettingsController = () => import('#controllers/sign_in_settings_controller')
const RightSettingsController = () => import('#controllers/right_settings_controller')
const SchoolController = () => import('#controllers/school_controller')
const SubjectTeachersController = () => import('#controllers/subject_teachers_controller')
const SubjectsController = () => import('#controllers/subjects_controller')
const SitesController = () => import('#controllers/sites_controller')
const RoomTypesController = () => import('#controllers/room_types_controller')
const RepairsController = () => import('#controllers/repairs_controller')
const RoomsController = () => import('#controllers/rooms_controller')
const SchoolHoursController = () => import('#controllers/school_hours_controller')
const SchoolYearsController = () => import('#controllers/school_years_controller')
const TimetablesController = () => import('#controllers/timetables_controller')
const TermPlansController = () => import('#controllers/term_plans_controller')
const ClosuresController = () => import('#controllers/closures_controller')
const PublicationsController = () => import('#controllers/publications_controller')
const AbsencesController = () => import('#controllers/absences_controller')
const RollCallsController = () => import('#controllers/roll_calls_controller')
const DayChangesController = () => import('#controllers/day_changes_controller')
const BookingsController = () => import('#controllers/bookings_controller')
const EquipmentController = () => import('#controllers/equipment_controller')
const RoomChoicesController = () => import('#controllers/room_choices_controller')
const LessonNotesController = () => import('#controllers/lesson_notes_controller')
const DaysController = () => import('#controllers/days_controller')
const SchedulesController = () => import('#controllers/schedules_controller')
const LessonPlacesController = () => import('#controllers/lesson_places_controller')
const TimetableRulesController = () => import('#controllers/timetable_rules_controller')
const LessonsController = () => import('#controllers/lessons_controller')
const LogsController = () => import('#controllers/logs_controller')
const RecoveryEmailController = () => import('#controllers/recovery_email_controller')
const PasswordResetController = () => import('#controllers/password_reset_controller')
const ImportsController = () => import('#controllers/imports_controller')
const ImportFilesController = () => import('#controllers/import_files_controller')
const DisplayController = () => import('#controllers/display_controller')
const CalculationsController = () => import('#controllers/calculations_controller')
const CalendarsController = () => import('#controllers/calendars_controller')
const DisplaysController = () => import('#controllers/displays_controller')
const DisplayMessagesController = () => import('#controllers/display_messages_controller')
const AlertsController = () => import('#controllers/alerts_controller')
const IncidentsController = () => import('#controllers/incidents_controller')
const MeasuresController = () => import('#controllers/measures_controller')
const NotebookController = () => import('#controllers/notebook_controller')
const PupilRecordController = () => import('#controllers/pupil_record_controller')
const SupportPlansController = () => import('#controllers/support_plans_controller')
const SubstitutionOffersController = () => import('#controllers/substitution_offers_controller')
const TrainingsController = () => import('#controllers/trainings_controller')
const TransitController = () => import('#controllers/transit_controller')
const WeatherController = () => import('#controllers/weather_controller')
const PupilsController = () => import('#controllers/pupils_controller')

router
  .group(() => {
    router.get(HEALTH_PATHS.live, [HealthController, 'live'])
    router.get(HEALTH_PATHS.ready, [HealthController, 'ready'])
    router.get('/api', [InfoController, 'show'])
    router.get('/api/school', [SchoolController, 'show'])
    router.get('/api/auth/methods', [SignInSettingsController, 'methods'])
    router.get('/api/auth/link', [AccountLinksController, 'showPending'])
    router.post('/api/auth/link', [AccountLinksController, 'link'])
    router.delete('/api/auth/link', [AccountLinksController, 'forget'])
    router.get('/api/auth/providers/:id/start', [OutsideSignInController, 'start'])
    router.get('/api/auth/providers/:id/return', [OutsideSignInController, 'finish'])
    router.post('/api/auth/providers/:id/logout', [OutsideSignInController, 'hearSignOut'])
    router.get('/api/school/logo/:id', [SchoolController, 'showLogo'])
    router.post('/api/display/code', [DisplayController, 'askCode'])
    router.get('/api/display-images/:id', [DisplayController, 'showImage'])
    router.post('/api/auth/login', [SignInController, 'signIn'])
    router.post('/api/auth/logout', [SignInController, 'signOut'])
    router.post('/api/auth/activation/check', [ActivationController, 'check'])
    router.post('/api/auth/activation', [ActivationController, 'activate'])
    router.post('/api/auth/password/forgotten', [PasswordResetController, 'ask'])
    router.post('/api/auth/password/check', [PasswordResetController, 'check'])
    router.post('/api/auth/password/reset', [PasswordResetController, 'reset'])
  })
  .use(middleware.access('public'))

router.get('/api/calendars/:token', [CalendarsController, 'show']).use(middleware.access('public'))

router.get('/api/display', [DisplayController, 'show']).use(middleware.access('display'))

router
  .group(() => {
    router.get('/api/auth/session', [SignInController, 'show'])
    router.post('/api/auth/mfa/code', [SecondStepController, 'enter'])
  })
  .use(middleware.access('started'))

router
  .group(() => {
    router.post('/api/auth/proof', [MfaController, 'prove'])
    router.get('/api/account/mfa', [MfaController, 'show'])
    router.post('/api/account/mfa', [MfaController, 'start'])
    router.post('/api/account/mfa/confirm', [MfaController, 'confirm'])
    router.post('/api/account/mfa/backup-codes', [MfaController, 'renewBackupCodes'])
    router.delete('/api/account/mfa', [MfaController, 'remove'])
  })
  .use(middleware.access('setup'))

router
  .group(() => {
    router.post('/api/account/password', [MyAccountController, 'changePassword'])
    router.get('/api/account/sessions', [MyAccountController, 'listSessions'])
    router.delete('/api/account/sessions/:id', [MyAccountController, 'closeSession'])
    router.delete('/api/account/sessions', [MyAccountController, 'closeOtherSessions'])
    router.get('/api/account/events', [MyAccountController, 'listEvents'])
    router.get('/api/account/links', [AccountLinksController, 'index'])
    router.delete('/api/account/links/:id', [AccountLinksController, 'remove'])
    router.post('/api/auth/device', [SignInController, 'answerDevice'])
    router.get('/api/account/recovery-email', [RecoveryEmailController, 'show'])
    router.post('/api/account/recovery-email', [RecoveryEmailController, 'ask'])
    router.post('/api/account/recovery-email/confirm', [RecoveryEmailController, 'confirm'])
    router.delete('/api/account/recovery-email', [RecoveryEmailController, 'remove'])
    router.get('/api/colleagues', [DelegationsController, 'colleagues'])
    router.get('/api/delegations', [DelegationsController, 'index'])
    router.post('/api/delegations', [DelegationsController, 'lend'])
    router.delete('/api/delegations/:id', [DelegationsController, 'revoke'])
    router.get('/api/import-templates/:kind', [ImportFilesController, 'showTemplate'])
    router.get('/api/account/calendars', [CalendarsController, 'index'])
    router.post('/api/account/calendars', [CalendarsController, 'open'])
    router.delete('/api/account/calendars/:id', [CalendarsController, 'remove'])
    router.get('/api/schedules/mine', [SchedulesController, 'mine'])
    router.get('/api/schedules/changes', [SchedulesController, 'changes'])
  })
  .use(middleware.access('signed_in'))

router
  .group(() => {
    router.get('/api/groups', [GroupsController, 'index'])
    router.get('/api/groups/:id', [GroupsController, 'show'])
    router.get('/api/groups/:id/pupils', [GroupsController, 'pupils'])
    router.get('/api/groups/:id/export', [ExportsController, 'pupils'])
    router.get('/api/years/:id/groups', [GroupsController, 'overview'])
    router.get('/api/pupils/:id', [PupilsController, 'show'])
  })
  .use(middleware.access('pupil.identity'))

router
  .group(() => {
    router.get('/api/people', [PeopleController, 'index'])
    router.get('/api/people/export', [ExportsController, 'people'])
    router.get('/api/people/:id', [PeopleController, 'show'])
    router.post('/api/accounts/codes', [AccountsController, 'issueCodes'])
    router.delete('/api/people/:id/account/mfa', [AccountsController, 'removeSecondStep'])
    router.delete('/api/people/:id/account/links/:linkId', [AccountsController, 'removeLink'])
    router.post('/api/people/:id/account/disable', [AccountsController, 'disable'])
    router.post('/api/people/:id/account/enable', [AccountsController, 'enable'])
  })
  .use(middleware.access('family_account.manage'))

router
  .group(() => {
    router.patch('/api/people/:id', [PeopleController, 'update'])
    router.post('/api/pupils/:id/guardians', [GuardiansController, 'add'])
    router.put('/api/pupils/:id/guardians/:guardianId', [GuardiansController, 'changeAccess'])
  })
  .use(middleware.access('person.update'))

router
  .group(() => {
    router.get('/api/staff', [StaffController, 'index'])
    router.post('/api/staff', [StaffController, 'give'])
    router.post('/api/staff/:id/end', [StaffController, 'end'])
    router.patch('/api/staff/people/:id', [PeopleController, 'updateStaff'])
  })
  .use(middleware.access('staff.manage'))

router
  .group(() => {
    router.get('/api/staff/alerts', [StaffController, 'alerts'])
    router.get('/api/sign-in-changes', [SignInSettingsController, 'changes'])
    router.get('/api/logs/security', [LogsController, 'security'])
    router.get('/api/logs/accesses', [LogsController, 'accesses'])
  })
  .use(middleware.access('log.read'))

router
  .group(() => {
    router.put('/api/school', [SchoolController, 'update'])
    router.put('/api/settings/substitution-offers', [SubstitutionOffersController, 'changeSetting'])
    router.get('/api/settings/weather/towns', [WeatherController, 'search'])
    router.put('/api/settings/weather', [WeatherController, 'update'])
    router.get('/api/settings/transit/catalogue', [TransitController, 'search'])
    router.post('/api/settings/transit/networks', [TransitController, 'add'])
    router.delete('/api/settings/transit/networks/:id', [TransitController, 'remove'])
    router.get('/api/settings/transit/networks/:id/stations', [TransitController, 'stations'])
    router.put('/api/settings/transit/networks/:id/stations', [TransitController, 'choose'])
    router.put('/api/school/logo', [SchoolController, 'replaceLogo'])
    router.delete('/api/school/logo', [SchoolController, 'removeLogo'])
  })
  .use(middleware.access('school.update'))

router
  .group(() => {
    router.get('/api/settings/rights', [RightSettingsController, 'index'])
    router.put('/api/settings/rights/:key', [RightSettingsController, 'update'])
  })
  .use(middleware.access('rights.adjust'))

router
  .group(() => {
    router.get('/api/settings/sign-in', [SignInSettingsController, 'show'])
    router.put('/api/settings/sign-in', [SignInSettingsController, 'choose'])
    router.post('/api/settings/sign-in/preview', [SignInSettingsController, 'preview'])
    router.post('/api/settings/identity-providers', [SignInSettingsController, 'add'])
    router.post('/api/settings/identity-providers/check', [SignInSettingsController, 'check'])
    router.put('/api/settings/identity-providers/:id', [SignInSettingsController, 'change'])
  })
  .use(middleware.access('sign_in.adjust'))

router
  .group(() => {
    router.get('/api/levels', [LevelsController, 'index'])
    router.get('/api/trainings', [TrainingsController, 'index'])
    router.get('/api/subjects', [SubjectsController, 'index'])
    router.get('/api/sites', [SitesController, 'index'])
    router.get('/api/room-types', [RoomTypesController, 'index'])
    router.get('/api/rooms', [RoomsController, 'index'])
    router.get('/api/equipment', [EquipmentController, 'index'])
    router.get('/api/years', [SchoolYearsController, 'index'])
    router.get('/api/years/:id', [SchoolYearsController, 'show'])
    router.get('/api/years/:id/slots', [SchoolHoursController, 'slots'])
    router.get('/api/years/:id/weeks', [SchoolHoursController, 'weeks'])
  })
  .use(middleware.access('structure.view'))

router
  .group(() => {
    router.put('/api/levels/order', [LevelsController, 'sort'])
    router.post('/api/levels', [LevelsController, 'create'])
    router.patch('/api/levels/:id', [LevelsController, 'update'])
    router.delete('/api/levels/:id', [LevelsController, 'remove'])
    router.post('/api/levels/:id/trainings', [TrainingsController, 'create'])
    router.patch('/api/trainings/:id', [TrainingsController, 'update'])
    router.delete('/api/trainings/:id', [TrainingsController, 'remove'])
    router.put('/api/trainings/:id/offers', [TrainingsController, 'setOffers'])
    router.post('/api/subjects', [SubjectsController, 'create'])
    router.patch('/api/subjects/:id', [SubjectsController, 'update'])
    router.put('/api/subjects/:id/parts', [SubjectsController, 'setParts'])
    router.delete('/api/subjects/:id', [SubjectsController, 'remove'])
    router.post('/api/sites', [SitesController, 'create'])
    router.patch('/api/sites/:id', [SitesController, 'update'])
    router.delete('/api/sites/:id', [SitesController, 'remove'])
    router.post('/api/room-types', [RoomTypesController, 'create'])
    router.patch('/api/room-types/:id', [RoomTypesController, 'update'])
    router.delete('/api/room-types/:id', [RoomTypesController, 'remove'])
    router.post('/api/rooms', [RoomsController, 'create'])
    router.patch('/api/rooms/:id', [RoomsController, 'update'])
    router.delete('/api/rooms/:id', [RoomsController, 'remove'])
    router.post('/api/equipment', [EquipmentController, 'create'])
    router.patch('/api/equipment/:id', [EquipmentController, 'update'])
    router.delete('/api/equipment/:id', [EquipmentController, 'remove'])
    router.post('/api/years', [SchoolYearsController, 'create'])
    router.patch('/api/years/:id', [SchoolYearsController, 'update'])
    router.delete('/api/years/:id', [SchoolYearsController, 'remove'])
    router.post('/api/years/:id/term-plans', [TermPlansController, 'create'])
    router.put('/api/term-plans/:id', [TermPlansController, 'update'])
    router.delete('/api/term-plans/:id', [TermPlansController, 'remove'])
    router.post('/api/years/:id/closures', [ClosuresController, 'create'])
    router.get('/api/years/:id/official-closures', [ClosuresController, 'readOfficial'])
    router.post('/api/years/:id/closures/batch', [ClosuresController, 'createMany'])
    router.patch('/api/closures/:id', [ClosuresController, 'update'])
    router.delete('/api/closures/:id', [ClosuresController, 'remove'])
    router.put('/api/years/:id/slots', [SchoolHoursController, 'updateSlots'])
    router.get('/api/years/:id/week-proposal', [SchoolHoursController, 'proposeWeeks'])
    router.put('/api/years/:id/weeks', [SchoolHoursController, 'updateWeeks'])
  })
  .use(middleware.access('structure.manage'))

router
  .group(() => {
    router.get('/api/years/:id/timetables', [TimetablesController, 'index'])
    router.post('/api/years/:id/timetables', [TimetablesController, 'create'])
    router.patch('/api/timetables/:id', [TimetablesController, 'update'])
    router.delete('/api/timetables/:id', [TimetablesController, 'remove'])
    router.get('/api/timetables/:id/lessons', [LessonsController, 'index'])
    router.post('/api/timetables/:id/lessons', [LessonsController, 'create'])
    router.post('/api/timetables/:id/lessons/remove', [LessonsController, 'remove'])
    router.patch('/api/lessons/:id', [LessonsController, 'update'])
    router.get('/api/lessons/:id/places', [LessonPlacesController, 'places'])
    router.get('/api/lessons/:id/exchanges', [LessonPlacesController, 'exchanges'])
    router.get('/api/lessons/:id/rooms', [LessonPlacesController, 'rooms'])
    router.get('/api/timetables/:id/issues', [LessonPlacesController, 'issues'])
    router.get('/api/timetables/:id/fillers', [LessonPlacesController, 'fillers'])
    router.post('/api/timetables/:id/moves', [LessonPlacesController, 'move'])
    router.post('/api/timetables/:id/links', [LessonPlacesController, 'link'])
    router.delete('/api/lesson-links/:id', [LessonPlacesController, 'unlink'])
    router.post('/api/timetables/:id/solver-check', [SolverController, 'check'])
    router.get('/api/solver', [CalculationsController, 'solver'])
    router.get('/api/timetables/:id/calculation', [CalculationsController, 'last'])
    router.post('/api/timetables/:id/calculations', [CalculationsController, 'create'])
    router.post('/api/timetables/:id/repairs', [RepairsController, 'draft'])
    router.post('/api/calculations/:id/stop', [CalculationsController, 'stop'])
    router.get('/api/calculations/:id/result', [CalculationsController, 'result'])
    router.post('/api/calculations/:id/accept', [CalculationsController, 'accept'])
    router.delete('/api/calculations/:id', [CalculationsController, 'remove'])
    router.get('/api/timetables/:id/publication', [PublicationsController, 'check'])
    router.post('/api/timetables/:id/publication', [PublicationsController, 'publish'])
    router.post('/api/timetables/:id/agreements', [PublicationsController, 'accept'])
    router.delete('/api/conflict-agreements/:id', [PublicationsController, 'withdraw'])
    router.get('/api/years/:id/rules', [TimetableRulesController, 'show'])
    router.post('/api/years/:id/rules/copy', [TimetableRulesController, 'copy'])
    router.put('/api/years/:id/rules/hours', [TimetableRulesController, 'updateHours'])
    router.put('/api/years/:id/rules/limits', [TimetableRulesController, 'updateLimits'])
    router.put('/api/years/:id/rules/recess', [TimetableRulesController, 'updateRecess'])
    router.put('/api/years/:id/rules/subjects', [TimetableRulesController, 'updateSubjects'])
    router.put('/api/years/:id/rules/places', [TimetableRulesController, 'updatePlaces'])
  })
  .use(middleware.access('timetable.build'))

router
  .group(() => {
    router.get('/api/schedules', [SchedulesController, 'school'])
    router.get('/api/schedules/choices', [SchedulesController, 'choices'])
    router.get('/api/groups/:id/schedule', [SchedulesController, 'group'])
    router.get('/api/teachers/:id/schedule', [SchedulesController, 'teacher'])
    router.get('/api/rooms/:id/schedule', [SchedulesController, 'room'])
    router.get('/api/groups/:id/typical-week', [SchedulesController, 'typicalGroup'])
    router.get('/api/teachers/:id/typical-week', [SchedulesController, 'typicalTeacher'])
    router.get('/api/rooms/:id/typical-week', [SchedulesController, 'typicalRoom'])
  })
  .use(middleware.access('timetable.view'))

router
  .group(() => {
    router.get('/api/days/:day', [DaysController, 'show'])
    router.get('/api/days/:day/lessons', [DaysController, 'lessons'])
    router.get('/api/days/:day/staff', [DaysController, 'staff'])
    router.get('/api/days/:day/offers', [SubstitutionOffersController, 'day'])
    router.put('/api/occurrences/:id/offer', [SubstitutionOffersController, 'create'])
    router.delete('/api/occurrences/:id/offer', [SubstitutionOffersController, 'withdraw'])
    router.get('/api/occurrences/:id', [DaysController, 'lesson'])
    router.get('/api/occurrences/:id/neighbours', [DaysController, 'neighbours'])
    router.get('/api/occurrences/:id/substitutes', [DaysController, 'substitutes'])
    router.get('/api/occurrences/:id/places', [DaysController, 'places'])
    router.get('/api/occurrences/:id/rooms', [DaysController, 'rooms'])
    router.post('/api/days/:day/repairs', [RepairsController, 'day'])
    router.post('/api/occurrences', [DayChangesController, 'add'])
    router.post('/api/occurrences/check', [DaysController, 'checkExtra'])
    router.post('/api/occurrences/moves', [DayChangesController, 'moveAll'])
    router.post('/api/occurrences/cancellations', [DayChangesController, 'cancelAll'])
    router.post('/api/occurrences/restorations', [DayChangesController, 'restoreAll'])
    router.put('/api/occurrences/:id/teachers', [DayChangesController, 'changeTeachers'])
    router.put('/api/occurrences/:id/hours', [DayChangesController, 'changeHours'])
    router.post('/api/occurrences/:id/join', [DayChangesController, 'join'])
    router.post('/api/occurrences/:id/remove', [DayChangesController, 'remove'])
    router.put('/api/occurrences/:id/substitute', [DayChangesController, 'substitute'])
    router.put('/api/occurrences/:id/cancellation', [DayChangesController, 'cancel'])
    router.put('/api/occurrences/:id/place', [DayChangesController, 'move'])
    router.put('/api/occurrences/:id/rooms', [DayChangesController, 'changeRooms'])
    router.post('/api/occurrences/:id/exchange', [DayChangesController, 'exchange'])
    router.post('/api/occurrences/:id/restore', [DayChangesController, 'restore'])
    router.post('/api/teacher-absences', [AbsencesController, 'declareTeacher'])
    router.patch('/api/teacher-absences/:id', [AbsencesController, 'changeTeacher'])
    router.delete('/api/teacher-absences/:id', [AbsencesController, 'removeTeacher'])
    router.post('/api/group-absences', [AbsencesController, 'declareGroup'])
    router.post('/api/group-absences/preview', [AbsencesController, 'previewGroup'])
    router.post('/api/group-absences/:id/remove', [AbsencesController, 'removeGroup'])
  })
  .use(middleware.access('timetable.change'))

router
  .group(() => {
    router.get('/api/occurrences/:id/note', [LessonNotesController, 'show'])
    router.put('/api/occurrences/:id/note', [LessonNotesController, 'update'])
  })
  .use(middleware.access(['lesson.note', 'timetable.change']))

router
  .group(() => {
    router.get('/api/substitution-offers', [SubstitutionOffersController, 'mine'])
    router.post('/api/substitution-offers/:id/take', [SubstitutionOffersController, 'take'])
    router.post('/api/substitution-offers/:id/decline', [SubstitutionOffersController, 'decline'])
  })
  .use(middleware.access('lesson.take'))

router
  .group(() => {
    router.get('/api/settings/transit', [TransitController, 'show'])
    router.get('/api/settings/weather', [WeatherController, 'show'])
  })
  .use(middleware.access(['display.manage', 'school.update']))

router
  .get('/api/settings/substitution-offers', [SubstitutionOffersController, 'showSetting'])
  .use(middleware.access(['timetable.change', 'display.manage', 'school.update']))

router
  .group(() => {
    router.get('/api/occurrences/:id/room-choice', [RoomChoicesController, 'show'])
    router.put('/api/occurrences/:id/room-choice', [RoomChoicesController, 'update'])
  })
  .use(middleware.access('lesson.room'))

router
  .group(() => {
    router.get('/api/bookings', [BookingsController, 'index'])
    router.get('/api/bookings/free', [BookingsController, 'free'])
    router.post('/api/bookings', [BookingsController, 'create'])
    router.put('/api/bookings/:id/decision', [BookingsController, 'decide'])
    router.delete('/api/bookings/:id', [BookingsController, 'remove'])
  })
  .use(middleware.access('room.book'))

router
  .get('/api/roll-calls/today', [RollCallsController, 'today'])
  .use(middleware.access('attendance.call'))

router
  .group(() => {
    router.get('/api/occurrences/:id/roll-call', [RollCallsController, 'show'])
    router.put('/api/occurrences/:id/roll-call', [RollCallsController, 'finish'])
    router.put('/api/occurrences/:id/roll-call/pupils/:pupilId', [RollCallsController, 'note'])
  })
  .use(middleware.access(['attendance.call', 'attendance.correct']))

router
  .get('/api/attendance/days/:day', [AttendanceController, 'day'])
  .use(middleware.access('attendance.day'))

router.get('/api/gate', [StudyController, 'gate']).use(middleware.access('attendance.study'))

router
  .group(() => {
    router.get('/api/study/:day', [StudyController, 'day'])
    router.get('/api/study/:day/:startMinute/:endMinute/:place', [StudyController, 'show'])
    router.put('/api/study/:day/:startMinute/:endMinute/:place', [StudyController, 'write'])
  })
  .use(middleware.access(['attendance.study', 'attendance.correct']))

router
  .get('/api/attendance/classes/:day', [AttendanceController, 'classes'])
  .use(middleware.access('attendance.class'))

router
  .get('/api/occurrences/:id/roll-call/changes', [RollCallsController, 'changes'])
  .use(middleware.access('attendance.correct'))

router
  .group(() => {
    router.get('/api/pupils/:id/attendance', [AttendanceController, 'pupil'])
    router.get('/api/absence-reasons', [AbsenceReasonsController, 'index'])
    router.get('/api/attendance/thresholds/:month', [PupilFollowUpController, 'thresholds'])
    router.put('/api/attendance/thresholds/:month', [PupilFollowUpController, 'handleThreshold'])
    router.get('/api/groups/:id/leave-rules', [StudyController, 'rules'])
    router.put('/api/leave-rules', [StudyController, 'changeRules'])
    router.post('/api/exemptions', [PupilFollowUpController, 'exempt'])
    router.put('/api/exemptions/:id', [PupilFollowUpController, 'changeExemption'])
    router.delete('/api/exemptions/:id', [PupilFollowUpController, 'removeExemption'])
    router.get('/api/absences/export', [ExportsController, 'absences'])
    router.get('/api/half-days/export', [ExportsController, 'halfDays'])
    router.get('/api/absences/to-remind', [LettersController, 'toRemind'])
    router.get('/api/letter-templates', [LetterTemplatesController, 'index'])
    router.post('/api/letters/preview', [LettersController, 'preview'])
    router.post('/api/letters', [LettersController, 'create'])
    router.get('/api/letters/:id/file', [LettersController, 'print'])
    router.get('/api/letter-batches/:id/file', [LettersController, 'printBatch'])
    router.get('/api/absences/to-handle', [PupilAbsencesController, 'toHandle'])
    router.post('/api/absences/decisions', [PupilAbsencesController, 'decide'])
    router.post('/api/absences/notices/preview', [PupilAbsencesController, 'previewNotices'])
    router.post('/api/absences/notices', [PupilAbsencesController, 'warn'])
    router.get('/api/absences/:id/statements', [AbsenceStatementsController, 'index'])
    router.get('/api/absence-statements/:id/file', [AbsenceStatementsController, 'document'])
    router.post('/api/pupils/:id/statements', [AbsenceStatementsController, 'create'])
    router.delete('/api/absence-statements/:id', [AbsenceStatementsController, 'withdraw'])
  })
  .use(middleware.access('attendance.handle'))

router
  .group(() => {
    router.get('/api/groups/:id/photos', [PhotosController, 'group'])
    router.get('/api/pupils/:id/photo', [PhotosController, 'pupil'])
  })
  .use(middleware.access('photo.view'))

router
  .group(() => {
    router.put('/api/people/:id/photo', [PhotosController, 'put'])
    router.delete('/api/people/:id/photo', [PhotosController, 'remove'])
    router.put('/api/photos/permissions', [PhotosController, 'allow'])
  })
  .use(middleware.access('photo.change'))

router
  .post('/api/photos/matches', [PhotosController, 'match'])
  .use(middleware.access('photo.import'))

router
  .group(() => {
    router.get('/api/family/pupils/:id/photo', [PhotosController, 'child'])
    router.put('/api/family/pupils/:id/photo', [PhotosController, 'allowChild'])
  })
  .use(middleware.access('photo.allow'))

router
  .get('/api/family/attendance', [FamilyAttendanceController, 'index'])
  .use(middleware.access('absence.follow'))

router
  .group(() => {
    router.get('/api/family/absence-reasons', [FamilyAttendanceController, 'reasons'])
    router.post('/api/family/pupils/:id/statements', [FamilyAttendanceController, 'create'])
    router.delete('/api/family/statements/:id', [FamilyAttendanceController, 'withdraw'])
    router.put('/api/family/statements/:id/file', [FamilyAttendanceController, 'attach'])
    router.get('/api/family/statements/:id/file', [FamilyAttendanceController, 'document'])
  })
  .use(middleware.access('absence.justify'))

router
  .group(() => {
    router.post('/api/incident-kinds', [IncidentsController, 'createKind'])
    router.patch('/api/incident-kinds/:id', [IncidentsController, 'changeKind'])
    router.put('/api/record-settings', [IncidentsController, 'configure'])
    router.get('/api/attendance/settings', [AttendanceController, 'settings'])
    router.put('/api/attendance/settings', [AttendanceController, 'configure'])
    router.post('/api/letter-templates', [LetterTemplatesController, 'create'])
    router.put('/api/letter-templates/:id', [LetterTemplatesController, 'update'])
    router.delete('/api/letter-templates/:id', [LetterTemplatesController, 'remove'])
    router.put('/api/letterhead', [LetterTemplatesController, 'changeLetterhead'])
    router.post('/api/absence-reasons', [AbsenceReasonsController, 'create'])
    router.patch('/api/absence-reasons/:id', [AbsenceReasonsController, 'update'])
    router.delete('/api/absence-reasons/:id', [AbsenceReasonsController, 'remove'])
  })
  .use(middleware.access('attendance.settings'))

router
  .get('/api/teacher-absences/:id/reason', [AbsencesController, 'reason'])
  .use(middleware.access('absence.reason'))

router
  .group(() => {
    router.get('/api/pupils/:id/schedule', [SchedulesController, 'pupil'])
    router.get('/api/pupils/:id/typical-week', [SchedulesController, 'typicalPupil'])
  })
  .use(middleware.access('pupil.timetable'))

router
  .group(() => {
    router.post('/api/years/:id/copy', [NextYearController, 'copy'])
    router.post('/api/years/:id/reset', [NextYearController, 'reset'])
    router.get('/api/years/:id/preparation', [NextYearController, 'preparation'])
    router.post('/api/years/:id/groups', [GroupsController, 'create'])
    router.patch('/api/groups/:id', [GroupsController, 'update'])
    router.delete('/api/groups/:id', [GroupsController, 'remove'])
    router.put('/api/groups/:id/head-teachers', [GroupsController, 'chooseHeadTeachers'])
    router.get('/api/years/:id/levels/:levelId/electives', [ElectivesController, 'show'])
    router.put('/api/years/:id/levels/:levelId/electives', [ElectivesController, 'update'])
    router.post('/api/years/:id/levels/:levelId/elective-plan', [ElectivesController, 'propose'])
    router.get('/api/elective-plans/:id/places', [ElectivesController, 'places'])
    router.post('/api/elective-plans/:id/groups', [ElectivesController, 'addGroup'])
    router.post('/api/elective-plans/:id/groups/remove', [ElectivesController, 'removeGroup'])
    router.put('/api/elective-plans/:id/pupils', [ElectivesController, 'move'])
    router.post('/api/elective-plans/:id/apply', [ElectivesController, 'apply'])
    router.delete('/api/elective-plans/:id', [ElectivesController, 'remove'])
    router.get('/api/teachers', [TeachersController, 'index'])
    router.get('/api/subject-teachers', [SubjectTeachersController, 'index'])
    router.get('/api/subjects/:id/teachers', [SubjectTeachersController, 'show'])
    router.put('/api/subjects/:id/teachers', [SubjectTeachersController, 'update'])
    router.get('/api/years/:id/courses', [CoursesController, 'index'])
    router.get('/api/years/:id/courses/export', [ExportsController, 'courses'])
    router.get('/api/courses/:id', [CoursesController, 'show'])
    router.post('/api/years/:id/courses', [CoursesController, 'create'])
    router.put('/api/years/:id/course-hours', [CoursesController, 'setHours'])
    router.get('/api/years/:id/class-trainings', [TrainingsController, 'classes'])
    router.put('/api/groups/:id/trainings', [TrainingsController, 'setClass'])
    router.put('/api/courses/:id', [CoursesController, 'update'])
    router.delete('/api/courses/:id', [CoursesController, 'remove'])
  })
  .use(middleware.access('class.manage'))

router
  .group(() => {
    router.get('/api/years/:id/unplaced-pupils', [EnrolmentsController, 'unplaced'])
    router.get('/api/years/:id/placements', [EnrolmentsController, 'placements'])
    router.get('/api/years/:id/choices', [ChoicesController, 'index'])
    router.put('/api/years/:id/choices', [ChoicesController, 'update'])
    router.put('/api/years/:id/options', [ChoicesController, 'updateOptions'])
    router.put('/api/years/:id/pupil-trainings', [ChoicesController, 'updateTrainings'])
    router.get('/api/years/:id/orientations', [OrientationsController, 'index'])
    router.put('/api/years/:id/orientations', [OrientationsController, 'update'])
    router.post('/api/years/:id/orientations/confirm', [OrientationsController, 'confirm'])
    router.post('/api/groups/:id/pupils', [EnrolmentsController, 'enrol'])
    router.post('/api/groups/:id/new-pupils', [EnrolmentsController, 'create'])
    router.post('/api/groups/:id/pupils/remove', [EnrolmentsController, 'remove'])
    router.post('/api/class-changes', [EnrolmentsController, 'changeClass'])
    router.post('/api/departures', [EnrolmentsController, 'depart'])
    router.post('/api/departures/cancel', [EnrolmentsController, 'cancelDeparture'])
  })
  .use(middleware.access('pupil.enrol'))

router
  .group(() => {
    router.get('/api/years/:id/forms', [FormsController, 'index'])
    router.post('/api/years/:id/forms', [FormsController, 'create'])
    router.post('/api/years/:id/forms/preview', [FormsController, 'preview'])
    router.get('/api/forms/:id', [FormsController, 'show'])
    router.put('/api/forms/:id', [FormsController, 'update'])
    router.delete('/api/forms/:id', [FormsController, 'remove'])
    router.post('/api/forms/:id/sheets', [FormsController, 'makeSheets'])
    router.get('/api/forms/:id/file', [FormsController, 'printAll'])
    router.get('/api/form-sheets/:id/file', [FormsController, 'printOne'])
    router.get('/api/forms/:id/scans', [FormScansController, 'index'])
    router.post('/api/forms/:id/scans', [FormScansController, 'create'])
    router.post('/api/form-scans/:id/retry', [FormScansController, 'retry'])
    router.get('/api/form-pages/:id/picture', [FormScansController, 'picture'])
    router.post('/api/form-pages/:id/sheet', [FormScansController, 'attach'])
    router.delete('/api/form-pages/:id/sheet', [FormScansController, 'detach'])
    router.get('/api/form-sheets/:id', [FormScansController, 'show'])
    router.put('/api/form-sheets/:id/answer', [FormScansController, 'decide'])
    router.post('/api/forms/:id/choices', [FormScansController, 'save'])
    router.post('/api/forms/:id/close', [FormScansController, 'close'])
  })
  .use(middleware.access('form.manage'))

router
  .group(() => {
    router.get('/api/years/:id/placement-wishes', [WishesController, 'index'])
    router.post('/api/years/:id/placement-wishes', [WishesController, 'create'])
    router.put('/api/placement-wishes/:id', [WishesController, 'update'])
    router.delete('/api/placement-wishes/:id', [WishesController, 'remove'])
  })
  .use(middleware.access('placement.prepare'))

router
  .group(() => {
    router.put('/api/years/:id/orientation-decisions', [OrientationsController, 'decide'])
    router.get('/api/years/:id/levels/:levelId/classes', [ClassesController, 'show'])
    router.put('/api/years/:id/levels/:levelId/classes', [ClassesController, 'update'])
    router.post('/api/years/:id/levels/:levelId/class-plan', [ClassesController, 'propose'])
    router.put('/api/class-plans/:id/pupils', [ClassesController, 'move'])
    router.post('/api/class-plans/:id/apply', [ClassesController, 'apply'])
    router.delete('/api/class-plans/:id', [ClassesController, 'remove'])
  })
  .use(middleware.access('class.manage'))

router
  .group(() => {
    router.get('/api/imports', [ImportsController, 'index'])
    router.post('/api/imports', [ImportsController, 'create'])
    router.get('/api/imports/:id', [ImportsController, 'show'])
    router.delete('/api/imports/:id', [ImportsController, 'cancel'])
    router.get('/api/imports/:id/items', [ImportsController, 'items'])
    router.get('/api/imports/:id/state', [ImportsController, 'state'])
    router.put('/api/imports/:id/decisions', [ImportsController, 'decide'])
    router.post('/api/imports/:id/apply', [ImportsController, 'apply'])
    router.post('/api/imports/:id/check', [ImportsController, 'check'])
    router.post('/api/imports/:id/files', [ImportFilesController, 'add'])
    router.post('/api/imports/:id/official-files', [ImportFilesController, 'addOfficial'])
    router.delete('/api/imports/:id/files/:fileId', [ImportFilesController, 'remove'])
    router.put('/api/imports/:id/files/:fileId/columns', [ImportFilesController, 'chooseColumns'])
  })
  .use(middleware.access('import.run'))

router
  .group(() => {
    router.get('/api/displays', [DisplaysController, 'index'])
    router.post('/api/displays', [DisplaysController, 'link'])
    router.post('/api/displays/power', [DisplaysController, 'switch'])
    router.put('/api/displays/:id', [DisplaysController, 'update'])
    router.delete('/api/displays/:id', [DisplaysController, 'remove'])
    router.post('/api/displays/:id/preview', [DisplaysController, 'preview'])
    router.post('/api/display-images', [DisplaysController, 'addImage'])
  })
  .use(middleware.access('display.manage'))

router
  .group(() => {
    router.get('/api/display-messages', [DisplayMessagesController, 'index'])
    router.post('/api/display-messages', [DisplayMessagesController, 'create'])
    router.post('/api/display-messages/:id/stop', [DisplayMessagesController, 'stop'])
  })
  .use(middleware.access('display.write'))

router
  .group(() => {
    router.get('/api/alerts', [AlertsController, 'index'])
    router.post('/api/alerts', [AlertsController, 'start'])
  })
  .use(middleware.access('alert.start'))

router.post('/api/alerts/:id/end', [AlertsController, 'end']).use(middleware.access('alert.end'))

router
  .group(() => {
    router.get('/api/alert-models', [AlertsController, 'settings'])
    router.post('/api/alert-models', [AlertsController, 'createModel'])
    router.put('/api/alert-models/:id', [AlertsController, 'updateModel'])
    router.delete('/api/alert-models/:id', [AlertsController, 'removeModel'])
  })
  .use(middleware.access('alert.manage'))

router
  .group(() => {
    router.get('/api/record-settings', [IncidentsController, 'settings'])
    router.get('/api/records/pupils', [PupilRecordController, 'search'])
    router.get('/api/records/groups', [PupilRecordController, 'groups'])
    router.get('/api/records/groups/:id/pupils', [PupilRecordController, 'groupPupils'])
    router.get('/api/records/mine', [PupilRecordController, 'mine'])
    router.post('/api/incidents', [IncidentsController, 'report'])
    router.post('/api/punishments', [MeasuresController, 'punish'])
    router.put('/api/measures/:id', [MeasuresController, 'update'])
    router.post('/api/measures/:id/cancellation', [MeasuresController, 'cancel'])
    router.post('/api/notebook-entries', [NotebookController, 'write'])
    router.put('/api/notebook-entries/:id', [NotebookController, 'update'])
    router.post('/api/notebook-entries/:id/remove', [NotebookController, 'remove'])
  })
  .use(middleware.access('record.write'))

router
  .group(() => {
    router.get('/api/incidents', [IncidentsController, 'index'])
    router.get('/api/incidents/:id', [IncidentsController, 'show'])
    router.put('/api/incidents/:id', [IncidentsController, 'update'])
    router.get('/api/measures', [MeasuresController, 'index'])
    router.post('/api/sanctions', [MeasuresController, 'prepare'])
    router.put('/api/measures/:id/publication', [MeasuresController, 'publish'])
    router.get('/api/notebook-entries', [NotebookController, 'index'])
    router.put('/api/notebook-entries/:id/publication', [NotebookController, 'publish'])
    router.get('/api/pupils/:id/record', [PupilRecordController, 'pupil'])
  })
  .use(middleware.access('record.handle'))

router
  .group(() => {
    router.post('/api/measures/:id/pronouncement', [MeasuresController, 'pronounce'])
    router.post('/api/measures/:id/lifting', [MeasuresController, 'lift'])
  })
  .use(middleware.access('sanction.pronounce'))

router
  .get('/api/detentions/:day', [MeasuresController, 'detentions'])
  .use(middleware.access('detention.watch'))

router
  .put('/api/measures/:id/outcome', [MeasuresController, 'conclude'])
  .use(middleware.access(['record.write', 'detention.watch']))

router
  .get('/api/records/classes', [PupilRecordController, 'classes'])
  .use(middleware.access('record.class'))

router
  .get('/api/family/record', [PupilRecordController, 'family'])
  .use(middleware.access('record.follow'))

router
  .post('/api/family/record/signatures', [PupilRecordController, 'sign'])
  .use(middleware.access('record.sign'))

router
  .group(() => {
    router.get('/api/support-plans', [SupportPlansController, 'index'])
    router.post('/api/support-plans', [SupportPlansController, 'create'])
    router.put('/api/support-plans/:id', [SupportPlansController, 'update'])
    router.post('/api/support-plans/:id/remove', [SupportPlansController, 'remove'])
  })
  .use(middleware.access('support.manage'))

router
  .get('/api/adjustments', [SupportPlansController, 'adjustments'])
  .use(middleware.access('support.apply'))
