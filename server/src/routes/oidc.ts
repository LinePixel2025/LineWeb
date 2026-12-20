import cors from 'cors'
import { Router } from 'express'
import rateLimit from 'express-rate-limit'
import { z } from 'zod'
import prisma from '../lib/prisma.js'
import { config } from '../config/index.js'
import { asyncHandler } from '../lib/asyncHandler.js'
import { AppError } from '../middleware/errorHandler.js'
import { oidcIssuer, oidcKeys } from '../services/oidcKeys.js'
import { exchangeAuthorizationCode, generateOpaqueToken, sha256Hex } from '../services/oauthService.js'
import { getAvatarStream } from '../services/avatarService.js'
import { oidcPicturePath, oidcUserInfo, scopes, startAuthorization, refreshOidcSession, revokeOidcSession } from '../services/oidcService.js'

const router = Router()
// These protocol endpoints never authenticate with browser cookies.
router.use(['/token', '/revoke', '/userinfo', '/jwks', '/.well-known/openid-configuration'], cors({
  origin: '*', methods: ['GET', 'POST', 'OPTIONS'], allowedHeaders: ['Authorization', 'Content-Type'],
}))
router.use((_req, res, next) => {
  res.set({ 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' })
  next()
})

router.get('/.well-known/openid-configuration', asyncHandler(async (_req, res) => {
  const issuer = oidcIssuer()
  res.json({
    issuer, authorization_endpoint: issuer + '/authorize', token_endpoint: issuer + '/token',
    userinfo_endpoint: issuer + '/userinfo', jwks_uri: issuer + '/jwks',
    response_types_supported: ['code'], response_modes_supported: ['query'],
    grant_types_supported: ['authorization_code', 'refresh_token'], subject_types_supported: ['public'],
    revocation_endpoint: issuer + '/revoke',
    revocation_endpoint_auth_methods_supported: ['client_secret_basic', 'client_secret_post', 'none'],
    token_endpoint_auth_methods_supported: ['client_secret_basic', 'client_secret_post', 'none'],
    id_token_signing_alg_values_supported: ['RS256'], code_challenge_methods_supported: ['S256'],
    scopes_supported: scopes, claims_supported: ['iss', 'sub', 'aud', 'exp', 'iat', 'nonce', 'preferred_username', 'picture', 'email', 'role'],
    request_uri_parameter_supported: false, claims_parameter_supported: false,
  })
}))

router.get('/jwks', asyncHandler(async (_req, res) => {
  res.json({ keys: (await oidcKeys()).keys })
}))

router.get(['/authorize', '/no-session'], asyncHandler(async (req, res) => {
  const query = req.originalUrl.slice(req.originalUrl.indexOf('?') + 1)
  res.redirect(302, await startAuthorization(query, req.path === '/no-session'))
}))

const clientSchema = z.object({
  client_id: z.string().min(1).max(100),
  client_secret: z.string().min(1).max(100).optional(),
})
const tokenSchema = z.discriminatedUnion('grant_type', [clientSchema.extend({
  grant_type: z.literal('authorization_code'),
  code: z.string().min(1).max(200),
  redirect_uri: z.string().min(1).max(500),
  code_verifier: z.string().regex(/^[\w.~-]{43,128}$/),
}), clientSchema.extend({
  grant_type: z.literal('refresh_token'),
  refresh_token: z.string().min(1).max(200),
  scope: z.string().max(300).optional(),
})])

router.post(['/token', '/revoke'], rateLimit({ windowMs: 60_000, limit: 120 }), asyncHandler(async (req, res) => {
  const body = { ...req.body }
  const auth = req.headers.authorization
  if (auth) {
    const pair = /^Basic [A-Za-z0-9+/]+=*$/i.test(auth)
      ? Buffer.from(auth.slice(6), 'base64').toString('utf8').split(':') : []
    if (pair.length !== 2 || body.client_secret !== undefined) {
      res.set('WWW-Authenticate', 'Basic').status(401).json({ error: 'invalid_client' })
      return
    }
    try {
      const clientId = decodeURIComponent(pair[0])
      if (body.client_id !== undefined && body.client_id !== clientId) {
        res.status(400).json({ error: 'invalid_request' })
        return
      }
      body.client_id = clientId
      body.client_secret = decodeURIComponent(pair[1])
    } catch {
      res.set('WWW-Authenticate', 'Basic').status(401).json({ error: 'invalid_client' })
      return
    }
  }
  if (req.path.toLowerCase().replace(/\/$/, '') === '/revoke') {
    const parsed = clientSchema.extend({ token: z.string().min(1).max(200) }).safeParse(body)
    if (!parsed.success) {
      res.status(400).json({ error: 'invalid_request' })
      return
    }
    try {
      await revokeOidcSession(parsed.data, parsed.data.token)
      res.status(200).end()
    } catch (err) {
      if (!(err instanceof AppError) || err.status !== 401) throw err
      res.set('WWW-Authenticate', 'Basic').status(401).json({ error: 'invalid_client' })
    }
    return
  }
  const parsed = tokenSchema.safeParse(body)
  if (!parsed.success) {
    res.status(400).json({ error: ['authorization_code', 'refresh_token'].includes(body.grant_type) ? 'invalid_request' : 'unsupported_grant_type' })
    return
  }
  const p = parsed.data
  const key = await oidcKeys()
  const access = generateOpaqueToken()
  const ttl = 600
  const syncToken = 'lhs_' + generateOpaqueToken()
  const syncTtl = 30 * 86400
  const refresh = 'lor_' + generateOpaqueToken()
  const next = { tokenHash: sha256Hex(refresh), expiresAt: new Date(Date.now() + config.oauthRefreshTokenTtlMs) }
  const oidcAccess = {
    hash: sha256Hex(access), expiresAt: new Date(Date.now() + ttl * 1000),
    healthSync: { hash: sha256Hex(syncToken), expiresAt: new Date(Date.now() + syncTtl * 1000) },
  }
  try {
    const result = p.grant_type === 'refresh_token'
      ? await refreshOidcSession(p, next, oidcAccess)
      : await exchangeAuthorizationCode({
      code: p.code, clientId: p.client_id, clientSecret: p.client_secret,
      redirectUri: p.redirect_uri, codeVerifier: p.code_verifier, oidcAccess,
    })
    if ('codeId' in result) {
      const user = await prisma.user.findUnique({
        where: { id: result.userId }, select: { status: true, tokenValidAfter: true },
      })
      if (user?.status !== 'active' || result.issuedAt < user.tokenValidAfter) {
        throw new AppError('登录已失效', 400)
      }
      if (result.oidcScopes.includes('offline_access')) {
        await prisma.oidcRefreshToken.create({ data: { codeId: result.codeId, ...next } })
      }
    }
    res.json({
      token_type: 'Bearer', expires_in: ttl, access_token: access, scope: result.oidcScopes.join(' '),
      ...(result.oidcScopes.includes('offline_access') && {
        refresh_token: refresh, refresh_expires_in: config.oauthRefreshTokenTtlSeconds,
      }),
      ...(result.oidcScopes.includes('health:sync') && {
        health_sync_token: syncToken, health_sync_expires_in: syncTtl,
      }),
      id_token: key.sign(result.clientId, result.userId, result.oidcNonce),
    })
  } catch (error) {
    if (!(error instanceof AppError)) throw error
    if (error.status === 401) res.set('WWW-Authenticate', 'Basic').status(401).json({ error: 'invalid_client' })
    else res.status(400).json({ error: error.message === 'invalid_scope' ? 'invalid_scope' : 'invalid_grant' })
  }
}))

const userInfo = asyncHandler(async (req, res) => {
  const token = /^Bearer ([a-f0-9]{64})$/i.exec(req.headers.authorization ?? '')?.[1]
  const info = token && await oidcUserInfo(token)
  if (!info) {
    res.set('WWW-Authenticate', 'Bearer error="invalid_token"').status(401).json({ error: 'invalid_token' })
    return
  }
  res.json(info)
})
router.get('/picture/:ticket', asyncHandler(async (req, res) => {
  const path = await oidcPicturePath(req.params.ticket)
  if (!path) {
    res.sendStatus(404)
    return
  }
  const stream = await getAvatarStream(path)
  res.type('image/webp')
  for await (const chunk of stream) res.write(chunk)
  res.end()
}))

router.route('/userinfo').get(userInfo).post(userInfo)
router.use((_req, res) => { res.status(404).json({ error: 'invalid_request' }) })
export default router
