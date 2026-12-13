import type { Register, EngineInterface, RenderInput } from 'claude-code'
import type { NoiseMode, Place, RunView, Switch } from '../types'
import { answered, asked, unanswered } from './answers.ts'
import type { Answered } from './answers.ts'
import { Blocks, feed, noteId, readBack } from './blocks.ts'
import type { Outcome } from './blocks.ts'
import { bashChange, bashEdits, bashTitle, countCell, cutTo, failedTitle, fitParts, hasTable, headerOf, runHeader, statOf, twoRows, withoutBashEdits } from './lines.ts'
import type { Header, Part } from './lines.ts'
import { Runs, stepsOfAppend } from './runs.ts'
import { SWITCHES, flip, readOff } from './switches.ts'

// Levels: `calm` (default) draws a finished Edit/Write/NotebookEdit or Bash call as one line, its result
// hidden: `● Bash <what it did>   +a -d`, and under a call of the same tool an arrow in place of the name
// (blocks.ts). Edits to one file with nothing drawn between them are one line for the run (runs.ts). It
// draws a summary of the model's thinking dim, in two lines at most, a question with its options and
// answer (or that it was declined), and another session's message bright; it hides the bookkeeping tools'
// rows and the count line of a finished, failure-free run of calls, and under one with a failure it names
// the call that failed. Each has a switch in the panel `/noise` opens (switches.ts), as does the width
// text keeps to (a reply that holds a table is left at the screen's: the engine sizes a table to the
// screen); with `Bash calls` off, the file diffs a command made itself fold to one line a file under its
// output. `off` draws as the engine does. Every level passes a
// row the view shows in full (ctrl+o, --verbose: isExpanded) and a failed or interrupted call.
// DHX_MODS_OFF=1 passes everything, over whatever level and switches are saved; the panel and a
// `/noise` answer say so while it is set.
//
// Each `on()` is its own source line: the engine refuses one call site run twice (a loop or a helper).
// A hooked transcript row costs scroll smoothness in fullscreen (anthropics/claude-code#102893) and scroll
// CPU (#104462). Replies are hooked for the width alone: about 13 ms a page scrolled (lab 2.1.333).

const PANE = 'noise'
// What a `/noise` answer and the panel say while the variable holds every level and switch off.
const HELD = 'DHX_MODS_OFF=1 is set: every row is drawn as the engine draws it'
const HELD_PANEL = '⚠ DHX_MODS_OFF=1: none of these apply'
const FIRST: Place = { isFirst: true, isNamed: true, needs: [] }

// Never name a local `h`: JSX compiles against the global `h`.
// Module state, reset by a reload; session.start runs again after one and fills it. Kept here and not in
// $.state: a hooked row is drawn again on every scroll step (anthropics/claude-code#104462), and reading
// $.state there cost an eighth of the scroll's CPU (lab 2.1.333). A change asks for a redraw.
let mode: NoiseMode = 'calm'
let off: readonly Switch[] = []
let width = 0
let cwd: string | undefined
let home: string | undefined
let killed = false
// The rows a click opened; a run of edits by its first call.
const open = new Set<string>()
// The runs of edits and the blocks of rows, rebuilt at session.start and after a load (rows a load
// returns are not appends).
let runs = new Runs()
let blocks = new Blocks()
let places = new Map<string, Place>()
// The rows drawn so far: only a change to one of these asks for a redraw.
const drawn = new Set<string>()

const isMode = (v: unknown): v is NoiseMode => v === 'off' || v === 'calm'
/** Whether the panel's switch is on and the level is calm. */
const isOn = (key: Switch): boolean => !killed && mode === 'calm' && !off.includes(key)
const redraw = ($: EngineInterface): void => $.ui.invalidate('ui.render')

function flipOpen($: EngineInterface, id: string): void {
  if (!open.delete(id)) open.add(id)
  redraw($)
}

async function toggle($: EngineInterface, key: Switch): Promise<void> {
  off = flip(off, key)
  redraw($)
  await $.store.set('off', off)
}

async function nextWidth($: EngineInterface): Promise<void> {
  width = WIDTHS[(WIDTHS.indexOf(width) + 1) % WIDTHS.length]!
  redraw($)
  await $.store.set('width', width)
}

async function setMode($: EngineInterface, next: NoiseMode): Promise<void> {
  mode = next
  redraw($)
  await $.store.set('mode', next)
}

