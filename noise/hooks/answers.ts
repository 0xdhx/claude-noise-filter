// Pure helper: what an answered AskUserQuestion result says, question by question.

export type Answered = {
  header: string
  question: string
  options: { label: string; isPicked: boolean }[]
  /** What the person typed, where it is no option's label ('' where they only picked). */
  typed: string
  note: string
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)
const str = (v: unknown): string => (typeof v === 'string' ? v : '')

/**
 * Each question with its options, which were picked, and what was typed. Undefined where the engine's
 * own drawing must stand: no readable questions, or none answered.
 */
export function answered(output: unknown): Answered[] | undefined {
  if (!isRecord(output) || !Array.isArray(output.questions) || !isRecord(output.answers)) return undefined
  const all: Answered[] = []
  for (const q of output.questions) {
    if (!isRecord(q) || typeof q.question !== 'string') return undefined
    const labels = (Array.isArray(q.options) ? q.options : []).map((o) => (isRecord(o) ? str(o.label) : '')).filter(Boolean)
    const answer = str(output.answers[q.question])
    const picked = new Set<string>()
    let typed = answer
    if (q.multiSelect === true) {
      // Picks are joined by `, `, and a label may hold one itself: the longest label is taken out first.
      let rest = `, ${answer}, `
      for (const l of [...labels].sort((a, b) => b.length - a.length)) {
        if (!rest.includes(`, ${l}, `)) continue
        picked.add(l)
        rest = rest.replace(`, ${l}, `, () => ', ')
      }
      typed = rest.replace(/^(, )+|(, )+$/g, '').replace(/^,\s*$/, '')
    } else if (labels.includes(answer)) {
      picked.add(answer)
      typed = ''
    }
    const extra = isRecord(output.annotations) ? output.annotations[q.question] : undefined
    all.push({
      header: str(q.header) || 'Question', question: q.question, typed,
      options: labels.map((label) => ({ label, isPicked: picked.has(label) })),
      note: isRecord(extra) ? str(extra.notes) : '',
    })
  }
  return all.some((a) => a.typed !== '' || a.options.some((o) => o.isPicked)) ? all : undefined
}

/** How a question went unanswered, from the text its call ended in: undefined where it did not end so. */
export function unanswered(output: unknown): 'declined' | 'to discuss' | undefined {
  const text = str(output)
  if (text.includes('The user wants to clarify these questions')) return 'to discuss'
  return /^(Error: )?(User rejected tool use|The user doesn't want to proceed)/.test(text) ? 'declined' : undefined
}

/** The questions a call asked, none answered; undefined where its input cannot be read. */
export function asked(input: unknown): Answered[] | undefined {
  if (!isRecord(input) || !Array.isArray(input.questions) || input.questions.length === 0) return undefined
  const all: Answered[] = []
  for (const q of input.questions) {
    if (!isRecord(q) || typeof q.question !== 'string') return undefined
    const labels = (Array.isArray(q.options) ? q.options : []).map((o) => (isRecord(o) ? str(o.label) : '')).filter(Boolean)
    all.push({ header: str(q.header) || 'Question', question: q.question, typed: '', note: '', options: labels.map((label) => ({ label, isPicked: false })) })
  }
  return all
}
