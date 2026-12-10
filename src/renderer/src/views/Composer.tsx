import { Loader2, Play } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { question, rank, restOfLine, words, type Question, type SuggestItem, type Typed } from '@shared/suggest'
import { useStore } from '../store'

const SHOWN = 8
/** The node is asked once typing rests this long, never on every key. */
const PAUSE_MS = 150
/** A question the node could not answer in time is left alone this long. */
const SKIP_MS = 300_000

type Cached = { items: SuggestItem[]; at: number; ms: number }
/** What nodes answered, per session and question, while the window lives. */
const answers = new Map<string, Cached>()
const skipped = new Map<string, number>()
/** What the person typed before, read once and then kept up to date here. */
let typedBefore: Typed[] | null = null

/** Programs and lists with descriptions (subcommands, flags) stay; names are asked again, slow ones less often. */
function fresh(q: Question, c: Cached): boolean {
  if (q.kind === 'programs' || c.items.some((i) => i.d)) return true
  return Date.now() - c.at < Math.max(q.kind === 'files' ? 10_000 : 30_000, c.ms * 30)
}

function count(lines: { line: string; at: number }[]): Typed[] {
  const map = new Map<string, Typed>()
  for (const { line, at } of lines) {
    const t = map.get(line) ?? { line, count: 0, last: 0 }
    t.count++
    t.last = Math.max(t.last, at)
    map.set(line, t)
  }
  return [...map.values()]
}

/**
 * A command of the person's own, typed into this shell. It runs like any
 * other (in its own child shell, with the node's settings) but needs no
 * approval: the person approving would be the person typing.
 *
 * While typing, the next word is suggested: from what was typed before, at
 * once, and from the node, asked in the background when the shell is free.
 * Tab takes the word, → the whole earlier line, ↓ goes into the list.
 */
