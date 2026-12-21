import { z } from 'zod'
import { USER_ROLES } from '../lib/permissions.js'
import { APP_SCOPES } from '../lib/appScopes.js'

function parseCorsOrigins(raw: string | undefined): string | string[] | boolean {
  if (!raw) return 'http://localhost:5173'
  if (raw === '*') return true
  const origins = raw.split(',').map((item) => item.trim()).filter(Boolean)
  return origins.length === 1 ? origins[0] : origins
}

function requireEnv(key: string, fallback?: string): string {
  const value = process.env[key] || fallback
  if (!value) throw new Error(`环境变量 ${key} 未设置，请检查 .env 或部署配置`)
  return value
}

export const config = {
  port: parseInt(process.env.PORT || '3001', 10),
  jwtSecret: requireEnv('JWT_SECRET', process.env.NODE_ENV === 'production' ? undefined : 'lineweb-dev-secret'),
  jwtExpiresIn: '7d' as const,
  oauthCodeTtlMs: 5 * 60 * 1000,
  oauthAccessTokenTtl: '1h' as const,
  oauthAccessTokenTtlSeconds: 3600,
  oauthRefreshTokenTtlMs: 30 * 24 * 60 * 60 * 1000,
  oauthRefreshTokenTtlSeconds: 2592000,
  oauthAccessTokenType: 'app' as const,
  corsOrigin: parseCorsOrigins(process.env.CORS_ORIGIN),
  storageNodeToken: requireEnv('STORAGE_NODE_TOKEN', process.env.NODE_ENV === 'production' ? undefined : 'lineweb-storage-node-secret'),
  uploadChunkKB: parseInt(process.env.UPLOAD_CHUNK_KB || '64', 10),
  downloadChunkKB: parseInt(process.env.DOWNLOAD_CHUNK_KB || '256', 10),
  streamChunkKB: parseInt(process.env.STREAM_CHUNK_KB || '4096', 10),
  proxyMaxConcurrent: Math.max(1, parseInt(process.env.PROXY_MAX_CONCURRENT || '24', 10)),
  proxyQueueLimit: Math.max(0, parseInt(process.env.PROXY_QUEUE_LIMIT || '64', 10)),
  proxyQueueTimeoutMs: Math.max(1000, parseInt(process.env.PROXY_QUEUE_TIMEOUT_MS || '15000', 10)),
  proxyWsMaxConnections: Math.max(1, parseInt(process.env.PROXY_WS_MAX_CONNECTIONS || '100', 10)),
  proxyUpstreamTimeoutMs: Math.max(5000, parseInt(process.env.PROXY_UPSTREAM_TIMEOUT_MS || '60000', 10)),
  proxyUpstreamRetries: Math.max(0, parseInt(process.env.PROXY_UPSTREAM_RETRIES || '1', 10)),
}

export const registerSchema = z.object({
  username: z.string().min(2).max(50),
  email: z.string().email().max(100),
  password: z.string().min(6).max(100),
})

export const loginSchema = z.object({
  identifier: z.string().min(1).max(100).optional(),
  email: z.string().email().optional(),
  username: z.string().min(1).max(50).optional(),
  password: z.string().min(1).max(100),
  rememberDays: z.number().int().min(1).max(90).optional(),
}).refine((data) => data.identifier || data.email || data.username, {
  message: '请输入邮箱或用户名',
})

export const postSchema = z.object({
  title: z.string().min(1).max(200),
  content: z.string().min(1),
  summary: z.string().max(500).optional(),
  slug: z.string().min(1).max(255),
  published: z.boolean().optional().default(false),
})
export const postUpdateSchema = postSchema.partial()

export const pageSchema = z.object({
  title: z.string().min(1).max(200),
  slug: z.string().min(1).max(255),
  schema: z.string().min(1, '页面 Schema 不能为空'),
  published: z.boolean().optional().default(false),
  featured: z.boolean().optional().default(false),
  featureEmoji: z.string().max(10).nullish(),
  featureDesc: z.string().max(200).nullish(),
})
export const pageUpdateSchema = pageSchema.partial()

export const updateSettingsSchema = z.object({
  settings: z.string().min(1, '设置不能为空'),
})

export const updateProfileSchema = z.object({
  username: z.string().min(2).max(50).optional(),
  currentPassword: z.string().min(1).max(100).optional(),
  newPassword: z.string().min(6).max(100).optional(),
}).refine((data) => data.username || data.newPassword, {
  message: '请提供要修改的用户名或新密码',
})

export const commentSchema = z.object({
  content: z.string().min(1, '评论不能为空').max(2000, '评论过长'),
  postId: z.number().int().positive(),
  parentId: z.number().int().positive().optional(),
})
export const commentUpdateSchema = z.object({
  content: z.string().min(1, '评论内容不能为空').max(2000, '评论过长'),
})

export const updateUserSchema = z.object({
  role: z.enum(USER_ROLES).optional(),
  password: z.string().min(6).max(100).optional(),
})
export const updateUserStatusSchema = z.object({
  status: z.enum(['active', 'rejected']),
})
export const updateUserRateLimitSchema = z.object({
  apiRateLimit: z.number().int().min(0).max(100000),
})

