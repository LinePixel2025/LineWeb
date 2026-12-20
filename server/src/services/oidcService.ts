import { z } from 'zod'
import prisma from '../lib/prisma.js'
import jwt from 'jsonwebtoken'
import { config } from '../config/index.js'
import { AppError } from '../middleware/errorHandler.js'
import { assertClientSecret, assertRegisteredRedirectUri, issueAuthorizationCode, sha256Hex } from './oauthService.js'
import { oidcIssuer } from './oidcKeys.js'

export const scopes = ['openid', 'profile', 'email', 'roles', 'health:sync', 'offline_access']
const fieldsByScope: Record<string, string> = { picture: 'profile', email: 'email', role: 'roles', healthSync: 'health:sync' }

const requestSchema = z.object({
  client_id: z.string().min(1).max(100),
  redirect_uri: z.string().min(1).max(500),
  response_type: z.literal('code'),
  response_mode: z.literal('query').optional(),
  scope: z.string().max(300),
  state: z.string().max(2048).optional(),
  nonce: z.string().min(1).max(512).optional(),
  code_challenge: z.string().regex(/^[\w-]{43}$/),
  code_challenge_method: z.literal('S256'),
  prompt: z.enum(['none', 'consent']).optional(),
})

async function parseRequest(query: string) {
  if (query.length > 12000) throw new AppError('统一登录请求过长', 400)
  const params = new URLSearchParams(query)
  const parsed = requestSchema.safeParse(Object.fromEntries(params))
  if (!parsed.success || [...params.keys()].some(key => params.getAll(key).length !== 1)
    || ['request', 'request_uri', 'max_age'].some(key => params.has(key))) {
    throw new AppError('统一登录参数无效，请使用授权码和 PKCE S256', 400)
  }
  const p = parsed.data
  const client = await prisma.oAuthClient.findUnique({ where: { clientId: p.client_id } })
  if (!client?.oidcMode || !client.isActive) throw new AppError('统一登录服务不可用', 400)
  assertRegisteredRedirectUri(client, p.redirect_uri)
  const requested = [...new Set(p.scope.trim().split(/\s+/))]
  const configured: string[] = JSON.parse(client.oidcFields)
  const fields = ['sub', 'preferred_username', ...configured.filter(f => requested.includes(fieldsByScope[f]))]
  if (requested.includes('offline_access')) fields.push('offline_access')
  function redirect(key: 'error' | 'code', value: string) {
    const url = new URL(p.redirect_uri)
    url.searchParams.set(key, value)
    if (p.state !== undefined) url.searchParams.set('state', p.state)
    return { redirect: url.href }
  }
  const invalidScope = !requested.includes('openid') || requested.some(scope => !scopes.includes(scope))
    || (requested.includes('health:sync') && !configured.includes('healthSync'))
  return { client, fields, requested, p, redirect, invalidScope }
}

export async function startAuthorization(query: string, anonymous = false) {
  const { redirect, invalidScope } = await parseRequest(query)
  if (invalidScope) return redirect('error', 'invalid_scope').redirect
  if (anonymous) return redirect('error', 'login_required').redirect
  return new URL('/sso?' + query, oidcIssuer()).href
}

const decisionSchema = z.object({
  query: z.string().min(1).max(12000),
  decision: z.enum(['check', 'allow', 'deny']),
  revision: z.string().optional(),
})

