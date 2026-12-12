// Pure: which edit calls sit next to each other on the same file, with nothing drawn between them.
//
// A run is a stretch of Edit / Write / NotebookEdit calls of the main conversation on one file, with
// no visible row between them: no text or thinking of the model's, no other tool call, no prompt,
// command, delivery, notice or compaction, and no failed result. Rows nobody sees (attachments, hook
// context, reminders, empty thinking blocks, a queue record) do not end one. Measured on host
// transcripts on 2026-12-02 (2 days, 171 sessions, 1,075 edit calls): those were the only rows found
// between two consecutive edits of one file.
//
// The tracker is fed in order: from `session.append` rows as they are stored (`fromAppend`), or, after a
// load or a reload, from the conversation's messages (`fromMessages`). It never draws and never writes
// state: each step answers which calls' run changed, and the hooks module writes those.

import type { RunView } from '../types'

export const EDIT_TOOLS: ReadonlySet<string> = new Set(['Edit', 'Write', 'NotebookEdit'])

/** What an edit's result adds to its run, or `alone` where it must draw by itself (failed, held, person-modified, unknown shape). */
export type Stat = { verb: string; added: number; removed: number } | 'alone'

/** What a run's head draws: its calls in order, the file, and the counts recorded so far. */
export type { RunView } from '../types'

export type Step =
  | { kind: 'edit'; id: string; path: string }
  | { kind: 'break' }
  | { kind: 'error'; id: string }

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)

/** The file an edit call names, by the tool's own input key. */
export function editPath(tool: string, input: unknown): string | undefined {
  if (!EDIT_TOOLS.has(tool) || !isRecord(input)) return undefined
  const p = tool === 'NotebookEdit' ? input.notebook_path : input.file_path
  return typeof p === 'string' && p !== '' ? p : undefined
}

// Doors whose rows are drawn in the transcript; every other door's rows are not.
export const DRAWN_DOORS: ReadonlySet<string> = new Set(['prompt', 'command', 'delivery', 'compaction', 'notice'])

/** The steps one stored row makes. A subagent's rows make none: its calls draw in its own view. */
export function stepsOfAppend(e: { door: string; message: { type: string; content?: unknown }; agentId?: string }): Step[] {
  if (e.agentId !== undefined) return []
  if (DRAWN_DOORS.has(e.door)) return [{ kind: 'break' }]
  // A plugin's own notice is drawn; its `user` row is read by the model alone.
  if (e.door === 'note') return e.message.type === 'system' ? [{ kind: 'break' }] : []
  const blocks = Array.isArray(e.message.content) ? e.message.content : []
  const steps: Step[] = []
  if (e.door === 'response') {
    for (const b of blocks) {
      if (!isRecord(b)) continue
      if (b.type === 'tool_use') {
        const path = typeof b.name === 'string' ? editPath(b.name, b.input) : undefined
        steps.push(path && typeof b.id === 'string' ? { kind: 'edit', id: b.id, path } : { kind: 'break' })
      } else if (b.type === 'text') {
        if (typeof b.text === 'string' && b.text.trim() !== '') steps.push({ kind: 'break' })
      } else if (b.type === 'thinking') {
        if (typeof b.thinking === 'string' && b.thinking.trim() !== '') steps.push({ kind: 'break' })
      }
    }
    return steps
  }
  if (e.door === 'tool-result') {
    for (const b of blocks) {
      if (isRecord(b) && b.type === 'tool_result' && b.is_error === true && typeof b.tool_use_id === 'string') {
        steps.push({ kind: 'error', id: b.tool_use_id })
      }
    }
  }
  return steps
}

/** One message as `$.session.messages()` reads it, cut to what the tracker reads. */
export type MessageLike = {
  role: string
  text?: string
  toolUses?: ReadonlyArray<{ tool_use_id: string; tool: string; input?: unknown; result?: unknown; isError?: boolean }>
  toolResults?: ReadonlyArray<{ tool_use_id: string; isError?: boolean }>
}

export class Runs {
  private headOf = new Map<string, string>()
  private members = new Map<string, string[]>()
  private pathOf = new Map<string, string>()
  private stats = new Map<string, Exclude<Stat, 'alone'>>()
  private alone = new Set<string>()
  private openHead: string | undefined