export function Composer({ sessionId, disabled }: { sessionId: string; disabled: boolean }) {
  const ready = useStore((s) => s.sessions[sessionId]?.state === 'ready')
  const logging = useStore((s) => s.settings.diagnosticLog)
  const [command, setCommand] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [typed, setTyped] = useState<Typed[]>(typedBefore ?? [])
  const [open, setOpen] = useState(false)
  const [sel, setSel] = useState(0)
  const [back, setBack] = useState(-1)
  const [atEnd, setAtEnd] = useState(true)
  const [asking, setAsking] = useState<{ key: string; since: number } | null>(null)
  const latest = useRef('')
  const askingKey = useRef<string | null>(null)
  const readyNow = useRef(ready)
  readyNow.current = ready
  const pause = useRef<ReturnType<typeof setTimeout> | null>(null)
  /** For the log: how much of a line was typed and how much was taken from suggestions. */
  const effort = useRef({ keys: 0, taken: 0 })

  useEffect(() => {
    if (typedBefore) return
    void window.tsheep.suggest.typed().then((lines) => {
      typedBefore = count(lines)
      setTyped(typedBefore)
    })
  }, [])

  const note = (message: string, data: Record<string, unknown>) => {
    if (logging) void window.tsheep.suggest.log(message, data)
  }

  const w = useMemo(() => words(command), [command])
  const q = useMemo(() => question(w.done, w.cur), [w])
  const hit = q ? answers.get(`${sessionId}|${q.key}`) : undefined
  // `asking` is a dependency so the list is ranked again when an answer came in.
  const all = useMemo(() => (command ? rank(typed, w, hit?.items ?? null, Date.now()) : []), [command, typed, w, hit, asking])
  const shown = all.slice(0, SHOWN)
  const at = Math.min(sel, shown.length - 1)
  const pick = shown[at]
  const now = Date.now()
  const ghostWord = atEnd && pick?.at === 0 ? pick.t.slice(w.cur.length) : ''
  const ghostLine = !atEnd || !command ? '' : pick?.at === 0 ? restOfLine(typed, w.base + pick.t, true, now) : shown.length === 0 ? restOfLine(typed, command, false, now) : ''
  const askingHere = Boolean(asking && q && asking.key === q.key)

  const ask = (value: string) => {
    const vw = words(value)
    const vq = question(vw.done, vw.cur)
    if (!value || !vq || !readyNow.current) return
    const key = `${sessionId}|${vq.key}`
    if (askingKey.current === key || (skipped.get(key) ?? 0) > Date.now()) return
    const had = answers.get(key)
    if (had && fresh(vq, had)) return
    if (askingKey.current) {
      // Another question is still on the node: end it. Its end asks again for the line as it is then.
      void window.tsheep.suggest.stop(sessionId)
      return
    }
    askingKey.current = key
    setAsking({ key: vq.key, since: Date.now() })
    const over = () => {
      askingKey.current = null
      setAsking(null)
      if (latest.current !== value) ask(latest.current)
    }
    window.tsheep.suggest.ask(sessionId, vw.done, vw.cur).then((a) => {
      if (a.status === 'ok') answers.set(key, { items: a.items, at: Date.now(), ms: a.ms })
      else if (a.status === 'timeout') skipped.set(key, Date.now() + SKIP_MS)
      // Nothing to ask here, e.g. the program list on a node without bash.
      else if (a.status === 'failed') skipped.set(key, Infinity)
      over()
    }, over)
  }

  const change = (value: string, caretAtEnd = true) => {
    setCommand(value)
    latest.current = value
    setOpen(true)
    setSel(0)
    setBack(-1)
    setAtEnd(caretAtEnd)
    if (pause.current) clearTimeout(pause.current)
    pause.current = setTimeout(() => ask(latest.current), PAUSE_MS)
  }

  /** Takes the chosen word, or with `line` everything the grey text shows. */
  const accept = (how: 'tab' | 'right' | 'click', index = at): boolean => {
    const c = shown[index]
    const line = how === 'right' && index === at ? ghostLine : ''
    let next: string
    if (c) next = w.base + c.t + (line || (c.t.endsWith('/') ? '' : ' '))
    else if (ghostLine) next = command + (how === 'right' ? ghostLine : (ghostLine.match(/^\s*\S+\s?/)?.[0] ?? ghostLine))
    else return false
    note('took a suggestion', { how, typed: command, now: next, rank: c ? index : null, of: all.length, history: c?.fromHistory ?? true, node: c?.fromNode ?? false })
    effort.current.taken += next.length - command.length
    change(next)
    return true
  }

  const send = () => {
    const raw = command.trim()
    // Earlier lines are kept with single spaces, so the same command counts as one.
    const c = raw.replace(/\s+/g, ' ')
    if (!raw) return
    setError(null)
    note('ran', { line: c, keys: effort.current.keys, taken: effort.current.taken })
    effort.current = { keys: 0, taken: 0 }
    window.tsheep.sessions.run(sessionId, raw).then(
      () => {
        const rest = (typedBefore ?? typed).filter((t) => t.line !== c)
        const old = (typedBefore ?? typed).find((t) => t.line === c)
        typedBefore = [{ line: c, count: (old?.count ?? 0) + 1, last: Date.now() }, ...rest]
        setTyped(typedBefore)
        if (latest.current.trim().replace(/\s+/g, ' ') === c) {
          setCommand('')
          latest.current = ''
        }
        setBack(-1)
        setOpen(false)
      },
      (e: Error) => setError(e.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '')),
    )
  }

  /** ↑ and ↓ outside the list walk through earlier lines, newest first. */
  const recall = (step: number) => {
    const past = [...typed].sort((a, b) => b.last - a.last).slice(0, 50)
    if (!past.length) return
    const next = Math.max(-1, Math.min(past.length - 1, back + step))
    const line = next === -1 ? '' : past[next].line
    setBack(next)
    setCommand(line)
    latest.current = line
    setAtEnd(true)
    setOpen(false)
  }

  const listOpen = open && Boolean(command) && (shown.length > 0 || askingHere)
  const foot: string[] = []
  if (q && askingHere) foot.push(`${q.label}: asking, ${((Date.now() - asking!.since) / 1000).toFixed(1)} s${hit ? ' (showing the last answer)' : ''}`)
  else if (q && hit) foot.push(`${q.label}: ${hit.items.length} from the node in ${hit.ms} ms`)
  else if (q && !ready) foot.push('shell in use: history only')
  else if (q && Number.isFinite(skipped.get(`${sessionId}|${q.key}`)) && skipped.get(`${sessionId}|${q.key}`)! > Date.now()) foot.push(`${q.label} did not answer in time, not asked again for a while`)
  else if (!q && w.done.length) foot.push(`${w.done[0]} cannot be asked: history only`)
  if (all.length > shown.length) foot.push(`${all.length - shown.length} more, keep typing`)

  return (
    <div className="composer-wrap">
      <div className="composer">
        <span className="prompt">$</span>
        <div className="composer-field">
          <div className="composer-ghost" aria-hidden="true">
            <span className="typed">{command}</span>
            <span className="word">{ghostWord}</span>
            <span className="line">{ghostLine}</span>
          </div>
          <input
            className="input mono"
            placeholder="Run a command yourself. Enter runs it, Tab takes a suggestion, ↑ brings back the last ones"
            value={command}
            disabled={disabled}
            spellCheck={false}
            autoComplete="off"
            onChange={(e) => {
              const v = e.target.value
              // A word finished by hand: where it stood in the list, had it been taken from there.
              if (logging && v === command + ' ' && w.cur) {
                const list = rank(typed, { ...w, cur: '' }, hit?.items ?? null, Date.now())
                const place = list.findIndex((c) => c.t === w.cur)
                note('typed a word', { before: w.done.join(' '), word: w.cur, rank: place, top: list.slice(0, 3).map((c) => c.t), node: Boolean(hit) })
              }
              change(v, e.target.selectionStart === v.length)
            }}
            onSelect={(e) => setAtEnd(e.currentTarget.selectionStart === e.currentTarget.value.length)}
            onBlur={() => setOpen(false)}
            onKeyDown={(e) => {
              if (e.key.length === 1 || e.key === 'Backspace') effort.current.keys++
              if (e.key === 'Enter') {
                e.preventDefault()
                send()
              } else if (e.key === 'Tab' && command && !e.shiftKey) {
                e.preventDefault()
                if (!accept('tab')) {
                  setOpen(true)
                  ask(command)
                }
              } else if (e.key === 'ArrowRight' && atEnd && (ghostWord || ghostLine)) {
                e.preventDefault()
                accept('right')
              } else if (e.key === 'ArrowDown' && listOpen && back === -1) {
                e.preventDefault()
                setSel(Math.min(at + 1, shown.length - 1))
              } else if (e.key === 'ArrowUp' && listOpen && at > 0) {
                e.preventDefault()
                setSel(at - 1)
              } else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
                e.preventDefault()
                recall(e.key === 'ArrowUp' ? 1 : -1)
              } else if (e.key === 'Escape' && listOpen) {
                e.preventDefault()
                setOpen(false)
              }
            }}
          />
        </div>
        <button type="button" className="btn sm" onClick={send} disabled={disabled || !command.trim()}>
          <Play size={12} /> Run
        </button>
        {error ? <div className="composer-error">{error}</div> : null}
      </div>
      {listOpen ? (
        <div className="suggest">
          {shown.map((c, i) => (
            <div
              key={c.t}
              className={`suggest-item${i === at ? ' sel' : ''}`}
              onMouseDown={(e) => {
                // Not a click: the field keeps the focus.
                e.preventDefault()
                accept('click', i)
              }}
            >
              <span className="suggest-text">
                {c.t.slice(0, c.at)}
                <b>{c.t.slice(c.at, c.at + w.cur.length)}</b>
                {c.t.slice(c.at + w.cur.length)}
              </span>
              <span className="suggest-desc">{c.d}</span>
              {c.fromHistory ? <span className="badge purple">history{c.uses ? ` ×${c.uses}` : ''}</span> : null}
              {c.fromNode && q ? <span className="badge green">{q.label}</span> : null}
            </div>
          ))}
          <div className="suggest-foot">
            {askingHere ? <Loader2 size={11} className="spin" /> : null}
            {foot.map((f) => (
              <span key={f}>{f}</span>
            ))}
            <span className="grow" />
            <span>Tab word · → line · ↓ list</span>
          </div>
        </div>
      ) : null}
    </div>
  )
}
