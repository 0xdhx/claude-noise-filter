import { test, expect } from 'claude-code/testing'
import { countPatch, lineCount, shortPath, headerOf, headerText, bashChange, bashEdits, bashTitle, countCell, cutStart, cutTo, failedTitle, fitParts, hasTable, twoRows, withoutBashEdits, statOf } from '../hooks/lines.ts'
import { answered, unanswered } from '../hooks/answers.ts'
import { noteId, readBack } from '../hooks/blocks.ts'
import { readOff } from '../hooks/switches.ts'
import { Runs, stepsOfAppend } from '../hooks/runs.ts'

// An Edit result in the shape BuiltinToolResults['Edit'] carries: one hunk, +2 -1.
const EDIT_OUT = {
  filePath: '/repo/.planning/BACKLOG.md', oldString: 'a', newString: 'b', originalFile: 'a\n',
  structuredPatch: [{ oldStart: 1, oldLines: 2, newStart: 1, newLines: 3, lines: [' ctx', '-old', '+new', '+more'] }],
  userModified: false, replaceAll: false,
}
const result = (id: string, tool: string, output: unknown, extra: Record<string, unknown> = {}) => ({
  plugin: 'noise', component: 'ToolResult', requestId: id, surface: 'terminal',
  props: { tool_use_id: id, tool, output, isErrored: false, isExpanded: false, ...extra },
}) as const

// Stands for the engine: what it draws where the mod passes.
const engine = (on: any) => on('ui.render', ($: any, e: any) => { const { Text } = $.ui.resolve(e); return <Text>engine</Text> })
// `/noise <args>` as the engine raises it. Loosely typed: the engine stamps the run's origin and
// presentation, and the hook reads neither.
const noise = ($: any, args = '') => $.command.run({ command: 'noise', args })
const start = async ($: any, on: any, store: Record<string, unknown> = {}, env: Record<string, string> = {}) => {
  on('env.get', (_: any, e: any) => ({ value: e.name === 'HOME' ? '/home/u' : env[e.name] }))
  on('store.get', (_: any, e: any) => ({ value: store[e.key] }))
  on('store.set', (_: any, e: any) => { store[e.key] = e.value; return { value: undefined } })
  on('command.register', () => ({ value: { command: 'noise' } }))
  on('session.start', (_: any, e: any) => ({ cwd: e.cwd }))
  await $.session.start({ cwd: '/repo', surface: 'terminal', isInteractive: true })
}
// The panel of switches, and one press on it.
const PANEL = {
  plugin: 'noise', component: 'Pane', requestId: 'noise', surface: 'terminal',
  props: { title: 'noise', isFocused: true, bodyColumns: 40, placement: 'dock', scroll: { offset: 0, rows: 20, bodyRows: 20 }, view: {} },
} as any
// What the panel's first row reads while DHX_MODS_OFF=1 is set.
const HELD_PANEL = '⚠ DHX_MODS_OFF=1: none of these apply'
// A row's text with its padding closed up.
const flat = (text: string | undefined) => text?.replace(/ +/g, ' ').trim()
const press = async ($: any, key: string) => {
  const ui = await $.ui.mount(PANEL)
  await ui.press({ key })
  await ui.unmount()
}

test('pure: patch counts, line counts, short paths, header text', () => {
  expect(countPatch(EDIT_OUT.structuredPatch)).toEqual({ added: 2, removed: 1 })
  expect(countPatch(undefined)).toBe(undefined)
  expect(lineCount('a\nb\nc\n')).toBe(3)
  expect(lineCount('a\nb')).toBe(2)
  expect(lineCount('')).toBe(0)
  expect(shortPath('/repo/src/a.ts', '/repo', '/home/u')).toBe('src/a.ts')
  expect(shortPath('/home/u/x.md', '/repo', '/home/u')).toBe('~/x.md')
  expect(shortPath('/repository/a', '/repo', undefined)).toBe('/repository/a')
  expect(headerText(headerOf('Edit', EDIT_OUT, '/repo')!)).toBe('Updated .planning/BACKLOG.md +2 -1')
  expect(headerText(headerOf('Write', { type: 'create', filePath: '/repo/n.md', content: 'x\ny\n', structuredPatch: [], originalFile: null }, '/repo')!)).toBe('Wrote 2 lines to n.md')
  // A held or person-modified change keeps the engine's own drawing.
  expect(headerOf('Edit', { ...EDIT_OUT, staged: true })).toBe(undefined)
  expect(headerOf('Edit', { ...EDIT_OUT, userModified: true })).toBe(undefined)
  expect(headerOf('Edit', 'not an object')).toBe(undefined)
})

// An Edit call's row in the shape the engine draws once the call ended.
const use = (id: string, tool: string, output: unknown, extra: Record<string, unknown> = {}) => ({
  plugin: 'noise', component: 'ToolUse', requestId: id, surface: 'terminal',
  props: { tool_use_id: id, tool, input: { file_path: '/repo/.planning/BACKLOG.md' }, output, isRunning: false, isErrored: false, isInterrupted: false, isExpanded: false, ...extra },
}) as const

test('a finished Edit call draws one line and its result hides; a press opens both and a second folds them', async ($, on) => {
  engine(on)
  await start($, on)
  const row = await $.ui.mount(use('t1', 'Edit', EDIT_OUT))
  const res = await $.ui.mount(result('t1', 'Edit', EDIT_OUT))
  const line = await row.find({ type: 'Button', key: 'noise-open-t1' })
  expect(flat(line?.text)).toBe('● Edit .planning/BACKLOG.md +2 -1')
  expect(await row.find({ type: 'Text', text: 'engine' })).toBe(undefined)
  expect((await res.find({ type: 'Box' }))?.props.display).toBe('none')

  await row.press({ key: 'noise-open-t1' })
  expect(await row.find({ type: 'Text', text: 'engine' })).toBeDefined()
  expect(await res.find({ type: 'Text', text: 'engine' })).toBeDefined()
  expect(await res.find({ type: 'Button', key: 'noise-fold-t1' })).toBeDefined()

  await res.press({ key: 'noise-fold-t1' })
  expect(await row.find({ type: 'Button', key: 'noise-open-t1' })).toBeDefined()
  expect((await res.find({ type: 'Box' }))?.props.display).toBe('none')
  await row.unmount()
  await res.unmount()
})

test('a running, failed, interrupted or fully shown call row draws as the engine does', async ($, on) => {
  engine(on)
  await start($, on)
  for (const extra of [{ isRunning: true }, { isErrored: true }, { isInterrupted: true }, { isExpanded: true }]) {
    const ui = await $.ui.mount(use('t9', 'Edit', EDIT_OUT, extra))
    expect((await ui.find({ type: 'Text', text: 'engine' }))?.text).toBe('engine')
    await ui.unmount()
  }
  const ui = await $.ui.mount(use('t9', 'Edit', { ...EDIT_OUT, userModified: true }))
  expect((await ui.find({ type: 'Text', text: 'engine' }))?.text).toBe('engine')
  await ui.unmount()
})

test('the full view, a failure and an unreadable output draw as the engine does', async ($, on) => {
  engine(on)
  for (const extra of [{ isExpanded: true }, { isErrored: true }]) {
    const ui = await $.ui.mount(result('t2', 'Edit', EDIT_OUT, extra))
    expect((await ui.find({ type: 'Text', text: 'engine' }))?.text).toBe('engine')
    await ui.unmount()
  }
  const ui = await $.ui.mount(result('t3', 'Edit', { filePath: '/x' }))
  expect((await ui.find({ type: 'Text', text: 'engine' }))?.text).toBe('engine')
  await ui.unmount()
})

