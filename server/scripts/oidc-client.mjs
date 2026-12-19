// Sample relying party. Save the transaction in the service's own server-side session.
import * as oidc from 'openid-client'

export async function connect({ issuer, clientId, clientSecret, callback, scope = 'openid profile' }) {
  const authority = new URL(issuer)
  const checks = [oidc.enableNonRepudiationChecks]
  if (authority.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(authority.hostname)) {
    checks.push(oidc.allowInsecureRequests)
  }
  const config = await oidc.discovery(authority, clientId, clientSecret,
    clientSecret ? oidc.ClientSecretBasic(clientSecret) : oidc.None(), { execute: checks })

  async function start() {
    const verifier = oidc.randomPKCECodeVerifier()
    const state = oidc.randomState()
    const nonce = oidc.randomNonce()
    const url = oidc.buildAuthorizationUrl(config, {
      scope, redirect_uri: callback, state, nonce, code_challenge_method: 'S256',
      code_challenge: await oidc.calculatePKCECodeChallenge(verifier),
    })
    return { url, transaction: { verifier, nonce, state, expires: Date.now() + 300_000 } }
  }

  async function finish(search, tx) {
    if (!tx || !tx.state || !tx.verifier || !tx.nonce || !(tx.expires > Date.now())) {
      throw new Error('Login transaction expired')
    }
    const url = new URL(callback)
    url.search = search
    const tokens = await oidc.authorizationCodeGrant(config, url, {
      pkceCodeVerifier: tx.verifier, expectedNonce: tx.nonce, expectedState: tx.state, idTokenExpected: true,
    })
    const { iss, sub } = tokens.claims()
    const profile = await oidc.fetchUserInfo(config, tokens.access_token, sub)
    return { ...profile, iss, sub }
  }

  return { start, finish }
}
