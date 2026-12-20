import { CliError, DevApi, credentials, defaultAuthFile, removeCredential, saveCredential, saveNew } from './devApi'
import { scopes, fields, modes, type Parsed } from './commandsDev'
import { ask, askHidden } from './prompt'
import { uploadOptions } from './release'

async function readPassword() {
  let password = ''
  process.stdin.setEncoding('utf8')
  for await (const chunk of process.stdin) {
    password += chunk
    if (password.length > 1024) throw new CliError('密码输入过长')
  }
  return password.replace(/\r?\n$/, '')
}

/** login / logout：把账号令牌持久化到本机默认文件，后续命令自动使用 */
async function session(api: DevApi, { group, values: v }: Parsed) {
  if (v['auth-file']) throw new CliError('请改用 --output 指定凭据文件')
  const path = v.output || defaultAuthFile()
  if (group === 'logout') return { authFile: path, removed: await removeCredential(path) }
  if (v['password-stdin'] ? process.stdin.isTTY : !process.stdin.isTTY)
    throw new CliError(v['password-stdin'] ? '请通过管道输入密码' : '非交互环境请用 --password-stdin 从管道输入密码')
  const username = v.username?.trim() || await ask('用户名：')
  const password = v['password-stdin'] ? await readPassword() : await askHidden('密码：')
  if (!username || !password) throw new CliError('用户名和密码不能为空')
  const data = await saveCredential(path, async () => {
    const res = await api.call('/api/auth/login', 'POST', { identifier: username, password }, false)
    if (!res.token || !res.user?.username) throw new CliError('登录响应无效', 4)
    return { server: api.server, username: res.user.username, token: res.token }
  })
  const result: Record<string, unknown> = { server: api.server, username: data.username, authFile: path }
  if (process.env.LINEWEB_ADMIN_TOKEN || process.env.LINEWEB_TOKEN)
    result.note = '已设置 LINEWEB_TOKEN，命令仍优先使用环境变量'
  return result
}

async function account(api: DevApi, { action, values: v }: Parsed) {
  if (action === 'whoami') {
    const { id, username, role, capabilities } = await api.call('/api/auth/me')
    return { id, username, role, capabilities }
  }
  if (!v.username || !v['password-stdin'] || process.stdin.isTTY || !v.output)
    throw new CliError('使用 --username 用户名 --password-stdin --output 文件，从管道输入密码')
  const password = await readPassword()
  if (!password) throw new CliError('密码不能为空')
  const { username } = await saveNew(v.output, async () => {
    const data = await api.call('/api/auth/login', 'POST', { identifier: v.username, password }, false)
    if (!data.token || !data.user?.username) throw new CliError('登录响应无效', 4)
    return { server: api.server, username: data.user.username, token: data.token }
  })
  return { username, output: v.output }
}

function settings({ group, action, values: v }: Parsed) {
  const create = action === 'register'
  const name = v.name?.trim()
  const redirectUris = v['redirect-uri'] && [...new Set(v['redirect-uri'])]
  if ((create && (!name || !redirectUris?.length)) || (v.name !== undefined && !name))
    throw new CliError('注册需要 --name 和 --redirect-uri，名称不能为空')
  if (v['client-type'] !== undefined && !['public','confidential'].includes(v['client-type']))
    throw new CliError('--client-type 应为 public 或 confidential')
  const body: Record<string, unknown> = { name, redirectUris, homepage: v.homepage, description: v.description }
  if (create) body.clientType = v['client-type'] ?? 'confidential'
  if (group === 'oidc') {
    if (v.mode !== undefined && !modes.includes(v.mode)) throw new CliError('无效的 --mode')
    if (v.field?.some(f => !fields.includes(f))) throw new CliError('无效的 --field')
    if (create || v.mode) body.oidcMode = v.mode ?? 'once'
    if (create || v.field) body.oidcFields = [...new Set(v.field)]
  } else {
    if (create && !v.scope?.length) throw new CliError('OAuth 注册至少需要一个 --scope')
    if (v.scope?.some(s => !scopes.includes(s))) throw new CliError('未知权限，请运行 oauth scopes')
    if (v.scope) body.allowedScopes = [...new Set(v.scope)]
  }
  if (!Object.values(body).some(value => value !== undefined)) throw new CliError('请提供需要修改的配置')
  return body
}