test('/noise off draws everything as the engine does; /noise calm folds again', async ($, on) => {
  engine(on)
  await start($, on)
  const off = await noise($, 'off')
  expect(off.text).toBe('off')
  let ui = await $.ui.mount(result('t4', 'Edit', EDIT_OUT))
  expect((await ui.find({ type: 'Text', text: 'engine' }))?.text).toBe('engine')
  await ui.unmount()

  let row = await $.ui.mount(use('t4', 'Edit', EDIT_OUT))
  expect((await row.find({ type: 'Text', text: 'engine' }))?.text).toBe('engine')
  await row.unmount()

  const back = await noise($, 'calm')
  expect(back.text).toBe('calm')
  row = await $.ui.mount(use('t5', 'Edit', EDIT_OUT))
  expect(await row.find({ type: 'Button', key: 'noise-open-t5' })).toBeDefined()
  await row.unmount()

  const bad = await noise($, 'loud')
  expect(bad.text).toMatch(/unknown level "loud"/)
})

test('a bookkeeping row hides unless it failed', async ($, on) => {
  engine(on)
  const use = (tool: string, extra: Record<string, unknown> = {}) => ({
    plugin: 'noise', component: 'ToolUse', requestId: `u-${tool}`, surface: 'terminal',
    props: { tool_use_id: `u-${tool}`, tool, input: {}, isRunning: false, isErrored: false, isInterrupted: false, isExpanded: false, ...extra },
  }) as const
  let ui = await $.ui.mount(use('TaskUpdate'))
  expect((await ui.find({ type: 'Box' }))?.props.display).toBe('none')
  expect(await ui.find({ type: 'Text', text: 'engine' })).toBe(undefined)
  await ui.unmount()

  ui = await $.ui.mount(use('TaskUpdate', { isErrored: true }))
  expect((await ui.find({ type: 'Text', text: 'engine' }))?.text).toBe('engine')
  await ui.unmount()
})

test('a finished, failure-free count line hides; a live or failed one draws', async ($, on) => {
  engine(on)
  const group = (extra: Record<string, unknown>) => ({
    plugin: 'noise', component: 'ToolGroup', requestId: 'g1', surface: 'terminal',
    props: { calls: [], isActive: false, isExpanded: false, isCallsOnly: true, ...extra },
  }) as const
  let ui = await $.ui.mount(group({}))
  expect((await ui.find({ type: 'Box' }))?.props.display).toBe('none')
  await ui.unmount()
  for (const extra of [{ isActive: true }, { isCallsOnly: false }, { isExpanded: true }]) {
    ui = await $.ui.mount(group(extra))
    expect((await ui.find({ type: 'Text', text: 'engine' }))?.text).toBe('engine')
    await ui.unmount()
  }
})

// A Bash result in the shape BuiltinToolResults['Bash'] carries when the command changed files
// itself (sed -i, a script): the engine draws each file's diff in full under the Bash row.
const BASH_OUT = {
  stdout: '62:Not a defect', stderr: '', interrupted: false,
  bashEditDiff: {
    files: [
      { filePath: '/repo/src/a.md', hunks: [{ oldStart: 4, oldLines: 3, newStart: 4, newLines: 3, lines: [' ctx', '-old', '+new', ' ctx'] }] },
      { filePath: '/repo/n.json', hunks: [{ oldStart: 0, oldLines: 0, newStart: 1, newLines: 2, lines: ['+{', '+}'] }], created: true },
    ],
    moreFiles: 0,
    changedFiles: ['/repo/src/a.md', '/repo/n.json'],
  },
}
// Stands for the engine and says whether the diffs reached it.
const engineSeeing = (on: any) => on('ui.render', ($: any, e: any) => {
  const { Text } = $.ui.resolve(e)
  const out = e.props.output
  const has = typeof out === 'object' && out !== null && 'bashEditDiff' in out && out.bashEditDiff !== undefined
  return <Text>{has ? 'engine-with-diffs' : 'engine-no-diffs'}</Text>
})

test('pure: the files a Bash command changed, and the output with their diffs left out', () => {
  expect(bashEdits(BASH_OUT, '/repo', '/home/u')).toEqual({
    files: [
      { verb: 'Updated', path: 'src/a.md', added: 1, removed: 1 },
      { verb: 'Created', path: 'n.json', added: 2, removed: 0 },
    ],
    more: 0,
  })
  expect(bashEdits({ stdout: 'x', stderr: '', interrupted: false })).toBe(undefined)
  expect(bashEdits({ ...BASH_OUT, bashEditDiff: { files: [], moreFiles: 0 } })).toBe(undefined)
  expect(bashEdits({ ...BASH_OUT, bashEditDiff: { ...BASH_OUT.bashEditDiff, unavailable: true } })).toBe(undefined)
  expect(bashEdits('not an object')).toBe(undefined)
  expect(bashEdits({ ...BASH_OUT, bashEditDiff: { ...BASH_OUT.bashEditDiff, moreFiles: 3 } })?.more).toBe(3)
  const bare = withoutBashEdits(BASH_OUT)
  expect('bashEditDiff' in bare).toBe(false)
  expect(bare.stdout).toBe('62:Not a defect')
  // The stored result is not changed by the copy.
  expect(BASH_OUT.bashEditDiff.files.length).toBe(2)
})

test('the diffs a Bash command made fold to one line a file; its own output stays; a press opens them', async ($, on) => {
  engineSeeing(on)
  await start($, on)
  await press($, 'bash')
  const ui = await $.ui.mount(result('b1', 'Bash', BASH_OUT))
  expect((await ui.find({ type: 'Text', text: 'engine-no-diffs' }))?.text).toBe('engine-no-diffs')
  expect((await ui.find({ type: 'Button', key: 'noise-open-b1-0' }))?.text).toMatch(/Updated src\/a\.md \+1 -1/)
  expect((await ui.find({ type: 'Button', key: 'noise-open-b1-1' }))?.text).toMatch(/Created n\.json \+2/)

  await ui.press({ key: 'noise-open-b1-1' })
  expect((await ui.find({ type: 'Text', text: 'engine-with-diffs' }))?.text).toBe('engine-with-diffs')
  expect(await ui.find({ type: 'Button', key: 'noise-open-b1-0' })).toBe(undefined)
  expect(await ui.find({ type: 'Button', key: 'noise-fold-b1' })).toBeDefined()

  await ui.press({ key: 'noise-fold-b1' })
  expect((await ui.find({ type: 'Text', text: 'engine-no-diffs' }))?.text).toBe('engine-no-diffs')
  await ui.unmount()
})

