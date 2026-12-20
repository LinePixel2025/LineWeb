import { Router, type Request } from 'express'
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto'
import { createWriteStream } from 'node:fs'
import { appendFile, mkdir, mkdtemp, readFile, readdir, rename, rm, stat, writeFile, unlink } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { pipeline } from 'node:stream/promises'
import { EventEmitter } from 'node:events'
import busboy from 'busboy'
import { asyncHandler } from '../lib/asyncHandler.js'
import { requireCapability } from '../middleware/auth.js'
import { AppError } from '../middleware/errorHandler.js'

export const updateAdmin = Router()
export const updateFeed = Router()
const root = resolve(process.env.UPDATE_STORAGE_DIR || '.updates')
const events = new EventEmitter().setMaxListeners(0)
const publishing = new Set<string>()
const versionPattern = /^(?:0|[1-9]\d{0,8})(?:\.(?:0|[1-9]\d{0,8})){2}$/
const maxSize = 1024 ** 3
const digest = (key: string) => createHash('sha256').update(key).digest()

function appId(value: unknown): string {
  if (typeof value !== 'string' || !/^[a-z0-9][a-z0-9_-]{0,63}$/.test(value))
    throw new AppError('应用 ID 格式错误', 400)
  return value
}

function version(value: unknown): string {
  if (typeof value !== 'string' || !versionPattern.test(value))
    throw new AppError('版本号应为 x.y.z', 400)
  return value
}

function compare(a: string, b: string) {
  const x = a.split('.').map(Number)
  const y = b.split('.').map(Number)
  return x[0] - y[0] || x[1] - y[1] || x[2] - y[2]
}

async function readJson(file: string) {
  try {
    return JSON.parse(await readFile(file, 'utf8'))
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') throw new AppError('应用或版本不存在', 404)
    throw error
  }
}

const directory = (id: string) => join(root, 'app-' + id)
const config = (id: string) => join(directory(id), 'app.json')
const release = (id: string, v: string) => readJson(join(directory(id), v, 'release.json'))
async function versions(id: string) {
  return (await readdir(directory(id))).filter(v => versionPattern.test(v)).sort((a, b) => compare(b, a))
}

updateAdmin.use(requireCapability('app:manage'))
updateAdmin.post('/register', asyncHandler(async (req, res) => {
  const id = appId(req.body?.id)
  const name = req.body.name
  if (typeof name !== 'string' || !name.trim() || name.length > 100) throw new AppError('应用名称无效', 400)
  const key = randomBytes(32).toString('hex')
  await mkdir(directory(id), { recursive: true, mode: 0o700 })
  try {
    await writeFile(config(id), JSON.stringify({ name: name.trim(), hash: digest(key).toString('hex') }),
      { flag: 'wx', mode: 0o600 })
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'EEXIST') throw new AppError('应用已注册', 409)
    throw error
  }
  res.status(201).json({ id, publishKey: key })
}))

async function receive(req: Request, dir: string) {
  let parser
  try {
    parser = busboy({ headers: req.headers, defParamCharset: 'utf8',
      limits: { files: 1, fields: 1, fieldSize: 65536, fileSize: maxSize + 1 } })
  } catch {
    throw new AppError('需要 multipart/form-data', 400)
  }
  let notes = '', filename = '', size = 0
  let invalid = false
  let write: Promise<void> | undefined
  let failure: unknown
  const hash = createHash('sha256')
  parser.on('fieldsLimit', () => { invalid = true })
  parser.on('filesLimit', () => { invalid = true })
  parser.on('field', (field, value, info) => {
    if (field !== 'notes' || info.valueTruncated) invalid = true
    notes = value.trim()
  })
  parser.on('file', (field, stream, info) => {
    filename = info.filename || ''
    if (field !== 'package' || !/^[\p{L}\p{N}_.()+ -]{1,160}$/u.test(filename) || /^\.+$/.test(filename)) invalid = true
    stream.on('data', chunk => {
      size += chunk.length
      hash.update(chunk)
    })
    write = pipeline(stream, createWriteStream(join(dir, 'package'))).catch(error => {
      failure = error
      parser.destroy(error)
    })
  })
  try {
    await pipeline(req, parser)
  } catch {
    if (failure) throw failure
    throw new AppError('上传不完整', 400)
  } finally {
    await write
  }
  if (failure) throw failure
  if (size > maxSize) throw new AppError('安装包超过 1 GiB', 413)
  if (invalid || !notes || !size) throw new AppError('请提供有效安装包和更新日志', 400)
  return { notes, filename, size, sha256: hash.digest('hex') }
}

