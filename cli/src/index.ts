import { createInterface } from 'node:readline/promises'
import { DevApi, CliError, origin } from './devApi'
import { parse, helpText, commands } from './commandsDev'
import { execute } from './developer'

declare const CLI_VERSION: string | undefined
const version = typeof CLI_VERSION === 'undefined' ? 'dev' : CLI_VERSION
const ops = ['setup','start','stop','restart','status','update','autoupdate','token','logs','open']

async function run(args: string[], interactive = false) {
  const json = args.includes('--json')
  try {
    if (args[0] === 'ops' || ops.includes(args[0])) {
      if (json || interactive) throw new CliError('请在独立终端运行 ops 命令，运维工具不支持 --json')
      const { runOps } = await import('./ops')
      return await runOps(args[0] === 'ops' ? args.slice(1) : args)
    }
    const plain = args.filter(arg => arg !== '--json')
    if (plain.length === 1 && ['version','--version','-v'].includes(plain[0])) {
      console.log(json ? JSON.stringify({ version }) : version)
      return
    }
    const cmd = parse(args)
    if (interactive && cmd.action === 'login') throw new CliError('请在独立终端使用密码管道登录')
    const output = cmd.help ? helpText(cmd.help, version, json) :
      await execute(new DevApi(origin(cmd.values.server ?? process.env.LINEWEB_URL ?? 'https://120.24.223.65'),
        cmd.values['auth-file']), cmd)
    console.log(typeof output === 'string' ? output : JSON.stringify(output, null, json ? 0 : 2))
  } catch (error) {
    const e = error instanceof CliError ? error : new CliError(
      error instanceof SyntaxError ? '文件内容不是有效 JSON' :
      error instanceof Error ? error.message : '命令执行失败', 1)
    console.error(json ? JSON.stringify({ error: e.message, exitCode: e.exitCode, status: e.status }) : e.message)
    if (!interactive) process.exitCode = e.exitCode
  }
}

async function main() {
  const args = process.argv.slice(2)
  if (args.length || !process.stdin.isTTY) return run(args)
  console.log(helpText(commands, version, false))
  const terminal = createInterface({ input: process.stdin, output: process.stdout })
  terminal.setPrompt('lineweb> ')
  terminal.prompt()
  for await (const line of terminal) {
    if (['exit','quit'].includes(line.trim())) break
    const parts = line.match(/"[^"]*"|'[^']*'|[^\s]+/g) ?? []
    if (parts.length) await run(parts.map(p => p.replace(/^(["'])(.*)\1$/, '$2')), true)
    terminal.prompt()
  }
  terminal.close()
}

void main()
