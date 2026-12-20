import { randomUUID } from 'node:crypto'
import { mkdir, open, readFile, rename, unlink } from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'

/** 默认站点：LineWeb 生产入口 */
export const DEFAULT_SERVER = 'https://120.24.223.65'

/** `login` 持久化凭据的默认位置（%USERPROFILE%\.lineweb\auth.json） */
export const defaultAuthFile = () => join(homedir(), '.lineweb', 'auth.json')

export class CliError extends Error {
  constructor(message: string, readonly exitCode = 2, readonly status?: number) {
    super(message)
  }
}

export function origin(raw: string) {
  const url = URL.canParse(raw) ? new URL(raw) : null
  if (!url || url.username || url.password || url.pathname !== '/' || url.search || url.hash ||
    (url.protocol !== 'https:' && !(url.protocol === 'http:' && ['127.0.0.1','localhost','[::1]'].includes(url.hostname))))
    throw new CliError('请指定 HTTPS 站点根地址，只有本机允许 HTTP')
  return url.origin
}

export async function credentials(path: string, server: string) {
  const data = JSON.parse(await readFile(path, 'utf8'))
  if (data.server !== server) throw new CliError('凭据文件与目标站点不匹配')
  return data
}

export async function saveNew<T extends object>(path: string, action: () => Promise<T>) {
  if (!path) throw new CliError('请用 --output 指定新的凭据文件，密钥不会打印到终端')
  const file = await open(path, 'wx', 0o600)
  let received = false
  try {
    const result = await action()
    received = true
    await file.writeFile(JSON.stringify(result, null, 2) + '\n')
    await file.sync()
    return result
  } catch (e) {
    if (received) throw new CliError('远端已成功，但凭据保存失败，请检查文件，必要时重置密钥', 1)
    throw e
  } finally {
    await file.close()
    if (!received) await unlink(path)
  }
}

/** 写入凭据并原子替换已有文件（login 重复登录用）；失败时不改动原文件 */
export async function saveCredential<T extends object>(path: string, action: () => Promise<T>) {
  await mkdir(dirname(path), { recursive: true, mode: 0o700 })
  const temp = path + '.' + randomUUID() + '.tmp'
  const file = await open(temp, 'wx', 0o600)
  let received = false
  try {
    const result = await action()
    received = true
    await file.writeFile(JSON.stringify(result, null, 2) + '\n')
    await file.sync()
    await file.close()
    await rename(temp, path)
    return result
  } catch (e) {
    await file.close().catch(() => {})
    await unlink(temp).catch(() => {})
    if (received) throw new CliError('登录已成功，但凭据保存失败，请重新运行 login', 1)
    throw e
  }
}

/** 删除持久化凭据；文件不存在时返回 false */
export async function removeCredential(path: string) {
  try {
    await unlink(path)
    return true
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return false
    throw e
  }
}

/** login 持久化的账号令牌；没有文件时返回空串 */
async function savedToken(server: string) {
  let raw: string
  try {
    raw = await readFile(defaultAuthFile(), 'utf8')
  } catch {
    return ''
  }
  const data = JSON.parse(raw) as { server?: string; token?: string }
  if (data.server !== server)
    throw new CliError('已保存的登录凭据属于其他站点，请重新运行 login 或使用 --auth-file', 3)
  return data.token ?? ''
}

export class DevApi {
  constructor(readonly server: string, private authFile?: string) {}

  async call(path: string, method = 'GET', body?: object, auth = true, upload?: RequestInit) {
    const headers: Record<string, string> = {}
    let saved = false
    if (auth) {
      const env = process.env.LINEWEB_ADMIN_TOKEN || process.env.LINEWEB_TOKEN
      const token = this.authFile ? (await credentials(this.authFile, this.server)).token :
        env || (saved = true, await savedToken(this.server))
      if (!token) throw new CliError('请先运行 login，或提供 --auth-file / LINEWEB_TOKEN', 3)
      headers.Authorization = 'Bearer ' + token
    }
    if (body) headers['Content-Type'] = 'application/json'
    const response = await fetch(this.server + path, {
      method, headers, body: body ? JSON.stringify(body) : undefined, ...upload,
      redirect: 'error', signal: AbortSignal.timeout(upload ? 1800000 : 30000),
    })
    const data = await response.json().catch(() => null) as Record<string, any> | null
    if (!response.ok) {
      const status = response.status
      let detail = typeof data?.error === 'string' ? data.error.slice(0, 200) : '请求失败'
      if (status === 401 && saved) detail += '（登录凭据已失效，请重新运行 login）'
      throw new CliError('HTTP ' + status + ' ' + detail, [401,403].includes(status) ? 3 : 4, status)
    }
    if (!data || typeof data !== 'object') throw new CliError('站点未返回 JSON，请确认目标站点与版本', 4)
    return data
  }
}
