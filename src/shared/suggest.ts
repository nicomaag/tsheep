/**
 * Suggestions for the command a person types into a shell.
 *
 * Two sources. The history of what the person typed before, ranked by how
 * often and how recently a word followed exactly the words before it. And the
 * node itself: the programs it has, the files in a folder, and for tools that
 * can complete themselves (`kubectl __complete …`) whatever they answer, which
 * includes live names such as namespaces and pods.
 *
 * Everything here is pure, so the window and the main process agree on what a
 * line means, and the ranking can be tested without a shell.
 */

/**
 * Tools built on Cobra: `<tool> __complete <words>` prints the candidates for
 * the last word and runs nothing. Only these are ever asked.
 */
export const COMPLETING_TOOLS = ['kubectl', 'helm', 'kubeadm', 'docker', 'flux', 'argocd']

/** A command the person typed before, with how often and when last. */
export type Typed = { line: string; count: number; last: number }
export type SuggestItem = { t: string; d: string }
export type SuggestAnswer = { status: 'ok'; items: SuggestItem[]; ms: number } | { status: 'busy' | 'stopped' | 'timeout' | 'failed'; ms: number }

/** The line split at the cursor: the finished words, the one being typed, and the text before it. */
export type Words = { done: string[]; cur: string; base: string }

export type Question = { key: string; label: string } & ({ kind: 'programs' } | { kind: 'files'; dir: string } | { kind: 'tool'; tool: string; args: string[] })

export type Candidate = {
  t: string
  d: string
  score: number
  /** How often the person typed it at exactly this place. */
  uses: number
  fromHistory: boolean
  fromNode: boolean
  /** Where the typed letters sit in it: 0 is a prefix match. */
  at: number
}

/** A pipe, `&&`, `||` or `;` starts a new command, so the words count from there. */
export function words(value: string): Words {
  const cut = Math.max(0, ...['|', '&&', '||', ';'].map((s) => (value.lastIndexOf(s) === -1 ? 0 : value.lastIndexOf(s) + s.length)))
  const toks = value.slice(cut).trimStart().split(/\s+/)
  const cur = toks.pop() ?? ''
  return { done: toks.filter(Boolean), cur, base: value.slice(0, value.length - cur.length) }
}

/** What the node can be asked for the word under the cursor, or null when nothing. */
export function question(done: string[], cur: string): Question | null {
  // Quotes and expansions mean something to a shell; such a line is not taken apart here.
  if ([...done, cur].some((w) => /['"`$\\(){}<>*?]/.test(w))) return null
  if (/^(~?\/|\.\.?\/)/.test(cur)) {
    const dir = cur.slice(0, cur.lastIndexOf('/') + 1)
    return { kind: 'files', key: `files ${dir}`, label: 'node', dir }
  }
  if (done.length === 0) return { kind: 'programs', key: 'programs', label: 'node' }
  if (!COMPLETING_TOOLS.includes(done[0])) return null
  // The tool is asked for everything at this place, not for the typed letters:
  // one answer then serves every letter typed after it. Flags are their own list.
  const last = cur.startsWith('-') ? '-' : ''
  return { kind: 'tool', key: `${done.join(' ')} ${last}`.trimEnd() + (last ? '' : ' …'), label: done[0], tool: done[0], args: [...done.slice(1), last] }
}

const HALF_LIFE_DAYS = 14
const weight = (h: Typed, now: number) => h.count * 0.5 ** (Math.max(0, now - h.last) / 86_400_000 / HALF_LIFE_DAYS)

/** A name the cluster made up (a pod, a job): once the node no longer lists it, it is gone. */
const generated = (t: string) => t.includes('-') && /\d/.test(t)

/**
 * The candidates for the word being typed, best first. `answer` is what the
 * node said for this place, or null when it was not asked or has not answered.
 */
export function rank(typed: Typed[], w: Words, answer: SuggestItem[] | null, now: number): Candidate[] {
  const map = new Map<string, Candidate & { order: number }>()
  answer?.forEach((it, i) => map.set(it.t, { t: it.t, d: it.d, score: 0, uses: 0, fromHistory: false, fromNode: true, at: 0, order: i }))
  const add = (t: string, score: number, uses: number) => {
    if (answer && !map.has(t) && generated(t)) return
    const c = map.get(t) ?? { t, d: '', score: 0, uses: 0, fromHistory: false, fromNode: false, at: 0, order: 1e9 }
    c.score += score
    c.uses += uses
    c.fromHistory = true
    map.set(t, c)
  }
  const prev = w.done.at(-1)
  for (const h of typed) {
    // Each part of a piped line counts on its own, so `grep` is learned as a first word after `|`.
    for (const part of h.line.split(/\|\||&&|[|;]/)) {
      const toks = part.trim().split(/\s+/).filter(Boolean)
      // Strong: the same words came before it. Weak: it followed the same flag elsewhere in this command.
      if (toks.length > w.done.length && w.done.every((t, i) => toks[i] === t)) add(toks[w.done.length], 3 * weight(h, now), h.count)
      else if (prev?.startsWith('-') && toks[0] === w.done[0]) for (let j = 1; j < toks.length; j++) if (toks[j - 1] === prev) add(toks[j], weight(h, now), 0)
    }
  }
  const low = w.cur.toLowerCase()
  return [...map.values()]
    .map((c) => ({ ...c, at: c.t.toLowerCase().indexOf(low) }))
    .filter((c) => (c.at === 0 || (c.at > 0 && w.cur.length >= 2)) && c.t !== w.cur)
    .sort((a, b) => Math.min(a.at, 1) - Math.min(b.at, 1) || b.score - a.score || a.order - b.order || a.t.localeCompare(b.t))
}

/**
 * The rest of the best earlier line that starts with `text`, pipes and all.
 * Extra spaces in what was typed do not matter. With `wholeWord` the earlier
 * line must go on with a new word, so `text` has to end where a word ends.
 */
export function restOfLine(typed: Typed[], text: string, wholeWord: boolean, now: number): string {
  const start = text.trimStart().replace(/\s+/g, ' ') + (wholeWord ? ' ' : '')
  if (!start.trim()) return ''
  let best: Typed | null = null
  for (const h of typed) if (h.line.length > start.length && h.line.startsWith(start) && (!best || weight(h, now) > weight(best, now))) best = h
  return best ? best.line.slice(start.length - (wholeWord ? 1 : 0)) : ''
}

/** What the node printed for a question, as items. */
export function parseAnswer(q: Question, stdout: string): SuggestItem[] {
  const lines = stdout.split('\n').map((l) => l.replace(/\r$/, ''))
  if (q.kind === 'programs') return [...new Set(lines.filter((l) => /^[\w.+-]+$/.test(l)))].map((t) => ({ t, d: '' }))
  if (q.kind === 'files') return lines.filter(Boolean).map((name) => ({ t: q.dir + name, d: '' }))
  // Cobra: "name<TAB>description" per line, then ":<directive>"; bit 1 of it means the tool failed.
  const end = lines.findIndex((l) => /^:\d+$/.test(l))
  if (end === -1 || Number(lines[end].slice(1)) & 1) return []
  return lines
    .slice(0, end)
    .filter(Boolean)
    .map((l) => {
      const tab = l.indexOf('\t')
      return tab === -1 ? { t: l, d: '' } : { t: l.slice(0, tab), d: l.slice(tab + 1) }
    })
}