test('a Bash result with no file diffs, the full view, a failure and /noise off draw as the engine does', async ($, on) => {
  engineSeeing(on)
  await start($, on)
  await press($, 'bash')
  // No diffs: nothing of the mod's is drawn and the output goes down as it came.
  let ui = await $.ui.mount(result('b2', 'Bash', { stdout: 'x', stderr: '', interrupted: false }))
  expect((await ui.find({ type: 'Text', text: 'engine-no-diffs' }))?.text).toBe('engine-no-diffs')
  expect(await ui.find({ type: 'Button' })).toBe(undefined)
  await ui.unmount()
  for (const extra of [{ isExpanded: true }, { isErrored: true }]) {
    ui = await $.ui.mount(result('b3', 'Bash', BASH_OUT, extra))
    expect((await ui.find({ type: 'Text', text: 'engine-with-diffs' }))?.text).toBe('engine-with-diffs')
    expect(await ui.find({ type: 'Button' })).toBe(undefined)
    await ui.unmount()
  }
  await noise($, 'off')
  ui = await $.ui.mount(result('b4', 'Bash', BASH_OUT))
  expect((await ui.find({ type: 'Text', text: 'engine-with-diffs' }))?.text).toBe('engine-with-diffs')
  expect(await ui.find({ type: 'Button' })).toBe(undefined)
  await ui.unmount()
})

test('a long list of changed files is capped, with the rest counted on one more line', async ($, on) => {
  engineSeeing(on)
  await start($, on)
  await press($, 'bash')
  const files = Array.from({ length: 11 }, (_, i) => ({ filePath: `/repo/f${i}.md`, hunks: [{ oldStart: 1, oldLines: 1, newStart: 1, newLines: 1, lines: ['-a', '+b'] }] }))
  const ui = await $.ui.mount(result('b5', 'Bash', { ...BASH_OUT, bashEditDiff: { files, moreFiles: 4 } }))
  expect(await ui.find({ type: 'Button', key: 'noise-open-b5-7' })).toBeDefined()
  expect(await ui.find({ type: 'Button', key: 'noise-open-b5-8' })).toBe(undefined)
  expect((await ui.find({ type: 'Button', key: 'noise-open-b5-more' }))?.text).toMatch(/7 more files/)
  await ui.unmount()
})

// ---- Runs: edit calls to one file with nothing drawn between them.

const A = '/repo/.planning/BACKLOG.md'
const B = '/repo/src/b.md'
const patch = (plus: number, minus: number) => [{ oldStart: 1, oldLines: minus, newStart: 1, newLines: plus, lines: [...Array(plus).fill('+x'), ...Array(minus).fill('-y')] }]
const out = (path: string, plus: number, minus: number) => ({ ...EDIT_OUT, filePath: path, structuredPatch: patch(plus, minus) })
let row = 0
// The rows a session stores, raised as the engine raises them. Loosely typed: the kit pins the rest.
const append = ($: any, door: string, content: unknown[], extra: Record<string, unknown> = {}) =>
  $.session.append({ message: { type: door === 'tool-result' ? 'user' : 'assistant', role: door === 'tool-result' ? 'user' : 'assistant', content }, door, origin: { kind: 'model', model: 'm' }, uuid: `r${++row}`, ...extra })
const call = ($: any, id: string, path: string, extra: Record<string, unknown> = {}) =>
  append($, 'response', [{ type: 'tool_use', id, name: 'Edit', input: { file_path: path, old_string: 'a', new_string: 'b' } }], extra)
const say = ($: any, text: string) => append($, 'response', [{ type: 'text', text }])
// The call itself, answered beneath the plugin with the result the test names.
const results: Record<string, unknown> = {}
const answer = (on: any) => on('tool.call', (_: any, e: any) => {
  const r = results[e.tool_use_id]
  return r === 'fail' ? { result: 'File has not been read yet.', isError: true } : { result: r }
})
const run = ($: any, id: string, path: string, res: unknown) => {
  results[id] = res
  return $.tool.call({ tool: 'Edit', file_path: path, old_string: 'a', new_string: 'b', replace_all: false, tool_use_id: id })
}
const edit = async ($: any, id: string, path: string, plus = 1, minus = 1) => {
  await call($, id, path)
  await run($, id, path, out(path, plus, minus))
}
const lineOf = async ($: any, id: string, path = A) => {
  const ui = await $.ui.mount(use(id, 'Edit', out(path, 1, 1)))
  const b = await ui.find({ type: 'Button', key: `noise-open-${id}` })
  const hidden = (await ui.find({ type: 'Box' }))?.props.display === 'none'
  await ui.unmount()
  return hidden ? 'hidden' : flat(b?.text)
}

test('pure: which rows end a run, and which do not', () => {
  const resp = (content: unknown[], extra = {}) => stepsOfAppend({ door: 'response', message: { type: 'assistant', content }, ...extra })
  expect(resp([{ type: 'tool_use', id: 'x', name: 'Edit', input: { file_path: A } }])).toEqual([{ kind: 'edit', id: 'x', path: A }])
  expect(resp([{ type: 'tool_use', id: 'x', name: 'NotebookEdit', input: { notebook_path: '/n.ipynb' } }])).toEqual([{ kind: 'edit', id: 'x', path: '/n.ipynb' }])
  expect(resp([{ type: 'tool_use', id: 'x', name: 'Read', input: { file_path: A } }])).toEqual([{ kind: 'break' }])
  expect(resp([{ type: 'text', text: 'Now the next one.' }])).toEqual([{ kind: 'break' }])
  expect(resp([{ type: 'thinking', thinking: 'a summary' }])).toEqual([{ kind: 'break' }])
  // An empty thinking block and blank text draw nothing.
  expect(resp([{ type: 'thinking', thinking: '' }, { type: 'text', text: '  ' }])).toEqual([])
  expect(resp([{ type: 'tool_use', id: 'x', name: 'Edit', input: { file_path: A } }], { agentId: 'a1' })).toEqual([])
  for (const door of ['attachment', 'hook-context', 'queue', 'tool-message']) {
    expect(stepsOfAppend({ door, message: { type: 'attachment', content: [{ type: 'text', text: 'reminder' }] } })).toEqual([])
  }
  for (const door of ['prompt', 'command', 'delivery', 'compaction', 'notice']) {
    expect(stepsOfAppend({ door, message: { type: 'user', content: [] } })).toEqual([{ kind: 'break' }])
  }
  expect(stepsOfAppend({ door: 'note', message: { type: 'system', content: [] } })).toEqual([{ kind: 'break' }])
  expect(stepsOfAppend({ door: 'note', message: { type: 'user', content: [] } })).toEqual([])
  expect(stepsOfAppend({ door: 'tool-result', message: { type: 'user', content: [{ type: 'tool_result', tool_use_id: 'x', is_error: true }] } })).toEqual([{ kind: 'error', id: 'x' }])
  expect(stepsOfAppend({ door: 'tool-result', message: { type: 'user', content: [{ type: 'tool_result', tool_use_id: 'x' }] } })).toEqual([])
})