async function clients(api: DevApi, cmd: Parsed) {
  const { action, group, params, values: v } = cmd
  const oidc = group === 'oidc'
  const root = '/api/oauth/clients'
  const issuer = api.server + '/oidc'
  const discovery = issuer + '/.well-known/openid-configuration'
  const endpoints = oidc ? { issuer, discovery } : {
    authorizationEndpoint: api.server + '/authorize', tokenEndpoint: api.server + '/api/oauth/token',
    revocationEndpoint: api.server + '/api/oauth/revoke',
  }
  if (action === 'scopes') return { scopes }
  if (action === 'discover' || (oidc && action === 'register')) {
    const metadata = await api.call('/oidc/.well-known/openid-configuration', 'GET', undefined, false)
    if (metadata.issuer !== issuer) throw new CliError('发现文档 issuer 与站点不匹配', 4)
    if (action === 'discover') return metadata
  }
  if (action === 'register') {
    const body = settings(cmd)
    const create = async () => {
      const { client, clientSecret } = await api.call(root, 'POST', body)
      if (!client?.clientId || (body.clientType !== 'public' && !clientSecret))
        throw new CliError('注册响应不完整，请先用 list 核实结果', 4)
      return { server: api.server, ...endpoints, client, clientId: client.clientId, clientSecret }
    }
    const data = body.clientType === 'public' && !v.output ? await create() : await saveNew(v.output || '', create)
    return { ...endpoints, client: data.client, output: v.output }
  }
  const result = await api.call(root)
  const list = result.clients.filter((item: { oidcMode: string | null }) => Boolean(item.oidcMode) === oidc)
  if (action === 'list') return { clients: list }
  const client = list.find((item: { clientId: string }) => item.clientId === params[0])
  if (!client) throw new CliError('未找到此类型的应用，请使用 list 返回的 clientId', 4)
  const path = root + '/' + client.id
  if (action === 'show') return { ...endpoints, client }
  if (action === 'delete') return api.call(path, 'DELETE')
  if (action === 'reset-secret') {
    if (client.clientType === 'public') throw new CliError('公开客户端没有密钥')
    await saveNew(v.output || '', async () => {
      const { clientSecret } = await api.call(path + '/secret', 'POST')
      if (!clientSecret) throw new CliError('重置响应缺少密钥', 4)
      return { server: api.server, ...endpoints, clientId: client.clientId, clientSecret }
    })
    return { clientId: client.clientId, output: v.output }
  }
  const body = action === 'update' ? settings(cmd) : { isActive: action === 'enable' }
  return api.call(path, 'PUT', body)
}

async function releases(api: DevApi, { action, params: [id, value, file, log], values: v }: Parsed) {
  const root = '/api/updates'
  if (action === 'list') return api.call(root + '/manage')
  if (!/^[a-z0-9][a-z0-9_-]{0,63}$/.test(id)) throw new CliError('应用 ID 格式错误')
  const admin = root + '/manage/' + id
  const feed = root + '/' + id
  if (action === 'register' || action === 'reset-key') {
    await saveNew(v.output || '', async () => {
      const data = action === 'register' ? await api.call(root + '/register', 'POST', { id, name: value })
        : await api.call(admin + '/reset-key', 'POST')
      if (!data.publishKey || data.id !== id) throw new CliError('发布凭据响应无效', 4)
      return { server: api.server, id, publishKey: data.publishKey }
    })
    return { id, output: v.output, latest: api.server + feed + '/latest', events: api.server + feed + '/events' }
  }
  if (value && !/^(0|[1-9]\d{0,8})(\.(0|[1-9]\d{0,8})){2}$/.test(value))
    throw new CliError('版本号应为 x.y.z')
  const before = value ? '?before=' + value : ''
  if (action === 'history') return api.call(admin + '/history' + before)
  if (action === 'delete') return api.call(admin + '/releases/' + value, 'DELETE')
  if (action === 'check') return api.call(feed + '/latest' + (value ? '?current=' + value : ''), 'GET', undefined, false)
  if (action === 'logs') return api.call(feed + '/releases' + before, 'GET', undefined, false)
  let key = process.env.LINEWEB_PUBLISH_KEY
  if (v['key-file']) {
    const data = await credentials(v['key-file'], api.server)
    if (data.id !== id) throw new CliError('发布密钥与应用 ID 不匹配')
    key = data.publishKey
  }
  if (!key) throw new CliError('请提供 --key-file 或设置 LINEWEB_PUBLISH_KEY', 3)
  return api.call(feed + '/releases/' + value, 'POST', undefined, false, await uploadOptions(file, log, key))
}

export function execute(api: DevApi, cmd: Parsed) {
  if (cmd.group === 'login' || cmd.group === 'logout') return session(api, cmd)
  if (cmd.group === 'auth') return account(api, cmd)
  if (cmd.group === 'release') return releases(api, cmd)
  return clients(api, cmd)
}
