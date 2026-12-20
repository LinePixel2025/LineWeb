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
import driveRoutes from './routes/drive.js'
import driveFavoritesRoutes from './routes/driveFavorites.js'
import deviceRoutes from './routes/devices.js'
import statsRoutes from './routes/stats.js'
import avatarRoutes from './routes/avatar.js'
import healthRoutes, { healthSyncHandlers } from './routes/health.js'
import aiRoutes from './routes/ai.js'
import aiChatRoutes from './routes/aiChat.js'
import oidcRoutes from './routes/oidc.js'
import oauthRoutes from './routes/oauth.js'
import chatRoutes from './routes/chat.js'
import chatXmppRoutes from './routes/chatXmpp.js'
import adminChatRoutes from './routes/adminChat.js'
import chatUploadsRoutes from './routes/chatUploads.js'
import gameRoutes from './routes/games.js'
import gameStatsRoutes from './routes/gameStats.js'
import pointsRoutes from './routes/points.js'
import farmRoutes from './routes/farm.js'
import petsRoutes from './routes/pets.js'
import raidPvpRoutes from './routes/raidPvp.js'
import personalSpaceRoutes from './routes/personalSpace.js'
import readerRoutes from './routes/reader.js'
import { updateFeed, updateAdmin } from './routes/updates.js'
import musicRoutes from './routes/music.js'
import stockRoutes from './routes/stocks.js'
import bankRoutes from './routes/bank.js'
import companyRoutes from './routes/company.js'
import adminCompanyRoutes from './routes/adminCompany.js'
import crisisRoutes from './routes/crisis.js'
import adminCrisisRoutes from './routes/adminCrisis.js'
import lotteryRoutes from './routes/lottery.js'
import themeRoutes from './routes/themes.js'
import adminPointsRoutes from './routes/adminPoints.js'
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
import { requireCrisisSettled } from './middleware/crisisGuard.js'
import { requireChatNotBanned } from './middleware/chatBanGuard.js'
import { errorHandler } from './middleware/errorHandler.js'
import { initStorageTunnel, isNodeConnected } from './services/storageTunnel.js'
import { initChatHub } from './services/chatHub.js'
import { initChatWsGateway } from './services/chatWsGateway.js'
import { initWebProxyWs } from './services/webProxyWs.js'
import { settleExpiredRedPackets } from './services/redPacketService.js'
import { runDailyDividend } from './services/crisisDividendService.js'
import { startBigGroupSync, stopBigGroupSync } from './services/bigGroup.js'
import { startNekoAccountSync, stopNekoAccountSync } from './services/nekoAccountSync.js'
import { startLineWebBigGroupSync, stopLineWebBigGroupSync } from './services/nekoBigGroup.js'
import { startGameSweeper } from './services/gameService.js'
import { startStockEventEngine, stopStockEventEngine } from './services/stockEventService.js'
import { initPetBattleBusy, startPetBattleSweeper, stopPetBattleSweeper } from './services/petBattleService.js'
import { recomputeAllLeaderTitles } from './services/gameLeaderTitleService.js'
import { syncDriveFiles } from './services/storageSync.js'
import { deduplicateDriveFiles } from './services/dedupDriveFiles.js'
import { ensureFTSTable } from './services/ftsSearch.js'
import { runStartupMigrations } from './services/systemMigrations.js'
import { recordRequest, startTracking } from './services/deviceTracker.js'
import prisma from './lib/prisma.js'

const app = express()
const __filename = fileURLToPath(import.meta.url)
const __dirname = path.dirname(__filename)

/**
 * 生产 CSP 只允许同源脚本；Vite plugin-legacy 会在 index.html 注入几段
 * 浏览器探测 / SystemJS 引导的内联脚本。这里在启动时按构建产物算出它们的
 * sha256，写进 script-src，旧内核的 legacy 包才能在不放开 unsafe-inline 的前提下加载。
 */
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
      const digest = createHash('sha256').update(body).digest('base64')
      const hash = `'sha256-${digest}'`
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

// === 安全中间件 ===
// helmet 设置安全 HTTP 头：CSP、X-Content-Type-Options、X-Frame-Options、HSTS 等
app.use(helmet({
  contentSecurityPolicy: {
    directives: {
      upgradeInsecureRequests: null,  // 无 HTTPS 时禁用，否则浏览器强制升级 HTTP → HTTPS
      defaultSrc: ["'self'"],
      scriptSrc: process.env.NODE_ENV === 'production'
        ? ["'self'", ...productionScriptHashes]
        : ["'self'", "'unsafe-inline'", "'unsafe-eval'", "'blob:'"],
      styleSrc: ["'self'", "'unsafe-inline'", 'https://fonts.googleapis.com'],
      imgSrc: ["'self'", 'data:', 'blob:', 'https:'],
      // mediaSrc 允许外链音视频：网易云音乐播放地址为网易 CDN 直连（音频流量不经服务器）。
      // data:/blob: 供播放器的「静音片段解锁」使用（iOS Safari 只允许在手势任务里 play()，
      // 点歌后要等接口返回，因此先用极短的 data: 音频解锁该 <audio> 元素）。
      mediaSrc: ["'self'", 'https:', 'http:', 'data:', 'blob:'],
      // connectSrc 需允许 ws/wss：聊天实时推送走 /ws/chat
      connectSrc: ["'self'", 'https:', 'http:', 'ws:', 'wss:'],
      fontSrc: ["'self'", 'data:', 'https://fonts.gstatic.com', 'https://fonts.googleapis.com'],
      objectSrc: ["'none'"],
      baseUri: ["'self'"],
      frameAncestors: ["'none'"],
    },
  },
  crossOriginEmbedderPolicy: false,  // 避免阻塞壁纸代理跨域资源
  crossOriginResourcePolicy: { policy: 'cross-origin' },
  strictTransportSecurity: false,  // 无 HTTPS 时禁用 HSTS，避免浏览器缓存 HTTPS 重定向
}))

// Protocol endpoints have separate CORS rules and never use the account API's session.
app.use('/oidc', ipHardLimiter, express.urlencoded({ extended: false, limit: '16kb' }), oidcRoutes)

// CORS — 生产环境同源（不反射任意源），开发环境允许 Vite dev server
app.use(cors({
  origin: process.env.NODE_ENV === 'production'
    ? false  // 同源：Express 直接 serve 前端，无需 CORS
    : config.corsOrigin,
  credentials: true,
  methods: ['GET', 'POST', 'PUT', 'DELETE', 'OPTIONS'],
  allowedHeaders: ['Content-Type', 'Authorization'],
}))

// 压缩响应 — compression supports gzip/deflate/brotli based on Accept-Encoding
// 跳过 /proxy、/download（流式）、/ai/write/draft 与 /ai-chat/messages（SSE 不能被压缩缓冲）
// 以及聊天/AI 对话图片（/chat/messages/:id/image、/ai-chat/images/:id/image）：
// WebP 本身已压缩，再 gzip 只会浪费 CPU，并让响应变成 chunked（丢失 Content-Length）。
app.use(compression({
  threshold: '2kb',
  // 注意：filter 在响应头阶段执行，此时 Express 挂载路由会把 req.path 剥成路由内相对路径
  // （如 /messages/17/image），因此这里用 req.originalUrl（保留完整路径与查询串）。
  filter: (req, _res) =>
    !req.originalUrl.includes('/proxy')
    && !req.originalUrl.includes('/download')
    && !req.originalUrl.includes('/ai/write/draft')
    && !req.originalUrl.includes('/ai-chat/messages')
    && !req.originalUrl.includes('/chat/uploads')
    && !req.originalUrl.includes('/chat/avatars')
    && !req.originalUrl.includes('/chat/xmpp/http-poll')
    && !/\/chat\/messages\/\d+\/image(\?|$)/.test(req.originalUrl)
    && !/\/ai-chat\/images\/\d+\/image(\?|$)/.test(req.originalUrl)
    // 阅读器书籍/封面（二进制 + WebP 不可变内容，且书籍可能很大）
    && !/\/reader\/books\/\d+\/(file|cover)(\?|$)/.test(req.originalUrl)
    // 音乐音频中转 / 封面中转：必须保留 Content-Length 与 Content-Range，Range/seek 才有效
    && !/\/music\/(stream|image)(\?|$)/.test(req.originalUrl),
}))

app.set('trust proxy', 1)  // 信任反向代理，用于 rate-limiter 正确获取客户端 IP

// Body 解析 — 仅对 /api 路径启用，避免静态文件请求触发不必要的 JSON/URL 解析
app.use('/api', express.json({ limit: '1mb' }))
app.use('/api', express.urlencoded({ limit: '1mb', extended: true }))

// === 全局限流（分层）===
// 认证前：IP 防滥用硬上限；认证后：按用户可配置的业务限额（管理员豁免）。
// 高频端点（游戏 sync/move/presence、XMPP 长轮询）由路由内限流接管。
app.use('/api', ipHardLimiter)

// 设备追踪中间件 — 记录所有 API 请求来源
app.use('/api', (req, _res, next) => {
  recordRequest(req)
  next()
})

// Health sync has its own bearer credential and user-level guards.
app.post('/api/health/sync', ...healthSyncHandlers)

// 全局认证中间件 — 除精确公开路径外，所有 API 请求必须携带账号登录令牌
// 注意：req.path 在 /api 中间件中不含 /api 前缀（如 /auth/login 而非 /api/auth/login）
// 只保留登录/注册、运维探针、OAuth 应用侧匿名入口与公开功能开关。
// Public downloads and app-specific publishing use separate credentials.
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
  const path = req.path.length > 1 && req.path.endsWith('/') ? req.path.slice(0, -1) : req.path
  if (publicApiPaths.has(path)) {
    next()
    return
  }
  // 禁止浏览器缓存认证 API 的响应（避免 304 导致显示旧数据）
  res.set('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate')
  res.set('Pragma', 'no-cache')
  res.set('Expires', '0')
  // 禁用 Express 自动生成的 ETag，防止浏览器条件请求命中 304
  res.set('ETag', '')
  authenticate(req, res, next)
})

// 认证后按用户限流（管理员与 apiRateLimit=0 的用户跳过；公开路径没有 req.user 时跳过）
app.use('/api', userApiLimiter)

// Lineweb 危机封锁：未按时上缴总资产约 50% 的账号，除「税单 + 筹钱查账」端点外一律 403。
// 必须在所有 requireFeature 之前，且早于各路由内部鉴权，否则被封锁用户仍能继续玩。
app.use('/api', requireCrisisSettled())