/** Places again the rows of the blocks that hold the ids named, and redraws where one drawn has moved. */
function place($: EngineInterface, ids: Iterable<string>): void {
  let isStale = false
  for (const id of ids) {
    if (drawn.has(id)) isStale = true
    for (const [row, at] of blocks.places(id, (x) => (runs.head(x) ?? x) !== x)) {
      if (drawn.has(row) && JSON.stringify(places.get(row)) !== JSON.stringify(at)) isStale = true
      places.set(row, at)
    }
  }
  if (isStale) redraw($)
}

/** What a finished call's result makes of its row. */
function outcomeOf(tool: string, output: unknown, isError: boolean): Outcome {
  if (tool !== 'Bash') return statOf(tool, output, isError) === 'alone' ? 'alone' : 'row'
  return isError || isCut(output) ? 'alone' : bashChange(output) ? 'row' : 'folded'
}

async function rebuild($: EngineInterface): Promise<void> {
  runs = new Runs()
  blocks = new Blocks()
  places = new Map()
  if (killed) return
  try {
    const messages = await $.session.messages()
    runs = Runs.fromMessages(messages, statOf)
    const outcomes = new Map<string, Outcome>()
    for (const m of messages) for (const u of m.toolUses) if (u.result !== undefined || u.isError) outcomes.set(u.tool_use_id, outcomeOf(u.tool, u.result, u.isError === true))
    blocks = readBack(await $.session.messages({ as: 'api' }), outcomes)
  } catch { /* nothing to read: every call draws alone */ }
  place($, blocks.heads())
  redraw($)
}