test('pure: a run splits around a call that must draw alone, and is rebuilt from messages', () => {
  const r = new Runs()
  for (const id of ['a', 'b', 'c', 'd']) r.apply({ kind: 'edit', id, path: A })
  r.record('a', { verb: 'Updated', added: 1, removed: 0 })
  r.record('c', { verb: 'Updated', added: 2, removed: 2 })
  expect(r.view('a')).toEqual({ ids: ['a', 'b', 'c', 'd'], path: A, verb: 'Updated', added: 3, removed: 2, counted: 2 })
  r.record('b', 'alone')
  expect(r.view('a')?.ids).toEqual(['a'])
  expect(r.head('b')).toBe(undefined)
  expect(r.view('c')?.ids).toEqual(['c', 'd'])
  // The open run is the one after the split: a next edit of the file joins it.
  r.apply({ kind: 'edit', id: 'e', path: A })
  expect(r.head('e')).toBe('c')

  const rebuilt = Runs.fromMessages([
    { role: 'assistant', text: 'Two edits.', toolUses: [
      { tool_use_id: 'm1', tool: 'Edit', input: { file_path: A }, result: out(A, 1, 1) },
      { tool_use_id: 'm2', tool: 'Edit', input: { file_path: A }, result: out(A, 2, 0) },
    ] },
    { role: 'user', toolResults: [{ tool_use_id: 'm1' }, { tool_use_id: 'm2' }] },
    { role: 'assistant', toolUses: [{ tool_use_id: 'm3', tool: 'Edit', input: { file_path: A }, result: out(A, 1, 0) }] },
    { role: 'user', text: 'a prompt' },
    { role: 'assistant', toolUses: [{ tool_use_id: 'm4', tool: 'Edit', input: { file_path: A }, result: out(A, 1, 0) }] },
  ], statOf)
  expect(rebuilt.view('m1')).toEqual({ ids: ['m1', 'm2', 'm3'], path: A, verb: 'Updated', added: 4, removed: 1, counted: 3 })
  expect(rebuilt.head('m4')).toBe('m4')
  expect(rebuilt.heads()).toEqual(['m1'])
})

test('edits to one file with nothing drawn between them draw one line for the run, the counts summed', async ($, on) => {
  engine(on)
  answer(on)
  await start($, on)
  await edit($, 'r1', A, 5, 1)
  // A reminder and hook context between the calls are not drawn: the run goes on.
  await append($, 'attachment', [{ type: 'text', text: 'reminder' }])
  await append($, 'hook-context', [{ type: 'text', text: 'context' }])
  await edit($, 'r2', A, 3, 1)
  await edit($, 'r3', A, 1, 0)
  expect(await lineOf($, 'r1')).toBe('● Edit .planning/BACKLOG.md · 3 edits +9 -2')
  expect(await lineOf($, 'r2')).toBe('hidden')
  expect(await lineOf($, 'r3')).toBe('hidden')
})

test('text, another tool call or another file ends a run', async ($, on) => {
  engine(on)
  answer(on)
  await start($, on)
  await edit($, 's1', A)
  await say($, 'F5 next.')
  await edit($, 's2', A)
  await edit($, 's3', B)
  await append($, 'response', [{ type: 'tool_use', id: 'read1', name: 'Read', input: { file_path: B } }])
  await edit($, 's4', B)
  await edit($, 's5', B)
  expect(await lineOf($, 's1')).toBe('● Edit .planning/BACKLOG.md +1 -1')
  expect(await lineOf($, 's2')).toBe('● Edit .planning/BACKLOG.md +1 -1')
  expect(await lineOf($, 's3', B)).toBe('› src/b.md +1 -1')
  expect(await lineOf($, 's4', B)).toBe('› src/b.md · 2 edits +2 -2')
  expect(await lineOf($, 's5', B)).toBe('hidden')
})

test('a failed or held edit leaves its run and draws as the engine does; the calls after it start another', async ($, on) => {
  engine(on)
  answer(on)
  await start($, on)
  await edit($, 'f1', A)
  await edit($, 'f2', A)
  await call($, 'f3', A)
  await run($, 'f3', A, { ...out(A, 1, 1), userModified: true })
  await edit($, 'f4', A)
  await edit($, 'f5', A)
  await call($, 'f6', A)
  await run($, 'f6', A, 'fail')
  await append($, 'tool-result', [{ type: 'tool_result', tool_use_id: 'f6', is_error: true, content: 'File has not been read yet.' }])
  await edit($, 'f7', A)
  expect(await lineOf($, 'f1')).toMatch(/· 2 edits \+2 -2/)
  expect(await lineOf($, 'f2')).toBe('hidden')
  expect(await lineOf($, 'f4')).toMatch(/· 2 edits \+2 -2/)
  expect(await lineOf($, 'f5')).toBe('hidden')
  expect(await lineOf($, 'f7')).toBe('● Edit .planning/BACKLOG.md +1 -1')
  // The held edit's own row is the engine's.
  const ui = await $.ui.mount(use('f3', 'Edit', { ...out(A, 1, 1), userModified: true }))
  expect((await ui.find({ type: 'Text', text: 'engine' }))?.text).toBe('engine')
  await ui.unmount()
})

test('a run opens whole: every call draws as the engine does, and ▴ fold follows the last result', async ($, on) => {
  engine(on)
  answer(on)
  await start($, on)
  await edit($, 'o1', A)
  await edit($, 'o2', A)
  const head = await $.ui.mount(use('o1', 'Edit', out(A, 1, 1)))
  const second = await $.ui.mount(use('o2', 'Edit', out(A, 1, 1)))
  const firstRes = await $.ui.mount(result('o1', 'Edit', out(A, 1, 1)))
  const lastRes = await $.ui.mount(result('o2', 'Edit', out(A, 1, 1)))
  expect((await second.find({ type: 'Box' }))?.props.display).toBe('none')
  expect((await lastRes.find({ type: 'Box' }))?.props.display).toBe('none')

  await head.press({ key: 'noise-open-o1' })
  for (const ui of [head, second, firstRes, lastRes]) expect((await ui.find({ type: 'Text', text: 'engine' }))?.text).toBe('engine')
  expect(await firstRes.find({ type: 'Button', key: 'noise-fold-o1' })).toBe(undefined)
  expect(await lastRes.find({ type: 'Button', key: 'noise-fold-o2' })).toBeDefined()

  await lastRes.press({ key: 'noise-fold-o2' })
  expect(await head.find({ type: 'Button', key: 'noise-open-o1' })).toBeDefined()
  expect((await second.find({ type: 'Box' }))?.props.display).toBe('none')
  for (const ui of [head, second, firstRes, lastRes]) await ui.unmount()
})

test("a subagent's edits make no run: each draws its own line", async ($, on) => {
  engine(on)
  answer(on)
  await start($, on)
  await call($, 'g1', A, { agentId: 'a1' })
  await call($, 'g2', A, { agentId: 'a1' })
  expect(await lineOf($, 'g1')).toBe('● Edit .planning/BACKLOG.md +1 -1')
  expect(await lineOf($, 'g2')).toBe('● Edit .planning/BACKLOG.md +1 -1')
})

test('a reload reads the runs back from the conversation', async ($, on) => {
  engine(on)
  // The conversation as the engine reads it back after a load: rows that come back by a load are
  // never appends, so this is all a reloaded module has.
  let held: unknown[] = []
  on('session.messages', () => ({ value: held as any }))
  await start($, on)
  expect(await lineOf($, 'l1')).toBe('● Edit .planning/BACKLOG.md +1 -1')
  held = [
    { role: 'assistant', text: '', toolUses: [
      { tool_use_id: 'l1', tool: 'Edit', input: { file_path: A }, result: out(A, 2, 0), text: 'ok' },
      { tool_use_id: 'l2', tool: 'Edit', input: { file_path: A }, result: out(A, 1, 1), text: 'ok' },
    ] },
    { role: 'user', text: '', toolResults: [{ tool_use_id: 'l1', text: 'ok' }, { tool_use_id: 'l2', text: 'ok' }] },
  ]
  // A reload runs session.start again with the module's own memory gone.
  await $.session.start({ cwd: '/repo', surface: 'terminal', isInteractive: true })
  expect(await lineOf($, 'l1')).toMatch(/· 2 edits \+3 -1/)
  expect(await lineOf($, 'l2')).toBe('hidden')
})

