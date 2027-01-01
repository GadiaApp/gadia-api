/**
 * Writes what each route receives and answers in two files: "api.types.ts",
 * that the frontend can use without the sources of the API, and "openapi.json",
 * to import in a tool such as Bruno.
 *
 * Usage: node scripts/api-types.mjs [--check]
 *
 * - The validator is the one given to "request.validateUsing" in the method of
 *   the controller. It describes the query of a GET request, the body of others.
 *   Any other way to validate is not seen.
 * - The answer is what this method returns. A branch that answers with
 *   "response.send" or "response.created" returns nothing, and is not described:
 *   keep them for errors, and choose another status with "response.status".
 */
import { spawnSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { format } from 'oxfmt'
import ts from 'typescript'
import { toOpenApi } from './openapi.mjs'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const output = join(root, 'api.types.ts')
const openApiOutput = join(root, 'openapi.json')
const MAX_LEVELS = 8

/**
 * Routes that answer with a file or another address, which the browser opens by itself
 */
const FILE_ROUTES = new Set([
  '/api/school/logo/:id',
  '/api/calendars/:token',
  '/api/auth/providers/:id/start',
  '/api/auth/providers/:id/return',
  '/api/display-images/:id',
  '/api/import-templates/:kind',
  '/api/absence-statements/:id/file',
  '/api/family/statements/:id/file',
  '/api/letters/:id/file',
  '/api/letter-batches/:id/file',
  '/api/forms/:id/file',
  '/api/form-sheets/:id/file',
  '/api/form-pages/:id/picture',
])

class Refused extends Error {}

/**
 * Nothing is contacted: these settings only let the application start
 */
function readRoutes() {
  const key = randomBytes(32).toString('base64')
  const { status, stdout, stderr } = spawnSync(
    process.execPath,
    ['ace.js', 'list:routes', '--json'],
    {
      cwd: root,
      encoding: 'utf8',
      env: {
        PATH: process.env.PATH,
        HOME: process.env.HOME,
        NODE_ENV: 'development',
        HOST: '127.0.0.1',
        PORT: '1',
        LOG_LEVEL: 'silent',
        APP_KEY: key,
        MFA_KEY_BASE64: key,
        APP_URL: 'http://localhost',
        DB_HOST: '127.0.0.1',
        DB_PORT: '1',
        DB_USER: 'unused',
        DB_DATABASE: 'unused',
        DB_SSL: 'off',
        DB_SSL_CA_BASE64: '',
        LIMITER_STORE: 'memory',
        STORAGE_DISK: 'local',
        STORAGE_PATH: 'tmp',
      },
    }
  )
  if (status !== 0) throw new Refused(`The routes cannot be listed.\n${stdout}${stderr}`)
  return JSON.parse(stdout).flatMap(({ routes }) => routes)
}

function loadProgram() {
  const { fileNames, options } = ts.getParsedCommandLineOfConfigFile(
    join(root, 'tsconfig.json'),
    {},
    { ...ts.sys, onUnRecoverableConfigFileDiagnostic: () => {} }
  )
  return ts.createProgram(
    fileNames.filter((file) => file !== output),
    { ...options, noEmit: true }
  )
}

const program = loadProgram()
const checker = program.getTypeChecker()

function sourceFile(path) {
  const source = program.getSourceFile(path)
  if (!source) throw new Refused(`${path} is not part of the application`)
  return source
}

function exportOf(source, name) {
  const symbol = checker
    .getExportsOfModule(checker.getSymbolAtLocation(source))
    .find((item) => item.name === name)
  if (!symbol) throw new Refused(`${source.fileName} should export "${name}"`)
  return symbol
}

function assertCamelCase(name, path) {
  if (!/^[a-z][a-zA-Z0-9]*$/.test(name)) throw new Refused(`${path}: write it in camelCase`)
}

const hasFlag = (type, flag) => (type.flags & flag) !== 0
const isVoid = (type) => hasFlag(type, ts.TypeFlags.Void | ts.TypeFlags.Undefined)

/**
 * Members of a union, without those that JSON leaves out
 */
function members(type) {
  return (type.isUnion() ? type.types : [type]).filter((item) => !isVoid(item))
}

/**
 * Writes a type as it is once sent in JSON, without any reference to the
 * sources. Objects such as dates choose how they are sent. JSON cannot leave out
 * an item of a list: it writes null.
 */
function print(type, node, path, level = 0) {
  if (level > MAX_LEVELS) throw new Refused(`${path}: more than ${MAX_LEVELS} levels`)

  const refuse = (what) => {
    throw new Refused(`${path}: ${what} cannot be described`)
  }

  if (type.isUnion()) {
    const parts = new Set(members(type).map((item) => print(item, node, path, level)))
    if (parts.has('true') && parts.has('false')) {
      parts.delete('true')
      parts.delete('false')
      parts.add('boolean')
    }
    const isNull = parts.delete('null')
    return [...[...parts].sort(), ...(isNull ? ['null'] : [])].join(' | ')
  }

  if (type.isStringLiteral() || type.isNumberLiteral()) return JSON.stringify(type.value)
  if (hasFlag(type, ts.TypeFlags.BooleanLiteral)) return checker.typeToString(type)
  if (hasFlag(type, ts.TypeFlags.StringLike)) return 'string'
  if (hasFlag(type, ts.TypeFlags.NumberLike)) return 'number'
  if (hasFlag(type, ts.TypeFlags.Null)) return 'null'
  if (!hasFlag(type, ts.TypeFlags.Object | ts.TypeFlags.Intersection)) {
    return refuse(`"${checker.typeToString(type)}"`)
  }

  if (type.symbol?.name === 'Buffer') return refuse('a Buffer')

  const toJson = checker.getPropertyOfType(type, 'toJSON')
  if (toJson) {
    const [signature] = checker.getTypeOfSymbolAtLocation(toJson, node).getCallSignatures()
    return print(signature.getReturnType(), node, path, level + 1)
  }

  if (type.getCallSignatures().length > 0) return refuse('a function')
  if (checker.isTupleType(type) || checker.isArrayType(type)) {
    const items = checker.getTypeArguments(type)
    const printed = items.map((item) => {
      const text = print(item, node, `${path}[]`, level + 1)
      const hasHole = item.isUnion() && item.types.some(isVoid)
      return hasHole && !/\bnull$/.test(text) ? `${text} | null` : text
    })
    return checker.isTupleType(type) ? `[${printed.join(', ')}]` : `Array<${printed[0]}>`
  }

  const properties = checker.getPropertiesOfType(type)
  const index = checker.getIndexInfoOfType(type, ts.IndexKind.String)
  if (index && properties.length === 0) {
    return `Record<string, ${print(index.type, node, `${path}.*`, level + 1)}>`
  }

  const lines = properties.map((property) => {
    const name = property.name
    const where = `${path}.${name}`
    assertCamelCase(name, where)
    const value = checker.getTypeOfSymbolAtLocation(property, node)
    const isOptional = members(value).length < (value.isUnion() ? value.types.length : 1)
    const mark = isOptional || (property.flags & ts.SymbolFlags.Optional) !== 0 ? '?' : ''
    return `${name}${mark}: ${print(value, node, where, level + 1)}`
  })
  return `{ ${lines.join('; ')} }`
}

/**
 * Finds the type accepted by the validator used in a method, or undefined.
 * VineJS keeps this type under a symbol.
 */
function readInput(method) {
  const found = []
  const visit = (node) => {
    if (
      ts.isCallExpression(node) &&
      ts.isPropertyAccessExpression(node.expression) &&
      node.expression.name.text === 'validateUsing'
    ) {
      found.push(node.arguments[0])
    }
    ts.forEachChild(node, visit)
  }
  visit(method)
  if (found.length > 1) throw new Refused('use only one validator')
  if (found.length === 0) return undefined

  const input = checker
    .getPropertiesOfType(checker.getTypeAtLocation(found[0]))
    .find(({ name }) => name.startsWith('__@ITYPE@'))
  if (!input) throw new Refused('the validator is not a VineJS one')
  return checker.getTypeOfSymbolAtLocation(input, found[0])
}

/**
 * AdonisJS also gives these parts of the request to the validator
 */
const OTHER_PARTS = ['params', 'headers', 'cookies']

/**
 * Writes the accepted data. A conditional validator accepts one shape among
 * several.
 */
function printInput(type, node, path) {
  if (type.isUnion()) return type.types.map((item) => printInput(item, node, path)).join(' | ')

  const lines = checker
    .getPropertiesOfType(type)
    .filter(({ name }) => !OTHER_PARTS.includes(name))
    .map((property) => {
      const where = `${path}.${property.name}`
      assertCamelCase(property.name, where)
      const value = checker.getTypeOfSymbolAtLocation(property, node)
      const isOptional = members(value).length < (value.isUnion() ? value.types.length : 1)
      return `${property.name}${isOptional ? '?' : ''}: ${print(value, node, where, 1)}`
    })
  return lines.length > 0 ? `{ ${lines.join('; ')} }` : '{}'
}

function printParams(pattern) {
  if (pattern.includes('*')) throw new Refused('an address with "*" cannot be described')
  const params = [...pattern.matchAll(/:(\w+)(\?)?/g)].map(([, name, optional = '']) => {
    assertCamelCase(name, `params.${name}`)
    return `${name}${optional}: string | number`
  })
  return params.length > 0 ? `{ ${params.join('; ')} }` : '{}'
}

function printAnswer(method) {
  const signature = checker.getSignatureFromDeclaration(method)
  const type = checker.getAwaitedType(signature.getReturnType())
  if (
    (type.isUnion() ? type.types : [type]).some((item) => hasFlag(item, ts.TypeFlags.Undefined))
  ) {
    throw new Refused('response: undefined gives an empty answer, return null or an error')
  }
  if (members(type).length === 0) throw new Refused('the method must return its answer')
  for (const item of members(type)) {
    if (hasFlag(item, ts.TypeFlags.StringLike)) {
      throw new Refused('response: a text is sent as it is, return an object')
    }
    if (checker.getPropertyOfType(item, 'success')) {
      throw new Refused('response: "success" is reserved for the common shape of the answers')
    }
  }
  return print(type, method, 'response')
}

function printRoute({ name, pattern, methods, handler }) {
  try {
    if (handler.type !== 'controller' || !name) {
      throw new Refused('use the method of a controller, and give a name to the route')
    }
    const { resolvedModule } = ts.resolveModuleName(
      handler.moduleNameOrPath,
      join(root, 'start/routes.ts'),
      program.getCompilerOptions(),
      ts.sys
    )
    const source = sourceFile(resolvedModule?.resolvedFileName)
    const controller = checker.getDeclaredTypeOfSymbol(exportOf(source, 'default'))
    const method = checker.getPropertyOfType(controller, handler.method)?.valueDeclaration
    if (!method) throw new Refused(`there is no method "${handler.method}"`)

    const verbs = methods.filter((verb) => verb !== 'HEAD')
    const part = verbs.includes('GET') ? 'query' : 'body'
    const input = readInput(method)
    const parts = { query: '{}', body: '{}' }
    if (input) parts[part] = printInput(input, method, part)

    return `'${name}': {
      method: ${verbs.map((verb) => `'${verb}'`).join(' | ')}
      url: '${pattern}'
      params: ${printParams(pattern)}
      query: ${parts.query}
      body: ${parts.body}
      response: ${printAnswer(method)}
    }`
  } catch (error) {
    if (!(error instanceof Refused)) throw error
    throw new Refused(`Route ${name || pattern}: ${error.message}`)
  }
}

const ruleOf = ({ middleware }) => middleware.find(({ name }) => name === 'access')?.args

/**
 * Same settings as "bun run format"
 */
async function formatAs(file, content) {
  const options = JSON.parse(readFileSync(join(root, '.oxfmtrc.json'), 'utf8'))
  const { code, errors } = await format(basename(file), content, options)
  if (errors.length > 0) throw new Error(errors[0].message)
  return code
}

async function build() {
  const routes = readRoutes()
    .filter(({ pattern, methods }) => !(methods.includes('GET') && FILE_ROUTES.has(pattern)))
    .sort((a, b) => (a.name < b.name ? -1 : 1))
  const handler = sourceFile(join(root, 'app/exceptions/handler.ts'))
  const apiError = checker.getDeclaredTypeOfSymbol(exportOf(handler, 'ErrorResponse'))

  const content = `/**
 * Types of the API, for the frontend. Generated by "bun run api:types": do not
 * edit it.
 */

/**
 * Every answer has this shape. The types of the routes describe "data".
 */
export interface Answer<Data> {
  success: true
  requestId: string
  data: Data
}

export interface ApiError ${print(apiError, handler, 'error')}

export interface Api {
  ${routes.map(printRoute).join('\n')}
}
`
  const types = await formatAs(output, content)
  const rules = new Map(routes.map((route) => [route.name, ruleOf(route)]))
  const { version } = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
  const openApi = JSON.stringify(toOpenApi(types, rules, version), null, 2)
  return [
    [output, types],
    [openApiOutput, await formatAs(openApiOutput, openApi)],
  ]
}

try {
  for (const [file, content] of await build()) {
    if (!process.argv.includes('--check')) {
      writeFileSync(file, content)
    } else if (!existsSync(file) || content !== readFileSync(file, 'utf8')) {
      throw new Refused(`${basename(file)} is not up to date: run "bun run api:types"`)
    }
  }
} catch (error) {
  if (!(error instanceof Refused)) throw error
  console.error(error.message)
  process.exitCode = 1
}