export const register: Register = (on) => {
  on('session.start', async ($, e, next) => {
    cwd = e.cwd
    home = (await $.env.get('HOME')) ?? undefined
    killed = (await $.env.get('DHX_MODS_OFF')) === '1'
    try {
      await $.command.register({ name: 'noise', description: 'Calm transcript: opens its switches; /noise calm | off sets all at once', argumentHint: 'calm|off' })
    } catch { /* registered already, as after a reload */ }
    const saved = await $.store.get('mode')
    if (isMode(saved)) mode = saved
    off = readOff(await $.store.get('off')) ?? off
    const wide = await $.store.get('width')
    if (typeof wide === 'number' && WIDTHS.includes(wide)) width = wide
    await rebuild($)
    return next(e)
  })

  // A resume, clear, branch or rewind swaps the conversation: its rows come back by a load, never by
  // session.append, so the runs are read again from the new conversation.
  on('session.load', async ($, e, next) => {
    const r = await next(e)
    if (r.id !== undefined) {
      try { cwd = await $.session.cwd() } catch { /* keep the last one */ }
      await rebuild($).catch(() => undefined)
    }
    return r
  })

  // Every row the main conversation keeps, in order: which edit calls sit together. Observe only: the
  // row goes on unchanged, and a failure here never holds it.
  on('session.append', async ($, e, next) => {
    if (!killed && e.agentId === undefined) {
      try {
        const touched = new Set(feed(blocks, e))
        for (const step of stepsOfAppend(e)) for (const id of runs.apply(step)) touched.add(id)
        // A result row may follow a move into a worktree: paths are drawn from where the session is now.
        if (e.door === 'tool-result') cwd = await $.session.cwd()
        place($, touched)
      } catch { /* the row draws alone */ }
    }
    return next(e)
  })

  // ---- An edit's result: what it adds to its run's counts, or that it draws alone. Observe only.
  on('tool.call', { tool: 'Edit' }, async ($, e, next) => recorded($, e, await next(e)))
  on('tool.call', { tool: 'Write' }, async ($, e, next) => recorded($, e, await next(e)))
  on('tool.call', { tool: 'NotebookEdit' }, async ($, e, next) => recorded($, e, await next(e)))
  on('tool.call', { tool: 'Bash' }, async ($, e, next) => recorded($, e, await next(e)))

  // The engine prints a command's answer as `noise: <text>`, so the text carries no prefix of its own.
  on('command.run', { command: 'noise' }, async ($, e) => {
    const arg = (e.args ?? '').trim().toLowerCase()
    const held = killed ? ` (${HELD})` : ''
    if (arg === 'status') return { text: `${mode}${held}`, isTextDisplayOnly: true as const }
    if (arg !== '' && !isMode(arg)) return { text: `unknown level "${arg}" — use /noise calm, /noise off, or bare /noise for the switches`, isTextDisplayOnly: true as const }
    if (arg === '') {
      const r = await $.ui.open({ id: PANE, title: 'noise', focus: true, closeOnEscape: true })
      return r.isPlaced ? {} : { text: `switches not shown: ${r.reason}`, isTextDisplayOnly: true as const }
    }
    await setMode($, arg)
    return { text: `${arg}${held}`, isTextDisplayOnly: true as const }
  })

  // ---- The panel of switches.
  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const { Box, Text, Button } = $.ui.resolve(e)
    // Above the prompt (a narrow screen) the panel gets few rows: one a switch.
    const isInline = e.props.placement === 'inline'
    const isCalm = mode === 'calm'
    // Under the variable nothing saved here is in force: no mark reads as set, and the first row says why.
    // A press is still kept, for when it is unset.
    const isLive = isCalm && !killed
    const mark = (isSet: boolean) => <Text color={isSet ? 'green' : undefined} dimColor={!isSet}>{isSet ? '✓ ' : '· '}</Text>
    return (
      <Box flexDirection="column">
        {killed ? <Text color="warning">{HELD_PANEL}</Text> : null}
        <Button key="calm" hotkey="1" plain onPress={() => setMode($, isCalm ? 'off' : 'calm')}>
          {mark(isLive)}<Text bold>Calm transcript</Text>
        </Button>
        {SWITCHES.map((s, i) => (
          <Box key={`row-${s.key}`} flexDirection="column">
            {!isInline && SWITCHES[i - 1]?.group !== s.group ? <Box marginTop={1}><Text dimColor>{s.group}</Text></Box> : null}
            <Button key={s.key} hotkey={i < 8 ? String(i + 2) : 'p'} plain onPress={() => toggle($, s.key)}>
              {mark(isLive && !off.includes(s.key))}<Text dimColor={!isLive}>{s.label}</Text>{isInline ? <Text dimColor>{` · ${s.does}`}</Text> : null}
            </Button>
          </Box>
        ))}
        <Box marginTop={isInline ? 0 : 1}>
          <Button key="width" hotkey="w" plain onPress={() => nextWidth($)}>
            <Text>{`  Text width: ${width || 'full screen'}`}</Text>
          </Button>
        </Box>
      </Box>
    )
  })

  // ---- A summary of the model's thinking between two calls: one dim line, a click opens it. A reply's
  // text keeps to the width set.
  on('ui.render', { component: 'AssistantMessage' }, async ($, e, next) => {
    if (e.props.isSummary !== true) return narrowed($, e, await next(e), e.props.text)
    if (!isOn('notes') || open.has(e.requestId)) return next(e)
    const { Box, Text, Button } = $.ui.resolve(e)
    const at = placed(noteId(e.props.text))
    const lead = at.isNamed ? '· ' : '     · '
    const rows = twoRows(`${lead}${e.props.text.replace(/\s+/g, ' ').trim()}`, roomOf(e), ' '.repeat(lead.length))
    return (
      <Box marginTop={at.isFirst ? 1 : 0}>
        <Button key={`noise-open-${e.requestId}`} plain onPress={() => flipOpen($, e.requestId)}>
          <Text dimColor>{rows.join('\n')}</Text>
        </Button>
      </Box>
    )
  })

  // ---- An answered question: the question as written, its options numbered, the answer marked. One
  // declined draws the same with none marked, on its call's row: its result holds no questions.
  on('ui.render', { component: 'ToolResult', props: { tool: 'AskUserQuestion' } }, async ($, e, next) => {
    if (e.props.isExpanded || !isOn('answers')) return next(e)
    if (e.props.isErrored) {
      const { Box } = $.ui.resolve(e)
      return unanswered(e.props.output) ? <Box display="none" /> : next(e)
    }
    const all = answered(e.props.output)
    return all ? narrowed($, e, questions($, e, all), all.map((q) => q.question).join('\n')) : next(e)
  })
  on('ui.render', { component: 'ToolUse', props: { tool: 'AskUserQuestion' } }, async ($, e, next) => {
    const how = e.props.isErrored ? unanswered(e.props.output) : undefined
    const all = how ? asked(e.props.input) : undefined
    if (!all || e.props.isExpanded || !isOn('answers')) return next(e)
    return narrowed($, e, questions($, e, all, how), all.map((q) => q.question).join('\n'))
  })

  // ---- A message another session or agent sent: its sender's name and its text, bright.
  on('ui.render', { component: 'UserMessage', props: { origin: { kind: 'peer' } } }, async ($, e, next) => peerRow($, e, next))
  on('ui.render', { component: 'UserMessage', props: { origin: { kind: 'peer-send-message' } } }, async ($, e, next) => peerRow($, e, next))

  // ---- Edit / Write / NotebookEdit: the call row draws one line for its run, a click opens the
  // engine's rows of every call in it; the results stay hidden until then.
  on('ui.render', { component: 'ToolUse', props: { tool: 'Edit' } }, async ($, e, next) => editLine($, e, next))
  on('ui.render', { component: 'ToolUse', props: { tool: 'Write' } }, async ($, e, next) => editLine($, e, next))
  on('ui.render', { component: 'ToolUse', props: { tool: 'NotebookEdit' } }, async ($, e, next) => editLine($, e, next))
  on('ui.render', { component: 'ToolResult', props: { tool: 'Edit' } }, async ($, e, next) => editResult($, e, next))
  on('ui.render', { component: 'ToolResult', props: { tool: 'Write' } }, async ($, e, next) => editResult($, e, next))
  on('ui.render', { component: 'ToolResult', props: { tool: 'NotebookEdit' } }, async ($, e, next) => editResult($, e, next))

  // ---- Bash: a finished call draws one line and its output hides until a click. With that switched
  // off, the file diffs the command made itself (the result's bashEditDiff) fold to one line a
  // file under the command's own output.
  on('ui.render', { component: 'ToolUse', props: { tool: 'Bash' } }, async ($, e, next) => bashLine($, e, next))
  on('ui.render', { component: 'ToolResult', props: { tool: 'Bash' } }, async ($, e, next) => bashResult($, e, next))

  // ---- Bookkeeping tools: the row and its result hide; a failure or interruption still draws.
  on('ui.render', { component: 'ToolUse', props: { tool: 'ToolSearch' } }, async ($, e, next) => hiddenUse($, e, next, 'search'))
  on('ui.render', { component: 'ToolUse', props: { tool: 'TaskCreate' } }, async ($, e, next) => hiddenUse($, e, next, 'tasks'))
  on('ui.render', { component: 'ToolUse', props: { tool: 'TaskUpdate' } }, async ($, e, next) => hiddenUse($, e, next, 'tasks'))
  on('ui.render', { component: 'ToolUse', props: { tool: 'TaskList' } }, async ($, e, next) => hiddenUse($, e, next, 'tasks'))
  on('ui.render', { component: 'ToolUse', props: { tool: 'TaskGet' } }, async ($, e, next) => hiddenUse($, e, next, 'tasks'))
  on('ui.render', { component: 'ToolUse', props: { tool: 'Skill' } }, async ($, e, next) => hiddenUse($, e, next, 'skill'))
  on('ui.render', { component: 'ToolResult', props: { tool: 'ToolSearch' } }, async ($, e, next) => hiddenResult($, e, next, 'search'))
  on('ui.render', { component: 'ToolResult', props: { tool: 'TaskCreate' } }, async ($, e, next) => hiddenResult($, e, next, 'tasks'))
  on('ui.render', { component: 'ToolResult', props: { tool: 'TaskUpdate' } }, async ($, e, next) => hiddenResult($, e, next, 'tasks'))
  on('ui.render', { component: 'ToolResult', props: { tool: 'TaskList' } }, async ($, e, next) => hiddenResult($, e, next, 'tasks'))
  on('ui.render', { component: 'ToolResult', props: { tool: 'TaskGet' } }, async ($, e, next) => hiddenResult($, e, next, 'tasks'))
  on('ui.render', { component: 'ToolResult', props: { tool: 'Skill' } }, async ($, e, next) => hiddenResult($, e, next, 'skill'))

  // ---- Count lines (`Ran 2 shell commands`): hidden once the run is over and nothing in it failed.
  // One with a failure in it stays the engine's, and says under it which call failed: the engine's
  // line counts the failures and names none.
  on('ui.render', { component: 'ToolGroup' }, async ($, e, next) => {
    const p = e.props
    if (p.isExpanded || p.isActive || !isOn('counts')) return next(e)
    const { Box, Text } = $.ui.resolve(e)
    if (p.isCallsOnly === true) return <Box display="none" />
    const failed = p.calls.filter((c) => c.isErrored || c.isInterrupted)
    if (failed.length === 0) return next(e)
    const room = roomOf(e) - FAILED_LEAD.length - 2
    return (
      <Box flexDirection="column">
        {await next(e)}
        {failed.slice(0, FAILED_SHOWN).map((c, i) => (
          <Text key={`failed-${i}`} dimColor>{FAILED_LEAD}<Text color="red">{'✗ '}</Text>{cutTo(failedTitle(c, cwd, home), room)}</Text>
        ))}
        {failed.length > FAILED_SHOWN ? <Text dimColor>{`${FAILED_LEAD}and ${failed.length - FAILED_SHOWN} more`}</Text> : null}
      </Box>
    )
  })
}