// ---- Bash calls, progress notes, answered questions, and the panel that switches each.

const bash = (id: string, extra: Record<string, unknown> = {}) => use(id, 'Bash', BASH_OUT, { input: { command: 'sed -i s/a/b/ a.md\necho done', description: 'Rename a to b' }, ...extra })

test('pure: what a Bash line says', () => {
  expect(bashTitle({ command: 'ls\npwd', description: 'List files' })).toBe('List files')
  expect(bashTitle({ command: 'ls\npwd' })).toBe('ls')
  expect(bashChange(BASH_OUT)).toEqual({ what: '2 files', added: 3, removed: 1 })
  // A file the engine could not diff is named all the same.
  expect(bashChange({ bashEditDiff: { files: [], moreFiles: 1, changedFiles: ['/repo/big.md'] } })).toEqual({ what: 'big.md', added: 0, removed: 0 })
  expect(bashChange({ stdout: 'x' })).toBe(undefined)
  expect(cutTo('abcdef', 6)).toBe('abcdef')
  expect(cutTo('abc def', 5)).toBe('abc…')
})

test('a Bash line and a progress note fit the width of the screen, the counts at its right edge', async ($, on) => {
  engine(on)
  await start($, on)
  const viewport = { columns: 44, rows: 40 }
  let ui = await $.ui.mount({ ...bash('w1', { input: { command: 'x', description: 'A description far too long for this narrow screen' } }), viewport } as any)
  const line = (await ui.find({ type: 'Button', key: 'noise-open-w1' }))?.text ?? ''
  // The files it changed stay on the row: the description gives way, not they.
  expect(line).toBe('● Bash A description… · 2 files     +3   -1')
  expect(line.length <= 43).toBe(true)
  await ui.unmount()
  ui = await $.ui.mount({ ...said('w2', { isSummary: true }), viewport: { columns: 20, rows: 40 } })
  // A note takes a second row, under its own text, before it is cut.
  expect((await ui.find({ type: 'Button', key: 'noise-open-w2' }))?.text).toBe('· Local claims\n  check out, so I…')
  await ui.unmount()
})

test('a finished Bash call draws one line and hides its output; a press opens both, ▴ fold closes them', async ($, on) => {
  engine(on)
  await start($, on)
  const row = await $.ui.mount(bash('c1'))
  const res = await $.ui.mount(result('c1', 'Bash', BASH_OUT))
  expect((await row.find({ type: 'Button', key: 'noise-open-c1' }))?.text).toMatch(/^● Bash Rename a to b · 2 files {30,}\+3   -1$/)
  expect((await res.find({ type: 'Box' }))?.props.display).toBe('none')
  await row.press({ key: 'noise-open-c1' })
  expect((await row.find({ type: 'Text', text: 'engine' }))?.text).toBe('engine')
  expect((await res.find({ type: 'Text', text: 'engine' }))?.text).toBe('engine')
  await res.press({ key: 'noise-fold-c1' })
  expect(await row.find({ type: 'Button', key: 'noise-open-c1' })).toBeDefined()
  await row.unmount()
  await res.unmount()
})

test('a running, failed, interrupted or fully shown Bash call draws as the engine does, row and output', async ($, on) => {
  engine(on)
  await start($, on)
  const cut = { ...BASH_OUT, interrupted: true }
  const rows = [bash('d1', { isRunning: true }), bash('d1', { isErrored: true }), bash('d1', { isInterrupted: true }), bash('d1', { isExpanded: true }), bash('d1', { output: cut }),
    result('d1', 'Bash', BASH_OUT, { isErrored: true }), result('d1', 'Bash', BASH_OUT, { isExpanded: true }), result('d1', 'Bash', cut)]
  for (const r of rows) {
    const ui = await $.ui.mount(r)
    expect((await ui.find({ type: 'Text', text: 'engine' }))?.text).toBe('engine')
    await ui.unmount()
  }
})

const said = (id: string, extra: Record<string, unknown> = {}) => ({
  plugin: 'noise', component: 'AssistantMessage', requestId: id, surface: 'terminal',
  props: { text: 'Local claims check out,\nso I push first.', isFirstOfReply: true, ...extra },
}) as any

test("a progress note draws as one line and opens on a press; the model's own text is never touched", async ($, on) => {
  engine(on)
  await start($, on)
  let ui = await $.ui.mount(said('n1', { isSummary: true }))
  expect((await ui.find({ type: 'Button', key: 'noise-open-n1' }))?.text).toBe('· Local claims check out, so I push first.')
  await ui.press({ key: 'noise-open-n1' })
  expect((await ui.find({ type: 'Text', text: 'engine' }))?.text).toBe('engine')
  await ui.unmount()
  ui = await $.ui.mount(said('n2'))
  expect((await ui.find({ type: 'Text', text: 'engine' }))?.text).toBe('engine')
  await ui.unmount()
})

const ask = (answer: string, extra: Record<string, unknown> = {}, notes?: string) => ({
  questions: [{ question: 'Which one?', header: 'Pick', options: [{ label: 'Red' }, { label: 'Blue, dark' }, { label: 'Blue' }], multiSelect: false, ...extra }],
  answers: { 'Which one?': answer }, ...(notes ? { annotations: { 'Which one?': { notes } } } : {}),
})
const picks = (o: unknown) => answered(o)?.[0]?.options.filter((x) => x.isPicked).map((x) => x.label)

test('pure: which options were picked and what was typed', () => {
  expect(picks(ask('Blue'))).toEqual(['Blue'])
  expect(answered(ask('Blue'))?.[0]?.typed).toBe('')
  expect(picks(ask('Option 1 but faster'))).toEqual([])
  expect(answered(ask('Option 1 but faster'))?.[0]?.typed).toBe('Option 1 but faster')
  // Several picks, one whose label holds the separator, and typed text beside them.
  const many = ask('Red, Blue, dark, and a note', { multiSelect: true })
  expect(picks(many)).toEqual(['Red', 'Blue, dark'])
  expect(answered(many)?.[0]?.typed).toBe('and a note')
  expect(answered(ask('Red, Blue', { multiSelect: true }))?.[0]?.typed).toBe('')
  expect(answered(ask('Red', {}, 'soon'))?.[0]?.note).toBe('soon')
  expect(answered(ask(''))).toBe(undefined)
  expect(answered('The user declined')).toBe(undefined)
  expect(unanswered('User rejected tool use')).toBe('declined')
  expect(unanswered("The user doesn't want to proceed with this tool use. STOP")).toBe('declined')
  expect(unanswered("Error: The user doesn't want to proceed. the user said:\nThe user wants to clarify these questions.")).toBe('to discuss')
  // A guard's refusal is not the person's.
  expect(unanswered('PreToolUse:AskUserQuestion hook error: no')).toBe(undefined)
})

