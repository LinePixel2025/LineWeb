import express from 'express'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { mkdtemp, readFile, writeFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { createHash } from 'node:crypto'
import { errorHandler } from '../src/middleware/errorHandler.js'

const dir = await mkdtemp(join(tmpdir(), 'lineweb-updates-'))
process.env.UPDATE_STORAGE_DIR = dir
const { updateAdmin, updateFeed } = await import('../src/routes/updates.js')
const app = express()
app.use(express.json())
app.use('/api/updates', updateFeed)
app.use('/api/updates', (req, _, next) => {
  if (req.headers.authorization === 'Bearer test') Object.assign(req, { user: { capabilities: ['app:manage'] } })
  next()
}, updateAdmin)
app.use(errorHandler)
const server = app.listen(0, '127.0.0.1')
await once(server, 'listening')
const addr = server.address()
assert(addr && typeof addr === 'object')
const url = 'http://127.0.0.1:' + addr.port
const env = { ...process.env, LINEWEB_URL: url, LINEWEB_TOKEN: 'test', LINEWEB_ADMIN_TOKEN: '', LINEWEB_PUBLISH_KEY: 'invalid' }
async function cli(...args: string[]) {
  const result = await promisify(execFile)(process.execPath,
    ['--import', 'tsx', resolve('../cli/src/index.ts'), 'release', ...args], { env, timeout: 15000 })
  return JSON.parse(result.stdout)
}
try {
  const base = url + '/api/updates/'
  const catalog = async () => (await (await fetch(base + 'catalog')).json()).apps
  assert.deepEqual(await catalog(), [])
  assert.equal((await fetch(base + 'register', { method: 'POST' })).status, 403)
  const keyPath = join(dir, 'key.json')
  const registered = await cli('register', 'demo', 'Demo', '--output', keyPath)
  const { publishKey } = JSON.parse(await readFile(keyPath, 'utf8'))
  assert(!JSON.stringify(registered).includes(publishKey))
  assert.equal((await cli('check', 'demo')).latest, null)
  assert.deepEqual(await catalog(), [])
  const file = join(dir, '安装包.exe')
  const log = join(dir, 'notes.md')
  const bytes = Buffer.alloc(250000, 123)
  await writeFile(file, bytes)
  await writeFile(log, '修复启动问题')
  const publish = () => cli('publish', 'demo', '1.10.0', file, log)
  await assert.rejects(publish, (e: any) => e.stderr.includes('403') && !e.stdout)
  env.LINEWEB_PUBLISH_KEY = publishKey
  const stream = await fetch(base + 'demo/events', { signal: AbortSignal.timeout(15000) })
  const reader = stream.body!.getReader()
  await reader.read()
  const item = await publish()
  assert.match(Buffer.from((await reader.read()).value!).toString(), /event: update/)
  await reader.cancel()
  assert.equal(item.sha256, createHash('sha256').update(bytes).digest('hex'))
  assert.equal(item.filename, '安装包.exe')
  assert.equal((await cli('check', 'demo', '1.9.0')).updateAvailable, true)
  assert.equal((await cli('check', 'demo', '2.0.0')).updateAvailable, false)
  assert.equal((await cli('logs', 'demo')).releases[0].notes, '修复启动问题')
  assert.deepEqual(Buffer.from(await (await fetch(url + item.downloadUrl)).arrayBuffer()), bytes)
  await assert.rejects(publish, (e: any) => e.stderr.includes('409') && !e.stdout)
  const admin = { Authorization: 'Bearer test' }
  const manage = base + 'manage/demo'
  assert.equal((await fetch(base + 'manage')).status, 403)
  assert.equal((await fetch(manage + '/reset-key', { method: 'POST' })).status, 403)
  const list = await (await fetch(base + 'manage', { headers: admin })).json()
  assert.deepEqual(list.apps, [{ id: 'demo', name: 'Demo', latest: '1.10.0', highest: '1.10.0', count: 1, downloads: 1 }])
  const range = await fetch(url + item.downloadUrl, { headers: { Range: 'bytes=0-9' } })
  assert.equal(range.status, 206)
  await range.arrayBuffer()
  await fetch(url + item.downloadUrl, { method: 'HEAD' })
  const reset = await (await fetch(manage + '/reset-key', { method: 'POST', headers: admin })).json()
  assert.notEqual(reset.publishKey, publishKey)
  await assert.rejects(publish, (e: any) => e.stderr.includes('403'))
  env.LINEWEB_PUBLISH_KEY = reset.publishKey
  await cli('publish', 'demo', '1.11.0', file, log)
  const form = new FormData()
  form.set('package', new Blob([bytes]), 'setup.zip')
  form.set('notes', 'Admin release')
  const path = manage + '/releases/2.0.0'
  assert.equal((await fetch(path, { method: 'POST', body: form })).status, 403)
  const created = await fetch(path, { method: 'POST', body: form, headers: admin })
  assert.equal(created.status, 201)
  const [app] = await catalog()
  assert.equal(app.version, '2.0.0')
  assert.equal(app.name, 'Demo')
  assert.equal(app.hash, undefined)
  const download = url + (await created.json()).downloadUrl
  assert.equal((await fetch(path, { method: 'DELETE' })).status, 403)
  assert.equal((await fetch(path, { method: 'DELETE', headers: admin })).status, 200)
  assert.equal((await fetch(download)).status, 404)
  assert.equal((await catalog())[0].version, '1.11.0')
  assert.equal((await cli('check', 'demo')).latest.version, '1.11.0')
  assert.equal((await fetch(path, { method: 'POST', body: form, headers: admin })).status, 409)
  const history = await (await fetch(manage + '/history', { headers: admin })).json()
  assert.equal(history.releases[0].removed, true)
  assert.equal(history.releases[2].downloads, 1)
  console.log('Updates OK')
} finally {
  server.close()
  server.closeAllConnections()
  await rm(dir, { recursive: true, force: true })
}