// Under a count line with failures: the lead of each named call, and how many are named.
const FAILED_LEAD = '  ⎿  '
const FAILED_SHOWN = 3

// The widths the panel steps through; 0 is the screen's.
const WIDTHS = [0, 120, 100, 80]

type Sized = { viewport?: { columns: number }; surface: any }
const columnsOf = (e: Sized): number => e.viewport?.columns ?? 1000

// A Button's text wraps whatever its Text's `wrap` says (lab, 2.1.333), so a one-line row is cut here.
const roomOf = (e: Sized): number => Math.min(columnsOf(e), width || 1000) - 1

/**
 * A drawing kept to the width set. Padding, not a width: the engine's own drawing takes no sized Box.
 * `text` is the markdown drawn: where it holds a table the drawing is left at the screen's width, since
 * the engine lays a table out for the screen and the padding would break every row of it.
 */
function narrowed($: EngineInterface, e: any, tree: any, text?: string) {
  if (text !== undefined && hasTable(text)) return tree
  const spare = width === 0 || killed || mode === 'off' ? 0 : columnsOf(e) - width
  if (spare <= 0) return tree
  const { Box } = $.ui.resolve(e as RenderInput<'ToolUse'>)
  return <Box flexDirection="column" paddingRight={spare}>{tree}</Box>
}