test('an answered question draws its text, numbered options and the answer; the full view and a refusal do not', async ($, on) => {
  engine(on)
  await start($, on)
  let ui = await $.ui.mount(result('q1', 'AskUserQuestion', ask('Red')))
  expect(await ui.find({ type: 'Text', text: '? Pick' })).toBeDefined()
  expect((await ui.find({ type: 'Markdown' }))?.props.text).toBe('Which one?')
  expect(await ui.find({ type: 'Text', text: '✓ 1' })).toBeDefined()
  expect((await ui.find({ type: 'Text', text: 'Red' }))?.props.color).toBe('green')
  await ui.unmount()
  for (const r of [result('q1', 'AskUserQuestion', ask('Blue'), { isExpanded: true }), result('q1', 'AskUserQuestion', ask('Blue'), { isErrored: true }), result('q1', 'AskUserQuestion', ask(''))]) {
    ui = await $.ui.mount(r)
    expect((await ui.find({ type: 'Text', text: 'engine' }))?.text).toBe('engine')
    await ui.unmount()
  }
})

const peer = (id: string, extra: Record<string, unknown> = {}) => ({
  plugin: 'noise', component: 'UserMessage', requestId: id, surface: 'terminal',
  props: { text: 'The suite is yours again.', origin: { kind: 'peer' }, from: { name: 'Sk Execute' }, isExpanded: false, ...extra },
}) as any

test("another session's message draws its sender and its text; a prompt and the full view draw as the engine does", async ($, on) => {
  engine(on)
  await start($, on)
  for (const kind of ['peer', 'peer-send-message']) {
    const ui = await $.ui.mount(peer('p1', { origin: { kind } }))
    expect((await ui.find({ type: 'Text', text: '◆ Sk Execute' }))?.props.color).toBe('magenta')
    expect((await ui.find({ type: 'Markdown' }))?.props.text).toBe('The suite is yours again.')
    await ui.unmount()
  }
  for (const extra of [{ isExpanded: true }, { origin: { kind: 'composer' }, from: undefined }]) {
    const ui = await $.ui.mount(peer('p2', extra))
    expect((await ui.find({ type: 'Text', text: 'engine' }))?.text).toBe('engine')
    await ui.unmount()
  }
})

test('a declined question draws on its call row with nothing marked, its result hidden; a guard refusal draws as the engine does', async ($, on) => {
  engine(on)
  await start($, on)
  const input = { questions: ask('').questions }
  const row = (output: string, extra: Record<string, unknown> = {}) => use('q5', 'AskUserQuestion', output, { input, isErrored: true, ...extra })
  let ui: any = await $.ui.mount(row('User rejected tool use'))
  expect(await ui.find({ type: 'Text', text: '? Pick' })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: ' · declined' })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: '✓ 1' })).toBe(undefined)
  expect((await ui.find({ type: 'Text', text: 'Red' }))?.props.dimColor).toBe(true)
  await ui.unmount()
  ui = await $.ui.mount(result('q5', 'AskUserQuestion', 'User rejected tool use', { isErrored: true }))
  expect((await ui.find({ type: 'Box' }))?.props.display).toBe('none')
  await ui.unmount()
  const denied = 'PreToolUse:AskUserQuestion hook error: no'
  for (const r of [row(denied), row('User rejected tool use', { isExpanded: true }), result('q5', 'AskUserQuestion', denied, { isErrored: true })]) {
    ui = await $.ui.mount(r)
    expect((await ui.find({ type: 'Text', text: 'engine' }))?.text).toBe('engine')
    await ui.unmount()
  }
})

// ---- Where a row sits: the blank line above its block, and an arrow under a call of the same tool.

const bashRun = async ($: any, id: string, output: unknown = BASH_OUT) => {
  await append($, 'response', [{ type: 'tool_use', id, name: 'Bash', input: { command: id } }])
  results[id] = output
  await $.tool.call({ tool: 'Bash', command: id, tool_use_id: id })
}
// A row's lead (`● Bash`, `›`, `·`) and whether a blank line is above it.
const seat = async ($: any, r: any) => {
  const ui = await $.ui.mount(r)
  const box = await ui.find({ type: 'Box' })
  const text = (await ui.find({ type: 'Button' }))?.text ?? ''
  await ui.unmount()
  return `${box?.props.marginTop ? 'gap ' : ''}${text.match(/^(● \w+| +[›·]|·)/)?.[0]}`
}
const note = (id: string, text: string) => said(id, { isSummary: true, text })

test('calls of one tool stack under its name across notes and hidden calls; a reply starts another block', async ($, on) => {
  engine(on)
  answer(on)
  await start($, on)
  await say($, 'Starting.')
  await bashRun($, 'k1')
  await append($, 'response', [{ type: 'thinking', thinking: 'All pass.\n\n' }])
  await bashRun($, 'k2', { stdout: 'changed nothing', stderr: '', interrupted: false })
  await append($, 'response', [{ type: 'tool_use', id: 'kr', name: 'Read', input: { file_path: A } }])
  // A subagent's reply draws in its own view.
  await append($, 'response', [{ type: 'text', text: 'Found it.' }], { agentId: 'a1' })
  await bashRun($, 'k3')
  await edit($, 'k4', A)
  await bashRun($, 'k5')
  await say($, 'Next part.')
  await append($, 'response', [{ type: 'thinking', thinking: 'A new look.' }])
  await bashRun($, 'k6')
  expect(await seat($, bash('k1'))).toBe('gap ● Bash')
  expect(await seat($, note('kn', 'All pass.'))).toBe('     ·')
  expect(await seat($, bash('k3'))).toBe('     ›')
  expect(await seat($, use('k4', 'Edit', out(A, 1, 1)))).toBe('● Edit')
  expect(await seat($, bash('k5'))).toBe('● Bash')
  expect(await seat($, note('kn2', 'A new look.'))).toBe('gap ·')
  expect(await seat($, bash('k6'))).toBe('● Bash')
  // What sits between two calls draws once its switch is off: the second stands on its own.
  await press($, 'notes')
  expect(await seat($, bash('k3'))).toBe('gap ● Bash')
  await press($, 'notes')
  await press($, 'counts')
  expect(await seat($, bash('k3'))).toBe('gap ● Bash')
})

test('a failed call, and a tool the engine draws, end the block', async ($, on) => {
  engine(on)
  answer(on)
  await start($, on)
  await bashRun($, 'x1')
  await bashRun($, 'x2')
  await append($, 'tool-result', [{ type: 'tool_result', tool_use_id: 'x2', is_error: true, content: 'exit 1' }])
  await bashRun($, 'x3')
  await append($, 'response', [{ type: 'tool_use', id: 'xa', name: 'Agent', input: {} }])
  await bashRun($, 'x4')
  // A subagent's calls draw in its own view.
  await append($, 'response', [{ type: 'tool_use', id: 'x5', name: 'Bash', input: {} }], { agentId: 'a1' })
  expect(await seat($, bash('x1'))).toBe('gap ● Bash')
  expect(await seat($, bash('x3'))).toBe('gap ● Bash')
  expect(await seat($, bash('x4'))).toBe('gap ● Bash')
  expect(await seat($, bash('x5'))).toBe('gap ● Bash')
})

