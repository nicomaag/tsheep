/**
 * SSH hosts, shown next to the tsh installations: the aliases of
 * ~/.ssh/config and the hosts kept in tsheep's own settings.
 *
 * The file is only ever read, and only for the alias names; what an alias
 * means (user, host, keys, jump hosts) is left to ssh, asked with `ssh -G`.
 */
import { execFile } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { SSH_ID, type Installation, type InstallationStatus, type NodeRule, type SshHost, type TshNode } from '@shared/types'
import { config } from './config'
import { bus } from './events'

const configPath = join(homedir(), '.ssh', 'config')

/** Windows' own ssh, the one that knows the Windows ssh-agent; Git brings another. */
const windowsSsh = join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'OpenSSH', 'ssh.exe')
const sshBin = process.platform === 'win32' && existsSync(windowsSsh) ? windowsSsh : 'ssh'

/** The built-in "ssh" entry, always there and never stored. */
export function sshInstallation(): Installation {
  return { id: SSH_ID, name: 'ssh', tshPath: sshBin, teleportHome: null, proxy: null, cluster: null, mfaMode: null, auth: null, source: 'discovered' }
}

/** Keys take the place of a login, so there is nothing to expire. */
export function sshStatus(): InstallationStatus {
  return { installationId: SSH_ID, version: null, loggedIn: true, user: null, validUntil: null, logins: [], error: null, checkedAt: Date.now() }
}

const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase()

function managedHost(name: string): SshHost | undefined {
  return config.settings().sshHosts.find((h) => same(h.name, name))
}

/**
 * Adds a host or replaces the one with that name. `approve` also locks it to
 * approve mode: used when a Claude session saves it, because a new name (or a
 * known name with a new address) would otherwise get around the person's rules.
 */
export function saveSshHost(host: SshHost, opts: { isNew?: boolean; approve?: boolean } = {}): void {
  // None of these may start with "-": ssh would read it as an option.
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(host.name)) throw new Error('The name takes letters, digits, ".", "_" and "-".')
  if (!/^[A-Za-z0-9][A-Za-z0-9.:_-]*$/.test(host.host)) throw new Error(`"${host.host}" is not a host name or address.`)
  if (!/^[A-Za-z0-9_][A-Za-z0-9._-]*$/.test(host.user)) throw new Error(`"${host.user}" is not a user name.`)
  if (!Number.isInteger(host.port) || host.port < 1 || host.port > 65535) throw new Error('The port is a number from 1 to 65535.')
  // Even looking at a network path would send the Windows login to that server.
  if (host.identityFile && /^[\\/]{2}/.test(host.identityFile)) throw new Error('The key file has to be on this machine, not on a network path.')
  if (host.identityFile && !existsSync(expandHome(host.identityFile))) throw new Error(`There is no key file ${host.identityFile}.`)
  if (fileAliases().some((n) => same(n, host.name))) throw new Error(`"${host.name}" is in ~/.ssh/config already. Change it there, or take another name.`)
  if (opts.isNew && managedHost(host.name)) throw new Error(`There is a host "${host.name}" already.`)
  const { sshHosts, nodeRules } = config.settings()
  const lock: NodeRule[] = opts.approve ? [{ pattern: host.name, mode: 'approve' }, ...nodeRules.filter((r) => !same(r.pattern.trim(), host.name))] : nodeRules
  const settings = config.setSettings({ sshHosts: [...sshHosts.filter((h) => !same(h.name, host.name)), host], nodeRules: lock })
  bus.publish({ type: 'settings', settings })
}

export function removeSshHost(name: string): void {
  if (!managedHost(name)) throw new Error(`"${name}" is not a host kept in tsheep. Hosts from ~/.ssh/config are removed there.`)
  const settings = config.setSettings({ sshHosts: config.settings().sshHosts.filter((h) => !same(h.name, name)) })
  bus.publish({ type: 'settings', settings })
}

function expandHome(path: string): string {
  return path.replace(/^~(?=[\\/])/, homedir())
}

function fileAliases(): string[] {
  if (!existsSync(configPath)) return []
  const names = new Set<string>()
  for (const [, list] of readFileSync(configPath, 'utf8').matchAll(/^[ \t]*Host[ \t=]+(.+)$/gim)) {
    for (const name of list.trim().split(/\s+/)) if (!/[*?!"#]/.test(name)) names.add(name)
  }
  return [...names]
}

export async function sshNodes(): Promise<TshNode[]> {
  const kept = config.settings().sshHosts.map((h) => ({ name: h.name, hostname: h.host, addr: `${h.host}:${h.port}`, labels: {}, user: h.user }))
  // A name added to the file later: the one kept in tsheep stays in charge.
  const fromFile = await Promise.all(fileAliases().filter((n) => !managedHost(n)).map(resolveAlias))
  return [...kept, ...fromFile.filter((n) => n !== null)].sort((a, b) => a.name.localeCompare(b.name))
}

/**
 * Null for aliases that are no shell of their own: git hosts, and Teleport
 * nodes reached through a tsh ProxyCommand. Those are in their tsh
 * installation already, and a second name would get around their node rules.
 */
async function resolveAlias(name: string): Promise<TshNode | null> {
  const out = await new Promise<string>((resolve, reject) => {
    execFile(sshBin, ['-G', name], { timeout: 10_000, windowsHide: true }, (error, stdout, stderr) => (error ? reject(new Error(stderr.trim() || error.message)) : resolve(stdout)))
  })
  const get = (key: string) => out.match(new RegExp(`^${key} (.+)$`, 'm'))?.[1].trim() ?? ''
  if (get('user') === 'git' || /\btsh/i.test(get('proxycommand'))) return null
  return { name, hostname: get('hostname'), addr: `${get('hostname')}:${get('port')}`, labels: {}, user: get('user') }
}

/**
 * The argv for one shell. BatchMode: nobody could answer a password or host
 * key question here, so ssh fails with a message instead of waiting.
 */
export function sshShellArgs(name: string): string[] {
  return ['-T', '-o', 'BatchMode=yes', '-o', 'ConnectTimeout=20', '-o', 'ServerAliveInterval=30', ...sshTarget(name), '/bin/sh', '-s']
}

function sshTarget(name: string): string[] {
  const h = managedHost(name)
  if (!h) return [name]
  return ['-p', String(h.port), ...(h.identityFile ? ['-i', expandHome(h.identityFile)] : []), `${h.user}@${h.host}`]
}

/** The command with which the person accepts a new host key by hand. No key file: not needed for that. */
export function sshByHand(name: string): string {
  const h = managedHost(name)
  return h ? `ssh -p ${h.port} ${h.user}@${h.host}` : `ssh ${name}`
}
