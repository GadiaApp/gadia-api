/**
 * Describes the API in the OpenAPI format, to import it in a tool such as Bruno.
 * It reads the types written for the frontend: both files always agree.
 */
import ts from 'typescript'

const COOKIE = 'gadia_session'
const JSON_TYPE = 'application/json'

const asJson = (schema) => ({ [JSON_TYPE]: { schema } })
const nameOf = (member) => member.name.text
const isNull = (node) =>
  ts.isLiteralTypeNode(node) && node.literal.kind === ts.SyntaxKind.NullKeyword

/**
 * Types that VineJS accepts in place of a boolean
 */
const LOOSE_BOOLEAN = ['boolean', 'number', 'string']

const KEYWORDS = {
  [ts.SyntaxKind.StringKeyword]: { type: 'string' },
  [ts.SyntaxKind.NumberKeyword]: { type: 'number' },
  [ts.SyntaxKind.BooleanKeyword]: { type: 'boolean' },
}

function describeUnion(node) {
  const parts = node.types.filter((item) => !isNull(item)).map(describe)
  const types = parts.map(({ type }) => type)
  const isLooseBoolean =
    parts.length === LOOSE_BOOLEAN.length &&
    parts.every((part) => !part.enum) &&
    LOOSE_BOOLEAN.every((type) => types.includes(type))

  let schema = { anyOf: parts }
  if (parts.length === 1) schema = { ...parts[0] }
  else if (isLooseBoolean) schema = { type: 'boolean' }
  else if (parts.every((part) => part.enum) && new Set(types).size === 1) {
    schema = { type: types[0], enum: parts.flatMap((part) => part.enum) }
  }
  if (parts.length === node.types.length) return schema
  return { ...schema, nullable: true, ...(schema.enum ? { enum: [...schema.enum, null] } : {}) }
}

function describeObject(node) {
  const required = node.members.filter((member) => !member.questionToken).map(nameOf)
  return {
    type: 'object',
    properties: Object.fromEntries(
      node.members.map((member) => [nameOf(member), describe(member.type)])
    ),
    ...(required.length > 0 ? { required } : {}),
  }
}

/**
 * Knows every form that the types of the API can take, and refuses the others.
 */
function describe(node) {
  if (KEYWORDS[node.kind]) return { ...KEYWORDS[node.kind] }
  if (ts.isUnionTypeNode(node)) return describeUnion(node)
  if (ts.isTypeLiteralNode(node)) return describeObject(node)
  if (isNull(node)) return { type: 'object', nullable: true, enum: [null] }
  if (ts.isLiteralTypeNode(node)) {
    const value = JSON.parse(node.getText().replace(/^'(.*)'$/, '"$1"'))
    return { type: typeof value, enum: [value] }
  }
  if (ts.isTupleTypeNode(node)) {
    const { length } = node.elements
    const items = { anyOf: node.elements.map(describe) }
    return { type: 'array', items, minItems: length, maxItems: length }
  }
  if (ts.isTypeReferenceNode(node)) {
    const name = node.typeName.getText()
    if (name === 'Array') return { type: 'array', items: describe(node.typeArguments[0]) }
    if (name === 'Record') {
      return { type: 'object', additionalProperties: describe(node.typeArguments[1]) }
    }
  }
  throw new Error(`OpenAPI: "${node.getText()}" cannot be described`)
}

const fieldsOf = (node) => (node && ts.isTypeLiteralNode(node) ? [...node.members] : [])

function listParameters(parts) {
  const inPath = fieldsOf(parts.params).map((member) => ({
    name: nameOf(member),
    in: 'path',
    required: true,
    schema: { type: 'string' },
  }))
  const inQuery = fieldsOf(parts.query).map((member) => ({
    name: nameOf(member),
    in: 'query',
    required: !member.questionToken,
    schema: describe(member.type),
  }))
  return [...inPath, ...inQuery]
}

const RULES = {
  public: 'Open to everybody.',
  signed_in: 'For any person who is signed in.',
}

function describeRule(rule) {
  if (!rule) throw new Error('OpenAPI: a route does not say who can use it')
  return RULES[rule] ?? `Needs the right "${rule}".`
}

function describeOperation(name, parts, rule) {
  const parameters = listParameters(parts)
  const isBodyEmpty = ts.isTypeLiteralNode(parts.body) && parts.body.members.length === 0
  const answer = {
    type: 'object',
    properties: {
      success: { type: 'boolean', enum: [true] },
      requestId: { type: 'string' },
      data: describe(parts.response),
    },
    required: ['success', 'requestId', 'data'],
  }
  return {
    operationId: name,
    summary: name,
    description: describeRule(rule),
    tags: [name.split('.')[0]],
    ...(rule === 'public' ? { security: [] } : {}),
    ...(parameters.length > 0 ? { parameters } : {}),
    ...(isBodyEmpty
      ? {}
      : { requestBody: { required: true, content: asJson(describe(parts.body)) } }),
    responses: {
      200: { description: 'Answer', content: asJson(answer) },
      default: {
        description: 'Error',
        content: asJson({ $ref: '#/components/schemas/ApiError' }),
      },
    },
  }
}

const literalsOf = (node) =>
  (ts.isUnionTypeNode(node) ? [...node.types] : [node]).map((item) => item.literal.text)

/**
 * @param types Content of "api.types.ts"
 * @param rules Who can use each route, by name
 * @param version Version of the API
 */
export function toOpenApi(types, rules, version) {
  const source = ts.createSourceFile('api.types.ts', types, ts.ScriptTarget.Latest, true)
  const interfaceOf = (name) =>
    source.statements.find((item) => ts.isInterfaceDeclaration(item) && item.name.text === name)

  const paths = {}
  for (const route of interfaceOf('Api').members) {
    const name = nameOf(route)
    const parts = Object.fromEntries(
      route.type.members.map((member) => [nameOf(member), member.type])
    )
    const [url] = literalsOf(parts.url)
    const path = url.replace(/:(\w+)\??/g, '{$1}')
    paths[path] ??= {}
    for (const method of literalsOf(parts.method)) {
      paths[path][method.toLowerCase()] = describeOperation(name, parts, rules.get(name))
    }
  }

  return {
    openapi: '3.0.3',
    info: {
      title: 'Gadia API',
      version,
      description:
        'Generated by "bun run api:types": do not edit it. Sign in with "sign_in.sign_in": the session is a cookie.',
    },
    servers: [{ url: 'http://localhost:3333' }],
    security: [{ session: [] }],
    paths,
    components: {
      schemas: { ApiError: describeObject(interfaceOf('ApiError')) },
      securitySchemes: {
        session: {
          type: 'apiKey',
          in: 'cookie',
          name: COOKIE,
          description: `Named "__Host-${COOKIE}" over HTTPS.`,
        },
      },
    },
  }
}
