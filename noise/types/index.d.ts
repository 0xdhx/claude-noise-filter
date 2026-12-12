export type NoiseMode = 'off' | 'calm'
export type Switch = 'edits' | 'bash' | 'notes' | 'counts' | 'search' | 'tasks' | 'skill' | 'answers' | 'peers'

/** A run of edit calls to one file with nothing drawn between them (hooks/runs.ts). */
export type RunView = { ids: string[]; path: string; verb: string; added: number; removed: number; counted: number }

/** Whether a row starts its block, whether it draws its tool's name, and the switches both hold under (hooks/blocks.ts). */
export type Place = { isFirst: boolean; isNamed: boolean; needs: Switch[] }