test('a conversation read back seats its rows as they were', () => {
  const b = readBack([
    { role: 'user', content: [{ type: 'text', text: 'go' }] },
    { role: 'assistant', content: [{ type: 'thinking', thinking: '' }, { type: 'tool_use', id: 'a', name: 'Bash', input: {} }] },
    { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'a' }, { type: 'text', text: 'reminder' }] },
    { role: 'assistant', content: [{ type: 'thinking', thinking: 'A  look.' }, { type: 'tool_use', id: 'b', name: 'Bash', input: {} }] },
    { role: 'user', content: [{ type: 'text', text: 'more' }] },
    { role: 'assistant', content: [{ type: 'tool_use', id: 'c', name: 'Bash', input: {} }] },
  ], new Map([['a', 'row'], ['b', 'row'], ['c', 'row']] as const))
  expect([...b.places('a', () => false)]).toEqual([
    ['a', { isFirst: true, isNamed: true, needs: [] }],
    [noteId('A look.'), { isFirst: false, isNamed: false, needs: ['bash'] }],
    ['b', { isFirst: false, isNamed: false, needs: ['bash', 'notes'] }],
  ])
  expect(b.places('c', () => false).get('c')).toEqual({ isFirst: true, isNamed: true, needs: [] })
  expect(b.heads()).toEqual(['a', 'c'])
  // A background task's notice, read back, is text in the result it came with; the engine draws it as
  // a row, so the call after it starts a block. A plain reminder in a result is no row.
  const notice = 'fg-done\n<system-reminder>\n[SYSTEM NOTIFICATION - NOT USER INPUT]\nAn automated event.\n\n<task-notification>\n<task-id>b1</task-id>\n</task-notification>\n</system-reminder>'
  const n = readBack([
    { role: 'assistant', content: [{ type: 'tool_use', id: 'a', name: 'Bash', input: {} }] },
    { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'a', content: notice }] },
    { role: 'assistant', content: [{ type: 'tool_use', id: 'b', name: 'Bash', input: {} }] },
    { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'b', content: [{ type: 'text', text: 'out\n<system-reminder>\nA plain reminder.\n</system-reminder>' }] }] },
    { role: 'assistant', content: [{ type: 'tool_use', id: 'c', name: 'Bash', input: {} }] },
  ], new Map([['a', 'row'], ['b', 'row'], ['c', 'row']] as const))
  expect(n.places('b', () => false).get('b')).toEqual({ isFirst: true, isNamed: true, needs: [] })
  expect(n.places('c', () => false).get('c')).toEqual({ isFirst: false, isNamed: false, needs: ['bash'] })
  expect(n.heads()).toEqual(['a', 'b'])
})

test('pure: a tight row keeps its tail, a note takes two rows, a table is told from a rule, a failed call is named', () => {
  const file = { text: ' · 2026-11-12-faab-review-rulings.md', isDim: true }
  expect(fitParts([{ text: 'ls' }, { text: ' · a.md', isDim: true }], 43)).toEqual(['ls', ' · a.md'])
  // 43 cells, both too long: the tail keeps two fifths (17), cut at its start; the description takes the rest.
  expect(fitParts([{ text: 'Rewrite the ruling and commit it' }, file], 43)).toEqual(['Rewrite the ruling and co…', ' · …ew-rulings.md'])
  // A short description leaves the tail more than its share.
  expect(fitParts([{ text: 'Fix' }, file], 30)).toEqual(['Fix', ' · …-faab-review-rulings.md'])
  // A short tail stays whole; a path before it is cut at its start. Under six cells the tail goes, and
  // the description takes the row.
  expect(fitParts([{ text: 'src/deep/down/file.ts', color: 'cyan' }, { text: ' · new file', isDim: true }], 20)).toEqual(['…/file.ts', ' · new file'])
  expect(fitParts([{ text: 'A long description here' }, { text: ' · some-file.md', isDim: true }], 8)).toEqual(['A long…', ''])

  expect(twoRows('· Short.', 20, '  ')).toEqual(['· Short.'])
  expect(twoRows('· The row matches the script exactly, at 1.569, but on the few rival rows it does not hold', 40, '  ')).toEqual(['· The row matches the script exactly, at', '  1.569, but on the few rival rows it d…'])
  expect(twoRows('· ' + 'x'.repeat(50), 20, '  ')).toEqual(['· ' + 'x'.repeat(18), '  ' + 'x'.repeat(17) + '…'])

  expect(hasTable('| a | b |\n|---|---|\n| 1 | 2 |')).toBe(true)
  expect(hasTable('Text.\n\na | b\n--- | :---:\n1 | 2')).toBe(true)
  expect(hasTable('A rule:\n\n---\n\n- an item | with a pipe')).toBe(false)

  const call = (tool: string, input: unknown, extra: Record<string, unknown> = {}) => ({ tool, input, ...extra })
  expect(failedTitle(call('Bash', { command: 'x', description: 'Audit the ledger' }, { output: 'Error: Exit code 2\nboom' }))).toBe('Bash Audit the ledger · exit 2')
  expect(failedTitle(call('Bash', { command: 'make all\nmake test' }, { output: { stderr: 'no', note: 'Exit code 127' } }))).toBe('Bash make all · exit 127')
  expect(failedTitle(call('Read', { file_path: '/repo/src/a.ts' }, { isInterrupted: true }), '/repo')).toBe('Read src/a.ts · interrupted')
  expect(failedTitle(call('Grep', { pattern: 'TODO' }))).toBe('Grep TODO')
  expect(failedTitle(call('Mystery', 7))).toBe('Mystery')
})

test('a count line with a failure keeps the engine\'s line and names the calls that failed, three at most', async ($, on) => {
  engine(on)
  await start($, on)
  const call = (tool: string, input: unknown, extra: Record<string, unknown> = {}) => ({ tool, input, isRunning: false, isErrored: false, isInterrupted: false, ...extra })
  const group = (calls: unknown[], extra: Record<string, unknown> = {}) => ({
    plugin: 'noise', component: 'ToolGroup', requestId: 'gf', surface: 'terminal', viewport: { columns: 60, rows: 40 },
    props: { calls, isActive: false, isExpanded: false, isCallsOnly: false, ...extra },
  }) as any
  // The rows under the engine's line, as drawn.
  const named = async (ui: any) => (await ui.findAll({ type: 'Text', text: '⎿' })).map((x: any) => flat(x.text))
  const bad = (n: number) => call('Bash', { command: 'x', description: `Audit ${n}` }, { isErrored: true, output: `Error: Exit code ${n}` })
  let ui = await $.ui.mount(group([call('Bash', { command: 'ls', description: 'List it' }), bad(2), call('Read', { file_path: '/repo/src/a.ts' }, { isInterrupted: true })]))
  expect((await ui.find({ type: 'Text', text: 'engine' }))?.text).toBe('engine')
  expect(await named(ui)).toEqual(['⎿ ✗ Bash Audit 2 · exit 2', '⎿ ✗ Read src/a.ts · interrupted'])
  await ui.unmount()

  ui = await $.ui.mount(group([bad(1), bad(2), bad(3), bad(4), bad(5)]))
  expect(await named(ui)).toEqual(['⎿ ✗ Bash Audit 1 · exit 1', '⎿ ✗ Bash Audit 2 · exit 2', '⎿ ✗ Bash Audit 3 · exit 3', '⎿ and 2 more'])
  await ui.unmount()

  // A live run, the full view, and a run that holds some other row but no failure, are the engine's alone.
  for (const extra of [{ isActive: true }, { isExpanded: true }]) {
    ui = await $.ui.mount(group([bad(2)], extra))
    expect(await named(ui)).toEqual([])
    await ui.unmount()
  }
  ui = await $.ui.mount(group([call('Bash', { command: 'ls' })]))
  expect((await ui.find({ type: 'Text', text: 'engine' }))?.text).toBe('engine')
  expect(await named(ui)).toEqual([])
  await ui.unmount()
})

