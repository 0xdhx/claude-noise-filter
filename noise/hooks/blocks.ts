import type { Place, Switch } from '../types'
import { DRAWN_DOORS, editPath } from './runs.ts'

// Pure: where each one-line row sits among its neighbours. A block is a stretch of rows this mod draws
// (or hides) with no reply, prompt or engine-drawn row between them. Its first row has a blank line
// above it; a call under another of the same tool draws an arrow in place of the tool's name, across
// the notes between them. A background task's notice is such an engine-drawn row.
//
// Fed as runs.ts is: from `session.append` rows as they are stored, or from the conversation after a
// load. A Bash call takes a row of its own only where it changed files; the engine folds the others
// into count lines (lab 2.1.333, 17 of 17 calls), so its place is known once its result is.

export type Label = 'Bash' | 'Edit'
export type Outcome = 'row' | 'folded' | 'alone'
type Item =
  | { kind: 'call'; id: string; label: Label; outcome?: Outcome }
  | { kind: 'note'; id: string }
  | { kind: 'quiet'; key: Switch }

// The switch that keeps a tool's rows out of the transcript.
const QUIET: Readonly<Record<string, Switch>> = {
  ToolSearch: 'search', Skill: 'skill', TaskCreate: 'tasks', TaskUpdate: 'tasks', TaskList: 'tasks', TaskGet: 'tasks',
  Read: 'counts', Grep: 'counts', Glob: 'counts',
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)
const textOf = (v: unknown): string => (typeof v === 'string' ? v.trim() : '')

/** A note's key: its row is drawn from its text, and a conversation read back carries no row ids for it. */
export const noteId = (text: string): string => `note:${text.replace(/\s+/g, ' ').trim().slice(0, 160)}`

export class Blocks {
  private blocks: Item[][] = [[]]
  private blockOf = new Map<string, Item[]>()

  /** Ends the block: what is drawn next starts another. */
  wall(): void {
    if (this.blocks[this.blocks.length - 1]!.length > 0) this.blocks.push([])
  }

  private push(item: Item): void {
    const block = this.blocks[this.blocks.length - 1]!
    block.push(item)
    if (item.kind !== 'quiet') this.blockOf.set(item.id, block)
  }

  /** One content block of the model's, in order; answers the id of the row it makes, if any. */
  say(b: unknown): string | undefined {
    if (!isRecord(b)) return undefined
    if (b.type === 'text' && textOf(b.text) !== '') this.wall()
    if (b.type === 'thinking' && textOf(b.thinking) !== '') {
      const id = noteId(textOf(b.thinking))
      this.push({ kind: 'note', id })
      return id
    }
    if (b.type !== 'tool_use' || typeof b.name !== 'string' || typeof b.id !== 'string') return undefined
    if (b.name === 'Bash' || editPath(b.name, b.input)) {
      this.push({ kind: 'call', id: b.id, label: b.name === 'Bash' ? 'Bash' : 'Edit' })
      return b.id
    }
    const key = QUIET[b.name]
    if (key) this.push({ kind: 'quiet', key })
    else this.wall()
    return undefined
  }

  /** What a call's result makes of its row. */
  record(id: string, outcome: Outcome): void {
    for (const i of this.blockOf.get(id) ?? []) if (i.kind === 'call' && i.id === id) i.outcome = outcome
  }

  /** The places of the rows in the block that holds `id`; `isHidden` names calls another row stands for. */
  places(id: string, isHidden: (id: string) => boolean): Map<string, Place> {
    const out = new Map<string, Place>()
    let label: Label | undefined
    let isFirst = true
    let needs = new Set<Switch>()
    for (const i of this.blockOf.get(id) ?? []) {
      if (i.kind === 'quiet') needs.add(i.key)
      else if (i.kind === 'note') {
        out.set(i.id, { isFirst, isNamed: label === undefined, needs: [...needs] })
        isFirst = false
        needs.add('notes')
      } else if (i.outcome === 'folded') needs.add('counts')
      else if (i.outcome === 'alone') {
        label = undefined
        isFirst = true
        needs = new Set()
      } else if (i.outcome === 'row' && !isHidden(i.id)) {
        out.set(i.id, { isFirst, isNamed: label !== i.label, needs: [...needs] })
        label = i.label
        isFirst = false
        needs = new Set([label === 'Bash' ? 'bash' : 'edits'])
      }
    }
    return out
  }

  /** One row id of every block. */
  heads(): string[] {
    return this.blocks.flatMap((b) => b.filter((i): i is Exclude<Item, { kind: 'quiet' }> => i.kind !== 'quiet').slice(0, 1).map((i) => i.id))
  }
}

/** Feeds one stored row of the main conversation; answers the ids of the rows whose block changed. */
export function feed(blocks: Blocks, e: { door: string; message: { type: string; content?: unknown } }): string[] {
  if (DRAWN_DOORS.has(e.door) || (e.door === 'note' && e.message.type === 'system')) blocks.wall()
  const content = Array.isArray(e.message.content) ? e.message.content : []
  const ids: string[] = []
  for (const b of content) {
    if (e.door === 'response') {
      const id = blocks.say(b)
      if (id !== undefined) ids.push(id)
    } else if (e.door === 'tool-result' && isRecord(b) && b.is_error === true && typeof b.tool_use_id === 'string') {
      blocks.record(b.tool_use_id, 'alone')
      ids.push(b.tool_use_id)
    }
  }
  return ids
}

// A background task's notice is no message of the conversation: read back, it is text added to the
// result it arrived with, in a <system-reminder> (lab 2.1.346). The engine draws it as a row of its own.
const NOTICE = /<system-reminder>[^<]*<task-notification>\s*<task-id>/
const saidIn = (content: unknown): string => typeof content === 'string' ? content
  : Array.isArray(content) ? content.map((c) => (isRecord(c) && typeof c.text === 'string' ? c.text : '')).join('\n') : ''
const holdsNotice = (content: readonly unknown[]): boolean => content.some((b) => isRecord(b) && b.type === 'tool_result' && NOTICE.test(saidIn(b.content)))

/** The blocks of a conversation read back, oldest first: its messages in API form, and each call's outcome. */
export function readBack(messages: readonly { role: string; content: readonly unknown[] }[], outcomes: ReadonlyMap<string, Outcome>): Blocks {
  const blocks = new Blocks()
  for (const m of messages) {
    const isResults = m.content.some((b) => isRecord(b) && b.type === 'tool_result')
    if (m.role === 'user' && (!isResults || holdsNotice(m.content))) blocks.wall()
    if (m.role === 'assistant') for (const b of m.content) blocks.say(b)
  }
  for (const [id, o] of outcomes) blocks.record(id, o)
  return blocks
}
