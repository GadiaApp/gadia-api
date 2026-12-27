#!/usr/bin/env bash
# Checks the files that describe the API: types for the frontend, and OpenAPI.
# Usage: bun run test:api-types
set -euo pipefail

cd "$(dirname "$0")/.."
source=$PWD
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT

fail() {
  echo "FAILED: $1"
  [ ! -f "$work/log" ] || cat "$work/log"
  [ ! -f "$work/flat" ] || tail -c 900 "$work/flat"
  exit 1
}

generate() { node scripts/api-types.mjs "$@" >"$work/log" 2>&1; }

# Writes the example controller: $1 is the body of its only method
controller() {
  cat >app/controllers/api_types_example_controller.ts <<TS
import { DateTime } from 'luxon'
import type { HttpContext } from '@adonisjs/core/http'
import { createMember, createPerson, namePerson } from '#validators/person'

export const unused = [DateTime, createMember, createPerson, namePerson]
export enum Kind { Pupil = 'pupil', Teacher = 'teacher' }
interface Tree { children: Tree[] }

export default class ApiTypesExampleController {
  async store({ request, response }: HttpContext) {
    $1
  }
}
TS
}

# Expects the generation to stop, naming the route and the reason $2
refused() {
  controller "$1"
  if generate; then fail "this should be refused: $1"; fi
  grep -q "api_types_example.store" "$work/log" || fail "the route should be named: $1"
  grep -q "$2" "$work/log" || fail "the reason should be \"$2\""
}

expect() { grep -qF -- "$1" "$work/flat" || fail "missing in the types: $1"; }

# Expects a field in the body of the example. TypeScript chooses the order of the fields.
expect_body() {
  sed "s/.*'api_types_example.store': {//; s/ response: {.*//" "$work/flat" | grep -qF -- "$1" ||
    fail "missing in the body: $1"
}

echo "1. The file is up to date"
generate --check || fail "run \"bun run api:types\""

echo "2. The file works alone, without the sources"
mkdir "$work/alone"
cp api.types.ts "$work/alone"
cat >"$work/alone/use.ts" <<'TS'
import type { Answer, Api, ApiError } from './api.types'
export const answer = (body: Answer<Api['health.live']['response']>): string => body.data.status
export const field = (body: ApiError): string | undefined => body.error.fields?.[0].field
TS
(cd "$work/alone" && "$source/node_modules/.bin/tsc" --noEmit --strict use.ts) >"$work/log" ||
  fail "the types should not need anything else"

mkdir "$work/copy"
git ls-files -co --exclude-standard | while read -r file; do [ ! -f "$file" ] || echo "$file"; done |
  tar -cf - -T - | tar -xf - -C "$work/copy"
cd "$work/copy"
ln -s "$source/node_modules" node_modules

cat >app/validators/person.ts <<'TS'
import vine from '@vinejs/vine'
export const createPerson = vine.create({
  firstName: vine.string().minLength(2),
  kind: vine.enum(['pupil', 'teacher'] as const),
  contacts: vine.array(vine.object({ email: vine.string().email().optional() })),
  params: vine.object({ id: vine.number() }),
})
export const createMember = vine.create(
  vine.object({ firstName: vine.string() }).merge(
    vine.group([
      vine.group.if((data) => data.kind === 'pupil', { kind: vine.literal('pupil'), className: vine.string() }),
      vine.group.if((data) => data.kind === 'teacher', { kind: vine.literal('teacher'), subject: vine.string() }),
    ])
  )
)
export const namePerson = vine.create({ first_name: vine.string() })
TS
cat >>start/routes.ts <<'TS'
const ApiTypesExampleController = () => import('#controllers/api_types_example_controller')
router.post('/api/schools/:id/people', [ApiTypesExampleController, 'store']).use(middleware.access('person.update'))
TS