export async function authorizeOidc(userId: number, body: unknown) {
  const parsed = decisionSchema.safeParse(body)
  if (!parsed.success) throw new AppError('登录参数无效', 400)
  const { query, decision, revision } = parsed.data
  const { client, fields, requested, p, redirect, invalidScope } = await parseRequest(query)
  if (invalidScope) return redirect('error', 'invalid_scope')
  if (decision === 'deny') return redirect('error', 'access_denied')

  return prisma.$transaction(async tx => {
    const active = await tx.oAuthClient.findFirst({
      where: { id: client.id, isActive: true, oidcVersion: client.oidcVersion }, select: { id: true },
    })
    if (!active) throw new AppError('服务设置已更改，请重新发起登录', 409)
    const where = { userId_clientId: { userId, clientId: client.id } }
    const grant = await tx.oAuthGrant.findUnique({ where })
    const remembered: string[] = grant && !grant.revokedAt ? JSON.parse(grant.scopes) : []
    const needConsent = !!grant?.revokedAt || p.prompt === 'consent'
      || requested.includes('offline_access')
      || (fields.includes('healthSync') && !remembered.includes('healthSync'))
      || client.oidcMode === 'always'
      || (client.oidcMode === 'once' && fields.some(f => !remembered.includes(f)))
    if (needConsent && p.prompt === 'none') return redirect('error', 'consent_required')
    const current = sha256Hex(JSON.stringify([query, userId, client.oidcVersion, grant?.revokedAt, fields]))
    if (needConsent && (decision !== 'allow' || current !== revision)) {
      return { name: client.name, description: client.description, fields, revoked: !!grant?.revokedAt,
        revision: current, mode: client.oidcMode, callbackOrigin: new URL(p.redirect_uri).origin }
    }

    const data = {
      scopes: JSON.stringify([...new Set([...remembered, ...fields])]),
      lastUsedAt: new Date(), revokedAt: null,
    }
    const saved = await tx.oAuthGrant.upsert({
      where, create: { userId, clientId: client.id, ...data }, update: data,
    })
    const now = new Date()
    await tx.oAuthCode.deleteMany({ where: {
      grantId: saved.id, expiresAt: { lt: now },
      oidcRefreshTokens: { none: { usedAt: null, expiresAt: { gt: now } } },
      OR: [{ healthSyncExpiresAt: null }, { healthSyncExpiresAt: { lte: now } }],
    } })
    const code = await issueAuthorizationCode({
      grantId: saved.id, clientRecordId: client.id, userId, redirectUri: p.redirect_uri,
      scopes: requested, oidcNonce: p.nonce, oidcVersion: client.oidcVersion,
      codeChallenge: p.code_challenge, codeChallengeMethod: p.code_challenge_method,
    }, tx)
    return redirect('code', code)
  }, { isolationLevel: 'Serializable' })
}

type RefreshClient = { client_id: string; client_secret?: string }

async function refreshSession(client: RefreshClient, token: string) {
  const row = await prisma.oidcRefreshToken.findUnique({
    where: { tokenHash: sha256Hex(token) },
    include: { code: { include: { client: true } } },
  })
  if (!row || row.code.client.clientId !== client.client_id) return null
  if (!await assertClientSecret(row.code.client, client.client_secret)) {
    throw new AppError('客户端密钥无效', 401)
  }
  return row
}

export async function revokeOidcSession(client: RefreshClient, token: string) {
  const row = await refreshSession(client, token)
  if (row && !row.usedAt) await prisma.oAuthCode.deleteMany({ where: { id: row.codeId } })
}

