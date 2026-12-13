import type { RunView } from '../types'
import type { Stat } from './runs.ts'

// Pure helpers: what a folded Edit / Write / NotebookEdit result says in one line.

export type Header = { verb: string; path: string; added?: number; removed?: number; tail?: string }

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)

/** `+`/`-` lines across a structuredPatch's hunks; undefined when there is no patch array. */
export function countPatch(patch: unknown): { added: number; removed: number } | undefined {
  if (!Array.isArray(patch)) return undefined
  let added = 0
  let removed = 0
  for (const hunk of patch) {
    if (!isRecord(hunk) || !Array.isArray(hunk.lines)) continue
    for (const line of hunk.lines) {
      if (typeof line !== 'string') continue
      if (line.startsWith('+')) added++
      else if (line.startsWith('-')) removed++
    }
  }
  return { added, removed }
}

/** Lines in written content, a trailing newline not counting as a line of its own. */
export function lineCount(text: string): number {
  if (text === '') return 0
  const n = text.split('\n').length
  return text.endsWith('\n') ? n - 1 : n
}

/** A path shown relative to the session's cwd, else with `~` for home, else as given. */
export function shortPath(path: string, cwd: string | undefined, home: string | undefined): string {
  if (cwd && path.startsWith(cwd.endsWith('/') ? cwd : `${cwd}/`)) return path.slice(cwd.replace(/\/$/, '').length + 1)
  if (home && path.startsWith(`${home.replace(/\/$/, '')}/`)) return `~${path.slice(home.replace(/\/$/, '').length)}`
  return path
}

/**
 * The one line a result folds to, or undefined where the engine's own drawing must stand:
 * no readable output, a held (staged) or person-modified change, or a shape this does not know.
 */
export function headerOf(tool: string, output: unknown, cwd?: string, home?: string): Header | undefined {
  if (!isRecord(output)) return undefined
  if (output.staged === true || output.userModified === true) return undefined
  if (tool === 'Edit') {
    if (typeof output.filePath !== 'string') return undefined
    const c = countPatch(output.structuredPatch)
    if (!c) return undefined
    return { verb: 'Updated', path: shortPath(output.filePath, cwd, home), ...c }
  }
  if (tool === 'Write') {
    if (typeof output.filePath !== 'string') return undefined
    const path = shortPath(output.filePath, cwd, home)
    if (output.type === 'create') {
      if (typeof output.content !== 'string') return undefined
      return { verb: 'Wrote', path, tail: `${lineCount(output.content)} lines` }
    }
    const c = countPatch(output.structuredPatch)
    if (!c) return undefined
    return { verb: 'Updated', path, ...c }
  }
  if (tool === 'NotebookEdit') {
    if (typeof output.notebook_path !== 'string' || typeof output.error === 'string') return undefined
    const cell = typeof output.cell_id === 'string' ? ` cell ${output.cell_id}` : ''
    const mode = typeof output.edit_mode === 'string' ? output.edit_mode : 'edit'
    return { verb: mode === 'insert' ? 'Inserted' : mode === 'delete' ? 'Deleted' : 'Updated', path: shortPath(output.notebook_path, cwd, home), tail: cell.trim() || undefined }
  }
  return undefined
}

/** The header as plain text (for tests and the expanded fold line). */
export function headerText(h: Header): string {
  if (h.verb === 'Wrote') return `Wrote ${h.tail} to ${h.path}`
  const counts = [h.added ? `+${h.added}` : '', h.removed ? `-${h.removed}` : ''].filter(Boolean).join(' ')
  return [h.verb, h.path, h.tail ?? '', counts].filter(Boolean).join(' ')
}

// ---- File diffs a Bash command made itself (sed -i, a script): BuiltinToolResults['Bash'].bashEditDiff.
// The field is internal to the engine (`@internal` in its declarations): where its shape is not the one read here, nothing folds.

export type FileLine = { verb: 'Updated' | 'Created' | 'Deleted'; path: string; added: number; removed: number }

/**
 * The files a Bash result says its command changed, one line each, with `more` the files the
 * engine counted but did not list. Undefined where there is nothing of ours to fold: no readable
 * output, no diff, an empty one, or one the engine marked unavailable or skipped.
 */