/** Where a row sits: as tracked, or on its own where a switch its neighbours need is off. */
function placed(id: string): Place {
  drawn.add(id)
  const at = places.get(id) ?? FIRST
  return at.needs.some((k) => off.includes(k)) ? FIRST : at
}

function questions($: EngineInterface, e: any, all: Answered[], how?: string) {
  const { Box, Text, Markdown } = $.ui.resolve(e as RenderInput<'ToolUse'>)
  const line = (key: string, lead: string, text: string, isMine: boolean) => (
    <Box key={key} flexDirection="row">
      <Box width={4} flexShrink={0}><Text color={isMine ? 'green' : undefined} dimColor={!isMine}>{lead}</Text></Box>
      <Text color={isMine ? 'green' : undefined} bold={isMine} dimColor={!isMine}>{text}</Text>
    </Box>
  )
  return (
    <Box flexDirection="column">
      {all.map((q, i) => (
        <Box key={`q${i}`} flexDirection="column" marginTop={1}>
          <Text><Text color="cyan" bold>{`? ${q.header}`}</Text>{how ? <Text color="yellow">{` · ${how}`}</Text> : null}</Text>
          <Box flexDirection="column" paddingLeft={2}>
            <Markdown text={q.question} />
            <Box flexDirection="column" marginTop={1}>
              {q.options.map((o, j) => line(`o${j}`, `${o.isPicked ? '✓' : ' '} ${j + 1}`, o.label, o.isPicked))}
              {q.typed ? line('typed', '❯', q.typed, true) : null}
              {q.note ? line('note', '❯', q.note, true) : null}
            </Box>
          </Box>
        </Box>
      ))}
    </Box>
  )
}

async function peerRow($: EngineInterface, e: RenderInput<'UserMessage'>, next: (e: any) => Promise<any>) {
  if (e.props.isExpanded || !e.props.from || !isOn('peers')) return next(e)
  const { Box, Text, Markdown } = $.ui.resolve(e)
  return narrowed($, e, (
    <Box flexDirection="column" marginTop={1}>
      <Text color="magenta" bold>{`◆ ${e.props.from.name}`}</Text>
      <Box paddingLeft={2} flexDirection="column"><Markdown text={e.props.text} /></Box>
    </Box>
  ), e.props.text)
}

// Right of a call's text: its added and removed lines, five cells each, and no further out than this.
const COUNTS = 10
const FURTHEST = 120

