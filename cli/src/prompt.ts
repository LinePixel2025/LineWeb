import { createInterface } from 'node:readline'
import { CliError } from './devApi'

/** 在终端提问；hidden 为 true 时不回显输入（密码） */
function question(query: string, hidden: boolean): Promise<string> {
  return new Promise((resolve, reject) => {
    const rl = createInterface({ input: process.stdin, output: process.stdout, terminal: true })
    const out = process.stdout
    const write = out.write.bind(out) as (...args: unknown[]) => boolean
    const patched = ((...args: unknown[]) => (muted ? true : write(...args))) as typeof out.write
    let muted = false
    const restore = () => {
      out.write = write as typeof out.write
      muted = false
    }
    rl.on('SIGINT', () => {
      restore()
      rl.close()
      reject(new CliError('已取消'))
    })
    rl.question(query, (answer) => {
      restore()
      rl.close()
      if (hidden) out.write('\n')
      resolve(answer)
    })
    if (hidden) {
      out.write = patched
      muted = true
    }
  })
}

export const ask = (query: string) => question(query, false).then((answer) => answer.trim())

export const askHidden = (query: string) => question(query, true)
