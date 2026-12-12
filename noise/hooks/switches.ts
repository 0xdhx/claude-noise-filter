import type { Switch } from '../types'

// The switches of the /noise panel, in its order. All are on until switched off; what is stored is the
// list of those off, so a switch a later version adds starts on. `does` stands for `group` where the
// panel is short of rows.
export const SWITCHES: { key: Switch; label: string; group: string; does: string }[] = [
  { key: 'edits', label: 'Edits', group: 'One line each, click to open', does: 'one line' },
  { key: 'bash', label: 'Bash calls', group: 'One line each, click to open', does: 'one line' },
  { key: 'notes', label: 'Progress notes (· summary)', group: 'One line each, click to open', does: 'one line' },
  { key: 'counts', label: 'Finished count lines', group: 'Hidden', does: 'hidden' },
  { key: 'search', label: 'Tool search rows', group: 'Hidden', does: 'hidden' },
  { key: 'tasks', label: 'Task list rows', group: 'Hidden', does: 'hidden' },
  { key: 'skill', label: 'Skill rows', group: 'Hidden', does: 'hidden' },
  { key: 'answers', label: 'Questions and answers', group: 'Formatted', does: 'formatted' },
  { key: 'peers', label: 'Messages from other sessions', group: 'Formatted', does: 'bright' },
]

/** A stored list read back: the switches this version knows, or undefined where it is no list. */
export function readOff(v: unknown): Switch[] | undefined {
  if (!Array.isArray(v)) return undefined
  return SWITCHES.map((s) => s.key).filter((k) => v.includes(k))
}

export const flip = (off: readonly Switch[], key: Switch): Switch[] => (off.includes(key) ? off.filter((k) => k !== key) : [...off, key])