async function history(id: string) {
  return (await readdir(directory(id))).map(folder => ({
    folder, v: folder.replace(/^removed-/, ''), removed: folder.startsWith('removed-'),
  })).filter(row => versionPattern.test(row.v)).sort((a, b) => compare(b.v, a.v))
}

async function downloads(dir: string) {
  try {
    return (await stat(join(dir, 'downloads'))).size
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return 0
    throw error
  }
}

updateAdmin.get('/manage', asyncHandler(async (_req, res) => {
  await mkdir(root, { recursive: true, mode: 0o700 })
  const apps = []
  for (const entry of await readdir(root, { withFileTypes: true })) {
    if (!entry.isDirectory() || !/^app-[a-z0-9][a-z0-9_-]{0,63}$/.test(entry.name)) continue
    const id = entry.name.slice(4)
    const { name } = await readJson(config(id))
    const rows = await history(id)
    const live = rows.filter(row => !row.removed)
    const counts = await Promise.all(rows.map(row => downloads(join(directory(id), row.folder))))
    apps.push({ id, name, latest: live[0]?.v ?? null, highest: rows[0]?.v ?? null,
      count: live.length, downloads: counts.reduce((a, b) => a + b, 0) })
  }
  res.json({ apps })
}))

updateAdmin.get('/manage/:id/history', asyncHandler(async (req, res) => {
  const id = appId(req.params.id)
  await readJson(config(id))
  const before = req.query.before === undefined ? undefined : version(req.query.before)
  const rows = (await history(id)).filter(row => !before || compare(row.v, before) < 0)
  const releases = await Promise.all(rows.slice(0, 20).map(async row => {
    const dir = join(directory(id), row.folder)
    return { ...await release(id, row.folder), removed: row.removed, downloads: await downloads(dir) }
  }))
  res.json({ releases, nextBefore: rows.length > 20 ? rows[19].v : null })
}))

async function exclusive(id: string, action: () => Promise<void>) {
  if (publishing.has(id)) throw new AppError('应用正在修改，请稍后重试', 409)
  publishing.add(id)
  try {
    await action()
  } finally {
    publishing.delete(id)
  }
}

updateAdmin.post('/manage/:id/reset-key', asyncHandler(async (req, res) => {
  const id = appId(req.params.id)
  await exclusive(id, async () => {
    const app = await readJson(config(id))
    const key = randomBytes(32).toString('hex')
    const tmp = config(id) + '.tmp'
    await writeFile(tmp, JSON.stringify({ ...app, hash: digest(key).toString('hex') }), { mode: 0o600 })
    await rename(tmp, config(id))
    res.set('Cache-Control', 'no-store').json({ id, publishKey: key })
  })
}))

updateAdmin.delete('/manage/:id/releases/:version', asyncHandler(async (req, res) => {
  const id = appId(req.params.id)
  const v = version(req.params.version)
  await exclusive(id, async () => {
    await release(id, v)
    const live = join(directory(id), v)
    const archived = join(directory(id), 'removed-' + v)
    await rename(live, archived)
    try {
      await unlink(join(archived, 'package'))
    } catch (error) {
      await rename(archived, live)
      throw error
    }
    events.emit('release:' + id)
    res.json({ removed: v })
  })
}))

