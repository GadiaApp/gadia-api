import { setImmediate } from 'node:timers/promises'
import { SaxesParser } from 'saxes'
import { FileTooLong, FileUnknown, FileUnreadable } from '#exceptions/import_exceptions'
import { type OfficialKind, ROOTS, type Wanted } from '#services/import/official/closed_list'

const CHUNK = 256 * 1024
const MAX_DEPTH = 30
const MAX_NODES = 500_000
const LONGEST_TEXT = 500
const DECLARATION_BYTES = 200
const ENCODINGS = new Set(['utf-8', 'iso-8859-1', 'iso-8859-15', 'windows-1252'])

/**
 * An element: its texts and attributes, and lists of elements by name
 */
export interface XmlNode {
  [name: string]: string | XmlNode[] | undefined
}

export const childrenOf = (node: XmlNode | undefined, name: string): XmlNode[] => {
  const found = node?.[name]
  return Array.isArray(found) ? found : []
}

export const textOf = (node: XmlNode | undefined, name: string): string => {
  const found = node?.[name]
  return typeof found === 'string' ? found : ''
}

/**
 * Follows a path of elements, and lists all those at its end.
 */
export const findAll = (root: XmlNode, ...path: string[]): XmlNode[] =>
  path.reduce((nodes, name) => nodes.flatMap((node) => childrenOf(node, name)), [root])

interface Frame {
  node: XmlNode
  wanted: Wanted
}

function findEncoding(content: Uint8Array) {
  const start = new TextDecoder('latin1').decode(content.subarray(0, DECLARATION_BYTES))
  const declared = /^(?:ï»¿)?<\?xml[^>]*\bencoding=["']([\w-]+)["']/.exec(start)
  const encoding = declared?.[1].toLowerCase() ?? 'utf-8'
  if (!ENCODINGS.has(encoding)) throw new FileUnreadable()
  return encoding
}

/**
 * Builds only what the closed list names. The rest is never kept, not even for
 * a moment.
 */
class ClosedListBuilder {
  kind?: OfficialKind
  readonly root: XmlNode = {}
  private frames: Frame[] = []
  private field: { name: string; text: string } | null = null
  private depth = 0
  private nodes = 0

  /**
   * Depth of the element being skipped, or zero
   */
  private skippedFrom = 0

  open(name: string, attributes: Record<string, string>) {
    this.depth++
    if (this.depth > MAX_DEPTH) throw new FileUnreadable()
    if (this.skippedFrom > 0) return
    if (this.depth === 1) return this.openRoot(name)

    const { node, wanted } = this.frames.at(-1)!
    const rule = this.field || !Object.hasOwn(wanted, name) ? undefined : wanted[name]
    if (!rule) {
      this.skippedFrom = this.depth
      return
    }
    this.count()
    if (rule === true) {
      this.field = { name, text: '' }
      return
    }
    const child: XmlNode = {}
    for (const [key, value] of Object.entries(attributes)) {
      if (Object.hasOwn(rule, `@${key}`)) child[`@${key}`] = this.shorten(value)
    }
    const siblings = childrenOf(node, name)
    if (siblings.length === 0) node[name] = siblings
    siblings.push(child)
    this.frames.push({ node: child, wanted: rule })
  }

  write(text: string) {
    if (this.field && this.skippedFrom === 0 && this.field.text.length <= LONGEST_TEXT) {
      this.field.text += text
    }
  }

  close() {
    const isSkipped = this.skippedFrom > 0
    if (this.skippedFrom === this.depth) this.skippedFrom = 0
    this.depth--
    if (isSkipped) return
    if (!this.field) {
      this.frames.pop()
      return
    }
    const { name, text } = this.field
    const { node } = this.frames.at(-1)!
    node[name] ??= this.shorten(text)
    this.field = null
  }

  private openRoot(name: string) {
    const found = Object.hasOwn(ROOTS, name) ? ROOTS[name] : undefined
    if (!found) throw new FileUnknown()
    this.kind = found.kind
    this.frames.push({ node: this.root, wanted: found.wanted })
  }

  private shorten(text: string) {
    return text.trim().slice(0, LONGEST_TEXT).toWellFormed()
  }

  private count() {
    this.nodes++
    if (this.nodes > MAX_NODES) throw new FileTooLong()
  }
}

/**
 * Reads a file of the ministry in small parts, so that the server answers
 * others meanwhile. A document type is refused: it is how a small file becomes
 * a huge one, or reads others.
 */
export async function readXml(content: Uint8Array): Promise<{ kind: OfficialKind; root: XmlNode }> {
  const decoder = new TextDecoder(findEncoding(content), { fatal: true })
  const parser = new SaxesParser()
  const builder = new ClosedListBuilder()
  parser.on('error', () => {
    throw new FileUnreadable()
  })
  parser.on('doctype', () => {
    throw new FileUnreadable()
  })
  parser.on('opentag', ({ name, attributes }) => builder.open(name, attributes))
  parser.on('text', (text) => builder.write(text))
  parser.on('cdata', (text) => builder.write(text))
  parser.on('closetag', () => builder.close())

  for (let start = 0; start < content.length; start += CHUNK) {
    parser.write(decode(decoder, content.subarray(start, start + CHUNK)))
    await setImmediate()
  }
  parser.write(decode(decoder)).close()
  return { kind: builder.kind!, root: builder.root }
}

function decode(decoder: InstanceType<typeof TextDecoder>, part?: Uint8Array) {
  try {
    return part ? decoder.decode(part, { stream: true }) : decoder.decode()
  } catch {
    throw new FileUnreadable()
  }
}
