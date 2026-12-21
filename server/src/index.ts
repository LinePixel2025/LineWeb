import express from 'express'
import cors from 'cors'
import helmet from 'helmet'
import compression from 'compression'
import http from 'http'
import path from 'path'
import fs from 'fs'
import { createHash } from 'crypto'
import { fileURLToPath } from 'url'
import { config } from './config/index.js'
import authRoutes from './routes/auth.js'
import postRoutes from './routes/posts.js'
import pageRoutes from './routes/pages.js'
import commentRoutes from './routes/comments.js'
import userRoutes from './routes/users.js'
import deviceRoutes from './routes/devices.js'
import statsRoutes from './routes/stats.js'
import avatarRoutes from './routes/avatar.js'
import healthRoutes, { healthSyncHandlers } from './routes/health.js'
import aiRoutes from './routes/ai.js'
import oidcRoutes from './routes/oidc.js'
import oauthRoutes from './routes/oauth.js'
import personalSpaceRoutes from './routes/personalSpace.js'
import { updateFeed, updateAdmin } from './routes/updates.js'
import { featuresRouter, adminFeaturesRouter } from './routes/features.js'
import { announcementsRouter, adminAnnouncementsRouter } from './routes/announcements.js'
import { proxyApiRouter, proxyHttpRouter } from './routes/webProxy.js'
import { proxyAdminRouter } from './routes/proxyAdmin.js'
import { webProxyWsHttpRouter } from './services/webProxyWsHttp.js'
import { startProxyStatsFlusher } from './services/proxyStats.js'
import { refreshProxyBlacklist } from './services/proxyBlacklist.js'
import { authenticate } from './middleware/auth.js'
import { ipHardLimiter, userApiLimiter } from './middleware/rateLimits.js'
import { requireFeature } from './middleware/featureGuard.js'
import { errorHandler } from './middleware/errorHandler.js'
import { initStorageTunnel, isNodeConnected } from './services/storageTunnel.js'
import { initWebProxyWs } from './services/webProxyWs.js'
import { recordRequest, startTracking } from './services/deviceTracker.js'
import prisma from './lib/prisma.js'

const app = express()
const __filename = fileURLToPath(import.meta.url)
const __dirname = path.dirname(__filename)

function collectInlineScriptHashes(htmlPath: string): string[] {
  try {
    const html = fs.readFileSync(htmlPath, 'utf8')
    const hashes: string[] = []
    const pattern = /<script\b([^>]*)>([\s\S]*?)<\/script>/gi
    let match: RegExpExecArray | null
    while ((match = pattern.exec(html)) !== null) {
      const attrs = match[1] ?? ''
      const body = match[2] ?? ''
      if (/\bsrc\s*=/i.test(attrs) || body.trim().length === 0) continue
      const hash = `'sha256-${createHash('sha256').update(body).digest('base64')}'`
      if (!hashes.includes(hash)) hashes.push(hash)
    }
    return hashes
  } catch {
    return []
  }
}

const productionScriptHashes = process.env.NODE_ENV === 'production'
  ? collectInlineScriptHashes(path.join(__dirname, '../../client/dist/index.html'))
  : []

app.use(helmet({
  contentSecurityPolicy: {
    directives: {
      upgradeInsecureRequests: null,
      defaultSrc: ["'self'"],
      scriptSrc: process.env.NODE_ENV === 'production'
        ? ["'self'", ...productionScriptHashes]
        : ["'self'", "'unsafe-inline'", "'unsafe-eval'", "'blob:'"],
      styleSrc: ["'self'", "'unsafe-inline'", 'https://fonts.googleapis.com'],
      imgSrc: ["'self'", 'data:', 'blob:', 'https:'],
      mediaSrc: ["'self'", 'https:', 'http:', 'data:', 'blob:'],
      connectSrc: ["'self'", 'https:', 'http:', 'ws:', 'wss:'],
      fontSrc: ["'self'", 'data:', 'https://fonts.gstatic.com', 'https://fonts.googleapis.com'],
      objectSrc: ["'none'"],
      baseUri: ["'self'"],
      frameAncestors: ["'none'"],
    },
  },
  crossOriginEmbedderPolicy: false,
  crossOriginResourcePolicy: { policy: 'cross-origin' },
  strictTransportSecurity: false,
}))

app.use('/oidc', ipHardLimiter, express.urlencoded({ extended: false, limit: '16kb' }), oidcRoutes)

app.use(cors({
  origin: process.env.NODE_ENV === 'production' ? false : config.corsOrigin,
  credentials: true,
  methods: ['GET', 'POST', 'PUT', 'DELETE', 'OPTIONS'],
  allowedHeaders: ['Content-Type', 'Authorization'],
}))

app.use(compression({
  threshold: '2kb',
  filter: (req, _res) =>
    !req.originalUrl.includes('/proxy')
    && !req.originalUrl.includes('/ai/write/draft'),
}))

app.set('trust proxy', 1)
app.use('/api', express.json({ limit: '1mb' }))
app.use('/api', express.urlencoded({ limit: '1mb', extended: true }))
app.use('/api', ipHardLimiter)
app.use('/api', (req, _res, next) => {
  recordRequest(req)
  next()
})

app.post('/api/health/sync', ...healthSyncHandlers)
app.use('/api/updates', updateFeed)

const publicApiPaths = new Set([
  '/auth/login',
  '/auth/register',
  '/health',
  '/version',
  '/oauth/token',
  '/oauth/revoke',
  '/features',
])