// Routes / 功能开关
app.use('/api/features', featuresRouter)
app.use('/api/admin/features', adminFeaturesRouter)
// 站点公告（LineWeb 自有，与 neko 群公告无关）：登录用户只读，管理员在 /api/admin/announcements 维护
app.use('/api/announcements', announcementsRouter)
app.use('/api/admin/announcements', adminAnnouncementsRouter)
app.use('/api/posts', requireFeature('posts'), postRoutes)
app.use('/api/pages', requireFeature('pages'), pageRoutes)
app.use('/api/comments', requireFeature('comments'), commentRoutes)
app.use('/api/stats', statsRoutes)
app.use('/api/auth', authRoutes)
app.use('/api/users', userRoutes)
app.use('/api/drive', requireFeature('drive'), driveRoutes)
app.use('/api/drive/favorites', requireFeature('drive'), driveFavoritesRoutes)
app.use('/api/devices', deviceRoutes)
app.use('/api/auth/avatar', avatarRoutes)
app.use('/api/health', healthRoutes)
app.use('/api/ai', requireFeature('aiAssistant'), aiRoutes)
app.use('/api/ai-chat', requireFeature('aiChat'), aiChatRoutes)
app.use('/api/oauth', oauthRoutes)
// 聊天已迁移到 neko XMPP：/api/chat/xmpp/* 必须在 /api/chat 之前挂载（前缀更长）
// 聊天封禁（chat:manage 维护）在功能开关之后拦截，管理员不受影响
app.use('/api/chat/xmpp', requireFeature('chat'), requireChatNotBanned(), chatXmppRoutes)
app.use('/api/chat', requireFeature('chat'), requireChatNotBanned(), chatRoutes)
// 聊天治理（封禁 / 解封，需 chat:manage）
app.use('/api/admin/chat', adminChatRoutes)
app.use('/api/game-stats', requireFeature('games'), gameStatsRoutes)
app.use('/api/games', requireFeature('gamesOnline'), gameRoutes)
// 统一积分体系（全游戏共用余额 / 排行榜 / 称号与表情包商店）
app.use('/api/points', pointsRoutes)
// 开心农场（种菜 / 偷菜 / 扩建），受 farm 功能开关控制
app.use('/api/farm', requireFeature('farm'), farmRoutes)
// 宠物（召唤 / 照顾 / 换装 / 升级），受 pet 功能开关控制
app.use('/api/pets/raid/pvp', requireFeature('pet'), raidPvpRoutes)
app.use('/api/pets', requireFeature('pet'), petsRoutes)
// 小说阅读器（上传 EPUB/TXT 在线阅读 + 进度同步），受 reader 功能开关控制
app.use('/api/reader', requireFeature('reader'), readerRoutes)
app.use('/api/updates', updateAdmin)
// 网易云音乐（搜索 / 播放 / 扫码绑定个人账号），受 music 功能开关控制
app.use('/api/music', requireFeature('music'), musicRoutes)
// 个人空间（管理员私人服务：空间名 + RustDesk 远程桌面配置，每管理员数据互相隔离，需 personal:manage 能力）
app.use('/api/personal-space', personalSpaceRoutes)
// 模拟股市（行情只读 + 积分交易 + 分红 / 新闻事件 / 成交记录），受 stock 功能开关控制
app.use('/api/stocks', requireFeature('stock'), stockRoutes)
// 银行系统（活期 / 定期存款 + 基金投资，利息惰性结算 / NAV 当日确定），受 bank 功能开关控制
app.use('/api/bank', requireFeature('bank'), bankRoutes)
// 公司（3–7 人组织：限量货栈 / 资金池 / 成员放贷 / 营业额换危机减免），受 company 功能开关控制
app.use('/api/company', requireFeature('company'), companyRoutes)
// 公司管理（总览 / 参数 / 强制解散，需 points:manage 能力，与危机管理同口径）
app.use('/api/admin/company', adminCompanyRoutes)
// 积分抽奖（种子 / 肥料 / 积分 / 稀有装扮，10 抽保底），受 lottery 功能开关控制
app.use('/api/lottery', requireFeature('lottery'), lotteryRoutes)
// LineWeb 主题（积分兑换 / 佩戴 / 全站生效），受 theme 功能开关控制
app.use('/api/themes', requireFeature('theme'), themeRoutes)
// 积分体系管理（规则 / 商店 / 用户调分，需 points:manage 能力）
app.use('/api/admin/points', adminPointsRoutes)
// Lineweb 危机（每人滚动上缴总资产约 50% → 公共银行只进不出；不挂功能开关，开关在危机参数里）
app.use('/api/crisis', crisisRoutes)
// 危机管理（参数 / 公共银行总览 / 手动触发到期，需 points:manage 能力）
app.use('/api/admin/crisis', adminCrisisRoutes)
// 网页反代：站点管理（需登录令牌）
app.use('/api/proxy', requireFeature('webProxy'), proxyApiRouter)
// 网页反代管理（黑名单 / 统计排名 / 排队赦免，需 proxy:manage 能力）
app.use('/api/proxy/admin', requireFeature('webProxy'), proxyAdminRouter)

// === 网页反代（同源代理，Cookie 会话认证）— 必须在静态资源 / SPA fallback 之前 ===
app.use('/proxy', proxyHttpRouter)
// 网页反代 WebSocket over HTTP 桥（无 WS / WS 被阻断设备的降级通道，同样 Cookie 会话认证）
// 路径含 /proxy，compression 过滤器已自动跳过；body 由路由自读（不挂 /api 解析）
app.use('/proxy-ws-http', webProxyWsHttpRouter)

