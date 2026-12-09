/**
 * Taking secret values back out of text.
 *
 * `scrub` is for whole strings. `Scrubber` is for a stream: it holds back the
 * end of a chunk only when that end could be the start of a secret value, so a
 * value split across two chunks cannot slip through, and hands it over with the
 * next chunk. Everything else is passed on at once.
 */
type Known = { name: string; value: string }

export function scrub(text: string, known: Known[]): string {
  let out = text
  for (const k of known) out = out.split(k.value).join(`[secret:${k.name}]`)
  return out
}

export class Scrubber {
  private tail = ''
  private readonly hold: number

  constructor(private readonly known: Known[]) {
    this.hold = known.reduce((m, k) => Math.max(m, k.value.length), 0)
  }

  push(chunk: string): string {
    if (!this.known.length) return chunk
    const text = scrub(this.tail + chunk, this.known)
    const keep = this.pending(text)
    this.tail = text.slice(text.length - keep)
    return text.slice(0, text.length - keep)
  }

  /** How many characters at the end of `text` could be the start of a secret value. */
  private pending(text: string): number {
    for (let n = Math.min(text.length, this.hold - 1); n > 0; n--) {
      const end = text.slice(text.length - n)
      if (this.known.some((k) => k.value.length > n && k.value.startsWith(end))) return n
    }
    return 0
  }

  flush(): string {
    const rest = this.tail
    this.tail = ''
    return rest
  }
}