export async function refreshOidcSession(
  input: RefreshClient & { refresh_token: string; scope?: string },
  next: { tokenHash: string; expiresAt: Date },
  access: { hash: string; expiresAt: Date; healthSync: { hash: string; expiresAt: Date } },
) {
  const row = await refreshSession(input, input.refresh_token)
  if (!row || row.expiresAt <= new Date()) throw new AppError('刷新令牌无效', 400)
  const { code } = row
  const original: string[] = JSON.parse(code.scopes)
  if (!original.includes('offline_access') || !code.client.oidcMode) throw new AppError('授权无效', 400)
  if (input.scope !== undefined) {
    const requested = new Set(input.scope.trim().split(/\s+/))
    if (requested.size !== original.length || original.some(s => !requested.has(s))) {
      throw new AppError('invalid_scope', 400)
    }
  }
  const ok = await prisma.$transaction(async tx => {
    const now = new Date()
    const claimed = await tx.oidcRefreshToken.updateMany({
      where: { tokenHash: row.tokenHash, usedAt: null, expiresAt: { gt: now } },
      data: { usedAt: now },
    })
    // Commit replay invalidation before returning the protocol error.
    if (!claimed.count) {
      await tx.oAuthCode.deleteMany({ where: { id: code.id } })
      return false
    }
    const sync = original.includes('health:sync') ? access.healthSync : undefined
    const updated = await tx.oAuthCode.updateMany({
      where: {
        id: code.id, usedAt: { not: null },
        client: { isActive: true, oidcVersion: code.oidcVersion!, clientSecret: code.client.clientSecret },
        grant: { revokedAt: null, user: { status: 'active', tokenValidAfter: { lte: code.createdAt } } },
      },
      data: { accessHash: access.hash, expiresAt: access.expiresAt,
        healthSyncHash: sync?.hash, healthSyncExpiresAt: sync?.expiresAt },
    })
    if (!updated.count) throw new AppError('登录已失效', 400)
    await tx.oidcRefreshToken.create({ data: { codeId: code.id, ...next } })
    await tx.oidcRefreshToken.deleteMany({ where: { codeId: code.id, expiresAt: { lte: now } } })
    return true
  })
  if (!ok) throw new AppError('刷新令牌已使用', 400)
  return { userId: code.userId, clientId: input.client_id, oidcScopes: original, oidcNonce: null }
}

async function identity(credential: { accessHash: string } | { healthSyncHash: string }) {
  const valid = { gt: new Date() }
  const record = await prisma.oAuthCode.findFirst({
    where: { ...credential, usedAt: { not: null },
      ...('accessHash' in credential ? { expiresAt: valid } : { healthSyncExpiresAt: valid }) },
    include: {
      client: true,
      grant: { include: { user: { select: {
        id: true, username: true, email: true, role: true, avatarPath: true, status: true, tokenValidAfter: true, apiRateLimit: true,
      } } } },
    },
  })
  if (!record) return null
  const { client, grant, grant: { user } } = record
  if (!client.isActive || !client.oidcMode || record.oidcVersion !== client.oidcVersion
    || grant.revokedAt || user.status !== 'active' || record.createdAt < user.tokenValidAfter) return null
  const allowed: string[] = JSON.parse(client.oidcFields)
  const approved: string[] = JSON.parse(grant.scopes)
  const requested: string[] = JSON.parse(record.scopes)
  const canRead = (field: string) => allowed.includes(field) && approved.includes(field) && requested.includes(fieldsByScope[field])
  return { user, canRead, expiresAt: record.expiresAt }
}

export async function healthSyncAccount(token: string) {
  const result = await identity({ healthSyncHash: sha256Hex(token) })
  if (!result?.canRead('healthSync')) return null
  return { userId: result.user.id, apiRateLimit: result.user.apiRateLimit }
}

// Short-lived image capability. It cannot serve as an account or UserInfo token.
export async function oidcPicturePath(ticket: string) {
  let payload
  try {
    payload = jwt.verify(ticket, config.jwtSecret, { algorithms: ['HS256'], audience: 'oidc-picture' })
  } catch {
    return null
  }
  if (typeof payload === 'string' || typeof payload.accessHash !== 'string') return null
  const result = await identity({ accessHash: payload.accessHash })
  return result?.canRead('picture') ? result.user.avatarPath : null
}

export async function oidcUserInfo(token: string) {
  const accessHash = sha256Hex(token)
  const result = await identity({ accessHash })
  if (!result) return null
  const { user, canRead, expiresAt } = result
  let picture: string | undefined
  if (canRead('picture') && user.avatarPath) {
    const ticket = jwt.sign({ accessHash, exp: Math.floor(expiresAt.getTime() / 1000) },
      config.jwtSecret, { algorithm: 'HS256', audience: 'oidc-picture' })
    picture = oidcIssuer() + '/picture/' + ticket
  }
  return {
    sub: String(user.id), preferred_username: user.username,
    ...(canRead('email') && { email: user.email }),
    ...(canRead('role') && { role: user.role }),
    ...(picture && { picture }),
  }
}