/** One line for a call: its tool's name, or an arrow under the call above; what it did; the lines it changed. */
function callLine($: EngineInterface, e: UseRow, name: string, c: { added?: number; removed?: number }, parts: Part[], onPress: () => void) {
  const { Box, Text, Button } = $.ui.resolve(e)
  const at = placed(e.requestId)
  const room = Math.max(8, Math.min(roomOf(e), FURTHEST) - '● Bash '.length - COUNTS - 1)
  const texts = fitParts(parts, room)
  const spare = room - texts.reduce((n, t) => n + [...t].length, 0)
  return (
    <Box marginTop={at.isFirst ? 1 : 0}>
      <Button key={`noise-open-${e.requestId}`} plain onPress={onPress}>
        {at.isNamed ? <Text color="green">{'● '}</Text> : null}
        <Text color="blue">{at.isNamed ? `${name} ` : '     › '}</Text>
        {parts.map((p, i) => (texts[i] === '' ? null : <Text key={`p${i}`} color={p.color} dimColor={p.isDim === true}>{texts[i]}</Text>))}
        <Text>{' '.repeat(Math.max(0, spare) + 1)}</Text>
        <Text color="green">{` ${countCell('+', c.added)}`}</Text>
        <Text color="red">{` ${countCell('-', c.removed)}`}</Text>
      </Button>
    </Box>
  )
}

type ResultRow = RenderInput<'ToolResult'>
type UseRow = RenderInput<'ToolUse'>

async function recorded($: EngineInterface, e: { tool: string; tool_use_id?: string; agentId?: string }, r: any) {
  if (killed || e.agentId !== undefined || typeof e.tool_use_id !== 'string') return r
  try {
    const isError = r?.isError === true || typeof r?.deny === 'string'
    const touched = e.tool === 'Bash' ? new Set<string>() : runs.record(e.tool_use_id, isError ? 'alone' : statOf(e.tool, r?.result, false))
    blocks.record(e.tool_use_id, outcomeOf(e.tool, r?.result, isError))
    place($, touched.add(e.tool_use_id))
  } catch { /* the call draws alone */ }
  return r
}

/** The run a call belongs to: its first call's id (the call's own where it is in none) and its calls. */
function runFor(id: string): { head: string; view: RunView | undefined } {
  const head = runs.head(id) ?? id
  return { head, view: runs.view(head) }
}

async function editLine($: EngineInterface, e: UseRow, next: (e: UseRow) => Promise<any>) {
  const p = e.props
  if (p.isExpanded || p.isRunning || p.isErrored || p.isInterrupted || !isOn('edits')) return next(e)
  const own: Header | undefined = headerOf(p.tool, p.output, cwd, home)
  if (!own) return next(e)
  const id = p.tool_use_id
  const { head, view } = runFor(id)
  if (open.has(head)) return next(e)
  const { Box } = $.ui.resolve(e)
  // A later call of a run: its first call's line stands for it.
  if (head !== id) return <Box display="none" />
  const many = view !== undefined && view.ids.length > 1
  const hdr = many ? runHeader(view, cwd, home) : own
  const wrote = hdr.verb === 'Wrote' ? Number(hdr.tail?.split(' ')[0]) : undefined
  const said = many ? hdr.tail : hdr.verb === 'Updated' ? '' : hdr.verb === 'Wrote' ? 'new file' : `${hdr.verb.toLowerCase()} ${hdr.tail ?? ''}`.trim()
  return callLine($, e, 'Edit', { added: wrote ?? hdr.added, removed: hdr.removed }, [
    { text: hdr.path, color: 'cyan' }, { text: said ? ` · ${said}` : '', isDim: true },
  ], () => flipOpen($, head))
}

async function editResult($: EngineInterface, e: ResultRow, next: (e: ResultRow) => Promise<any>) {
  const p = e.props
  if (p.isExpanded || p.isErrored || !isOn('edits')) return next(e)
  if (!headerOf(p.tool, p.output, cwd, home)) return next(e)
  const id = p.tool_use_id
  const { head, view } = runFor(id)
  const { Box, Text, Button } = $.ui.resolve(e)
  // Folded, the call row's line says it all.
  if (!open.has(head)) return <Box display="none" />
  const last = view && view.ids.length > 1 ? view.ids[view.ids.length - 1] : id
  if (id !== last) return next(e)
  return (
    <Box flexDirection="column">
      {await next(e)}
      <Button key={`noise-fold-${id}`} plain onPress={() => flipOpen($, head)}>
        <Text dimColor>{'  ⎿  ▴ fold'}</Text>
      </Button>
    </Box>
  )
}

