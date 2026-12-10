/**
 * Asks a node for suggestions: the question from the window becomes one short,
 * read-only command in the session's shell. See shared/suggest.ts for what can
 * be asked.
 */
import { parseAnswer, question, type SuggestAnswer } from '@shared/suggest'
import { log } from './log'
import { scrub } from './scrub'
import { secrets } from './secrets'
import { sessions } from './sessions'

/** A question that takes longer than this is stopped; the window then leaves that question alone for a while. */
const GIVE_UP_MS = 8_000

const q = (s: string) => `'${s.replace(/'/g, `'\\''`)}'`

export async function askNode(sessionId: string, done: string[], cur: string): Promise<SuggestAnswer> {
  const what = question(done, cur)
  const session = sessions.get(sessionId)
  if (!what || !session) return { status: 'failed', ms: 0 }
  let command: string
  if (what.kind === 'programs') {
    // compgen is a bash builtin; a node without bash has no list of its programs.
    if (session.interpreter !== 'bash') return { status: 'failed', ms: 0 }
    command = 'compgen -c | sort -u | head -n 6000'
  } else if (what.kind === 'files') {
    const dir = what.dir.startsWith('~/') ? `"$HOME"/${q(what.dir.slice(2))}` : q(what.dir)
    command = `ls -1Ap -- ${dir} 2>/dev/null | head -n 1000`
  } else command = `${what.tool} __complete ${what.args.map(q).join(' ')} 2>/dev/null`

  const started = Date.now()
  const r = await sessions.probe(sessionId, command, GIVE_UP_MS)
  const ms = Date.now() - started
  const status = !r ? 'busy' : r.timedOut ? 'timeout' : r.stopped ? 'stopped' : 'ok'
  const items = r && status === 'ok' ? parseAnswer(what, r.stdout) : []
  // The key holds the words typed so far: never with a value tsheep knows as a secret.
  log('suggest', 'asked the node', { node: session.node, key: scrub(what.key, secrets.values()), status, ms, items: items.length })
  return status === 'ok' ? { status, items, ms } : { status, ms }
}
