import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { once } from 'node:events'
import { execFile, execFileSync } from 'node:child_process'
import bcrypt from 'bcryptjs'
import express from 'express'

const dir = await mkdtemp(join(tmpdir(), 'lineweb-dev-cli-'))
process.env.NODE_ENV = 'test'
process.env.DATABASE_URL = 'file:' + join(dir, 'test.db').replaceAll('\\', '/')
process.env.JWT_SECRET = randomUUID()
process.env.UPDATE_STORAGE_DIR = join(dir, 'updates')
const app = express()
const server = app.listen(0, '127.0.0.1')
await once(server, 'listening')
const addr = server.address()
assert(addr && typeof addr === 'object')
const url = 'http://127.0.0.1:' + addr.port
process.env.OIDC_ISSUER = url + '/oidc'
const password = randomUUID()
const env = { ...process.env, LINEWEB_URL: url, LINEWEB_TOKEN: '', LINEWEB_ADMIN_TOKEN: '', LINEWEB_PUBLISH_KEY: '' }
const exe = process.argv[2] && resolve(process.argv[2])
const secrets = [password]
async function run(args: string[], code = 0) {
  const argv = [...(exe ? [] : [resolve('node_modules/tsx/dist/cli.mjs'),resolve('../cli/src/index.ts')]), ...args, '--json']
  return new Promise<any>((accept, reject) => {
    const child = execFile(exe || process.execPath, argv, { env, cwd: dir, timeout: 15000 }, (err, out, stderr) => {
      try {
        assert(!secrets.some(s => (out + stderr).includes(s)))
        assert.equal(err?.code ?? 0, code, stderr)
        assert.equal(code ? out : stderr, '')
        accept(JSON.parse(code ? stderr : out))
      } catch (error) { reject(error) }
    })
    child.stdin?.end(args.includes('--password-stdin') ? password + '\n' : '')
  })
}
const auth = ['--auth-file','auth.json']
const saved = async (name: string) => JSON.parse(await readFile(join(dir, name), 'utf8'))
const { default: prisma } = await import('../src/lib/prisma.js')
try {
  await writeFile(join(dir, 'test.db'), '')
  execFileSync(process.execPath, ['node_modules/prisma/build/index.js','db','push','--skip-generate'], { env })
  const { default: authRoutes } = await import('../src/routes/auth.js')
  const { default: oauth } = await import('../src/routes/oauth.js')
  const { default: oidc } = await import('../src/routes/oidc.js')
  const { updateAdmin, updateFeed } = await import('../src/routes/updates.js')
  const { authenticate } = await import('../src/middleware/auth.js')
  const { errorHandler } = await import('../src/middleware/errorHandler.js')
  app.use(express.json())
  app.use('/api/auth', authRoutes)
  app.use('/api/oauth', oauth)
  app.use('/oidc', oidc)
  app.use('/api/updates', updateFeed, authenticate, updateAdmin)
  app.use(errorHandler)
  await prisma.user.create({ data: { username:'tester', email:'tester@example.invalid',
    password:await bcrypt.hash(password, 4), role:'admin' } })
  assert((await run(['help'])).commands.length >= 20)
  await run(['auth','login','--username','tester','--password-stdin','--output','auth.json'])
  secrets.push((await saved('auth.json')).token)
  assert.equal((await run(['auth','whoami',...auth])).role,'admin')
  await run(['oidc','list'],3)
  await run(['oidc','list',...auth,'--server','https://example.invalid'],2)
  assert.equal((await run(['oidc','discover'])).issuer,url+'/oidc')
  await run(['oidc','register','--scope','profile:read'],2)
  const base = ['--name','测试 Client','--redirect-uri','http://localhost:4001/cb',...auth]
  const register = ['oidc','register',...base,'--field','picture','--field','email','--output','client.json']
  const result = await run(register)
  const key = (await saved('client.json')).clientSecret
  assert(key && !JSON.stringify(result).includes(key))
  secrets.push(key)
  const id = result.client.clientId
  await run(register,1)
  assert.equal((await run(['oidc','list',...auth])).clients.length,1)
  const other = await run(['oauth','register',...base,'--client-type','public','--scope','profile:read'])
  assert.equal((await run(['oauth','list',...auth])).clients.length,1)
  await run(['oauth','delete',id,'--yes',...auth],4)
  await run(['oidc','delete',id,...auth],2)
  assert.equal((await run(['oidc','update',id,'--mode','always',...auth])).client.oidcMode,'always')
  assert.equal((await run(['oidc','disable',id,'--yes',...auth])).client.isActive,false)
  assert.equal((await run(['oidc','enable',id,...auth])).client.isActive,true)
  await run(['oidc','reset-secret',id,'--yes','--output','secret.json',...auth])
  assert.notEqual((await saved('secret.json')).clientSecret,key)
  await run(['oidc','delete',id,'--yes',...auth])
  await run(['oauth','delete',other.client.clientId,'--yes',...auth])
  await run(['release','register','demo','Demo','--output','key.json',...auth])
  secrets.push((await saved('key.json')).publishKey)
  await writeFile(join(dir,'demo.zip'),'demo')
  await writeFile(join(dir,'log.md'),'release')
  const publish = ['release','publish','demo','1.0.0','demo.zip','log.md','--key-file','key.json']
  await run(publish)
  assert.equal((await run(['release','list',...auth])).apps[0].count,1)
  await run(['release','reset-key','demo','--yes','--output','new.json',...auth])
  await run(publish,3)
  await run(['release','delete','demo','1.0.0','--yes',...auth])
  assert.equal((await run(['release','history','demo',...auth])).releases[0].removed,true)
  console.log('Dev CLI OK')
} finally {
  server.close()
  server.closeAllConnections()
  await prisma.$disconnect()
  await rm(dir, { recursive:true, force:true })
}