export const pushScreenTimeSchema = z.object({
  totalSeconds: z.number().int().min(0).max(86400),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
})
export const setDailyGoalSchema = z.object({
  goalSeconds: z.number().int().min(0).max(86400).nullable(),
})
export const screenTimeRangeSchema = z.object({
  from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
}).refine(({ from, to }) => to >= from, {
  message: '结束日期不能早于起始日期',
  path: ['to'],
}).refine(({ from, to }) => {
  const spanDays = Math.round((Date.parse(to) - Date.parse(from)) / 86400000)
  return spanDays <= 62
}, {
  message: '查询跨度不能超过 62 天',
  path: ['to'],
})

export const aiChatSchema = z.object({
  message: z.string().min(1, '消息不能为空').max(2000, '消息过长'),
  history: z.array(z.object({
    role: z.enum(['user', 'assistant']),
    content: z.string(),
  })).max(20).optional().default([]),
})
export const aiConfigUpdateSchema = z.object({
  provider: z.string().min(1).max(50).optional(),
  model: z.string().min(1).max(100).optional(),
  apiKey: z.string().max(200).optional(),
  baseUrl: z.string().max(500).nullable().optional(),
  systemPrompt: z.string().max(3000).optional(),
  isEnabled: z.boolean().optional(),
})
export const aiWriteSummarySchema = z.object({
  content: z.string().min(1, '正文不能为空').max(20000, '正文过长，请缩减后重试'),
})
export const aiWritePolishSchema = z.object({
  text: z.string().min(1, '请先选中要处理的文字').max(6000, '选中文字过长'),
  action: z.enum(['polish', 'expand', 'fix']).optional().default('polish'),
})
export const aiWriteTitlesSchema = z.object({
  content: z.string().min(1, '正文不能为空').max(20000, '正文过长，请缩减后重试'),
  summary: z.string().max(500).optional(),
})
export const aiWriteDraftSchema = z.object({
  prompt: z.string().min(1, '请输入主题或要求').max(2000, '描述过长'),
  outline: z.string().max(2000).optional(),
  tone: z.enum(['formal', 'casual', 'tech', 'story']).optional(),
  length: z.enum(['short', 'medium', 'long']).optional(),
})

export const oauthAuthorizeQuerySchema = z.object({
  client_id: z.string().min(1).max(100),
  redirect_uri: z.string().min(1).max(500),
  scope: z.string().min(1).max(500),
  state: z.string().max(200).optional(),
})
export const oauthAuthorizeDecisionSchema = oauthAuthorizeQuerySchema.extend({
  decision: z.enum(['approve', 'deny']),
})
export const oauthTokenSchema = z.object({
  grant_type: z.enum(['authorization_code', 'refresh_token']),
  client_id: z.string().min(1).max(100),
  client_secret: z.string().max(200).optional(),
  code: z.string().max(200).optional(),
  redirect_uri: z.string().max(500).optional(),
  code_verifier: z.string().max(200).optional(),
  refresh_token: z.string().max(200).optional(),
})
export const oauthRevokeSchema = z.object({
  client_id: z.string().min(1).max(100),
  client_secret: z.string().max(200).optional(),
  token: z.string().min(1).max(200),
})

const oidcSettings = {
  oidcMode: z.enum(['silent', 'once', 'always']).optional(),
  oidcFields: z.array(z.enum(['picture', 'email', 'role', 'healthSync'])).max(4).optional(),
}
export const oauthClientCreateSchema = z.object({
  ...oidcSettings,
  name: z.string().min(1).max(60),
  description: z.string().max(200).optional(),
  homepage: z.string().max(300).optional(),
  redirectUris: z.array(z.string().min(1).max(500)).min(1).max(20),
  allowedScopes: z.array(z.enum(APP_SCOPES)).default([]),
  clientType: z.enum(['confidential', 'public']).default('confidential'),
})
export const oauthClientUpdateSchema = z.object({
  ...oidcSettings,
  name: z.string().min(1).max(60).optional(),
  description: z.string().max(200).optional(),
  homepage: z.string().max(300).optional(),
  redirectUris: z.array(z.string().min(1).max(500)).min(1).max(20).optional(),
  allowedScopes: z.array(z.enum(APP_SCOPES)).min(1).optional(),
  clientType: z.enum(['confidential', 'public']).optional(),
  isActive: z.boolean().optional(),
})

export const proxyCompatModeSchema = z.enum(['auto', 'legacy', 'modern'])
export const proxySiteCreateSchema = z.object({
  url: z.string().trim().min(1, '请输入网站地址').max(500),
  name: z.string().trim().min(1).max(60).optional(),
  forceDesktop: z.boolean().optional(),
  compatMode: proxyCompatModeSchema.optional(),
})
export const proxySiteUpdateSchema = z.object({
  name: z.string().trim().min(1, '名称不能为空').max(60).optional(),
  forceDesktop: z.boolean().optional(),
  compatMode: proxyCompatModeSchema.optional(),
}).refine((data) =>
  data.name !== undefined || data.forceDesktop !== undefined || data.compatMode !== undefined,
{
  message: '没有需要更新的字段',
})
