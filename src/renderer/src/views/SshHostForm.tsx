import { Trash2 } from 'lucide-react'
import { useState } from 'react'
import type { SshHost } from '@shared/types'
import { ipcMessage } from '../format'

/** Adds an SSH host kept in tsheep, or changes one. The name stays once saved: rules and history go by it. */
export function SshHostForm({ host, onDone }: { host?: SshHost; onDone: () => void }) {
  const [form, setForm] = useState({ name: host?.name ?? '', host: host?.host ?? '', user: host?.user ?? '', port: String(host?.port ?? 22), identityFile: host?.identityFile ?? '' })
  const [error, setError] = useState<string | null>(null)
  const set = (patch: Partial<typeof form>) => setForm((f) => ({ ...f, ...patch }))
  const attempt = (work: Promise<void>) => void work.then(onDone).catch((e: Error) => setError(ipcMessage(e)))
  const save = () =>
    attempt(window.tsheep.ssh.save({ name: form.name.trim(), host: form.host.trim(), user: form.user.trim(), port: Number(form.port), identityFile: form.identityFile.trim() || null }, !host))

  return (
    <form
      className="stack"
      onSubmit={(e) => {
        e.preventDefault()
        save()
      }}
    >
      <div className="form-grid">
        <div className="field">
          <label>Name</label>
          <input className="input mono" placeholder="games" value={form.name} onChange={(e) => set({ name: e.target.value })} disabled={Boolean(host)} autoFocus={!host} />
        </div>
        <div className="field">
          <label>Host</label>
          <input className="input mono" placeholder="games.example.com" value={form.host} onChange={(e) => set({ host: e.target.value })} />
        </div>
        <div className="field">
          <label>User</label>
          <input className="input mono" placeholder="ubuntu" value={form.user} onChange={(e) => set({ user: e.target.value })} />
        </div>
        <div className="field">
          <label>Port</label>
          <input className="input mono" value={form.port} onChange={(e) => set({ port: e.target.value })} />
        </div>
        <div className="field full">
          <label>Key file (optional)</label>
          <input className="input mono" placeholder="~/.ssh/id_ed25519" value={form.identityFile} onChange={(e) => set({ identityFile: e.target.value })} />
          <span className="hint">Empty: ssh takes your default keys and the ssh-agent.</span>
        </div>
      </div>
      {error ? <div className="notice red">{error}</div> : null}
      <div className="row">
        <button type="submit" className="btn sm primary" disabled={!form.name.trim() || !form.host.trim() || !form.user.trim()}>
          {host ? 'Save' : 'Add host'}
        </button>
        <button type="button" className="btn sm ghost" onClick={onDone}>
          Cancel
        </button>
        <span className="grow" />
        {host ? (
          <button type="button" className="btn sm ghost danger" onClick={() => attempt(window.tsheep.ssh.remove(host.name))}>
            <Trash2 size={13} /> Remove host
          </button>
        ) : null}
      </div>
    </form>
  )
}
