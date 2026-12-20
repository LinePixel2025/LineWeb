import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync, readFileSync, renameSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { once } from 'node:events'
import { randomUUID } from 'node:crypto'
import express from 'express'
import * as oidc from 'openid-client'
import bcrypt from 'bcryptjs'
import jwt from 'jsonwebtoken'
import { createPublicKey } from 'node:crypto'

async function main() {
  const dir = mkdtempSync(join(tmpdir(), 'lineweb-oidc-'))
  writeFileSync(join(dir, 'test.db'), '')
  process.env.DATABASE_URL = 'file:' + join(dir, 'test.db').replaceAll('\\', '/')
  process.env.OIDC_KEY_DIR = join(dir, 'keys')
  process.env.JWT_SECRET = randomUUID()
  process.env.NODE_ENV = 'test'
  const prismaCli = 'node_modules/prisma/build/index.js'
  const schema = readFileSync('prisma/schema.prisma', 'utf8')
  const postgres = join(dir, 'schema.pg.prisma')
  writeFileSync(postgres, schema.replace('provider = "sqlite"', 'provider = "postgresql"'))
  execFileSync(process.execPath, [prismaCli, 'validate', '--schema', postgres], {
    stdio: 'inherit', env: { ...process.env, DATABASE_URL: 'postgresql://localhost/validation_only' },
  })
  execFileSync(process.execPath, [prismaCli, 'db', 'push', '--skip-generate'], { stdio: 'inherit' })
  const { default: db } = await import('../src/lib/prisma.js')
  const { default: authRouter } = await import('../src/routes/auth.js')
  const { default: oauthRouter } = await import('../src/routes/oauth.js')
  const { default: oidcRouter } = await import('../src/routes/oidc.js')
  const { healthSyncHandlers } = await import('../src/routes/health.js')
  const { errorHandler } = await import('../src/middleware/errorHandler.js')
  const { loginUser } = await import('../src/services/authService.js')
  const app = express()
  app.use(express.json(), express.urlencoded({ extended: false }))
  app.use('/api/auth', authRouter)
  app.use('/api/oauth', oauthRouter)
  app.use('/oidc', oidcRouter)
  app.post('/api/health/sync', ...healthSyncHandlers)
  app.use('/api', (_req, res) => { res.status(404).json({ error: 'Not in test fixture' }) })
  const dist = resolve(process.env.OIDC_TEST_DIST || '../client/dist')
  app.use(express.static(dist))
  const serviceSessions = new Map<string, string>()
  app.get('/local/account', (req, res) => {
    const sid = req.headers.cookie?.match(/(?:^|; )sample=([^;]+)/)?.[1]
    if (!sid || !serviceSessions.has(sid)) return res.sendStatus(401)
    res.json({ sub: serviceSessions.get(sid) })
  })
  app.get('/callback/:service', (_req, res) => { res.send('callback') })
  app.get('*', (_req, res) => { res.sendFile(join(dist, 'index.html')) })
  app.use(errorHandler)
  const server = app.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const addr = server.address()
  assert(addr && typeof addr !== 'string')
  const base = 'http://127.0.0.1:' + addr.port
  const issuer = process.env.OIDC_ISSUER = base + '/oidc'
  let browser: import('../../client/node_modules/playwright').Browser | undefined
  try {
    const pass = randomUUID()
    const password = await bcrypt.hash(pass, 4)
    for (const role of ['admin', 'user']) {
      await db.user.create({ data: { username: role, role, email: role + '@example.test', password } })
    }
    const admin = (await loginUser('admin', pass)).token
    const account = await loginUser('user', pass)
    const api = async (path: string, body?: object, token = admin, status = 200, method = body ? 'POST' : 'GET') => {
      const result = await fetch(base + '/api/oauth/' + path, {
        method, headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
        body: body ? JSON.stringify(body) : undefined,
      })
      const data = await result.json()
      assert.equal(result.status, status, path + ' ' + (data.error ?? 'unexpected status'))
      return data
    }
    const register = async (name: string, mode: string, fields: string[]) => {
      const redirect_uri = base + '/callback/' + name
      const { client, clientSecret } = await api('clients', {
        name, redirectUris: [redirect_uri], oidcMode: mode, oidcFields: fields,
        clientType: name === 'A' ? 'confidential' : 'public',
      }, admin, 201)
      const config = await oidc.discovery(new URL(issuer), client.clientId, clientSecret,
        clientSecret ? oidc.ClientSecretBasic(clientSecret) : oidc.None(),
        { execute: [oidc.allowInsecureRequests, oidc.enableNonRepudiationChecks] })
      return { client, config, redirect_uri }
    }
    const a = await register('A', 'silent', ['email'])
    const b = await register('B', 'once', [])
    await api('clients', undefined, account.token, 403)
    const begin = async (service: typeof a, prompt?: string, scope = 'openid profile email roles') => {
      const verifier = oidc.randomPKCECodeVerifier()
      const code_challenge = await oidc.calculatePKCECodeChallenge(verifier)
      const state = oidc.randomState()
      const nonce = oidc.randomNonce()
      const url = oidc.buildAuthorizationUrl(service.config, {
        redirect_uri: service.redirect_uri, scope, code_challenge,
        code_challenge_method: 'S256', state, nonce, ...(prompt && { prompt }),
      })
      const start = await fetch(url, { redirect: 'manual' })
      assert.equal(start.status, 302)
      const landing = new URL(start.headers.get('location')!)
      assert.equal(landing.pathname, '/sso')
      const query = landing.search.slice(1)
      const interact = (decision = 'check', revision?: string) => api('oidc', { query, decision, revision }, account.token)
      const exchange = (redirect: string) => oidc.authorizationCodeGrant(service.config, new URL(redirect), {
        pkceCodeVerifier: verifier, expectedNonce: nonce, expectedState: state, idTokenExpected: true,
      })
      return { url, interact, exchange, landing, verifier, code_challenge, state }
    }

    const first = await begin(a)
    await api('authorize-context?' + first.url.searchParams, undefined, account.token, 400)
    const auto = await first.interact()
    await api('token', {
      client_id: a.client.clientId, grant_type: 'authorization_code', redirect_uri: a.redirect_uri,
      code: new URL(auto.redirect).searchParams.get('code'), code_verifier: first.verifier,
    }, admin, 400)
    const tokens = await first.exchange(auto.redirect)
    const sub = String(account.user.id)
    assert.equal(tokens.refresh_token, undefined)
    const offline = await begin(a, 'none', 'openid offline_access')
    assert.equal(new URL((await offline.interact()).redirect).searchParams.get('error'), 'consent_required')
    const connectOffline = async (service: typeof a, scope = 'openid email offline_access') => {
      const request = await begin(service, 'consent', scope)
      const check = await request.interact()
      assert(check.fields.includes('offline_access'))
      return request.exchange((await request.interact('allow', check.revision)).redirect)
    }
    const confidential = await connectOffline(a)
    assert.equal(confidential.refresh_expires_in, 2592000)
    const postRefresh = async (client_id: string, refresh_token: string, extra = {}) => {
      const response = await fetch(issuer + '/token', {
        method: 'POST', body: new URLSearchParams({ grant_type: 'refresh_token', client_id, refresh_token, ...extra }),
      })
      return response.status
    }
    assert.equal(await postRefresh(a.client.clientId, confidential.refresh_token!), 401)
    assert.equal(await postRefresh(b.client.clientId, confidential.refresh_token!), 400)
    const freshIdentity = await oidc.refreshTokenGrant(a.config, confidential.refresh_token!)
    assert.equal(freshIdentity.claims()?.sub, sub)
    assert.notEqual(freshIdentity.refresh_token, confidential.refresh_token)
    assert.equal((await oidc.fetchUserInfo(a.config, freshIdentity.access_token, sub)).email, 'user@example.test')
    await assert.rejects(oidc.refreshTokenGrant(a.config, confidential.refresh_token!))
    await assert.rejects(oidc.refreshTokenGrant(a.config, freshIdentity.refresh_token!))
    await assert.rejects(oidc.fetchUserInfo(a.config, freshIdentity.access_token, sub))
    const parallelApp = await register('Concurrent', 'once', [])
    const parallel = await connectOffline(parallelApp)
    const attempts = await Promise.all([1, 2].map(() => postRefresh(parallelApp.client.clientId, parallel.refresh_token!)))
    assert.deepEqual(attempts.sort(), [200, 400])
    const expired = await connectOffline(a)
    await db.oidcRefreshToken.updateMany({ data: { expiresAt: new Date(0) } })
    await assert.rejects(oidc.refreshTokenGrant(a.config, expired.refresh_token!))
    console.log('OIDC offline consent, rotation, replay, concurrency and expiry passed')
    assert.equal(tokens.claims()?.sub, sub)
    const jwks = await (await fetch(issuer + '/jwks')).json()
    assert(!jwks.keys[0].d)
    const pub = createPublicKey({ key: jwks.keys[0], format: 'jwk' })
    assert.throws(() => jwt.verify(tokens.id_token!, pub, { issuer: 'wrong' }))
    assert.throws(() => jwt.verify(tokens.id_token!, pub, { audience: 'wrong' }))
    assert.deepEqual(await oidc.fetchUserInfo(a.config, tokens.access_token, sub),
      { sub, preferred_username: 'user', email: 'user@example.test' })
    await assert.rejects(first.exchange(auto.redirect))
    const { openAccounts } = await import('./oidc-accounts.mjs')
    const serviceA = openAccounts(':memory:')
    const serviceB = openAccounts(':memory:')
    const identity = { iss: issuer, sub, preferred_username: 'user' }
    const created = serviceA.resolve(identity, 'create')
    assert.equal(serviceA.resolve({ ...identity, preferred_username: 'renamed' }, 'create').id, created.id)
    assert.throws(() => serviceB.resolve(identity, 'linked'), /No linked account/)
    const existing = serviceB.createLocal('original', 'keep this data')
    serviceB.resolve(identity, 'bind', existing.id)
    assert.equal(serviceB.resolve(identity, 'linked').notes, existing.notes)
    assert.throws(() => serviceB.resolve(identity, 'bind', serviceB.createLocal('other', '').id), /already linked/)
    serviceA.close()
    serviceB.close()
    const second = await begin(b)
    const consent = await second.interact()
    assert.deepEqual(consent.fields, ['sub', 'preferred_username'])
    const approved = await second.interact('allow', consent.revision)
    const secondTokens = await second.exchange(approved.redirect)
    const info = await oidc.fetchUserInfo(b.config, secondTokens.access_token, sub)
    assert.deepEqual(info, { sub, preferred_username: 'user' })
    assert((await (await begin(b)).interact()).redirect)
    const change = (service: typeof a, data: object) => api('clients/' + service.client.id, data, admin, 200, 'PUT')
    await change(b, { oidcFields: ['role'] })
    await assert.rejects(oidc.fetchUserInfo(b.config, secondTokens.access_token, sub))
    const silent = await begin(b, 'none')
    assert.equal(new URL((await silent.interact()).redirect).searchParams.get('error'), 'consent_required')
    const extra = await begin(b)
    const expanded = await extra.interact()
    assert(expanded.fields.includes('role'))
    const roleTokens = await extra.exchange((await extra.interact('allow', expanded.revision)).redirect)
    assert.equal((await oidc.fetchUserInfo(b.config, roleTokens.access_token, sub)).role, 'user')
    await change(b, { oidcFields: [], oidcMode: 'always' })
    await assert.rejects(oidc.fetchUserInfo(b.config, roleTokens.access_token, sub))
    for (let i = 0; i < 2; i++) {
      const current = await begin(b)
      const visible = await current.interact()
      assert.equal(visible.mode, 'always')
      await current.interact('allow', visible.revision)
    }
    await change(b, { oidcMode: 'once', oidcFields: ['picture'] })
    await db.user.update({ where: { id: account.user.id }, data: { avatarPath: 'test.webp' } })
    const pictureRequest = await begin(b)
    const question = await pictureRequest.interact()
    const pictureTokens = await pictureRequest.exchange((await pictureRequest.interact('allow', question.revision)).redirect)
    const pictureInfo = await oidc.fetchUserInfo(b.config, pictureTokens.access_token, sub)
    const ticket = new URL(pictureInfo.picture!).pathname.split('/').pop()!
    const { oidcPicturePath } = await import('../src/services/oidcService.js')
    assert.equal(await oidcPicturePath(ticket), 'test.webp')
    await change(b, { oidcMode: 'always', oidcFields: [] })
    assert.equal(await oidcPicturePath(ticket), null)
    const grant = (await api('grants', undefined, account.token)).grants.find((g: any) => g.client.name === 'A')
    await api('grants/' + grant.id, undefined, account.token, 200, 'DELETE')
    await assert.rejects(oidc.fetchUserInfo(a.config, tokens.access_token, sub))
    const again = await begin(a)
    assert((await again.interact()).revoked)
    assert.equal(new URL((await again.interact('deny')).redirect).searchParams.get('error'), 'access_denied')
    const retry = await again.interact()
    assert(retry.revoked)
    await again.interact('allow', retry.revision)
    assert((await (await begin(a)).interact()).redirect)
    await assert.rejects(oidc.fetchUserInfo(a.config, tokens.access_token, sub))
    const bad = new URL(first.url)
    bad.searchParams.set('redirect_uri', base + '/other')
    assert.equal((await fetch(bad, { redirect: 'manual' })).status, 400)
    const fresh = await begin(a)
    const pending = (await fresh.interact()).redirect
    await assert.rejects(oidc.authorizationCodeGrant(a.config, new URL(pending), {
      pkceCodeVerifier: oidc.randomPKCECodeVerifier(), expectedState: fresh.state,
    }))
    await fresh.exchange(pending)
    console.log('OIDC discovery, two clients, signatures, consent, fields, revocation and PKCE passed')

    const legacy = (await api('clients', { name: 'Legacy', clientType: 'public',
      redirectUris: [a.redirect_uri], allowedScopes: ['profile:read'] }, admin, 201)).client
    const common = { client_id: legacy.clientId, redirect_uri: a.redirect_uri }
    const auth = await api('authorize', { ...common, scope: 'profile:read', decision: 'approve',
      code_challenge: fresh.code_challenge, code_challenge_method: 'S256' }, account.token)
    const exchanged = await api('token', { ...common, grant_type: 'authorization_code',
      code: new URL(auth.redirect).searchParams.get('code'), code_verifier: fresh.verifier })
    const refresh = { client_id: legacy.clientId, grant_type: 'refresh_token', refresh_token: exchanged.refresh_token }
    const refreshed = await api('token', refresh)
    assert(refreshed.refresh_token)
    await api('revoke', { client_id: legacy.clientId, token: refreshed.refresh_token })
    await api('token', { ...refresh, refresh_token: refreshed.refresh_token }, admin, 400)
    console.log('Legacy OAuth authorization, refresh and revoke passed')

    const health = await register('Health', 'silent', ['healthSync'])
    const scope = 'openid health:sync'
    const blocked = new URL(first.url)
    blocked.searchParams.set('scope', scope)
    const denied = await fetch(blocked, { redirect: 'manual' })
    assert.equal(new URL(denied.headers.get('location')!).searchParams.get('error'), 'invalid_scope')
    const hidden = await begin(health, 'none', scope)
    assert.equal(new URL((await hidden.interact()).redirect).searchParams.get('error'), 'consent_required')
    const ask = await begin(health, undefined, scope)
    const syncConsent = await ask.interact()
    assert(syncConsent.fields.includes('healthSync'))
    const issued = await ask.exchange((await ask.interact('allow', syncConsent.revision)).redirect)
    const credential = String(issued.health_sync_token)
    assert.match(credential, /^lhs_[a-f0-9]{64}$/)
    assert.equal(issued.health_sync_expires_in, 2592000)
    const date = '2025-01-01'
    const sync = async (token: string, status: number, body = {}) => {
      const response = await fetch(base + '/api/health/sync', {
        method: 'POST', headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
        body: JSON.stringify({ date, totalSeconds: 5400, ...body }),
      })
      const result = await response.json()
      assert.equal(response.status, status, JSON.stringify(result))
      return result
    }
    await sync(issued.access_token, 401)
    await sync(account.token, 401)
    await assert.rejects(oidc.fetchUserInfo(health.config, credential, sub))
    await sync(credential, 400, { userId: 1 })
    await sync(credential, 400, { date: '2025-02-30' })
    await sync(credential, 400, { totalSeconds: 86401 })
    await sync(credential, 200)
    assert.equal((await sync(credential, 200)).totalSeconds, 5400)
    const row = await db.screenTimeLog.findUniqueOrThrow({ where: { userId_date: { userId: account.user.id, date } } })
    assert.equal(row.totalSeconds, 5400)
    await db.oAuthCode.updateMany({ where: { healthSyncHash: { not: null } }, data: { expiresAt: new Date(0) } })
    const plain = await begin(health)
    assert.equal((await plain.exchange((await plain.interact()).redirect)).health_sync_token, undefined)
    await sync(credential, 200)
    await db.oAuthCode.updateMany({ where: { healthSyncHash: { not: null } }, data: { healthSyncExpiresAt: new Date(0) } })
    await sync(credential, 401)
    const renew = await begin(health, undefined, scope)
    const renewed = await renew.exchange((await renew.interact()).redirect)
    await sync(String(renewed.health_sync_token), 200)
    const background = await connectOffline(health, scope + ' offline_access')
    await db.oAuthCode.updateMany({ where: { oidcRefreshTokens: { some: {} } }, data: { expiresAt: new Date(0) } })
    const otherLogin = await begin(health)
    await otherLogin.exchange((await otherLogin.interact()).redirect)
    assert.equal(await postRefresh(health.client.clientId, background.refresh_token!, { scope: 'openid email' }), 400)
    const updated = await oidc.refreshTokenGrant(health.config, background.refresh_token!)
    await sync(String(background.health_sync_token), 401)
    await sync(String(updated.health_sync_token), 200)
    await oidc.tokenRevocation(health.config, updated.refresh_token!)
    await sync(String(updated.health_sync_token), 401)
    await assert.rejects(oidc.refreshTokenGrant(health.config, updated.refresh_token!))
    const revokeAll = await connectOffline(health, scope + ' offline_access')
    const healthGrant = (await api('grants', undefined, account.token)).grants.find((g: any) => g.client.name === 'Health')
    await api('grants/' + healthGrant.id, undefined, account.token, 200, 'DELETE')
    await sync(String(renewed.health_sync_token), 401)
    await assert.rejects(oidc.refreshTokenGrant(health.config, revokeAll.refresh_token!))
    console.log('Health sync consent, isolation, expiry and revocation passed')

    if (process.argv.includes('--browser')) {
      const { chromium } = await import('../../client/node_modules/playwright/index.mjs')
      browser = await chromium.launch({ headless: true })
      const page = await browser.newPage()
      page.setDefaultTimeout(9000)
      const signIn = async (username: string) => {
        await page.getByPlaceholder('邮箱或用户名').fill(username)
        await page.getByPlaceholder('密码', { exact: true }).fill(pass)
        await page.locator('button[type=submit]').click()
      }
      const loggedOut = await begin(a, 'none')
      await page.goto(loggedOut.url.href)
      await page.waitForURL(a.redirect_uri + '?**')
      assert.equal(new URL(page.url()).searchParams.get('error'), 'login_required')
      const { connect } = await import('./oidc-client.mjs')
      const { clientSecret } = await api('clients/' + a.client.id + '/secret', {})
      const sample = await connect({ issuer, clientId: a.client.clientId, clientSecret, callback: a.redirect_uri })
      const web = await sample.start()
      await page.goto(web.url.href)
      await signIn('user')
      await page.waitForURL(a.redirect_uri + '?**')
      const callback = new URL(page.url())
      const verified = await sample.finish(callback.search, web.transaction)
      assert.equal(verified.sub, sub)
      assert.equal(verified.email, undefined)
      const sid = randomUUID()
      serviceSessions.set(sid, verified.sub)
      await page.context().addCookies([{ name: 'sample', value: sid, url: base + '/local/account', httpOnly: true }])
      const other = await begin(b)
      await page.goto(other.url.href)
      await page.getByRole('button', { name: '同意并登录' }).click()
      await page.waitForURL(b.redirect_uri + '?**')
      await other.exchange(page.url())
      const mobile = await begin(health, 'consent', scope + ' offline_access')
      await page.goto(mobile.url.href)
      await page.getByText('离线访问', { exact: true }).waitFor()
      await page.getByText('数字健康同步', { exact: true }).waitFor()
      await page.getByText(/同一天的上报会覆盖其他设备的记录/).waitFor()
      await page.getByRole('button', { name: '同意并登录' }).click()
      await page.waitForURL(health.redirect_uri + '?**')
      await sync(String((await mobile.exchange(page.url())).health_sync_token), 200)
      const logout = await page.request.post(base + '/api/auth/logout', { headers: {
        Authorization: 'Bearer ' + await page.evaluate(() => localStorage.getItem('lineweb_token')),
      } })
      assert.equal(logout.status(), 200)
      assert.equal((await (await page.request.get(base + '/local/account')).json()).sub, sub)
      serviceSessions.clear()
      assert.equal((await page.request.get(base + '/local/account')).status(), 401)
      await page.goto(web.url.href)
      await page.getByPlaceholder('邮箱或用户名').waitFor()
      const adminPage = await browser.newPage()
      adminPage.setDefaultTimeout(9000)
      await adminPage.goto(base + '/login?returnTo=/admin/apps')
      await adminPage.getByPlaceholder('邮箱或用户名').fill('admin')
      await adminPage.getByPlaceholder('密码', { exact: true }).fill(pass)
      await adminPage.locator('button[type=submit]').click()
      await adminPage.getByRole('button', { name: '接入登录服务' }).click()
      await adminPage.getByPlaceholder('例如：Time Master 桌面版').fill('Browser')
      await adminPage.locator('textarea').fill(base + '/callback/browser')
      await adminPage.getByLabel('邮箱', { exact: true }).check()
      await adminPage.getByLabel('数字健康同步', { exact: true }).check()
      await adminPage.getByRole('button', { name: '保存', exact: true }).click()
      await adminPage.getByText('请立即保存应用密钥').waitFor()
      console.log('Browser login, consent, second service and admin registration passed')
    }
    const { loadOidcKeys } = await import('../src/services/oidcKeys.js')
    assert.deepEqual((await loadOidcKeys()).keys, jwks.keys)
    const keys = process.env.OIDC_KEY_DIR
    writeFileSync(join(keys, 'previous.pub.pem'), pub.export({ type: 'spki', format: 'pem' }))
    renameSync(join(keys, 'active.pem'), join(keys, 'retired.pem'))
    const rotated = await loadOidcKeys()
    assert.notEqual(rotated.keys[0].kid, jwks.keys[0].kid)
    assert.equal(rotated.keys[1].kid, jwks.keys[0].kid)
    jwt.verify(tokens.id_token!, createPublicKey({ format: 'jwk', key: rotated.keys[1] }))
    console.log('Account policies, picture permission, persisted keys and rotation passed')
    await change(a, { isActive: false })
    assert.equal((await fetch(first.url, { redirect: 'manual' })).status, 400)
  } finally {
    await browser?.close()
    server.close()
    await db.$disconnect()
    rmSync(dir, { recursive: true, force: true })
  }
}

main().catch(err => { console.error(err); process.exitCode = 1 })