export function bashEdits(output: unknown, cwd?: string, home?: string): { files: FileLine[]; more: number } | undefined {
  if (!isRecord(output)) return undefined
  const diff = output.bashEditDiff
  if (!isRecord(diff) || diff.unavailable === true || diff.skipped === true) return undefined
  if (!Array.isArray(diff.files)) return undefined
  const files: FileLine[] = []
  for (const f of diff.files) {
    if (!isRecord(f) || typeof f.filePath !== 'string') return undefined
    const c = countPatch(f.hunks)
    if (!c) return undefined
    files.push({ verb: f.created === true ? 'Created' : f.deleted === true ? 'Deleted' : 'Updated', path: shortPath(f.filePath, cwd, home), ...c })
  }
  if (files.length === 0) return undefined
  return { files, more: typeof diff.moreFiles === 'number' && diff.moreFiles > 0 ? diff.moreFiles : 0 }
}

/** A copy of a Bash result without its file diffs: what the engine draws is the command's own output. */
export function withoutBashEdits(output: unknown): Record<string, unknown> {
  if (!isRecord(output)) return {}
  const { bashEditDiff: _dropped, ...rest } = output
  return rest
}

/**
 * What an edit call's result adds to its run (see runs.ts), or `alone` where the call must draw by
 * itself: a failure, a held or person-modified change, or a shape this does not know.
 */
export function statOf(tool: string, output: unknown, isError: boolean): Stat {
  if (isError) return 'alone'
  const h = headerOf(tool, output)
  if (!h) return 'alone'
  if (h.verb === 'Wrote') {
    const content = isRecord(output) && typeof output.content === 'string' ? output.content : ''
    return { verb: 'Wrote', added: lineCount(content), removed: 0 }
  }
  return { verb: h.verb, added: h.added ?? 0, removed: h.removed ?? 0 }
}

/** The one line a run of edits to one file draws, in place of its calls. */
export function runHeader(v: RunView, cwd?: string, home?: string): Header {
  return { verb: v.verb === 'Wrote' ? 'Created' : 'Updated', path: shortPath(v.path, cwd, home), added: v.added, removed: v.removed, tail: `${v.ids.length} edits` }
}

/**
 * What a Bash result's one line says of the files its command changed: the one file by name, or how
 * many. Reads `changedFiles` too, which names files the engine could not diff. Undefined for none.
 */
export function bashChange(output: unknown): { what: string; added: number; removed: number } | undefined {
  if (!isRecord(output) || !isRecord(output.bashEditDiff)) return undefined
  const named = output.bashEditDiff.changedFiles
  const edits = bashEdits(output)
  const paths = Array.isArray(named) && named.length > 0
    ? named.filter((f): f is string => typeof f === 'string')
    : (edits?.files ?? []).map((f) => f.path)
  const count = Math.max(paths.length, edits ? edits.files.length + edits.more : 0)
  if (count === 0) return undefined
  const sum = (k: 'added' | 'removed') => (edits?.files ?? []).reduce((n, f) => n + f[k], 0)
  return { what: count === 1 ? (paths[0]?.split('/').pop() ?? '1 file') : `${count} files`, added: sum('added'), removed: sum('removed') }
}

/** A Bash call in one line: the model's own description of it, else the command's first line. */
export function bashTitle(input: unknown): string {
  if (!isRecord(input)) return ''
  const said = typeof input.description === 'string' ? input.description.trim() : ''
  const command = typeof input.command === 'string' ? input.command.trim() : ''
  return (said || command || 'command').split('\n')[0] ?? ''
}

/** A text cut to `room` cells with an ellipsis (one cell a character). */
export function cutTo(text: string, room: number): string {
  const chars = [...text]
  return chars.length <= room ? text : `${chars.slice(0, Math.max(0, room - 1)).join('').trimEnd()}…`
}

/** A path cut to `room` cells at its start, so its file name stays. */
export function cutStart(path: string, room: number): string {
  const chars = [...path]
  return chars.length <= room ? path : `…${chars.slice(chars.length - Math.max(0, room - 1)).join('')}`
}

const len = (s: string): number => [...s].length

export type Part = { text: string; color?: 'cyan'; isDim?: boolean }