// API 自描述端点 — 列出所有可用路由
app.get('/api', (_req, res) => {
  res.json({
    name: 'LineWeb API',
    version: '1.0.0',
    baseUrl: '/api',
    auth: {
      login: { method: 'POST', path: '/api/auth/login', auth: 'public', description: '账号登录，返回访问令牌（可选 rememberDays 申请最多 90 天有效期）' },
      register: { method: 'POST', path: '/api/auth/register', auth: 'public', description: '提交注册申请（pending，等待管理员审核；不返回 token）' },
      me: { method: 'GET', path: '/api/auth/me', auth: true, description: '获取当前用户信息（含角色、status 与 capabilities 能力清单）' },
      features: { method: 'GET', path: '/api/features', auth: 'public', description: '公开功能开关（缺失 key 默认开启；管理员始终可访问被关闭功能）' },
      settings: { method: 'PUT', path: '/api/auth/settings', auth: true, description: '更新用户设置' },
      avatarUpload: { method: 'POST', path: '/api/auth/avatar', auth: true, description: '上传/更新头像 (multipart/form-data)' },
      avatarGet: { method: 'GET', path: '/api/auth/avatar', auth: true, description: '获取当前用户头像' },
      avatarGetById: { method: 'GET', path: '/api/auth/avatar/:userId', auth: true, description: '获取指定用户头像（需登录）' },
      avatarDelete: { method: 'DELETE', path: '/api/auth/avatar', auth: true, description: '删除头像' },
    },
    posts: {
      list: { method: 'GET', path: '/api/posts?page=&limit=', auth: true, description: '文章列表（需认证）' },
      detail: { method: 'GET', path: '/api/posts/:slug', auth: true, description: '按 slug 获取文章（需认证）' },
      adminAll: { method: 'GET', path: '/api/posts/admin/all?page=&limit=', auth: 'admin', description: '管理：所有文章列表' },
      adminDetail: { method: 'GET', path: '/api/posts/admin/:id', auth: 'admin', description: '管理：按 ID 获取文章' },
      create: { method: 'POST', path: '/api/posts', auth: 'admin', description: '创建文章' },
      update: { method: 'PUT', path: '/api/posts/:id', auth: 'admin', description: '更新文章' },
      delete: { method: 'DELETE', path: '/api/posts/:id', auth: 'admin', description: '删除文章' },
    },
    comments: {
      listByPost: { method: 'GET', path: '/api/comments?postId=', auth: true, description: '按文章获取评论列表（需认证）' },
      treeByPost: { method: 'GET', path: '/api/comments/post/:postId', auth: true, description: '按文章获取评论树（需认证）' },
      create: { method: 'POST', path: '/api/comments', auth: true, description: '发表评论' },
      adminPosts: { method: 'GET', path: '/api/comments/admin/posts', auth: 'admin', description: '管理：有评论的文章列表' },
      adminPostDetail: { method: 'GET', path: '/api/comments/admin/post/:postId', auth: 'admin', description: '管理：文章全部评论' },
      update: { method: 'PUT', path: '/api/comments/:id', auth: 'admin', description: '编辑评论' },
      delete: { method: 'DELETE', path: '/api/comments/:id', auth: 'admin', description: '删除评论' },
    },
    pages: {
      featured: { method: 'GET', path: '/api/pages/featured', auth: true, description: '获取所有 featured 页面（需认证）' },
      bySlug: { method: 'GET', path: '/api/pages/slug/:slug', auth: true, description: '按 slug 获取页面（需认证）' },
      list: { method: 'GET', path: '/api/pages?page=&limit=', auth: 'admin', description: '管理：页面列表（分页）' },
      create: { method: 'POST', path: '/api/pages', auth: 'admin', description: '创建页面' },
      detail: { method: 'GET', path: '/api/pages/:id', auth: 'admin', description: '管理：按 ID 获取页面' },
      update: { method: 'PUT', path: '/api/pages/:id', auth: 'admin', description: '更新页面' },
      delete: { method: 'DELETE', path: '/api/pages/:id', auth: 'admin', description: '删除页面' },
    },
    drive: {
      list: { method: 'GET', path: '/api/drive/files?parentId=&page=&limit=', auth: 'drive', description: '文件列表（分页，文件夹优先）' },
      detail: { method: 'GET', path: '/api/drive/files/:id', auth: 'drive', description: '文件/文件夹详情' },
      search: { method: 'GET', path: '/api/drive/search?q=', auth: 'drive', description: '搜索文件（最多 50 条）' },
      createFolder: { method: 'POST', path: '/api/drive/folders', auth: 'drive', description: '创建文件夹' },
      createFolderCompat: { method: 'POST', path: '/api/drive/files', auth: 'drive', description: '创建文件夹（兼容路径）' },
      upload: { method: 'POST', path: '/api/drive/upload', auth: 'drive', description: '上传文件（multipart/form-data）' },
      download: { method: 'GET', path: '/api/drive/download/:id', auth: 'drive', description: '下载文件（流式）' },
      downloadAlt: { method: 'GET', path: '/api/drive/files/:id/download', auth: 'drive', description: '下载文件（兼容路径）' },
      rename: { method: 'PUT', path: '/api/drive/files/:id', auth: 'drive', description: '重命名/移动文件' },
      delete: { method: 'DELETE', path: '/api/drive/files/:id', auth: 'drive', description: '删除文件/文件夹（递归）' },
      sync: { method: 'POST', path: '/api/drive/sync', auth: 'drive', description: '手动触发文件同步' },
    },
    users: {
      list: { method: 'GET', path: '/api/users?page=&limit=&status=', auth: 'admin', description: '用户列表（分页；status=pending|active|rejected；附带 counts）' },
      pendingCount: { method: 'GET', path: '/api/users/pending-count', auth: 'admin', description: '待审核数量' },
      detail: { method: 'GET', path: '/api/users/:id', auth: 'admin', description: '用户详情' },
      update: { method: 'PUT', path: '/api/users/:id', auth: 'admin', description: '更新用户（角色/密码）' },
      status: { method: 'PUT', path: '/api/users/:id/status', auth: 'admin', description: '审核用户 { status: active | rejected }（拒绝会使旧 token 立即失效）' },
      rateLimit: { method: 'PUT', path: '/api/users/:id/rate-limit', auth: 'admin', description: '设置全局 API 限额 { apiRateLimit: 0–100000 }（0 = 不限；管理员恒不受限）' },
      driveAccess: { method: 'PUT', path: '/api/users/:id/drive-access', auth: 'admin', description: '切换网盘访问权限' },
      avatarSet: { method: 'PUT', path: '/api/users/:id/avatar', auth: 'admin', description: '管理员设置用户头像 (multipart/form-data)' },
      delete: { method: 'DELETE', path: '/api/users/:id', auth: 'admin', description: '删除用户' },
    },
    devices: {
      list: { method: 'GET', path: '/api/devices', auth: 'admin', description: '设备监控列表' },
    },
    stats: {
      dashboard: { method: 'GET', path: '/api/stats', auth: 'admin', description: 'Dashboard 统计汇总' },
      public: { method: 'GET', path: '/api/stats/public', auth: true, description: '站点统计（文章/用户/评论/页面数量；需登录）' },
    },
    apiKeys: '已废弃 —— LineWeb 只使用账号登录令牌访问全部端点，不再提供 API Key。',
    announcements: {
      list: { method: 'GET', path: '/api/announcements', auth: true, description: '站点公告（LineWeb 自有，仅返回生效公告；含 requireAck 与本人 acknowledgedAt）' },
      ack: { method: 'POST', path: '/api/announcements/:id/ack', auth: true, description: '确认已知晓公告（只写自己的确认记录，幂等）' },
      adminList: { method: 'GET', path: '/api/admin/announcements', auth: 'admin', description: '管理：全部站点公告' },
      create: { method: 'POST', path: '/api/admin/announcements', auth: 'admin', description: '管理：发布公告 { title, content, level, isActive, isPinned, requireAck }' },
      update: { method: 'PUT', path: '/api/admin/announcements/:id', auth: 'admin', description: '管理：修改公告' },
      delete: { method: 'DELETE', path: '/api/admin/announcements/:id', auth: 'admin', description: '管理：删除公告' },
    },

    health: {
      screenTime: { method: 'GET', path: '/api/health/screen-time', auth: true, description: '获取今日屏幕时间' },
      sync: { method: 'POST', path: '/api/health/sync', auth: 'health:sync', description: '使用统一登录签发的专用凭证同步每日累计时长' },
      screenTimeRange: { method: 'GET', path: '/api/health/screen-time/range?from=&to=', auth: true, description: '获取日期范围内的屏幕时间历史' },
      push: { method: 'POST', path: '/api/health/push', auth: true, description: '推送屏幕时间（设备登录后的同一令牌）' },
      dailyGoal: { method: 'GET', path: '/api/health/daily-goal', auth: true, description: '获取今日使用目标' },
      setDailyGoal: { method: 'PUT', path: '/api/health/daily-goal', auth: true, description: '设置今日使用目标' },
    },
    system: {
      health: { method: 'GET', path: '/api/health', auth: 'public', description: '服务健康检查（公开端点之一）' },
      apiIndex: { method: 'GET', path: '/api', auth: true, description: 'API 端点列表（需认证）' },
      authMethods: '全站业务端点默认需要登录：POST /api/auth/login → Authorization: Bearer <token>。权限由账号角色的 capabilities 决定（admin 自动拥有全部能力）。公开端点仅登录/注册、/api/features、/api/health、/api/version、OAuth token/revoke。第三方应用请改用 OAuth 2.0 授权码 + PKCE 流程（见 docs/app-auth-api.md），应用令牌只能访问白名单端点。',
    },
    oauth: {
      token: { method: 'POST', path: '/api/oauth/token', auth: 'public', description: '授权码换令牌 / 刷新令牌轮换（支持 PKCE，JSON 或表单编码）' },
      revoke: { method: 'POST', path: '/api/oauth/revoke', auth: 'public', description: '撤销刷新令牌' },
      authorizeContext: { method: 'GET', path: '/api/oauth/authorize-context?client_id=&redirect_uri=&scope=&state=', auth: true, description: '授权页读取应用信息与权限清单（校验回调地址与账号能力）' },
      authorize: { method: 'POST', path: '/api/oauth/authorize', auth: true, description: '用户同意或拒绝授权，返回跳转地址（授权码由服务端签发）' },
      grantsList: { method: 'GET', path: '/api/oauth/grants', auth: true, description: '当前用户已授权的应用列表' },
      grantsRevoke: { method: 'DELETE', path: '/api/oauth/grants/:id', auth: true, description: '撤销某应用的授权（令牌立即失效）' },
      clientsList: { method: 'GET', path: '/api/oauth/clients', auth: 'app:manage', description: '管理：第三方应用列表' },
      clientsCreate: { method: 'POST', path: '/api/oauth/clients', auth: 'app:manage', description: '管理：注册应用（密钥仅返回一次）' },
      clientsUpdate: { method: 'PUT', path: '/api/oauth/clients/:id', auth: 'app:manage', description: '管理：更新 / 停用应用' },
      clientsResetSecret: { method: 'POST', path: '/api/oauth/clients/:id/secret', auth: 'app:manage', description: '管理：重置应用密钥（仅返回一次）' },
      clientsDelete: { method: 'DELETE', path: '/api/oauth/clients/:id', auth: 'app:manage', description: '管理：删除应用（授权一并撤销）' },
      flow: '授权码 + PKCE：应用跳转 /authorize?client_id&redirect_uri&scope&state&code_challenge → 用户登录并同意 → 回调带回一次性 code → 应用用 code + code_verifier 调用 /api/oauth/token 换取 access_token（1 小时）与 refresh_token（30 天，每次刷新轮换）。应用令牌是作用域令牌（role=app），只能访问白名单端点，无法获得任何管理能力。',
    },
    webProxy: {
      note: '网页反代：输入目标网站域名即可在 LineWeb 内打开。站点与登录态（Cookie 罐）按账号保存在服务端，换设备不掉登录；浏览器只持有 httpOnly 的 lw_proxy 会话 Cookie（type=proxy，无法调用任何 /api）。HTML/CSS 由服务端重写，注入引导脚本接管 fetch/XHR/WebSocket/EventSource/document.cookie/localStorage，并可折叠地常驻 LineWeb 标识。',
      sites: { method: 'GET', path: '/api/proxy/sites', auth: true, description: '我的反代站点（含 cookieCount / lastVisitedAt；每账号上限 60）' },
      create: { method: 'POST', path: '/api/proxy/sites', auth: true, description: '添加站点 { url, name? }（只允许公开 http/https，内网地址拒绝；重复返回 409 + 已有 site）' },
      rename: { method: 'PATCH', path: '/api/proxy/sites/:id', auth: true, description: '重命名 { name }' },
      remove: { method: 'DELETE', path: '/api/proxy/sites/:id', auth: true, description: '删除站点及保存的登录态' },
      clearCookies: { method: 'DELETE', path: '/api/proxy/sites/:id/cookies', auth: true, description: '清除该站点的服务端登录态' },
      open: { method: 'POST', path: '/api/proxy/sites/:id/open', auth: true, description: '签发 7 天反代会话 Cookie 并返回 iframe 地址 /proxy/<id>/' },
      proxy: '同源反代入口：/proxy/<siteId>/*（lw_proxy Cookie 认证，服务端补 Cookie、改写 HTML/CSS、跟随跨域跳转；10MB 上传上限）',
      media: '同源媒体代理：/proxy/<siteId>/__lw_media__/<scheme>/<host>/<path>（跨域视频/音频/HLS 分片与播放列表，流式回传并保留 Range/206；只放行媒体类型，HTML/JS/CSS 一律 415）',
      ws: 'WebSocket 中继：/proxy-ws/<siteId>/*，上游不可达时直接拒绝升级，由站点自身的轮询降级接管。',
    },
    gameStats: {
      list: { method: 'GET', path: '/api/game-stats', auth: true, description: '当前账号全部游戏战绩（导入标记 + 聚合行）' },
      result: { method: 'POST', path: '/api/game-stats/result', auth: true, description: '单机一局上报（120 次/5min；服务端白名单合并；需 gamesSingle）' },
      import: { method: 'POST', path: '/api/game-stats/import', auth: true, description: '旧 localStorage 战绩一次性合并（幂等；空数组也会置位）' },
      leaderboard: { method: 'GET', path: '/api/game-stats/leaderboard?game=&variant=&limit=&page=', auth: true, description: '站内排行榜（单机/联机分开；扫雷按最短用时，胜负型按胜场；附带玩家称号）' },
    },
    points: {
      note: '统一积分：所有游戏共用同一余额；单机上报与联机结算都会按管理员配置发放/扣除积分，每日正收益有上限。',
      me: { method: 'GET', path: '/api/points/me', auth: true, description: '余额 / 累计获得 / 排名 / 佩戴称号 / 已购商品 key' },
      ledger: { method: 'GET', path: '/api/points/ledger?limit=&page=', auth: true, description: '积分流水（倒序）' },
      leaderboard: { method: 'GET', path: '/api/points/leaderboard?metric=balance|earned', auth: true, description: '积分排行榜（余额 / 累计获得），带称号' },
      shop: { method: 'GET', path: '/api/points/shop', auth: true, description: '积分商店（称号 / 表情包）与已购状态' },
      buy: { method: 'POST', path: '/api/points/shop/:id/buy', auth: true, description: '花积分购买（称号首次购买自动佩戴）' },
      equip: { method: 'POST', path: '/api/points/shop/:id/equip', auth: true, description: '佩戴商店称号；POST /api/points/leader-titles/:id/equip 佩戴单机榜一传说称号；DELETE /api/points/equipped-title 取消佩戴（清空两者）' },
    },
    farm: {
      note: '开心农场：需 games 总开关与 farm 子开关；初始 6 块地，用积分扩建至最多 18 块。',
      view: { method: 'GET', path: '/api/farm', auth: true, description: '我的农场（地块 / 库存 / 作物目录 / 积分 / 偷菜额度）' },
      create: { method: 'POST', path: '/api/farm/create', auth: true, description: '开荒并领取新手种子、肥料与开荒积分' },
      buy: { method: 'POST', path: '/api/farm/shop', auth: true, description: '购买种子/肥料 { type:"seed"|"fertilizer", key, count }' },
      plot: { method: 'POST', path: '/api/farm/plots/:index/plant|fertilize|harvest|clear', auth: true, description: '种植 / 施肥 / 收获 / 铲除' },
      expand: { method: 'POST', path: '/api/farm/expand', auth: true, description: '花积分扩建农田（500 / 1500 / 3000 / 6000）' },
      neighbors: { method: 'GET', path: '/api/farm/neighbors?q=', auth: true, description: '邻居农场（有可偷作物优先）' },
      visit: { method: 'GET', path: '/api/farm/users/:id', auth: true, description: '访问他人农场' },
      steal: { method: 'POST', path: '/api/farm/users/:id/steal/:index', auth: true, description: '偷菜（每日次数上限；同一茬每人一次；地主至少保留 1 单位）' },
    },
    pets: {
      note: '宠物：花积分召唤一只 2D 小宠物（每用户一只），三项状态随时间衰减，冷落太久（最早一项归零后 48 小时）会离家出走。2026-11 新增：战斗装备 / 技能（Pet.equipped JSON）、实时手动回合制 PvP、玩家交易行（价格随成交浮动）。需 pet 功能开关。',
      view: { method: 'GET', path: '/api/pets', auth: true, description: '我的宠物（含已结算状态 / 装扮 / 装备 / 技能 / 战斗属性 / 目录 / 积分）' },
      summon: { method: 'POST', path: '/api/pets/summon', auth: true, description: '召唤宠物 { species:"cat"|"dog"|"bird"|"rabbit"|"fox"|"panda", name? }（300 积分；出走后可重新召唤）' },
      care: { method: 'POST', path: '/api/pets/feed|bathe|play', auth: true, description: '照顾动作：喂食 10 积分（L1）/ 洗澡 15 积分（L2）/ 玩耍 20 积分（L3）' },
      touch: { method: 'POST', path: '/api/pets/touch', auth: true, description: '抚摸（免费，60 秒冷却，心情 +2；冷却中返回 gained:false）' },
      action: { method: 'POST', path: '/api/pets/action', auth: true, description: '特技动作（免费，按等级解锁 L2–L10）' },
      upgrade: { method: 'POST', path: '/api/pets/upgrade', auth: true, description: '升级（花费 = 100 × 当前等级，满级 10）' },
      outfitBuy: { method: 'POST', path: '/api/pets/outfits/buy', auth: true, description: '购买装扮 { outfitKey }（永久拥有，写积分流水）' },
      outfitEquip: { method: 'POST', path: '/api/pets/outfits/equip', auth: true, description: '佩戴/取下装扮 { outfitKey, equip:boolean }（同 slot 自动替换）' },
      rename: { method: 'POST', path: '/api/pets/rename', auth: true, description: '改名 { name }（1–12 字）' },
      gear: { method: 'GET', path: '/api/pets/gear', auth: true, description: '装备与技能目录 + 我的拥有 / 穿戴 + 属性对比（首访补发绑定新手装）' },
      gearEquip: { method: 'POST', path: '/api/pets/gear/equip', auth: true, description: '穿戴 / 卸下装备或技能 { itemType:"equipment"|"skill", key, equip }（对战进行中禁止）' },
      shopEquipment: { method: 'POST', path: '/api/pets/shop/equipment/:key/buy', auth: true, description: '系统装备商店购买基础装备' },
      shopSkill: { method: 'POST', path: '/api/pets/shop/skills/:key/buy', auth: true, description: '技能商店学习技能' },
      battleOverview: { method: 'GET', path: '/api/pets/battle/overview', auth: true, description: '进行中 / 收到与发出的邀请 / 历史 / 战绩 / 可挑战对手' },
      battleInvite: { method: 'POST', path: '/api/pets/battle/invite', auth: true, description: '邀请对战 { targetUserId }（同一对手每天 3 场，邀请 10 分钟有效）' },
      battleRespond: { method: 'POST', path: '/api/pets/battle/:id/respond', auth: true, description: '应战 / 拒绝 { accept:boolean }（应战时快照双方属性）' },
      battleAction: { method: 'POST', path: '/api/pets/battle/:id/action', auth: true, description: '行动 { skillKey, version }（30 秒回合超时自动普攻，连续 3 次超时判负）' },
      battlePresence: { method: 'POST', path: '/api/pets/battle/:id/presence', auth: true, description: '对战心跳（客户端每 10 秒一次；90 秒无心跳判负）' },
      battleForfeit: { method: 'POST', path: '/api/pets/battle/:id/forfeit', auth: true, description: '认输（结算积分转移与装备掉落）' },
      battleInvites: { method: 'GET', path: '/api/pets/battle/invites', auth: true, description: '统一邀请桥：宠物对决待处理邀请 { incoming, outgoing }' },
      battlePresenceLobby: { method: 'POST', path: '/api/pets/battle/presence', auth: true, description: '宠物大厅在线心跳（90 秒 TTL）' },
      raidSquadInvites: { method: 'GET', path: '/api/pets/raid/squad/invites', auth: true, description: '统一邀请桥：搜打撤组队待处理邀请 { incoming, outgoing }' },
      raidCollection: { method: 'GET', path: '/api/pets/raid/collection', auth: true, description: '我的藏品室（展位 / 图鉴 / 仓库候选）' },
      raidCollectionUpdate: { method: 'PUT', path: '/api/pets/raid/collection', auth: true, description: '改藏品室 { title, intro, isPublic }' },
      raidCollectionCollect: { method: 'POST', path: '/api/pets/raid/collection/collect', auth: true, description: '把仓库藏品收入藏品室 { itemKey }（重复折算积分）' },
      raidCollectionDisplay: { method: 'PUT', path: '/api/pets/raid/collection/display', auth: true, description: '布展 { slots:[{slot,itemKey,note?}] }（0–11 号展位）' },
      raidCollections: { method: 'GET', path: '/api/pets/raid/collections', auth: true, description: '公开藏品室巡礼列表' },
      raidCollectionView: { method: 'GET', path: '/api/pets/raid/collections/:userId', auth: true, description: '参观指定用户藏品室（私密 → 404）' },
      market: { method: 'GET', path: '/api/pets/market', auth: true, description: '交易行：在售挂单 / 我的挂单 / 最近成交 / 参考价' },
      marketList: { method: 'POST', path: '/api/pets/market/list', auth: true, description: '挂单 { itemType, key, price }（价格需在参考价 50%–150%）' },
      marketBuy: { method: 'POST', path: '/api/pets/market/:id/buy', auth: true, description: '购买挂单（买家扣分、卖家到账 95%，所有权转移）' },
      marketCancel: { method: 'DELETE', path: '/api/pets/market/:id', auth: true, description: '下架自己的挂单' },
    },
    reader: {
      note: '小说阅读器：上传 EPUB/TXT 在线阅读（EPUB 由前端 foliate-js 渲染、TXT 前端正则分章），书籍与封面存存储节点 _books/（不进网盘），文件计入网盘配额，进度多端同步。需 reader 功能开关。',
      list: { method: 'GET', path: '/api/reader/books', auth: true, description: '书架（含阅读进度，最近在读在前）' },
      upload: { method: 'POST', path: '/api/reader/books', auth: true, description: '上传书籍（multipart/form-data，字段名 file，单本 ≤50MiB，EPUB 自动解析标题/作者/封面）；封面 GET /api/reader/books/:id/cover' },
      progress: { method: 'PUT', path: '/api/reader/books/:id/progress', auth: true, description: '保存阅读进度 { location, percent }（epub 为 CFI，txt 为 {chapter,offset} JSON）' },
      file: { method: 'GET', path: '/api/reader/books/:id/file', auth: true, description: '读取书籍文件（仅属主，支持 ?token= 直链，immutable 缓存）' },
      delete: { method: 'DELETE', path: '/api/reader/books/:id', auth: true, description: '删除书籍（行 + 进度级联 + 节点文件）' },
    },
    music: {
      note: '网易云音乐：服务端代理网易云开放接口（@neteasecloudmusicapienhanced/api，已关闭解灰）；每用户扫码绑定自己的账号（cookie 仅存服务端，不回传）；匿名可搜索与播放免费歌曲。需 music 功能开关。',
      status: { method: 'GET', path: '/api/music/status', auth: true, description: '绑定状态（nickname/avatarUrl，不返回 cookie）' },
      loginQrPrepare: { method: 'GET', path: '/api/music/login/qr/prepare', auth: true, description: '生成登录二维码 { key, qrimg }（10 次/5min）' },
      loginQrCheck: { method: 'GET', path: '/api/music/login/qr/check?key=', auth: true, description: '轮询扫码状态 { code: 800 过期 / 801 待扫 / 802 待确认 / 803 成功 }；成功即绑定（240 次/5min）' },
      logout: { method: 'POST', path: '/api/music/logout', auth: true, description: '解绑网易云账号' },
      search: { method: 'GET', path: '/api/music/search?keywords=&type=&limit=&offset=', auth: true, description: '搜索（歌曲/专辑/歌单）（60 次/5min）' },
      songUrl: { method: 'GET', path: '/api/music/song/url?id=&level=', auth: true, description: '取播放地址（level 默认 exhigh；浏览器直连网易 CDN 播放）' },
      stream: { method: 'GET', path: '/api/music/stream?id=&level=', auth: true, description: '音频中转：设备无法直连网易云 CDN 时经服务器流式转发（支持 Range/seek，?token= 直链）' },
      image: { method: 'GET', path: '/api/music/image?u=', auth: true, description: '封面中转：只代理网易云 CDN 图片（?token= 直链，浏览器缓存 1 天）' },
      lyric: { method: 'GET', path: '/api/music/lyric?id=', auth: true, description: '歌词（含翻译/罗马音）' },
      recommend: { method: 'GET', path: '/api/music/recommend/songs', auth: true, description: '每日推荐（需已绑定账号）' },
      toplist: { method: 'GET', path: '/api/music/toplist', auth: true, description: '官方排行榜列表' },
      playlistTracks: { method: 'GET', path: '/api/music/playlist/:id/tracks?limit=&offset=', auth: true, description: '歌单/榜单曲目' },
    },
    personalSpace: {
      note: '个人空间：仅管理员可进（personal:manage 能力），每个管理员的数据互相隔离；首个私人服务为 RustDesk 远程桌面配置。无功能开关（管理员天然绕过）。',
      view: { method: 'GET', path: '/api/personal-space', auth: 'personal:manage', description: '我的个人空间（不存在时自动创建默认空间「<用户名> 的私人空间」）' },
      update: { method: 'PUT', path: '/api/personal-space', auth: 'personal:manage', description: '更新空间名与 RustDesk 配置 { spaceName, rustdeskIdServer?, rustdeskRelayServer?, rustdeskKey?, rustdeskWebClient? }（rustdeskWebClient 非空时必须 http(s):// 开头）' },
    },
    stocks: {
      note: '模拟股市：行情为 3 秒一 tick 的实时模拟（对称随机日线锚点 + 秒级噪声），AI 每 40 分钟生成一批事件；玩家大额交易会明显推动价格（±25%，15 分钟半衰期）并产生成交滑点；买卖各收 0.3% 手续费，无分红。需 stock 功能开关。',
      market: { method: 'GET', path: '/api/stocks/market', auth: true, description: '12 只虚构股票的实时报价 / 涨跌幅 / 成交量 + 当日 AI 事件 + 交易规则（40 次/min，tickMs=3000）' },
      trend: { method: 'GET', path: '/api/stocks/market/trend?code=', auth: true, description: '单只股票近 30 根日线 + 当日分时（每 60 秒一点 + 最新实时价）（20 次/min）' },
      events: { method: 'GET', path: '/api/stocks/events?limit=', auth: true, description: '当日 AI 事件（按时间倒序，最多 60 条；AI 不可用时为模板兜底，source 字段标记来源）' },
      portfolio: { method: 'GET', path: '/api/stocks/portfolio', auth: true, description: '我的持仓、市值与浮动盈亏（按实时价估值）' },
      buy: { method: 'POST', path: '/api/stocks/buy', auth: true, description: '用积分按实时价买入 { code, points }（单笔 100–100000 积分，含 0.3% 手续费与成交滑点；买入会明显推高价格）' },
      sell: { method: 'POST', path: '/api/stocks/sell', auth: true, description: '按实时价卖出 { code, shares? }（缺省整仓，支持部分卖出并等比分摊成本；卖出会明显压低价格），到账积分写入台账' },
    },
    bank: {
      note: '银行系统：积分活期（年化 2%，利息按日惰性结算、水位封顶 365 天）与定期（7/30/90 天，到期全额计息、提前支取按活期）+ 3 只虚构基金（净值从 2026-01-01 起逐日确定性复利，同日恒定；买卖各收 0.25% 手续费）。单笔 100–100000 积分。需 bank 功能开关。',
      overview: { method: 'GET', path: '/api/bank', auth: true, description: '总览：活期余额 / 定期存单 / 基金净值与持仓 / 最近流水（读取时惰性结息，60 次/5min）' },
      demandDeposit: { method: 'POST', path: '/api/bank/demand/deposit', auth: true, description: '活期存入 { amount }（可用积分 → 活期本金）' },
      demandWithdraw: { method: 'POST', path: '/api/bank/demand/withdraw', auth: true, description: '活期取出 { amount }（条件更新防并发超取，余额不足 400）' },
      depositOpen: { method: 'POST', path: '/api/bank/deposits', auth: true, description: '开定期存单 { termKey: 7d|30d|90d, amount }（开单锁定年化利率，到期 = startAt + 期限天数）' },
      depositRedeem: { method: 'POST', path: '/api/bank/deposits/:id/redeem', auth: true, description: '支取存单（到期全额计息 / 提前支取按活期日利率 × 已过天数计息；重复支取 400/409）' },
      fundBuy: { method: 'POST', path: '/api/bank/funds/buy', auth: true, description: '买入基金 { code, points }（当日确定性净值成交，0.25% 手续费，可分批加仓）' },
      fundSell: { method: 'POST', path: '/api/bank/funds/sell', auth: true, description: '卖出基金 { code, shares }（当日净值成交，0.25% 手续费，支持部分卖出并等比分摊成本；份额不足 400）' },
      officialLoanView: { method: 'GET', path: '/api/bank/loans/official', auth: true, description: '公共银行官方贷款：利率（基准=全站最差民间利率 + 溢价）/ 期限 30 天 / 限额 100–20000 / 可贷余额（BigInt 字符串）/ 本人贷款列表' },
      officialLoanBorrow: { method: 'POST', path: '/api/bank/loans/official', auth: true, description: '官方贷款借款 { amount }（100–20000 整数；资金来源 = 公共银行 CrisisPool，CAS 扣池余额不足 409；同一时间仅一笔未结清 → 409）' },
      officialLoanRepay: { method: 'POST', path: '/api/bank/loans/official/:id/repay', auth: true, description: '官方贷款全额还清（本息一次性回流公共银行；余额不足 400，已还清 409）' },
    },
    crisis: {
      note: 'Lineweb 危机（积分回收）：每个非管理员用户自上次结清起每 48 小时（管理员可调）须向「公共银行」上缴约总资产 50% 的积分。总资产 = 积分 + 搜打撤装备/仓库/容器 + 宠物装扮/装备/技能 + 股票持仓与冻结委托 + 银行活期/定期/基金。开轮时按快照冻结应缴额，允许部分缴纳（宽限期 12 小时内补齐，宽限不随缴纳延长），逾期未缴满则全站封锁——仅保留税单页与「筹钱 / 查账」端点（积分 / 银行 / 股市 / 搜打撤仓库与商店）。有进行中搜打撤对局时暂不封锁（打完这局再封）。公共银行是三条流的资金池：危机缴款与消费税款流入，官方贷款放贷（利息回流）与分红（每日自动 / 管理员手动）流出。',
      me: { method: 'GET', path: '/api/crisis/me', auth: true, description: '我的账单：状态 / 快照 / 应缴 / 已缴 / 剩余 / 宽限倒计时 / 资产分项明细 / 公共银行总额' },
      pay: { method: 'POST', path: '/api/crisis/pay', auth: true, description: '上缴 { amount }（超额自动截到剩余应缴；CAS 按轮次守卫防并发超缴，缴满即结清并排下一轮；20 次/5min）' },
      pool: { method: 'GET', path: '/api/crisis/pool', auth: true, description: '公共银行累计总额（BigInt，以字符串返回）+ dividend 字段（最近一次分红明细 JSON，含本次发放总额 / 人均 / 人数 / 是否手动，无记录为 null）' },
      skip: { method: 'POST', path: '/api/crisis/skip', auth: true, description: '每周免费跳过一轮危机（每人每自然周 1 次，上海时区周一 0 点恢复；不扣积分直接把当前账单结清）' },
      history: { method: 'GET', path: '/api/crisis/history', auth: true, description: '本人的危机上缴流水（reason=crisis_payment）' },
      adminOverview: { method: 'GET', path: '/api/admin/crisis', auth: 'points:manage', description: '参数 / 公共银行总额 / 欠费与逾期人数 / 欠费榜' },
      adminConfig: { method: 'PUT', path: '/api/admin/crisis/config', auth: 'points:manage', description: '调参数 { enabled, ratio, intervalMs, graceMs, minLevy, spendTaxPct, dividendEnabled, dividendPct }（深合并 + 钳制；已开轮账单不重算）' },
      adminDividend: { method: 'POST', path: '/api/admin/crisis/dividend', auth: 'points:manage', description: '手动触发一次公共银行分红（按 dividendPct 抽池，可无限次触发；与每日自动分红互不占用额度，返回发放明细）' },
      adminForce: { method: 'POST', path: '/api/admin/crisis/force-due', auth: 'points:manage', description: '手动触发危机 { userId } 或 { all: true }（逐人重算总资产快照，全员按 20 人一批分页）' },
      adminUser: { method: 'GET', path: '/api/admin/crisis/users/:userId', auth: 'points:manage', description: '查看指定用户的危机账单明细' },
      blocked: { method: '—', path: '403 CRISIS_BLOCKED', auth: true, description: '封锁响应体含 required / paid / remaining / graceUntil，前端据此弹出危机缴纳框' },
    },
    chat: {
      note: '聊天自建（2026-10 起）：会话 / 消息 / 群聊全部落 Prisma，无外部依赖。消息走 /ws/xmpp（不可用时降级 /api/chat/xmpp/http-* 长轮询），协议与原 XMPP 中继完全兼容。好友关系以 LineWeb Prisma 为唯一真相源。',
      summary: { method: 'GET', path: '/api/chat/summary', auth: true, description: '待处理好友申请数（unreadTotal 恒为 0，未读由客户端水位统计）' },
      friends: { method: 'GET', path: '/api/chat/friends', auth: true, description: '好友列表（DELETE /api/chat/friends/:userId 删除好友）' },
      remark: { method: 'PUT', path: '/api/chat/friends/remark', auth: true, description: '设置联系人备注 { nekoId, remark }（≤30 字，空串清除，仅自己可见，存 ChatContactSetting）' },
      friendRequests: { method: 'GET', path: '/api/chat/friend-requests', auth: true, description: '收到/发出的好友申请；POST /api/chat/friend-requests 发送，POST /api/chat/friend-requests/:id/accept|reject 处理' },
      bootstrap: { method: 'GET', path: '/api/chat/xmpp/bootstrap', auth: true, description: '一次性票据 + 聊天状态（好友 / 有往来的联系人 / 群 / 申请 / 表情 / 置顶）' },
      state: { method: 'GET', path: '/api/chat/xmpp/state', auth: true, description: '刷新聊天状态（轮询降级时使用）；GET /api/chat/xmpp/ticket 换新票据' },
      directory: { method: 'GET', path: '/api/chat/xmpp/directory?q=', auth: true, description: '搜索站内用户（≤30 条）；GET /api/chat/xmpp/users?jids= 反查陌生来信' },
      rooms: { method: 'POST', path: '/api/chat/xmpp/rooms', auth: true, description: '建群 { name, memberIds }；群管理 POST /api/chat/xmpp/rooms/:id/name|members|leave|disband|role|transfer|mute|mute-all|mute-notify|announcement|announcement-ack' },
      messages: { method: 'POST', path: '/api/chat/xmpp/messages/recall', auth: true, description: '撤回消息（5 分钟内，仅本人）；群主/管理员用 /messages/admin-recall' },
      uploads: { method: 'POST', path: '/api/chat/xmpp/uploads', auth: true, description: '图片上传（raw 二进制 body，魔数判定）→ {ok,url:"/chat/uploads/<24hex>",id,mime}；读取 GET /chat/uploads/:id?token=<登录令牌>' },
      redPacketSend: { method: 'POST', path: '/api/chat/xmpp/redpackets', auth: true, description: '发红包 { type:"single"|"lucky", peer?(联系人 nekoId)|roomId?(群会话 id), totalPoints, count?, greeting? }（单聊专属=对方领全部，群聊拼手气=N 份随机；需 redpacket 功能开关；金额走统一积分，24h 未领完退回）' },
      redPacketView: { method: 'GET', path: '/api/chat/xmpp/redpackets/:id', auth: true, description: '红包详情（状态 / 已领名单 / 我的份额；已过期时先惰性结算退回再返回）' },
      redPacketClaim: { method: 'POST', path: '/api/chat/xmpp/redpackets/:id/claim', auth: true, description: '领取红包 → { amount, balance }（每人一次，不能领自己的；400=已领完/已过期，409=重复领取）' },
      avatars: { method: 'GET', path: '/chat/avatars/:nekoId?v=&token=', auth: true, description: '聊天头像直链（存储节点 _avatars/<id>.webp；?v=avatarVersion 击穿缓存）' },
      legacy: { method: 'GET', path: '/api/chat/conversations', auth: true, description: '已废弃：会话/消息相关旧端点返回 410 CHAT_MIGRATED（GET /api/chat/messages/:id/image 除外，供旧存档图片直链）' },
      ws: '实时连接：ws(s)://<host>/ws/xmpp?token=<登录令牌>（自建网关：SASL PLAIN + bind 在浏览器侧完成，stanza 由服务端解析落库）。/ws/chat 保留给游戏与好友事件：连接后 5 秒内发送 {"type":"auth","token":"<登录令牌>"}，推送 game:* / friend:*，客户端 {type:"ping"} ↔ 服务端 {type:"pong"}，认证失败以 close code 4001 断开。',
    },
    aiChat: {
      quota: { method: 'GET', path: '/api/ai-chat/quota', auth: true, description: 'AI 对话功能开关与当日已用/剩余提问次数（Asia/Shanghai 0 点重置；dailyLimit=0 不限）' },
      conversations: { method: 'GET', path: '/api/ai-chat/conversations', auth: true, description: '我的 AI 对话会话列表（最近活跃优先）；GET /api/ai-chat/conversations/:id/messages?before=&take= 历史消息（游标分页）；DELETE /api/ai-chat/conversations/:id 删除会话' },
      messages: { method: 'POST', path: '/api/ai-chat/messages', auth: true, description: '发送消息（body: {conversationId?, content, imageIds?≤4}），响应为 SSE：{meta} → {delta}* → {done,…} | {error}；上游失败自动退还当日提问次数' },
      images: { method: 'POST', path: '/api/ai-chat/images', auth: true, description: '上传提问附件（multipart/form-data，字段名 file，≤10MiB，计入网盘配额）；GET /api/ai-chat/images/:id/image 读取（支持 ?token= 直链）；DELETE /api/ai-chat/images/:id 撤销未发送附件' },
      config: { method: 'GET', path: '/api/ai-chat/config', auth: 'ai:configure', description: '管理：AI 对话配置（apiKey 脱敏）；PUT /api/ai-chat/config 更新（isEnabled/model/apiKey/baseUrl/systemPrompt/dailyLimit）' },
      note: '独立于首页 AI 助手（/api/ai/*）的通用对话功能，配置存 AiChatConfig 单行；图片提问需模型支持视觉输入。',
    },
    games: {
      friends: { method: 'GET', path: '/api/games/2048/friends', auth: true, description: '好友对战大厅：好友列表（含 online / inMatch）' },
      invites: { method: 'GET', path: '/api/games/2048/invites', auth: true, description: '收到/发出的待处理邀请（60 秒有效）' },
      inviteCreate: { method: 'POST', path: '/api/games/2048/invites', auth: true, description: '邀请好友加入等待房间（body: {friendId}；没有房间会自动创建；同一房间可邀请多人，最多 10 人；返回 invite + match）' },
      inviteRespond: { method: 'POST', path: '/api/games/2048/invites/:id/respond', auth: true, description: '接受/拒绝邀请（body: {action:"accept"|"decline"}；接受成功返回 match）' },
      inviteCancel: { method: 'DELETE', path: '/api/games/2048/invites/:id', auth: true, description: '取消自己发出的邀请' },
      sync: { method: 'GET', path: '/api/games/2048/sync?matchId=', auth: true, description: '轮询降级：返回 serverTime + 邀请列表 + 当前/指定对局（对局结束 5 分钟内仍可取结果）' },
      presence: { method: 'POST', path: '/api/games/2048/presence', auth: true, description: '轮询降级心跳（建议 20 秒一次，服务端 TTL 90 秒；在线判定 = 聊天 WS 在线 || presence 有效）' },
      activeMatch: { method: 'GET', path: '/api/games/2048/matches/active', auth: true, description: '当前等待房间或进行中对局（无则 match: null）' },
      matchDetail: { method: 'GET', path: '/api/games/2048/matches/:id', auth: true, description: '房间/对局详情（非参与者 404）' },
      start: { method: 'POST', path: '/api/games/2048/matches/:id/start', auth: true, description: '房主开始游戏（2–10 人；body: {durationMinutes?:1-60}，默认 10 分钟；同一 seed 发牌，status: waiting → playing）' },
      leave: { method: 'POST', path: '/api/games/2048/matches/:id/leave', auth: true, description: '离开等待房间；房主离开即解散房间（status: finished, reason: cancelled）' },
      move: { method: 'POST', path: '/api/games/2048/matches/:id/moves', auth: true, description: '服务端权威移动（body: {direction:"up"|"down"|"left"|"right"}；无效移动返回 moved:false 且不广播）；限流 900/5min/用户' },
      resign: { method: 'POST', path: '/api/games/2048/matches/:id/resign', auth: true, description: '认输：该玩家淘汰，其余玩家继续（最后存活者/分数最高者获胜）' },
      rules: '服务端权威：邀请加入等待房间（2–10 人），房主开始后可选择 1–60 分钟竞速时长（默认 10 分钟），所有玩家同一 seed 得到相同初始棋盘，先合成 2048 者获胜；无路可走/认输/掉线会淘汰该玩家，其余玩家继续；最后存活者获胜，全部出局按分数判定；超时在存活玩家中按分数判定（平分平局）；邀请 60 秒有效、等待房间 30 分钟过期、对局结束保留 5 分钟；对局/房间/邀请均为内存态，无数据库表。',
      ws: '实时推送（复用 /ws/chat，不新增 WS 服务）：game:invite {invite}、game:invite:removed {inviteId, reason}、game:match:started/update/ended {match}。无 WebSocket 时客户端用 POST /presence（20 秒心跳）+ GET /sync（2–5 秒轮询）降级。',
    },
    doudizhu: {
      friends: { method: 'GET', path: '/api/games/doudizhu/friends', auth: true, description: '斗地主好友大厅：好友列表（含 online / inMatch，inMatch 覆盖全部游戏）' },
      invites: { method: 'GET', path: '/api/games/doudizhu/invites', auth: true, description: '收到/发出的斗地主邀请（60 秒有效；invite 带 game:"doudizhu"）' },
      inviteCreate: { method: 'POST', path: '/api/games/doudizhu/invites', auth: true, description: '邀请好友加入 3 人等待房间（body: {friendId}；没有房间会自动创建；返回 invite + match）' },
      inviteRespond: { method: 'POST', path: '/api/games/doudizhu/invites/:id/respond', auth: true, description: '接受/拒绝邀请（body: {action:"accept"|"decline"}；接受成功返回 match）' },
      inviteCancel: { method: 'DELETE', path: '/api/games/doudizhu/invites/:id', auth: true, description: '取消自己发出的邀请' },
      sync: { method: 'GET', path: '/api/games/doudizhu/sync?matchId=', auth: true, description: '轮询降级：返回 serverTime + 邀请列表 + 当前/指定对局（按观看者裁剪，myHand 仅自己的牌）' },
      presence: { method: 'POST', path: '/api/games/doudizhu/presence', auth: true, description: '轮询降级心跳（与 2048 共用 presence TTL 存储）' },
      activeMatch: { method: 'GET', path: '/api/games/doudizhu/matches/active', auth: true, description: '当前等待房间 / 叫分 / 出牌中的对局（无则 match: null）' },
      matchDetail: { method: 'GET', path: '/api/games/doudizhu/matches/:id', auth: true, description: '房间/对局详情（非参与者 404；每个玩家只看到自己的手牌）' },
      start: { method: 'POST', path: '/api/games/doudizhu/matches/:id/start', auth: true, description: '房主开始游戏（需恰好 3 人；发牌进入叫分，status: waiting → bidding）' },
      leave: { method: 'POST', path: '/api/games/doudizhu/matches/:id/leave', auth: true, description: '离开等待房间；房主离开即解散房间（已开局请用 resign）' },
      action: { method: 'POST', path: '/api/games/doudizhu/matches/:id/actions', auth: true, description: '统一动作入口（body: {type:"bid",bid:0-3} 叫分 / {type:"play",cards:[牌id]} 出牌 / {type:"pass"} 不出）；服务端权威校验牌型与压牌；限流 900/5min/用户' },
      resign: { method: 'POST', path: '/api/games/doudizhu/matches/:id/resign', auth: true, description: '认输：本方阵营按当前倍率判负（叫分阶段认输直接解散）' },
      rules: '斗地主（3 人）：邀请凑齐 3 人后房主开局 → 叫分（0–3 分，3 分立即成交，连续 3 轮无人叫分流局解散）→ 地主拿 3 张底牌先行出牌 → 先出完者所在阵营获胜。计分 = 底分 100 × 倍率（炸弹/王炸/春天/反春各 ×2），地主赢 +2 份、输 -2 份。回合限时 90 秒，超时或离线 30 秒自动托管（应叫=不叫、领出=最小单张、跟牌=不出）；全员离线 10 分钟废弃对局。与 2048 跨游戏互斥：同时在任意游戏中即不能被邀请。对局/邀请均为内存态，无数据库表。',
      ws: '实时推送复用 /ws/chat 的事件名：game:invite / game:invite:removed / game:match:started|update|ended（match.game === "doudizhu"，每个玩家收到自己视角的 DTO）。无 WebSocket 时用 POST /presence + GET /sync 轮询降级。',
    },
    snake: {
      friends: { method: 'GET', path: '/api/games/snake/friends', auth: true, description: '贪吃蛇大地图好友大厅：好友列表（online / inMatch 覆盖全部游戏）' },
      invites: { method: 'GET', path: '/api/games/snake/invites', auth: true, description: '收到/发出的贪吃蛇邀请（60 秒有效；invite 带 game:"snake"）' },
      inviteCreate: { method: 'POST', path: '/api/games/snake/invites', auth: true, description: '邀请好友加入大地图等待房间（body: {friendId}；2–8 人；返回 invite + match）' },
      inviteRespond: { method: 'POST', path: '/api/games/snake/invites/:id/respond', auth: true, description: '接受/拒绝邀请（body: {action:"accept"|"decline"}）' },
      inviteCancel: { method: 'DELETE', path: '/api/games/snake/invites/:id', auth: true, description: '取消自己发出的邀请' },
      sync: { method: 'GET', path: '/api/games/snake/sync?matchId=', auth: true, description: '轮询降级：serverTime + 邀请 + 当前/指定对局（40×40 世界全量可见）' },
      presence: { method: 'POST', path: '/api/games/snake/presence', auth: true, description: '轮询降级心跳（与 2048 共用 presence TTL 存储）' },
      activeMatch: { method: 'GET', path: '/api/games/snake/matches/active', auth: true, description: '当前等待房间或进行中对局（无则 match: null）' },
      matchDetail: { method: 'GET', path: '/api/games/snake/matches/:id', auth: true, description: '房间/对局详情（非参与者 404）' },
      start: { method: 'POST', path: '/api/games/snake/matches/:id/start', auth: true, description: '房主开始游戏（2–8 人；按 seed 生成同一世界，8 个固定出生点按座位分配，status: waiting → playing）' },
      leave: { method: 'POST', path: '/api/games/snake/matches/:id/leave', auth: true, description: '离开等待房间；房主离开即解散（reason: cancelled）' },
      action: { method: 'POST', path: '/api/games/snake/matches/:id/actions', auth: true, description: '提交下一步方向（body: {type:"turn", direction:"up"|"down"|"left"|"right"}）；180° 掉头返回 applied:false 且不广播；限流 900/5min/用户' },
      resign: { method: 'POST', path: '/api/games/snake/matches/:id/resign', auth: true, description: '认输：本蛇判死淘汰，其余继续（最后存活者获胜）' },
      rules: '贪吃蛇大地图联机：40×40 共享世界，服务端每 220ms 权威推进一步（stepMs/step/remainingMs 均在 DTO 里），客户端只提交方向并渲染。吃普通果 +10 长 1 节、金果 +30 长 3 节；撞墙、撞蛇身、双头对撞即淘汰。默认 5 分钟一局：只剩一条存活蛇即 last_standing 获胜，全灭/超时按分数判定（并列平局）。掉线 120 秒淘汰（forfeit）；回合内 180° 掉头无效。与其余游戏跨游戏互斥。对局/邀请均为内存态，无数据库表。单机与同屏双人为纯前端玩法，不走这些端点。',
      ws: '实时推送复用 /ws/chat：game:match:started/update/ended（match.game === "snake"，每步一次 update）。无 WebSocket 时客户端用 POST /presence（20 秒）+ GET /sync（2 秒）降级，画面为跳步而非补间。',
    },
    minesweeper: {
      friends: { method: 'GET', path: '/api/games/minesweeper/friends', auth: true, description: '扫雷好友大厅：好友列表（online / inMatch 覆盖全部游戏）' },
      invites: { method: 'GET', path: '/api/games/minesweeper/invites', auth: true, description: '收到/发出的扫雷邀请（60 秒有效；invite 带 game:"minesweeper"）' },
      inviteCreate: { method: 'POST', path: '/api/games/minesweeper/invites', auth: true, description: '邀请好友加入轮流扫雷等待房间（body: {friendId}；2–4 人）' },
      inviteRespond: { method: 'POST', path: '/api/games/minesweeper/invites/:id/respond', auth: true, description: '接受/拒绝邀请（body: {action:"accept"|"decline"}）' },
      inviteCancel: { method: 'DELETE', path: '/api/games/minesweeper/invites/:id', auth: true, description: '取消自己发出的邀请' },
      sync: { method: 'GET', path: '/api/games/minesweeper/sync?matchId=', auth: true, description: '轮询降级：serverTime + 邀请 + 当前/指定对局（仅已翻开格，雷位不泄露）' },
      presence: { method: 'POST', path: '/api/games/minesweeper/presence', auth: true, description: '轮询降级心跳（与 2048 共用 presence TTL 存储）' },
      activeMatch: { method: 'GET', path: '/api/games/minesweeper/matches/active', auth: true, description: '当前等待房间或轮到你操作的对局（无则 match: null）' },
      matchDetail: { method: 'GET', path: '/api/games/minesweeper/matches/:id', auth: true, description: '房间/对局详情（非参与者 404）' },
      start: { method: 'POST', path: '/api/games/minesweeper/matches/:id/start', auth: true, description: '房主开始游戏（2–4 人；按 seed 生成 12×12 / 22 雷盘面，status → playing，回合给座位 0）' },
      leave: { method: 'POST', path: '/api/games/minesweeper/matches/:id/leave', auth: true, description: '离开等待房间；房主离开即解散（reason: cancelled）' },
      action: { method: 'POST', path: '/api/games/minesweeper/matches/:id/actions', auth: true, description: '一人只许下一次（body: {type:"open",index} 翻开 / {type:"flag",index} 插拔旗）；非当前回合 409「还没轮到你」；点已翻开格返回 applied:false 不轮转；限流 900/5min/用户' },
      resign: { method: 'POST', path: '/api/games/minesweeper/matches/:id/resign', auth: true, description: '认输：自己淘汰出局，其余玩家继续' },
      rules: '扫雷好友联机（轮流点）：共享 12×12 盘面、22 颗雷，翻开数字为 0 时自动洪水展开，这些合起来仍算「一次」。每人一次动作后立刻轮到下一名存活玩家（回合 30 秒，连续 3 次超时跳过即淘汰）。踩雷者出局（booms 计数），全清或 10 分钟时长到则按安全翻开格数（opened）判定胜者，并列平局。DTO 只含已翻开格与旗子，雷位不泄露。单机三档难度为纯前端玩法，不走这些端点。',
      ws: '实时推送复用 /ws/chat：game:match:started/update/ended（match.game === "minesweeper"，所有玩家看到同一份公开盘面）。无 WebSocket 时 POST /presence + GET /sync 轮询降级。',
    },
    jump: {
      friends: { method: 'GET', path: '/api/games/jump/friends', auth: true, description: '跳一跳好友大厅：好友列表（online / inMatch 覆盖全部游戏）' },
      invites: { method: 'GET', path: '/api/games/jump/invites', auth: true, description: '收到/发出的跳一跳邀请（60 秒有效；invite 带 game:"jump"）' },
      inviteCreate: { method: 'POST', path: '/api/games/jump/invites', auth: true, description: '邀请好友加入轮流跳等待房间（body: {friendId}；2–6 人）' },
      inviteRespond: { method: 'POST', path: '/api/games/jump/invites/:id/respond', auth: true, description: '接受/拒绝邀请（body: {action:"accept"|"decline"}）' },
      inviteCancel: { method: 'DELETE', path: '/api/games/jump/invites/:id', auth: true, description: '取消自己发出的邀请' },
      sync: { method: 'GET', path: '/api/games/jump/sync?matchId=', auth: true, description: '轮询降级：serverTime + 邀请 + 当前/指定对局（含共享盒子序列）' },
      presence: { method: 'POST', path: '/api/games/jump/presence', auth: true, description: '轮询降级心跳（与 2048 共用 presence TTL 存储）' },
      activeMatch: { method: 'GET', path: '/api/games/jump/matches/active', auth: true, description: '当前等待房间或轮到你跳的对局（无则 match: null）' },
      matchDetail: { method: 'GET', path: '/api/games/jump/matches/:id', auth: true, description: '房间/对局详情（非参与者 404）' },
      start: { method: 'POST', path: '/api/games/jump/matches/:id/start', auth: true, description: '房主开始游戏（2–6 人；按 seed 生成共享盒子路线，每人各自前进，status → playing）' },
      leave: { method: 'POST', path: '/api/games/jump/matches/:id/leave', auth: true, description: '离开等待房间；房主离开即解散（reason: cancelled）' },
      action: { method: 'POST', path: '/api/games/jump/matches/:id/actions', auth: true, description: '轮流一跳（body: {type:"jump", chargeMs:1-2000}，客户端测按住时长）；服务端用同一物理引擎判定落点与得分；非当前回合 409；限流 900/5min/用户' },
      resign: { method: 'POST', path: '/api/games/jump/matches/:id/resign', auth: true, description: '认输：自己出局（分数保留），其余继续' },
      rules: '跳一跳（对齐微信小游戏逻辑）：蓄力时长线性映射跳跃距离（≤2000ms → ≤260 逻辑单位），落点相对目标盒中心的偏移 |offset| ≤ size×0.30 判定正中靶心、≤ size 判定命中。命中 +1 分，连续正中按 2/4/8/16/32 翻倍（第 5 次起封顶 32），非中心命中清空连击；落空（short/long）即淘汰。好友轮流各跳一次、走同一条盒子路线，最后存活者获胜（last_standing），6 分钟内全淘汰或超时按分数判定（并列平局）；回合 20 秒未跳则自动以极小蓄力起跳（必落空，forfeit）。盒子序列由 seed 确定性生成并按需续写。单机模式为纯前端玩法，不走这些端点。',
      ws: '实时推送复用 /ws/chat：game:match:started/update/ended（match.game === "jump"，lastResult 带 kind/gained/offset/scoreAfter/comboAfter）。无 WebSocket 时 POST /presence + GET /sync 轮询降级。',
    },
    minecraft: {
      friends: { method: 'GET', path: '/api/games/minecraft/friends', auth: true, description: '我的世界好友大厅：好友列表（online / inMatch 覆盖全部游戏）' },
      invites: { method: 'GET', path: '/api/games/minecraft/invites', auth: true, description: '收到/发出的我的世界邀请（60 秒有效；invite 带 game:"minecraft"）' },
      inviteCreate: { method: 'POST', path: '/api/games/minecraft/invites', auth: true, description: '邀请好友加入共享世界等待房间（body: {friendId}；2–8 人）' },
      inviteRespond: { method: 'POST', path: '/api/games/minecraft/invites/:id/respond', auth: true, description: '接受/拒绝邀请（body: {action:"accept"|"decline"}）' },
      inviteCancel: { method: 'DELETE', path: '/api/games/minecraft/invites/:id', auth: true, description: '取消自己发出的邀请' },
      sync: { method: 'GET', path: '/api/games/minecraft/sync?matchId=&since=', auth: true, description: '轮询降级：serverTime + 邀请 + 当前/指定世界 + 自 since 水位之后的方块修改（增量）' },
      presence: { method: 'POST', path: '/api/games/minecraft/presence', auth: true, description: '轮询降级心跳（与 2048 共用 presence TTL 存储）' },
      activeMatch: { method: 'GET', path: '/api/games/minecraft/matches/active', auth: true, description: '当前等待房间或进行中世界（无则 match: null）' },
      matchDetail: { method: 'GET', path: '/api/games/minecraft/matches/:id', auth: true, description: '房间/世界详情（含 seed 与出生点；非参与者 404）' },
      start: { method: 'POST', path: '/api/games/minecraft/matches/:id/start', auth: true, description: '房主开始世界（2–8 人；服务端生成权威 seed 与出生点，各端按 seed 本地生成同一世界）' },
      leave: { method: 'POST', path: '/api/games/minecraft/matches/:id/leave', auth: true, description: '离开房间/世界（等待与进行中都允许；房主离开进行中的世界会把房主位移交出去；最后一人离开世界关闭）' },
      action: { method: 'POST', path: '/api/games/minecraft/matches/:id/actions', auth: true, description: 'state：玩家位置快照上报（~2Hz，服务端转发其他人）；edit：一批方块修改（≤64 格/次，y=0 基岩层拒绝，追加修改日志并转发）；限流 3000/5min/用户（专用限流，位置+挖掘叠加需要更高配额）' },
      resign: { method: 'POST', path: '/api/games/minecraft/matches/:id/resign', auth: true, description: '与其他游戏端点形状一致（沙盒没有认输语义，行为与 leave 相同）' },
      rules: '我的世界好友联机（共享体素沙盒，没有胜负与回合）：世界 192×192×64，由权威 seed 在各端确定性生成（服务端只存 seed + 方块修改日志 + 玩家快照）。方块修改带增量 seq，断线用 sync?since= 补拉；单个世界最多 30000 条修改。掉线不淘汰，掉线超过 10 分钟移出世界，全员掉线 10 分钟后世界按 abandoned 关闭。单机模式为纯前端玩法（存档在浏览器 localStorage），不走这些端点。',
      ws: '实时推送复用 /ws/chat：game:match:started/update/ended（match.game === "minecraft"）之外，还有轻量事件 game:minecraft:state（单人位置快照）与 game:minecraft:edit（新增方块修改），都不携带完整对局 DTO。无 WebSocket 时 POST /presence + GET /sync?since= 轮询降级（位置 2 秒一拍，画面为跳步而非补间）。',
    },
    gomoku: {
      friends: { method: 'GET', path: '/api/games/gomoku/friends', auth: true, description: '五子棋好友大厅：好友列表（online / inMatch 覆盖全部游戏）' },
      invites: { method: 'GET', path: '/api/games/gomoku/invites', auth: true, description: '收到/发出的五子棋邀请（60 秒有效；invite 带 game:"gomoku"）' },
      inviteCreate: { method: 'POST', path: '/api/games/gomoku/invites', auth: true, description: '邀请好友加入五子棋等待房间（body: {friendId}；恰好 2 人；返回 invite + match）' },
      inviteRespond: { method: 'POST', path: '/api/games/gomoku/invites/:id/respond', auth: true, description: '接受/拒绝邀请（body: {action:"accept"|"decline"}；接受成功返回 match）' },
      inviteCancel: { method: 'DELETE', path: '/api/games/gomoku/invites/:id', auth: true, description: '取消自己发出的邀请' },
      sync: { method: 'GET', path: '/api/games/gomoku/sync?matchId=', auth: true, description: '轮询降级：serverTime + 邀请 + 当前/指定对局（棋盘全量可见，无隐藏信息）' },
      presence: { method: 'POST', path: '/api/games/gomoku/presence', auth: true, description: '轮询降级心跳（与 2048 共用 presence TTL 存储）' },
      activeMatch: { method: 'GET', path: '/api/games/gomoku/matches/active', auth: true, description: '当前等待房间或轮到你落子的对局（无则 match: null）' },
      matchDetail: { method: 'GET', path: '/api/games/gomoku/matches/:id', auth: true, description: '房间/对局详情（含棋盘、回合与最后一手；非参与者 404）' },
      start: { method: 'POST', path: '/api/games/gomoku/matches/:id/start', auth: true, description: '房主开始对局（恰好 2 人；房主 = 座位 0 执黑先行，另一位执白；15×15 空盘，回合 60 秒、全局 30 分钟）' },
      leave: { method: 'POST', path: '/api/games/gomoku/matches/:id/leave', auth: true, description: '离开等待房间；房主离开即解散（reason: cancelled；已开局请用 resign）' },
      action: { method: 'POST', path: '/api/games/gomoku/matches/:id/actions', auth: true, description: '轮流落子（body: {type:"place", x:0-14, y:0-14}）；连五及以上即胜（含长连，无禁手），下满平局；回合 60 秒超时由服务端自动托管落子（lastMove.auto=true）；非当前回合 409；限流 900/5min/用户' },
      resign: { method: 'POST', path: '/api/games/gomoku/matches/:id/resign', auth: true, description: '认输：对方获胜' },
      rules: '五子棋好友联机（2 人轮流落子）：15×15 标准棋盘、无禁手 freestyle（连成五子及以上即胜，长连同样获胜），棋盘下满且无人连五为平局。房主执黑先行；回合 60 秒，超时自动托管落子（不淘汰）；掉线超过 120 秒且对方在线判负（forfeit）；全局 30 分钟超时未分胜负按平局结算（timeout）。棋盘无隐藏信息，DTO 全量下发（board 为 225 长一维数组，下标 = y×15+x）。单机模式为纯前端人机对战（AI 与服务端托管共用同一引擎），不走这些端点。',
      ws: '实时推送复用 /ws/chat：game:match:started/update/ended（match.game === "gomoku"），无专用轻量事件（落子频率低，全量 DTO 足够）。无 WebSocket 时 POST /presence + GET /sync 轮询降级。',
    },
    liar: {
      friends: { method: 'GET', path: '/api/games/liar/friends', auth: true, description: '骗子酒馆好友大厅：好友列表（online / inMatch 覆盖全部游戏）' },
      invites: { method: 'GET', path: '/api/games/liar/invites', auth: true, description: '收到/发出的骗子酒馆邀请（60 秒有效；invite 带 game:"liar"）' },
      inviteCreate: { method: 'POST', path: '/api/games/liar/invites', auth: true, description: '邀请好友加入骗子酒馆等待房间（body: {friendId}；2–4 人；返回 invite + match）' },
      inviteRespond: { method: 'POST', path: '/api/games/liar/invites/:id/respond', auth: true, description: '接受/拒绝邀请（body: {action:"accept"|"decline"}；接受成功返回 match）' },
      inviteCancel: { method: 'DELETE', path: '/api/games/liar/invites/:id', auth: true, description: '取消自己发出的邀请' },
      sync: { method: 'GET', path: '/api/games/liar/sync?matchId=', auth: true, description: '轮询降级：serverTime + 邀请 + 当前/指定对局（隐藏信息按观看者裁剪：myHand 只有自己的手牌，牌堆只有张数）' },
      presence: { method: 'POST', path: '/api/games/liar/presence', auth: true, description: '轮询降级心跳（与 2048 共用 presence TTL 存储）' },
      activeMatch: { method: 'GET', path: '/api/games/liar/matches/active', auth: true, description: '当前等待房间或进行中对局（无则 match: null）' },
      matchDetail: { method: 'GET', path: '/api/games/liar/matches/:id', auth: true, description: '房间/对局详情（含目标牌面、牌堆、开牌与事件流；非参与者 404）' },
      start: { method: 'POST', path: '/api/games/liar/matches/:id/start', auth: true, description: '房主开始对局（2–4 人；立即发牌进入第 1 局，座位 0 = 房主先行；回合 60 秒、全局 30 分钟）' },
      leave: { method: 'POST', path: '/api/games/liar/matches/:id/leave', auth: true, description: '离开等待房间；房主离开即解散（reason: cancelled；已开局请用 resign 认输出局）' },
      action: { method: 'POST', path: '/api/games/liar/matches/:id/actions', auth: true, description: '出牌 / 质疑（body: {type:"play", cards:[0-19]*1-3} 或 {type:"challenge"}）；质疑开牌后输家扣左轮扳机（子弹数 = 死亡人数+1），生死都重发开新局；回合 60 秒超时由服务端自动托管；非当前回合 409；限流 900/5min/用户' },
      resign: { method: 'POST', path: '/api/games/liar/matches/:id/resign', auth: true, description: '认输：自己立即出局（推高子弹数）；多人局剩余玩家继续，只剩一人时终局' },
      rules: '骗子酒馆好友联机（2–4 人）：牌堆 20 张（K×6 / Q×6 / A×6 / 鬼牌×2），每局每人发 5 张并随机宣布目标牌面（鬼牌万能）。轮到时盖着出 1–3 张或质疑上一手；质疑只翻开上一手——全真则质疑者输，掺假则被打出者输；输家扣左轮扳机（6 弹巢，子弹数 = 累计死亡人数 + 1），中弹出局；扣扳机后无论生死都重洗重发开新局。全员出完无人质疑为流局（flush）直接重发。认输 / 掉线 120 秒判负为立即出局；最后存活者获胜（last_standing），全局 30 分钟超时废弃（timeout）。手牌与牌堆牌面为隐藏信息，DTO 按观看者裁剪。单机模式为纯前端人机对战（AI 与服务端托管共用同一引擎），不走这些端点。',
      ws: '实时推送复用 /ws/chat：game:match:started/update/ended（match.game === "liar"，每个玩家收到按自己裁剪的 DTO）。无 WebSocket 时 POST /presence + GET /sync 轮询降级。',
    },
    uno: {
      friends: { method: 'GET', path: '/api/games/uno/friends', auth: true, description: 'UNO 好友大厅：好友列表（online / inMatch 覆盖全部游戏）' },
      invites: { method: 'GET', path: '/api/games/uno/invites', auth: true, description: '收到/发出的 UNO 邀请（60 秒有效；invite 带 game:"uno"）' },
      inviteCreate: { method: 'POST', path: '/api/games/uno/invites', auth: true, description: '邀请好友加入 UNO 等待房间（body: {friendId}；2–10 人；返回 invite + match）' },
      inviteRespond: { method: 'POST', path: '/api/games/uno/invites/:id/respond', auth: true, description: '接受/拒绝邀请（body: {action:"accept"|"decline"}）' },
      inviteCancel: { method: 'DELETE', path: '/api/games/uno/invites/:id', auth: true, description: '取消自己发出的邀请' },
      sync: { method: 'GET', path: '/api/games/uno/sync?matchId=', auth: true, description: '轮询降级：serverTime + 邀请 + 当前/指定对局（myHand 只有自己的手牌，牌堆只下发张数）' },
      presence: { method: 'POST', path: '/api/games/uno/presence', auth: true, description: '轮询降级心跳（与 2048 共用 presence TTL 存储）' },
      activeMatch: { method: 'GET', path: '/api/games/uno/matches/active', auth: true, description: '当前等待房间或进行中对局（无则 match: null）' },
      matchDetail: { method: 'GET', path: '/api/games/uno/matches/:id', auth: true, description: '房间/对局详情（顶牌、当前颜色、方向、我的手牌与各家张数；非参与者 404）' },
      start: { method: 'POST', path: '/api/games/uno/matches/:id/start', auth: true, description: '房主开始对局（2–10 人；立即发牌，座位 0 先手；回合 60 秒、全局 30 分钟）' },
      leave: { method: 'POST', path: '/api/games/uno/matches/:id/leave', auth: true, description: '离开等待房间；房主离开即解散（已开局请用 resign 认输出局）' },
      action: { method: 'POST', path: '/api/games/uno/matches/:id/actions', auth: true, description: '出牌 / 摸牌 / 跳过（body: {type:"play", cardId:0-107, color?} | {type:"draw"} | {type:"pass"}）；万能牌必须指定颜色，万能+4 受「手里还有当前颜色」限制；非当前回合 409' },
      resign: { method: 'POST', path: '/api/games/uno/matches/:id/resign', auth: true, description: '认输：自己立即出局；多人局剩余玩家继续，只剩一人时终局' },
      rules: 'UNO 好友联机（2–10 人）：108 张经典牌堆，每人 7 张，翻开第一张非万能牌开局，房主先手。出牌需同色 / 同数字 / 同功能；万能牌任选颜色，万能+4 在手牌仍有当前颜色时不可出。禁止跳过下一家，反转 2 人局视作禁止，+2 / 万能+4 让下一家摸牌并被跳过（不叠加）。摸牌后可立即打出或跳过。先出完手牌获胜（hand_empty）；认输 / 掉线 120 秒出局，最后存活者获胜（last_standing）；全局 30 分钟超时（timeout）。手牌与牌堆为隐藏信息，DTO 按观看者裁剪。单机模式为纯前端人机对战（AI 与服务端托管共用同一引擎），不走这些端点。',
      ws: '实时推送复用 /ws/chat：game:match:started/update/ended（match.game === "uno"，每个玩家收到按自己裁剪的 DTO）。无 WebSocket 时 POST /presence + GET /sync 轮询降级。',
    },
    xiangqi: {
      friends: { method: 'GET', path: '/api/games/xiangqi/friends', auth: true, description: '中国象棋好友大厅：好友列表（online / inMatch 覆盖全部游戏）' },
      invites: { method: 'GET', path: '/api/games/xiangqi/invites', auth: true, description: '收到/发出的象棋邀请（60 秒有效；invite 带 game:"xiangqi"）' },
      inviteCreate: { method: 'POST', path: '/api/games/xiangqi/invites', auth: true, description: '邀请好友加入象棋等待房间（body: {friendId}；恰好 2 人）' },
      inviteRespond: { method: 'POST', path: '/api/games/xiangqi/invites/:id/respond', auth: true, description: '接受/拒绝邀请（body: {action:"accept"|"decline"}）' },
      inviteCancel: { method: 'DELETE', path: '/api/games/xiangqi/invites/:id', auth: true, description: '取消自己发出的邀请' },
      sync: { method: 'GET', path: '/api/games/xiangqi/sync?matchId=', auth: true, description: '轮询降级：serverTime + 邀请 + 当前/指定对局（棋盘全量下发）' },
      presence: { method: 'POST', path: '/api/games/xiangqi/presence', auth: true, description: '轮询降级心跳（与 2048 共用 presence TTL 存储）' },
      activeMatch: { method: 'GET', path: '/api/games/xiangqi/matches/active', auth: true, description: '当前等待房间或进行中对局（无则 match: null）' },
      matchDetail: { method: 'GET', path: '/api/games/xiangqi/matches/:id', auth: true, description: '房间/对局详情（90 格棋盘、回合、最近一步、将军标记；非参与者 404）' },
      start: { method: 'POST', path: '/api/games/xiangqi/matches/:id/start', auth: true, description: '房主开始对局（恰好 2 人；房主执红先行；回合 60 秒、全局 30 分钟）' },
      leave: { method: 'POST', path: '/api/games/xiangqi/matches/:id/leave', auth: true, description: '离开等待房间；房主离开即解散（已开局请用 resign 认输）' },
      action: { method: 'POST', path: '/api/games/xiangqi/matches/:id/actions', auth: true, description: '走子（body: {type:"move", from:0-89, to:0-89}；合法性 / 将军 / 绝杀由服务端引擎判定）；非当前回合 409，非法着法 400' },
      resign: { method: 'POST', path: '/api/games/xiangqi/matches/:id/resign', auth: true, description: '认输：对方立即获胜' },
      rules: '中国象棋好友联机（恰好 2 人）：9×10 标准棋盘，房主执红先行。帅/将九宫一步、仕/士斜行、相/象田字不过河、马走日别马腿、车走直线、炮隔子吃、兵/卒过河可横走。走子后不得使己方将帅被将军（含将帅照面）；被将军且无合法着法为绝杀（checkmate），无着可走但未被将军为困毙（stalemate，判负）。连续 120 个半回合无吃子判和（draw）。回合 60 秒，超时由服务端自动托管走子（不淘汰）；掉线 120 秒判负；全局 30 分钟超时无胜者（timeout）。棋盘全量下发，无隐藏信息。单机模式为纯前端人机对战（AI 与服务端托管共用同一引擎），不走这些端点。',
      ws: '实时推送复用 /ws/chat：game:match:started/update/ended（match.game === "xiangqi"）。无 WebSocket 时 POST /presence + GET /sync 轮询降级。',
    },
    parkour: {
      friends: { method: 'GET', path: '/api/games/parkour/friends', auth: true, description: '霓虹跑酷好友大厅：好友列表（online / inMatch 覆盖全部游戏）' },
      invites: { method: 'GET', path: '/api/games/parkour/invites', auth: true, description: '收到/发出的跑酷邀请（60 秒有效；invite 带 game:"parkour"）' },
      inviteCreate: { method: 'POST', path: '/api/games/parkour/invites', auth: true, description: '邀请好友加入跑酷等待房间（body: {friendId}；2–6 人）' },
      inviteRespond: { method: 'POST', path: '/api/games/parkour/invites/:id/respond', auth: true, description: '接受/拒绝邀请（body: {action:"accept"|"decline"}）' },
      inviteCancel: { method: 'DELETE', path: '/api/games/parkour/invites/:id', auth: true, description: '取消自己发出的邀请' },
      sync: { method: 'GET', path: '/api/games/parkour/sync?matchId=', auth: true, description: '轮询降级：serverTime + 邀请 + 当前/指定对局（players 带实时 distance/coins/lane/pose）' },
      presence: { method: 'POST', path: '/api/games/parkour/presence', auth: true, description: '轮询降级心跳（与 2048 共用 presence TTL 存储）' },
      activeMatch: { method: 'GET', path: '/api/games/parkour/matches/active', auth: true, description: '本人仍在等待/比赛中的房间，或 null（已冲线/已出局返回 null）' },
      matchDetail: { method: 'GET', path: '/api/games/parkour/matches/:id', auth: true, description: '房间/对局详情（含最终排名与完赛用时；非参与者 404）' },
      start: { method: 'POST', path: '/api/games/parkour/matches/:id/start', auth: true, description: '房主开始比赛（2–6 人；服务端下发 seed + 3 秒倒计时，800m 同赛道幽灵竞速）' },
      leave: { method: 'POST', path: '/api/games/parkour/matches/:id/leave', auth: true, description: '离开等待房间；房主离开即解散（已开局请用 resign 退出并记为 DNF）' },
      action: { method: 'POST', path: '/api/games/parkour/matches/:id/actions', auth: true, description: '统一动作入口：{type:"progress",distanceM,coins,maxCombo,lane:0-2,pose,alive,cause?} 约 2Hz 上报；{type:"finish",distanceM,coins,maxCombo} 冲线。服务端做单调/速度/金币/车道校验并按下线顺序排名；限流 1500/5min/用户' },
      resign: { method: 'POST', path: '/api/games/parkour/matches/:id/resign', auth: true, description: '中途退出：本局记为 lost（cause: resign），其他玩家继续' },
      rules: '霓虹跑酷（3D 第三人称三车道，2–6 人）：自动前进，左右换道、跳跃、按住滑铲；撞列车/低路障/悬空牌或掉坑即出局，护盾抵挡一次撞击，磁铁吸金币，冲刺 4 秒无敌加速。800m 同 seed 赛道，先冲线者胜；全员结束或 150 秒超时按 距离 > 金币 > maxCombo 排名。3 秒倒计时；掉线 30 秒 DNF；等待房 30 分钟、结果保留 5 分钟。客户端本地 60fps 模拟并 2Hz 上报，服务端只做进度校验（速度上限），不做逐帧物理。单机无尽模式为纯前端 three.js 玩法，不走这些端点。',
      ws: '实时推送复用 /ws/chat：game:match:started/update/ended（match.game === "parkour"，progress 阶段 400ms 节流；DTO 含所有玩家 distance/coins/lane/pose/rank）。无 WebSocket 时 POST /presence + GET /sync 轮询降级。',
    },
  })
})