  /** The head of the call's run, or undefined where it is in none. */
  head(id: string): string | undefined {
    return this.headOf.get(id)
  }

  /** A run's view, by its head; undefined where the id heads none. */
  view(head: string): RunView | undefined {
    const ids = this.members.get(head)
    if (!ids) return undefined
    let added = 0
    let removed = 0
    let counted = 0
    for (const id of ids) {
      const s = this.stats.get(id)
      if (!s) continue
      added += s.added
      removed += s.removed
      counted++
    }
    const first = this.stats.get(head)
    return { ids: [...ids], path: this.pathOf.get(head) ?? '', verb: first?.verb ?? 'Updated', added, removed, counted }
  }

  /** Every head with two calls or more, oldest first. */
  heads(): string[] {
    return [...this.members.entries()].filter(([, ids]) => ids.length > 1).map(([h]) => h)
  }

  /** Applies one step; answers the calls whose run changed (each with its head, or '' for none). */
  apply(step: Step): Set<string> {
    const touched = new Set<string>()
    if (step.kind === 'break') {
      this.openHead = undefined
      return touched
    }
    if (step.kind === 'error') return this.split(step.id)
    const { id, path } = step
    if (this.headOf.has(id) || this.alone.has(id)) return touched
    const open = this.openHead
    if (open !== undefined && this.pathOf.get(open) === path) {
      this.members.get(open)!.push(id)
      this.headOf.set(id, open)
      for (const m of this.members.get(open)!) touched.add(m)
      return touched
    }
    this.members.set(id, [id])
    this.headOf.set(id, id)
    this.pathOf.set(id, path)
    this.openHead = id
    touched.add(id)
    return touched
  }

  /** Records what an edit's result adds; a call that must draw alone leaves its run. */
  record(id: string, stat: Stat): Set<string> {
    if (stat === 'alone') return this.split(id)
    this.stats.set(id, stat)
    const h = this.headOf.get(id)
    return new Set(h === undefined ? [] : this.members.get(h) ?? [])
  }

  /**
   * Takes a call out of its run: the calls before it stay, the calls after it make a run of their
   * own. A failed or held call draws in full between them, so nothing joins across it.
   */
  private split(id: string): Set<string> {
    this.alone.add(id)
    const touched = new Set<string>([id])
    const h = this.headOf.get(id)
    if (h === undefined) {
      this.openHead = undefined
      return touched
    }
    const ids = this.members.get(h)!
    const at = ids.indexOf(id)
    const before = ids.slice(0, at)
    const after = ids.slice(at + 1)
    const path = this.pathOf.get(h)!
    for (const m of ids) touched.add(m)
    this.headOf.delete(id)
    this.members.delete(h)
    if (before.length > 0) this.members.set(h, before)
    if (after.length > 0) {
      const nh = after[0]!
      this.members.set(nh, after)
      this.pathOf.set(nh, path)
      for (const m of after) this.headOf.set(m, nh)
    }
    if (this.openHead === h) this.openHead = after[0]
    return touched
  }

  /** Rebuilds from a conversation's messages, oldest first (a load or a reload). */
  static fromMessages(messages: readonly MessageLike[], statOf: (tool: string, result: unknown, isError: boolean) => Stat): Runs {
    const r = new Runs()
    for (const m of messages) {
      if (m.role === 'assistant') {
        if ((m.text ?? '').trim() !== '') r.apply({ kind: 'break' })
        for (const u of m.toolUses ?? []) {
          const path = editPath(u.tool, u.input)
          if (!path) {
            r.apply({ kind: 'break' })
            continue
          }
          r.apply({ kind: 'edit', id: u.tool_use_id, path })
          if (u.result !== undefined || u.isError) r.record(u.tool_use_id, statOf(u.tool, u.result, u.isError === true))
        }
      } else {
        const results = m.toolResults ?? []
        for (const t of results) if (t.isError) r.apply({ kind: 'error', id: t.tool_use_id })
        // A user row that is not only results (a prompt, a reminder) ends the run: read back, the two
        // cannot be told apart, so a resumed session may draw a run as two.
        if (results.length === 0 && (m.text ?? '').trim() !== '') r.apply({ kind: 'break' })
      }
    }
    return r
  }
}
