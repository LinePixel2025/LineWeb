import { open, unlink } from 'node:fs/promises'
import { parseArgs } from 'node:util'

const help = `Usage: node oidc-register.mjs register --name NAME --redirect-uri URL [options]

LINEWEB_ADMIN_TOKEN must contain a LineWeb administrator account token.

  --server URL            LineWeb origin (default: https://120.24.223.65)
  --name NAME             Service name
  --redirect-uri URL      Exact callback URL. Repeat for multiple callbacks.
  --description TEXT      Description for the consent page
  --client-type TYPE      confidential (default) or public
  --mode MODE             once (default), silent, or always
  --field FIELD           picture, email, role or healthSync. Repeat for multiple fields.
  --output PATH           New JSON credentials file (required for confidential clients)
  --help                  Show this help

Standard output contains JSON metadata without the client secret.
`

function serviceOrigin(raw) {
  const url = new URL(raw)
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)
  if (url.username || url.password || url.pathname !== '/' || url.search || url.hash ||
    (url.protocol !== 'https:' && !(local && url.protocol === 'http:'))) {
    throw new Error('--server must be an HTTPS origin. HTTP is allowed for loopback only.')
  }
  return url.origin
}

async function main() {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      help: { type: 'boolean' },
      server: { type: 'string', default: 'https://120.24.223.65' },
      name: { type: 'string' },
      'redirect-uri': { type: 'string', multiple: true, default: [] },
      description: { type: 'string' },
      'client-type': { type: 'string', default: 'confidential' },
      mode: { type: 'string', default: 'once' },
      field: { type: 'string', multiple: true, default: [] },
      output: { type: 'string' },
    },
  })
  if (values.help || process.argv.length === 2) {
    process.stdout.write(help)
    return
  }
  if (positionals.length !== 1 || positionals[0] !== 'register') throw new Error('Expected the register command.')
  const name = values.name?.trim()
  const redirectUris = [...new Set(values['redirect-uri'])]
  const clientType = values['client-type']
  const oidcMode = values.mode
  const oidcFields = [...new Set(values.field)]
  if (!name || !redirectUris.length) throw new Error('--name and --redirect-uri are required.')
  if (!['confidential', 'public'].includes(clientType)) throw new Error('Invalid --client-type.')
  if (!['once', 'silent', 'always'].includes(oidcMode)) throw new Error('Invalid --mode.')
  if (oidcFields.some(field => !['picture', 'email', 'role', 'healthSync'].includes(field))) throw new Error('Invalid --field.')
  if (clientType === 'confidential' && !values.output) throw new Error('--output is required for confidential clients.')
  const token = process.env.LINEWEB_ADMIN_TOKEN?.trim()
  if (!token) throw new Error('Set LINEWEB_ADMIN_TOKEN before registering a service.')

  const origin = serviceOrigin(values.server)
  const issuer = origin + '/oidc'
  const discovery = issuer + '/.well-known/openid-configuration'
  const request = { redirect: 'error', signal: AbortSignal.timeout(20_000) }
  const metadata = await fetch(discovery, request)
  if (!metadata.ok || (await metadata.json()).issuer !== issuer) {
    throw new Error('OIDC discovery did not return the expected issuer.')
  }
  const file = values.output ? await open(values.output, 'wx', 0o600) : null
  let keepFile = false
  let state = 'pending'
  try {
    const response = await fetch(origin + '/api/oauth/clients', {
      ...request,
      signal: AbortSignal.timeout(20_000),
      method: 'POST',
      headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
      body: JSON.stringify({ name, description: values.description, redirectUris, clientType, oidcMode, oidcFields }),
    })
    if (!response.ok) {
      if (response.status < 500) state = 'rejected'
      const detail = await response.json().catch(() => null)
      throw new Error('Registration returned HTTP ' + response.status + (detail?.error ? ' (' + detail.error + ')' : ''))
    }
    const { client, clientSecret } = await response.json()
    if (response.status !== 201 || !client?.clientId ||
      (clientType === 'confidential' && typeof clientSecret !== 'string')) {
      throw new Error('Unexpected registration response.')
    }
    const result = { ...client, issuer, discovery }
    if (file) {
      await file.writeFile(JSON.stringify({ ...result, clientSecret }, null, 2) + '\n')
      await file.sync()
      keepFile = true
    }
    state = 'complete'
    process.stdout.write(JSON.stringify(result) + '\n')
  } catch (error) {
    if (state === 'pending') {
      throw new Error('Registration outcome is uncertain. Check /admin/apps before retrying and reset the secret if needed.', { cause: error })
    }
    throw error
  } finally {
    if (file) {
      await file.close()
      if (!keepFile) await unlink(values.output)
    }
  }
}

main().catch(error => {
  console.error(error.message)
  process.exitCode = 1
})
