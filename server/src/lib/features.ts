/**
 * Site-level feature switches. The client keeps an equivalent copy.
 * Removed entertainment, chat and drive modules are intentionally not listed;
 * legacy rows in FeatureFlag are ignored by the feature service.
 */
export const FEATURE_KEYS = [
  'posts',
  'comments',
  'pages',
  'aiAssistant',
  'webProxy',
  'calculator',
  'oauthApps',
  'registration',
] as const

export type FeatureKey = typeof FEATURE_KEYS[number]

export interface FeatureDefinition {
  key: FeatureKey
  label: string
  description: string
  group: string
}

export const FEATURE_DEFINITIONS: readonly FeatureDefinition[] = [
  { key: 'posts', label: '文章', description: '文章列表、详情、发布与编辑', group: '内容' },
  { key: 'comments', label: '评论', description: '评论树、发表评论与评论管理', group: '内容' },
  { key: 'pages', label: '自定义页面', description: '功能页与动态页面', group: '内容' },
  { key: 'aiAssistant', label: 'AI 助手', description: '站点问答助手与 AI 写作', group: 'AI' },
  { key: 'webProxy', label: '网页反代', description: '网页代理浏览与站点管理', group: '系统' },
  { key: 'calculator', label: '科学计算器', description: '纯前端科学计算器页面', group: '系统' },
  { key: 'oauthApps', label: '第三方应用授权', description: '授权第三方应用访问账号', group: '系统' },
  { key: 'registration', label: '新用户注册', description: '允许提交新注册申请', group: '系统' },
]

export const DEFAULT_FEATURE_MAP = Object.fromEntries(
  FEATURE_KEYS.map((key) => [key, true]),
) as Record<FeatureKey, boolean>

export function isFeatureKey(value: unknown): value is FeatureKey {
  return typeof value === 'string' && (FEATURE_KEYS as readonly string[]).includes(value)
}

export function effectiveFeatureEnabled(
  map: Readonly<Record<FeatureKey, boolean>>,
  key: FeatureKey,
): boolean {
  return map[key] !== false
}