async function bashLine($: EngineInterface, e: UseRow, next: (e: UseRow) => Promise<any>) {
  const p = e.props
  if (p.isExpanded || p.isRunning || p.isErrored || p.isInterrupted || isCut(p.output)) return next(e)
  if (!isOn('bash') || open.has(e.requestId)) return next(e)
  const change = bashChange(p.output)
  return callLine($, e, 'Bash', change ?? {}, [
    { text: bashTitle(p.input) }, { text: change ? ` · ${change.what}` : '', isDim: true },
  ], () => flipOpen($, e.requestId))
}

/** A command stopped part way: its row and output draw in full. */
const isCut = (output: unknown): boolean => typeof output === 'object' && output !== null && (output as { interrupted?: unknown }).interrupted === true

async function bashResult($: EngineInterface, e: ResultRow, next: (e: ResultRow) => Promise<any>) {
  const p = e.props
  if (p.isExpanded || p.isErrored || isCut(p.output)) return next(e)
  if (!isOn('bash')) return bashFolded($, e, next)
  const { Box, Text, Button } = $.ui.resolve(e)
  if (!open.has(e.requestId)) return <Box display="none" />
  return (
    <Box flexDirection="column">
      {await next(e)}
      <Button key={`noise-fold-${e.requestId}`} plain onPress={() => flipOpen($, e.requestId)}>
        <Text dimColor>{'  ⎿  ▴ fold'}</Text>
      </Button>
    </Box>
  )
}

// Lines drawn for one Bash result before the rest are counted on a last line.
const BASH_FILES_SHOWN = 8

async function bashFolded($: EngineInterface, e: ResultRow, next: (e: ResultRow) => Promise<any>) {
  const p = e.props
  const edits = bashEdits(p.output, cwd, home)
  if (!edits || !isOn('edits')) return next(e)
  const { Box, Text, Button } = $.ui.resolve(e)
  const toggle = () => flipOpen($, e.requestId)
  if (open.has(e.requestId)) {
    return (
      <Box flexDirection="column">
        {await next(e)}
        <Button key={`noise-fold-${e.requestId}`} plain onPress={toggle}>
          <Text dimColor>{'  ⎿  ▴ fold'}</Text>
        </Button>
      </Box>
    )
  }
  const shown = edits.files.slice(0, BASH_FILES_SHOWN)
  const rest = edits.files.length - shown.length + edits.more
  // The engine draws the command's own output from a copy without the diffs; every other prop
  // (onScreen among them) goes down as received.
  return (
    <Box flexDirection="column">
      {await next({ ...e, props: { ...p, output: withoutBashEdits(p.output) } })}
      {shown.map((f, i) => (
        <Button key={`noise-open-${e.requestId}-${i}`} plain onPress={toggle}>
          <Text dimColor>{'  ⎿  '}</Text>
          <Text>{`${f.verb} `}</Text>
          <Text color="cyan">{f.path}</Text>
          {f.added ? <Text color="green">{` +${f.added}`}</Text> : null}
          {f.removed ? <Text color="red">{` -${f.removed}`}</Text> : null}
          <Text dimColor>{' ▸'}</Text>
        </Button>
      ))}
      {rest > 0 ? (
        <Button key={`noise-open-${e.requestId}-more`} plain onPress={toggle}>
          <Text dimColor>{`  ⎿  … ${rest} more file${rest === 1 ? '' : 's'} ▸`}</Text>
        </Button>
      ) : null}
    </Box>
  )
}

async function hiddenUse($: EngineInterface, e: UseRow, next: (e: UseRow) => Promise<any>, key: Switch) {
  const p = e.props
  if (p.isExpanded || p.isErrored || p.isInterrupted || !isOn(key)) return next(e)
  const { Box } = $.ui.resolve(e)
  return <Box display="none" />
}

async function hiddenResult($: EngineInterface, e: ResultRow, next: (e: ResultRow) => Promise<any>, key: Switch) {
  const p = e.props
  if (p.isExpanded || p.isErrored || !isOn(key)) return next(e)
  const { Box } = $.ui.resolve(e)
  return <Box display="none" />
}

