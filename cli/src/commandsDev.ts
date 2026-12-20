import { parseArgs } from 'node:util'
import { CliError, DEFAULT_SERVER, defaultAuthFile } from './devApi'

export const scopes = ['profile:read','content:read','comment:write','health:read','health:write',
  'drive:read','drive:write','content:write','comment:moderate']
export const fields = ['picture', 'email', 'role', 'healthSync']
export const modes = ['once', 'silent', 'always']

interface Command {
  usage: string
  description: string
  flags: string[]
  required: string[]
  credentials: string
}
export const commands: Command[] = []
function add(usage: string, description: string, flags = '', required: string[] = []) {
  const [group, action] = usage.split(' ')
  const needs = [...required]
  if (flags.includes('yes')) needs.push('yes')
  if (action === 'login') needs.push('username','password-stdin')
  if (flags.includes('output') && !flags.includes('client-type') && group !== 'login' && group !== 'logout')
    needs.push('output')
  if (flags.includes('client-type')) needs.push('name','redirect-uri')
  if (usage === 'oauth register') needs.push('scope')
  const credentials = (action === 'login' || group === 'login' || group === 'logout' ||
    ['discover','scopes','logs','check'].includes(action)) ? 'none' :
    action === 'publish' ? 'publishKey' : group === 'auth' ? 'account' : 'app:manage'
  commands.push({ usage, description, flags: flags ? flags.split(' ') : [], required: needs, credentials })
}
add('login', '登录并把账号令牌保存到本机默认文件（密码不回显）', 'username password-stdin output')
add('logout', '删除本机保存的登录凭据', 'output')
add('auth login', '从标准输入读取密码并保存登录凭据', 'username password-stdin output')
add('auth whoami', '查看当前账号和权限')
add('oidc discover', '获取并校验 OIDC 发现文档')
add('oauth scopes', '列出业务 API 权限')
for (const group of ['oidc', 'oauth']) {
  const settings = 'name description homepage redirect-uri ' + (group === 'oidc' ? 'mode field' : 'scope')
  add(group + ' register', '注册应用，机密客户端须指定 --output', settings + ' client-type output')
  add(group + ' list', '列出已注册应用')
  add(group + ' show <clientId>', '查看接入配置和端点')
  add(group + ' update <clientId>', '修改配置，传入的列表将整组替换', settings)
  add(group + ' enable <clientId>', '启用应用')
  add(group + ' disable <clientId>', '停用应用', 'yes')
  add(group + ' reset-secret <clientId>', '轮换客户端密钥', 'output yes')
  add(group + ' delete <clientId>', '删除应用并撤销授权', 'yes')
}
add('release register <id> <名称>', '注册更新托管并保存发布密钥', 'output')
add('release list', '列出托管应用及下载总数')
add('release history <id> [before]', '查看历史版本、下架记录及下载次数')
add('release publish <id> <版本> <安装包> <日志文件>', '流式上传并发布', 'key-file')
add('release check <id> [当前版本]', '公开检查更新')
add('release logs <id> [before]', '读取公开日志')
add('release reset-key <id>', '轮换发布密钥', 'output yes')
add('release delete <id> <版本>', '永久删除安装包，保留历史记录', 'yes')

const string = { type: 'string' } as const
const bool = { type: 'boolean' } as const
const repeat = { ...string, multiple: true } as const
const options = {
  server: string, 'auth-file': string, json: bool, help: { ...bool, short: 'h' },
  username: string, 'password-stdin': bool, output: string, 'key-file': string,
  name: string, description: string, homepage: string, 'redirect-uri': repeat,
  'client-type': string, mode: string, field: repeat, scope: repeat, yes: bool,
}
const globalFlags = ['server','auth-file','json','help']

export function parse(args: string[]) {
  let parsed
  try {
    parsed = parseArgs({ args, options, allowPositionals: true, tokens: true })
  } catch {
    throw new CliError('参数无效或缺少选项值，请运行 help --json 查看可用命令')
  }
  const { values, positionals } = parsed
  if (positionals[0] === 'help') {
    positionals.shift()
    values.help = true
  }
  const [group, action, ...params] = positionals
  const matches = commands.filter(c => {
    const [g, a] = c.usage.split(' ')
    return (!group || g === group) && (!action || a === action)
  })
  if (!matches.length) throw new CliError('未知命令，请运行 help')
  const single = matches.some(c => c.usage === group)
  if (values.help || (!action && !single)) return { help: matches, values, group, action, params }
  const command = matches[0]
  const seen = new Set<string>()
  for (const token of parsed.tokens) {
    if (token.kind !== 'option') continue
    if (![...globalFlags, ...command.flags].includes(token.name)) throw new CliError('此命令不支持 --' + token.name)
    if (seen.has(token.name) && !['field','scope','redirect-uri'].includes(token.name))
      throw new CliError('重复选项 --' + token.name)
    seen.add(token.name)
  }
  const slots = command.usage.split(' ').slice(2)
  if (params.length < slots.filter(s => s.startsWith('<')).length || params.length > slots.length ||
      params.some(s => !s.trim())) throw new CliError('用法为 ' + command.usage)
  for (const key of command.required) {
    if (!values[key as keyof typeof values]) throw new CliError('此命令需要 --' + key)
  }
  if (command.flags.includes('client-type') && values['client-type'] !== 'public' && !values.output)
    throw new CliError('机密客户端需要 --output 指定新的凭据文件')
  return { values, group, action, params }
}
export type Parsed = ReturnType<typeof parse>

export function helpText(list: Command[], version: string, json: boolean) {
  const globals = ['--server URL','--auth-file PATH','--json','--help']
  if (json) return { version, commands: list, globals, scopes, fields, modes,
    defaultServer: DEFAULT_SERVER, defaultAuthFile: defaultAuthFile(),
    booleanFlags: ['help','json','password-stdin','yes'], confidentialRequires: ['output'],
    repeatable: ['redirect-uri','scope','field'], clientTypes: ['confidential','public'],
    env: ['LINEWEB_URL','LINEWEB_TOKEN','LINEWEB_ADMIN_TOKEN','LINEWEB_PUBLISH_KEY'],
    exitCodes: { 0: '成功', 1: '本地或网络错误', 2: '参数错误', 3: '认证或权限错误', 4: '服务错误' } }
  return [
    'LineWeb Dev CLI ' + version + '  ·  统一登录 / 业务授权 / 更新托管',
    '用法  lineweb <命令组> <操作> [参数]  ' + globals.join('  '), '',
    ...list.map(c => c.usage + '  ' + c.description + (c.flags.length ? '\n    ' +
      c.flags.map(f => {
        const option = '--' + f + (['yes','password-stdin'].includes(f) ? '' : ' <值>')
        return c.required.includes(f) ? option : '[' + option + ']'
      }).join(' ') : '')),
    '', '注册登录或授权应用需 --name 和 --redirect-uri。OAuth 还需 --scope。',
    '回调、字段和权限可重复指定。客户端类型为 confidential（默认）或 public。',
    '登录模式  ' + modes.join(' / ') + '    字段  ' + fields.join(' / '),
    '默认站点  ' + DEFAULT_SERVER + '（--server 或 LINEWEB_URL 可覆盖）',
    '管理员凭据  login 保存到 ' + defaultAuthFile() + ' · --auth-file · LINEWEB_TOKEN',
    '发布凭据  --key-file 或 LINEWEB_PUBLISH_KEY',
    '更多  help --json  ·  version',
  ].join('\n')
}