app.use('/api', (req, res, next) => {
  const requestPath = req.path.length > 1 && req.path.endsWith('/') ? req.path.slice(0, -1) : req.path
  if (publicApiPaths.has(requestPath)) {
    next()
    return
  }
  res.set('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate')
  res.set('Pragma', 'no-cache')
  res.set('Expires', '0')
  res.set('ETag', '')
  authenticate(req, res, next)
})

app.use('/api', userApiLimiter)

app.use('/api/features', featuresRouter)
app.use('/api/admin/features', adminFeaturesRouter)
app.use('/api/announcements', announcementsRouter)
app.use('/api/admin/announcements', adminAnnouncementsRouter)
app.use('/api/posts', requireFeature('posts'), postRoutes)
app.use('/api/pages', requireFeature('pages'), pageRoutes)
app.use('/api/comments', requireFeature('comments'), commentRoutes)
app.use('/api/stats', statsRoutes)
app.use('/api/auth', authRoutes)
app.use('/api/users', userRoutes)
app.use('/api/devices', deviceRoutes)
app.use('/api/auth/avatar', avatarRoutes)
app.use('/api/health', healthRoutes)
app.use('/api/ai', requireFeature('aiAssistant'), aiRoutes)
app.use('/api/oauth', oauthRoutes)
app.use('/api/updates', updateAdmin)
app.use('/api/personal-space', personalSpaceRoutes)
app.use('/api/proxy', requireFeature('webProxy'), proxyApiRouter)
app.use('/api/proxy/admin', requireFeature('webProxy'), proxyAdminRouter)

app.use('/proxy', proxyHttpRouter)
app.use('/proxy-ws-http', webProxyWsHttpRouter)

app.get('/api', (_req, res) => {
  res.json({
    name: 'LineWeb API',
    version: '2.0.0',
    baseUrl: '/api',
    auth: {
      login: { method: 'POST', path: '/api/auth/login' },
      register: { method: 'POST', path: '/api/auth/register' },
      me: { method: 'GET', path: '/api/auth/me' },
      features: { method: 'GET', path: '/api/features' },
    },
    content: {
      posts: { method: ['GET', 'POST', 'PUT', 'DELETE'], path: '/api/posts' },
      comments: { method: ['GET', 'POST', 'PUT', 'DELETE'], path: '/api/comments' },
      pages: { method: ['GET', 'POST', 'PUT', 'DELETE'], path: '/api/pages' },
    },
    services: {
      health: { method: 'GET', path: '/api/health' },
      version: { method: 'GET', path: '/api/version' },
      oauth: { method: ['GET', 'POST', 'PUT', 'DELETE'], path: '/api/oauth' },
      webProxy: { method: ['GET', 'POST', 'PATCH', 'DELETE'], path: '/api/proxy' },
      personalSpace: { method: ['GET', 'PUT'], path: '/api/personal-space' },
    },
  })
})

app.get('/api/version', (_req, res) => {
  res.json({
    version: process.env.GIT_SHA || 'unknown',
    nodeVersion: process.version,
    nodeEnv: process.env.NODE_ENV || 'development',
    timestamp: new Date().toISOString(),
  })
})

app.get('/api/health', async (_req, res) => {
  const timestamp = new Date().toISOString()
  try {
    await prisma.$queryRaw`SELECT 1`
    res.json({
      status: 'ok',
      db: 'connected',
      storageNode: isNodeConnected() ? 'connected' : 'disconnected',
      timestamp,
    })
  } catch (error) {
    res.status(503).json({
      status: 'degraded',
      db: 'disconnected',
      storageNode: isNodeConnected() ? 'connected' : 'disconnected',
      error: error instanceof Error ? error.message : 'Unknown DB error',
      timestamp,
    })
  }
})

if (process.env.NODE_ENV === 'production') {
  const clientDist = path.join(__dirname, '../../client/dist')
  app.use(express.static(clientDist, {
    maxAge: '1y',
    etag: true,
    immutable: true,
    setHeaders: (res, filePath) => {
      if (filePath.endsWith('.html')) {
        res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate')
      }
    },
  }))
  app.get('*', (req, res) => {
    if (!req.path.startsWith('/api') && !req.path.startsWith('/ws')) {
      res.sendFile(path.join(clientDist, 'index.html'))
    }
  })
}

app.use(errorHandler)

const server = http.createServer(app)
initStorageTunnel(server)
initWebProxyWs(server)

startProxyStatsFlusher()
refreshProxyBlacklist().catch((error) => {
  console.warn('[proxy] 黑名单预热失败:', error instanceof Error ? error.message : error)
})

process.on('unhandledRejection', (reason) => {
  console.error('[Unhandled Rejection]', reason)
})

process.on('uncaughtException', (error) => {
  console.error('[Uncaught Exception]', error)
})

let isShuttingDown = false
const shutdown = (signal: string) => {
  if (isShuttingDown) return
  isShuttingDown = true
  console.log(`[${signal}] 正在关闭服务器...`)
  server.close((error) => {
    if (error) {
      console.error('[Shutdown] HTTP server 关闭失败:', error)
      process.exit(1)
    }
    prisma.$disconnect()
      .then(() => process.exit(0))
      .catch((disconnectError) => {
        console.error('[Shutdown] Prisma 断开失败:', disconnectError)
        process.exit(1)
      })
  })
  setTimeout(() => process.exit(1), 10_000).unref()
}

process.on('SIGTERM', () => shutdown('SIGTERM'))
process.on('SIGINT', () => shutdown('SIGINT'))

startTracking()

const port = config.port
server.listen(port, () => {
  console.log(`✦ LineWeb Server running on port ${port}`)
})
