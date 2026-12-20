import { createReadStream } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { readFile, stat } from 'node:fs/promises'
import { basename } from 'node:path'

export async function uploadOptions(file: string, log: string, key: string) {
  const options: RequestInit & { duplex?: 'half' } = {}
  const boundary = randomUUID()
  const name = basename(file)
  if (/["\r\n]/.test(name)) throw new Error('安装包名称无效')
  const size = (await stat(file)).size
  if (!size || size > 1024 ** 3) throw new Error('安装包不能为空或超过 1 GiB')
  const notes = await readFile(log, 'utf8')
  if (!notes.trim() || Buffer.byteLength(notes) >= 65536) throw new Error('更新日志不能为空，且须小于 64 KiB')
  const head = Buffer.from('--' + boundary + '\r\nContent-Disposition: form-data; name="notes"\r\n\r\n' +
    notes + '\r\n--' + boundary + '\r\nContent-Disposition: form-data; name="package"; filename="' +
    name + '"\r\nContent-Type: application/octet-stream\r\n\r\n')
  const tail = Buffer.from('\r\n--' + boundary + '--\r\n')
  options.method = 'POST'
  options.headers = { 'X-Publish-Key': key,
    'Content-Type': 'multipart/form-data; boundary=' + boundary,
    'Content-Length': String(head.length + size + tail.length) }
  options.duplex = 'half'
  options.body = (async function* () {
    yield head
    yield* createReadStream(file)
    yield tail
  })() as RequestInit['body']
  return options
}