const publish = (admin: boolean) => asyncHandler(async (req, res) => {
  const id = appId(req.params.id)
  const v = version(req.params.version)
  await exclusive(id, async () => {
    const app = await readJson(config(id))
    if (!admin && !timingSafeEqual(digest(req.get('X-Publish-Key') || ''), Buffer.from(app.hash, 'hex')))
      throw new AppError('发布密钥无效', 403)
    let temp: string | undefined
    try {
      const [latest] = await history(id)
      if (latest && compare(v, latest.v) <= 0) throw new AppError('版本必须高于 ' + latest.v, 409)
      temp = await mkdtemp(join(directory(id), '.upload-'))
      const data = await receive(req, temp)
      const item = { ...data, version: v, publishedAt: new Date().toISOString(),
        downloadUrl: '/api/updates/' + id + '/download/' + v }
      await writeFile(join(temp, 'release.json'), JSON.stringify(item))
      await rename(temp, join(directory(id), v))
      temp = undefined
      events.emit('release:' + id)
      res.status(201).json(item)
    } finally {
      if (temp) await rm(temp, { recursive: true, force: true })
    }
  })
})
updateFeed.post('/:id/releases/:version', publish(false))
updateAdmin.post('/manage/:id/releases/:version', publish(true))

updateFeed.get('/catalog', asyncHandler(async (_req, res) => {
  const apps = []
  const entries = await readdir(root, { withFileTypes: true }).catch(error => {
    if (error.code === 'ENOENT') return []
    throw error
  })
  for (const entry of entries) {
    if (!entry.isDirectory() || !/^app-[a-z0-9][a-z0-9_-]{0,63}$/.test(entry.name)) continue
    const id = entry.name.slice(4)
    const [v] = await versions(id)
    if (!v) continue
    try {
      const { name } = await readJson(config(id))
      const { filename, size, publishedAt, notes } = await release(id, v)
      apps.push({ id, name, version: v, filename, size, publishedAt, notes })
    } catch (error) {
      // A concurrent withdrawal can remove the release after enumeration.
      if (!(error instanceof AppError && error.status === 404)) throw error
    }
  }
  apps.sort((a, b) => b.publishedAt.localeCompare(a.publishedAt))
  res.set('Cache-Control', 'no-store').json({ apps })
}))

updateFeed.get('/:id/latest', asyncHandler(async (req, res) => {
  const id = appId(req.params.id)
  const { name } = await readJson(config(id))
  const current = req.query.current === undefined ? undefined : version(req.query.current)
  const [v] = await versions(id)
  res.set('Cache-Control', 'no-store').json({ id, name, updateAvailable: !!v && (!current || compare(v, current) > 0),
    latest: v ? await release(id, v) : null })
}))

updateFeed.get('/:id/releases', asyncHandler(async (req, res) => {
  const id = appId(req.params.id)
  const { name } = await readJson(config(id))
  const before = req.query.before === undefined ? undefined : version(req.query.before)
  const list = (await versions(id)).filter(v => !before || compare(v, before) < 0)
  const releases = await Promise.all(list.slice(0, 20).map(v => release(id, v)))
  res.set('Cache-Control', 'no-store').json({ id, name, releases, nextBefore: list.length > 20 ? list[19] : null })
}))

updateFeed.get('/:id/download/:version', asyncHandler(async (req, res) => {
  const id = appId(req.params.id)
  const v = version(req.params.version)
  const item = await release(id, v)
  res.attachment(item.filename).type('application/octet-stream')
  res.set('X-Content-Type-Options', 'nosniff')
  res.set('Cache-Control', 'no-store')
  res.once('finish', () => {
    if (req.method !== 'GET' || res.statusCode !== 200) return
    // One byte per completed transfer keeps concurrent increments atomic on the local volume.
    const increment = (folder: string) => appendFile(join(directory(id), folder, 'downloads'), '1')
    void increment(v).catch(error => {
      if (error.code === 'ENOENT') return increment('removed-' + v)
      throw error
    }).catch(error => console.error('Download count failed', error))
  })
  res.sendFile('package', { root: join(directory(id), v) })
}))

updateFeed.get('/:id/events', asyncHandler(async (req, res) => {
  const id = appId(req.params.id)
  await readJson(config(id))
  if (res.destroyed || req.method === 'HEAD') {
    res.end()
    return
  }
  res.set({ 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache, no-transform', 'X-Accel-Buffering': 'no' })
  res.flushHeaders()
  const send = (data: string) => {
    if (!res.write(data)) res.destroy()
  }
  const notify = () => send('event: update\ndata: {}\n\n')
  const heartbeat = setInterval(() => send(': ping\n\n'), 25000)
  events.on('release:' + id, notify)
  res.once('close', () => {
    clearInterval(heartbeat)
    events.off('release:' + id, notify)
  })
  notify()
}))

