import { open, readFile, unlink } from 'node:fs/promises'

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

export class DevApi {
  constructor(readonly server: string, private authFile?: string) {}

  async call(path: string, method = 'GET', body?: object, auth = true, upload?: RequestInit) {
    const headers: Record<string, string> = {}
    if (auth) {
      const token = this.authFile ? (await credentials(this.authFile, this.server)).token :
        process.env.LINEWEB_ADMIN_TOKEN || process.env.LINEWEB_TOKEN
      if (!token) throw new CliError('请提供 --auth-file 或设置 LINEWEB_TOKEN', 3)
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
      const detail = typeof data?.error === 'string' ? data.error.slice(0, 200) : '请求失败'
      throw new CliError('HTTP ' + status + ' ' + detail, [401,403].includes(status) ? 3 : 4, status)
    }
    if (!data || typeof data !== 'object') throw new CliError('站点未返回 JSON，请确认目标站点与版本', 4)
    return data
  }
}