test('pure: counts in four cells, and a path cut at its start', () => {
  expect([countCell('+', 5), countCell('-', 999), countCell('+', 1234), countCell('+', 0), countCell('-', undefined)]).toEqual(['  +5', '-999', ' +1k', '    ', '    '])
  expect(cutStart('src/deep/file.ts', 9)).toBe('…/file.ts')
  expect(cutStart('file.ts', 9)).toBe('file.ts')
})

test('the panel steps the text width, which narrows replies and one-line rows on a wider screen, and is kept', async ($, on) => {
  engine(on)
  const store: Record<string, unknown> = {}
  await start($, on, store)
  // The panel as it reads with nothing holding it: the level marked, no line above it.
  const panel = await $.ui.mount(PANEL)
  expect(flat((await panel.find({ type: 'Button', key: 'calm' }))?.text)).toBe('✓ Calm transcript')
  expect(await panel.find({ type: 'Text', text: HELD_PANEL })).toBe(undefined)
  await panel.unmount()
  const wide = { viewport: { columns: 150, rows: 40 } }
  const spare = async (r: any) => {
    const ui = await $.ui.mount(r)
    const box = await ui.find({ type: 'Box' })
    await ui.unmount()
    return box?.props.paddingRight
  }
  expect(await spare({ ...said('v1'), ...wide })).toBe(undefined)
  await press($, 'width')
  await press($, 'width')
  expect(store.width).toBe(100)
  expect(await spare({ ...said('v2'), ...wide })).toBe(50)
  expect(await spare({ ...said('v3'), viewport: { columns: 90, rows: 40 } })).toBe(undefined)
  const ui = await $.ui.mount({ ...bash('v4'), ...wide } as any)
  expect((await ui.find({ type: 'Button' }))?.text.length).toBe(99)
  await ui.unmount()
  // A reply that holds a table is not narrowed: the engine lays the table out for the screen.
  expect(await spare({ ...said('v6', { text: 'Two options.\n\n| Option | Buys |\n| --- | --- |\n| A | time |\n\nPick one.' }), ...wide })).toBe(undefined)
  expect(await spare({ ...said('v7', { text: 'No table here, only a rule:\n\n---\n\nand prose.' }), ...wide })).toBe(50)
  await noise($, 'off')
  expect(await spare({ ...said('v5'), ...wide })).toBe(undefined)
})

test('each switch of the panel turns its own rows off and nothing else, and is kept', { timeoutMs: 30000 }, async ($, on) => {
  engine(on)
  const store: Record<string, unknown> = {}
  await start($, on, store)
  const group = { plugin: 'noise', component: 'ToolGroup', requestId: 'g9', surface: 'terminal', props: { calls: [], isActive: false, isExpanded: false, isCallsOnly: true } } as any
  const rows: Record<string, any> = {
    edits: use('e9', 'Edit', EDIT_OUT), bash: bash('b9'), notes: said('n9', { isSummary: true }), counts: group,
    search: use('s9', 'ToolSearch', {}), tasks: use('t9', 'TaskList', {}), skill: use('k9', 'Skill', {}), answers: result('a9', 'AskUserQuestion', ask('Red')), peers: peer('p9'),
  }
  const asEngine = async () => {
    const seen: string[] = []
    for (const [key, r] of Object.entries(rows)) {
      const ui = await $.ui.mount(r)
      if (await ui.find({ type: 'Text', text: 'engine' })) seen.push(key)
      await ui.unmount()
    }
    return seen
  }
  expect(await asEngine()).toEqual([])
  for (const key of Object.keys(rows)) {
    await press($, key)
    expect(await asEngine()).toEqual([key])
    expect(store.off).toEqual([key])
    await press($, key)
  }
  await press($, 'calm')
  expect((await asEngine()).length).toBe(9)
})

test('a new session starts with the switches as they were left', async ($, on) => {
  engine(on)
  await start($, on, { off: ['notes', 'gone-in-this-version'] })
  const ui = await $.ui.mount(said('n5', { isSummary: true }))
  expect((await ui.find({ type: 'Text', text: 'engine' }))?.text).toBe('engine')
  await ui.unmount()
  expect(readOff(['notes', 'gone-in-this-version'])).toEqual(['notes'])
  expect(readOff('notes')).toBe(undefined)
})

test('bare /noise opens the panel, and says so where no surface shows it', async ($, on) => {
  engine(on)
  let isPlaced = true
  const opened: any[] = []
  on('ui.open', (_: any, e: any) => { opened.push(e); return { value: isPlaced ? { isPlaced } : { isPlaced, reason: 'no room' } } as any })
  await start($, on)
  expect((await noise($)).text).toBe(undefined)
  expect(opened[0]?.id).toBe('noise')
  isPlaced = false
  expect((await noise($)).text).toBe('switches not shown: no room')
})

// Last in the file: the variable is read once a session, at its start.
test('DHX_MODS_OFF=1 draws every row as the engine does over a saved calm level and text width; the panel and /noise say so', { timeoutMs: 30000 }, async ($, on) => {
  engine(on)
  const store: Record<string, unknown> = { mode: 'calm', width: 100 }
  await start($, on, store, { DHX_MODS_OFF: '1' })
  const wide = { viewport: { columns: 150, rows: 40 } }
  const group = { plugin: 'noise', component: 'ToolGroup', requestId: 'g8', surface: 'terminal', props: { calls: [], isActive: false, isExpanded: false, isCallsOnly: true } } as any
  const rows: Record<string, any> = {
    edits: use('e8', 'Edit', EDIT_OUT), bash: bash('b8'), notes: said('n8', { isSummary: true }), counts: group,
    search: use('s8', 'ToolSearch', {}), tasks: use('t8', 'TaskList', {}), skill: use('k8', 'Skill', {}), answers: result('a8', 'AskUserQuestion', ask('Red')), peers: peer('p8'),
  }
  for (const [key, r] of Object.entries(rows)) {
    const ui = await $.ui.mount({ ...r, ...wide })
    expect([key, (await ui.find({ type: 'Text', text: 'engine' }))?.text]).toEqual([key, 'engine'])
    await ui.unmount()
  }
  // The saved width narrows nothing: a reply on a wide screen takes no padding.
  const reply = await $.ui.mount({ ...said('r8'), ...wide })
  expect((await reply.find({ type: 'Text', text: 'engine' }))?.text).toBe('engine')
  expect((await reply.find({ type: 'Box' }))?.props.paddingRight).toBe(undefined)
  await reply.unmount()

  // The panel marks nothing as set and says why; what is saved stays saved.
  const panel = await $.ui.mount(PANEL)
  expect(await panel.find({ type: 'Text', text: HELD_PANEL })).toBeDefined()
  expect(flat((await panel.find({ type: 'Button', key: 'calm' }))?.text)).toBe('· Calm transcript')
  expect(flat((await panel.find({ type: 'Button', key: 'edits' }))?.text)).toBe('· Edits')
  await panel.unmount()
  expect(store.mode).toBe('calm')
  const held = 'calm (DHX_MODS_OFF=1 is set: every row is drawn as the engine draws it)'
  expect((await noise($, 'status')).text).toBe(held)
  expect((await noise($, 'calm')).text).toBe(held)
})