// 部署版本信息 — 用于 CI/CD 验证部署是否成功
app.get('/api/version', (_req, res) => {
  res.json({
    version: process.env.GIT_SHA || 'unknown',
    nodeVersion: process.version,
    nodeEnv: process.env.NODE_ENV || 'development',
    timestamp: new Date().toISOString(),
  })
})

// 健康检查 — 异步检查 DB 连通性 + 存储节点状态（必须在 errorHandler 之前注册）
app.get('/api/health', async (_req, res) => {
  const timestamp = new Date().toISOString()
  try {
    // 检查 DB 连通性
    await prisma.$queryRaw`SELECT 1`
    res.json({
      status: 'ok',
      db: 'connected',
      storageNode: isNodeConnected() ? 'connected' : 'disconnected',
      timestamp,
    })
  } catch (err) {
    res.status(503).json({
      status: 'degraded',
      db: 'disconnected',
      storageNode: isNodeConnected() ? 'connected' : 'disconnected',
      error: err instanceof Error ? err.message : 'Unknown DB error',
      timestamp,
    })
  }
})

// === 聊天图片中继（同源）— 必须在静态资源 / SPA fallback 之前 ===
app.use('/chat', chatUploadsRoutes)

// 生产环境：serve 构建后的前端 + SPA fallback（必须在 errorHandler 之前）
if (process.env.NODE_ENV === 'production') {
  const clientDist = path.join(__dirname, '../../client/dist')
  // 静态资源缓存 1 年（带 immutable），HTML 不缓存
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

// Global error handler — 必须是最后一个 app.use
app.use(errorHandler)

// 创建 HTTP Server（用于同时支持 Express + WebSocket）
const server = http.createServer(app)

// 初始化 WebSocket 隧道
initStorageTunnel(server)

// 自建聊天 WS 网关（/ws/xmpp）：必须在 initChatHub 之前注册，
// chatHub 会快照并转发未知路径的 upgrade
initChatWsGateway(server)

// 网页反代 WebSocket 中继（/proxy-ws/:siteId）——同样必须在 initChatHub 之前注册
initWebProxyWs(server)

// 初始化聊天 WebSocket Hub（/ws/chat）——现只承载游戏事件
initChatHub(server)

// 游戏定时器：邀请过期、超时结算、掉线判负、结束对局回收（每 15 秒，unref）
startGameSweeper()

// 股市 AI 事件：启动 5 秒后补当前 40 分钟批次，之后每 60 秒检查一次（unref）
startStockEventEngine()

// 宠物对战：回合超时 / 掉线判负 / 过期邀请清理（每 5 秒，unref）
initPetBattleBusy().catch((err) => console.warn('[petBattle] 忙碌集合恢复失败:', err))
startPetBattleSweeper()

// 网页反代：统计批量落库（每 15 秒）+ 黑名单缓存预热（失败只告警）
startProxyStatsFlusher()
refreshProxyBlacklist().catch((err) => console.warn('[proxy] 黑名单预热失败:', err instanceof Error ? err.message : err))

// 自建官方大群（延迟 20 秒；每 10 分钟对账一次，失败只告警）
startBigGroupSync()
// 聊天双后端：neko 账号全量同步 + neko 侧大群对账（未配置 NEKO_* 时内部 no-op）
startNekoAccountSync()
startLineWebBigGroupSync()

// 网盘文件定期同步
const syncInterval = setInterval(() => {
  syncDriveFiles().catch(err => console.error('[Sync] 定时同步失败:', err))
}, config.driveSyncIntervalMs)
syncInterval.unref()  // 不阻止进程退出

// 启动时初始化 FTS5 表（非阻塞）
ensureFTSTable().catch(err => {
  console.warn('[FTS] Initialization skipped:', err.message)
})

// 一次性系统迁移（限流默认值回填等，幂等，失败只告警）
runStartupMigrations().catch(err => {
  console.warn('[Migration] 启动迁移失败:', err instanceof Error ? err.message : err)
})

// 启动后延迟 10 秒执行去重 + 首次同步（等待节点连接）
const startupTimer = setTimeout(async () => {
  try {
    const removed = await deduplicateDriveFiles()
    if (removed > 0) {
      console.log(`[Dedup] 已清理 ${removed} 条重复的 DriveFile 记录`)
    }
  } catch (err) {
    console.error('[Dedup] 去重失败:', err)
  }
  console.log(`[Sync] 首次同步 (间隔: ${config.driveSyncIntervalMs}ms)`)
  syncDriveFiles().catch(err => console.error('[Sync] 首次同步失败:', err))
}, 10000)
startupTimer.unref()

// 单机榜一传说称号：延迟 30 秒全量重算一次（兜底历史数据 / 线上库直改），失败只告警
const leaderTitleTimer = setTimeout(() => {
  recomputeAllLeaderTitles().catch(err => {
    console.warn('[leaderTitle] 启动重算失败:', err instanceof Error ? err.message : err)
  })
}, 30000)
leaderTitleTimer.unref()

// 聊天积分红包：每分钟扫描退回过期红包（读时惰性结算的兜底，失败只告警）
const redPacketTimer = setInterval(() => {
  void settleExpiredRedPackets()
}, 60_000)
redPacketTimer.unref()  // 不阻止进程退出

// 公共银行分红（每日自动）：每分钟尝试一次（函数内部按 Asia/Shanghai 日界幂等，当天发过即跳过；
// 整体失败只记日志不抛出——定时器兜底，下一分钟自然重试）
const crisisDividendTimer = setInterval(() => {
  void runDailyDividend()
}, 60_000)
crisisDividendTimer.unref()

// 启动后延迟 15 秒先跑一次（与其他启动任务错峰；函数幂等且内部吞错，跨天重启也不漏发）
const crisisDividendStartup = setTimeout(() => {
  void runDailyDividend()
}, 15_000)
crisisDividendStartup.unref()

// === 进程级错误处理 ===
process.on('unhandledRejection', (reason) => {
  console.error('[Unhandled Rejection]', reason)
})

process.on('uncaughtException', (err) => {
  console.error('[Uncaught Exception]', err)
  // 不立即退出，记录后让现有请求完成；下次出错再退出
  // 生产环境由 Docker restart: unless-stopped 自动重启
})

// === 优雅停机 ===
let isShuttingDown = false
const shutdown = (signal: string) => {
  if (isShuttingDown) return
  isShuttingDown = true
  console.log(`\n[${signal}] 正在关闭服务器...`)

  clearInterval(syncInterval)
  clearInterval(redPacketTimer)
  clearInterval(crisisDividendTimer)
  clearTimeout(crisisDividendStartup)
  clearTimeout(startupTimer)
  stopBigGroupSync()
  stopNekoAccountSync()
  stopLineWebBigGroupSync()
  stopStockEventEngine()
  stopPetBattleSweeper()

  server.close((err) => {
    if (err) {
      console.error('[Shutdown] HTTP server 关闭失败:', err)
      process.exit(1)
    }
    console.log('[Shutdown] HTTP server 已关闭')

    prisma.$disconnect()
      .then(() => {
        console.log('[Shutdown] Prisma 已断开')
        process.exit(0)
      })
      .catch((e) => {
        console.error('[Shutdown] Prisma 断开失败:', e)
        process.exit(1)
      })
  })

  // 10 秒后强制退出
  setTimeout(() => {
    console.error('[Shutdown] 强制退出（超时）')
    process.exit(1)
  }, 10000).unref()
}

process.on('SIGTERM', () => shutdown('SIGTERM'))
process.on('SIGINT', () => shutdown('SIGINT'))

startTracking()

const port = config.port
server.listen(port, () => {
  console.log(`✦ LineWeb Server running on port ${port}`)
})