/** A row's tail (` · name`) cut after its separator and at its start, so the end of a name stays. */
function cutTail(text: string, room: number): string {
  if (len(text) <= room) return text
  if (room < 6) return ''
  const lead = text.startsWith(' · ') ? ' · ' : ''
  return `${lead}${cutStart(text.slice(lead.length), room - lead.length)}`
}

/**
 * A one-line row's parts cut to `room` cells. The dim tail (the file a call changed, how many, `new
 * file`) keeps two fifths of the row, or twelve cells where that is more, or whatever the text before
 * it leaves; never over three fifths while that text is cut. It is cut at its start, not dropped: on a
 * narrow screen the file is what a reader cannot open the row to find.
 */
export function fitParts(parts: readonly Part[], room: number): string[] {
  const total = parts.reduce((n, p) => n + len(p.text), 0)
  if (total <= room) return parts.map((p) => p.text)
  const dimWant = parts.reduce((n, p) => n + (p.isDim ? len(p.text) : 0), 0)
  const left = room - (total - dimWant)
  const dimShare = Math.min(dimWant, Math.max(Math.floor(room * 0.6), left), Math.max(Math.floor(room * 0.4), left, 12))
  let dimRoom = dimShare
  const tails = parts.map((p) => {
    if (!p.isDim) return undefined
    const t = cutTail(p.text, dimRoom)
    dimRoom -= len(t)
    return t
  })
  // What a tail did not take (one dropped for want of six cells) goes back to the text before it.
  let mainRoom = room - tails.reduce((n, t) => n + (t === undefined ? 0 : len(t)), 0)
  return parts.map((p, i) => {
    const tail = tails[i]
    if (tail !== undefined) return tail
    const t = len(p.text) <= mainRoom ? p.text : p.color === 'cyan' ? cutStart(p.text, mainRoom) : cutTo(p.text, mainRoom)
    mainRoom -= len(t)
    return t
  })
}

/**
 * A text in at most two rows of `room` cells, broken at a space where one is near the edge. The second
 * row starts with `indent` and ends in an ellipsis where text is left over.
 */
export function twoRows(text: string, room: number, indent: string): string[] {
  const chars = [...text]
  if (chars.length <= room) return [text]
  const space = chars.lastIndexOf(' ', room)
  const at = space >= room * 0.6 ? space : room
  return [chars.slice(0, at).join('').trimEnd(), cutTo(`${indent}${chars.slice(at).join('').trimStart()}`, room)]
}

// A table's rule row: dashes split by a pipe, as under its header.
const TABLE_RULE = /^[ \t]*\|?[ \t]*:?-{3,}:?[ \t]*(\|[ \t]*:?-{3,}:?[ \t]*)+\|?[ \t]*$/m

/** Whether markdown holds a table. The engine sizes one to the screen, whatever holds it (lab 2.1.346). */
export const hasTable = (text: string): boolean => TABLE_RULE.test(text)

/** A failed call in one line: its tool, what it was to do, and how it ended where the result says. */
export function failedTitle(call: { tool: string; input: unknown; isInterrupted?: boolean; output?: unknown }, cwd?: string, home?: string): string {
  const input = isRecord(call.input) ? call.input : {}
  const path = typeof input.file_path === 'string' ? input.file_path : typeof input.path === 'string' ? input.path : undefined
  const what = call.tool === 'Bash' ? bashTitle(input)
    : path !== undefined ? shortPath(path, cwd, home)
    : typeof input.pattern === 'string' ? input.pattern
    : typeof input.description === 'string' ? input.description : ''
  const said = typeof call.output === 'string' ? call.output : isRecord(call.output) ? JSON.stringify(call.output) : ''
  const exit = /\bexit code (\d+)\b/i.exec(said)
  const how = call.isInterrupted === true ? 'interrupted' : exit ? `exit ${exit[1]}` : ''
  return [`${call.tool} ${what.split('\n')[0] ?? ''}`.trim(), how].filter((s) => s !== '').join(' · ')
}

/** A line count in four cells, right-aligned: ` +38`, `-999`, ` +1k`; blank for none. */
export function countCell(sign: '+' | '-', n: number | undefined): string {
  if (!n) return '    '
  return `${sign}${n < 1000 ? n : `${Math.min(99, Math.floor(n / 1000))}k`}`.padStart(4)
}
