import { createPrivateKey, createPublicKey, generateKeyPair, type KeyObject } from 'node:crypto'
import { mkdirSync, readFileSync, readdirSync, writeFileSync, existsSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import jwt from 'jsonwebtoken'
import { sha256Hex } from './oauthService.js'
import { AppError } from '../middleware/errorHandler.js'

export function oidcIssuer() {
  const url = new URL(process.env.OIDC_ISSUER || (process.env.NODE_ENV === 'production'
    ? 'https://120.24.223.65/oidc' : 'http://localhost:5173/oidc'))
  const loopback = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)
  if (url.pathname !== '/oidc' || url.search || url.hash || url.username || url.password ||
    (url.protocol !== 'https:' && !(loopback && url.protocol === 'http:'))) {
    throw new AppError('请检查 OIDC_ISSUER 配置', 503)
  }
  return url.origin + '/oidc'
}

function jwk(key: KeyObject) {
  if (key.asymmetricKeyType !== 'rsa' || (key.asymmetricKeyDetails?.modulusLength ?? 0) < 2048) {
    throw new Error('Invalid OIDC RSA key')
  }
  const { kty, n, e } = key.export({ format: 'jwk' })
  return { kty, n, e, use: 'sig', alg: 'RS256', kid: sha256Hex(JSON.stringify({ e, kty, n })) }
}

export async function loadOidcKeys() {
  const dir = process.env.OIDC_KEY_DIR || join(homedir(), '.lineweb', 'oidc')
  mkdirSync(dir, { recursive: true, mode: 0o700 })
  const file = join(dir, 'active.pem')
  if (!existsSync(file)) {
    const { privateKey } = await promisify(generateKeyPair)('rsa', { modulusLength: 3072 })
    writeFileSync(file, privateKey.export({ type: 'pkcs8', format: 'pem' }), { flag: 'wx', mode: 0o600 })
  }
  const privateKey = createPrivateKey(readFileSync(file))
  const active = jwk(createPublicKey(privateKey))
  const previous = readdirSync(dir).filter(name => name.endsWith('.pub.pem'))
    .map(name => jwk(createPublicKey(readFileSync(join(dir, name)))))
  return {
    keys: [active, ...previous],
    sign(clientId: string, userId: number, nonce: string | null) {
      return jwt.sign(nonce ? { nonce } : {}, privateKey, {
        algorithm: 'RS256', keyid: active.kid, issuer: oidcIssuer(),
        audience: clientId, subject: String(userId), expiresIn: 300,
      })
    },
  }
}

let pending: ReturnType<typeof loadOidcKeys> | undefined
export async function oidcKeys() {
  try {
    return await (pending ??= loadOidcKeys())
  } catch {
    pending = undefined
    throw new AppError('统一登录签名密钥不可用，请检查密钥目录', 503)
  }
}