echo "3. A route is described with what it receives and answers"
controller "
    const input = await request.validateUsing(createPerson)
    if (input.firstName === 'x') return response.status(409).send({ refused: true })
    const mother: { id: number } | null = null
    return {
      firstName: input.firstName,
      birthDate: new Date(),
      createdAt: DateTime.now(),
      mother: mother as { id: number } | null,
      nickname: undefined as string | undefined,
      active: true as boolean,
      kind: Kind.Pupil as Kind,
      totals: {} as Record<string, number>,
      marks: [1, null] as (number | null)[],
      holes: ['a', undefined] as (string | undefined)[],
    }"
generate || fail "the route should be accepted"
tr -s ' \n' '  ' <api.types.ts | tr -d ';' >"$work/flat"
expect "'api_types_example.store': {"
expect "method: 'POST'"
expect "url: '/api/schools/:id/people'"
expect "params: { id: string | number }"
expect_body "firstName: string"
expect_body "kind: 'pupil' | 'teacher'"
expect_body "contacts: Array<{ email?: string | null }>"
expect "birthDate: string createdAt: string"
expect "mother: { id: number } | null"
expect "nickname?: string"
expect "active: boolean"
expect "kind: 'pupil' | 'teacher'"
expect "totals: Record<string, number>"
expect "marks: Array<number | null>"
expect "holes: Array<string | null>"
node --input-type=module >"$work/log" 2>&1 <<'JS' || fail "OpenAPI should say the same thing"
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
const { paths } = JSON.parse(readFileSync('openapi.json', 'utf8'))
const route = paths['/api/schools/{id}/people'].post
assert.equal(route.description, 'Needs the right "person.update".')
assert.equal(route.security, undefined)
assert.deepEqual(route.parameters, [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }])
const body = route.requestBody.content['application/json'].schema
assert.deepEqual([...body.required].sort(), ['contacts', 'firstName', 'kind'])
assert.deepEqual(body.properties.kind, { type: 'string', enum: ['pupil', 'teacher'] })
const { data } = route.responses[200].content['application/json'].schema.properties
assert.equal(data.properties.mother.nullable, true)
assert.ok(!data.required.includes('nickname'))
assert.deepEqual(data.properties.totals, { type: 'object', additionalProperties: { type: 'number' } })
assert.deepEqual(data.properties.marks.items, { type: 'number', nullable: true })
const signIn = paths['/api/auth/login'].post
assert.deepEqual(signIn.security, [])
assert.deepEqual(signIn.requestBody.content['application/json'].schema.properties.isShared, { type: 'boolean', nullable: true })
JS

controller "await request.validateUsing(createMember); return null"
generate || fail "a conditional validator should be accepted"
tr -s ' \n' '  ' <api.types.ts | tr -d ';' >"$work/flat"
expect "className: string"
expect "subject: string"

echo "4. A forgotten update is noticed"
controller "return { added: 1 }"
if generate --check; then fail "the old file should be refused"; fi
grep -q "api:types" "$work/log" || fail "the message should name the command"
generate || fail "both files should be written"
echo '{}' >openapi.json
if generate --check; then fail "an old OpenAPI file should be refused"; fi
grep -q "openapi.json" "$work/log" || fail "the message should name the file"

echo "5. What the frontend could not trust is refused"
refused "return { value: JSON.parse('1') }" "value.*any"
refused "return { value: request.body() as unknown }" "value.*any\|value.*unknown"
refused "return { first_name: 'A' }" "first_name.*camelCase"
refused "return { ok: Boolean(await request.validateUsing(namePerson)) }" "first_name.*camelCase"
refused "return { tree: {} as Tree }" "levels"
refused "response.send({ hidden: true })" "return its answer"
refused "return [{ id: 1 }].find(({ id }) => id === 2)" "undefined"
refused "return Buffer.from('a')" "Buffer"
refused "return 'text'" "object"
refused "return { success: false }" "success"
refused "return { run: () => 1 }" "run.*function"
refused "await request.validateUsing(createPerson); await request.validateUsing(namePerson); return null" "one validator"

controller "return null"
cat >>start/routes.ts <<'TS'
router.get('/api/anonymous', () => ({}))
TS
if generate; then fail "a route without a controller should be refused"; fi
grep -q "/api/anonymous" "$work/log" || fail "the address of the route should be given"

echo "OK"
