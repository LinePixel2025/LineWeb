import type { IconName } from '../components/ui/Icon'

export interface AdminNavItem {
  path: string
  label: string
  icon: IconName
  showPendingBadge?: boolean
}

export interface AdminNavSection {
  title: string
  items: AdminNavItem[]
}

/**
 * 管理区导航。
 *
 * 各管理功能保持为可直接进入的独立入口；侧栏分组只负责降低扫描成本，
 * 不再把多个页面折叠进同一个 Tab 容器。可见性仍由 permissions.ts 按路径判定。
 */
export const ADMIN_NAV_SECTIONS: AdminNavSection[] = [
  {
    title: '内容',
    items: [
      { path: '/admin', label: '文章管理', icon: 'book' },
      { path: '/admin/new', label: '写文章', icon: 'edit' },
      { path: '/admin/comments', label: '评论管理', icon: 'message' },
      { path: '/admin/pages', label: '页面管理', icon: 'file' },
      { path: '/admin/announcements', label: '站点公告', icon: 'megaphone' },
    ],
  },
  {
    title: '用户',
    items: [
      { path: '/admin/users', label: '用户管理', icon: 'users', showPendingBadge: true },
      { path: '/admin/devices', label: '设备监控', icon: 'eye' },
      { path: '/admin/chat', label: '聊天治理', icon: 'shield' },
    ],
  },
  {
    title: 'AI',
    items: [
      { path: '/admin/ai', label: 'AI 助手', icon: 'sparkles' },
      { path: '/admin/ai-chat', label: 'AI 对话设置', icon: 'ai' },
    ],
  },
  {
    title: '运营',
    items: [
      { path: '/admin/points', label: '积分体系', icon: 'coin' },
      { path: '/admin/crisis', label: 'Lineweb 危机', icon: 'wallet' },
      { path: '/admin/company', label: '公司', icon: 'bank' },
    ],
  },
  {
    title: '平台',
    items: [
      { path: '/admin/features', label: '功能开关', icon: 'toggles' },
      { path: '/admin/apps', label: '统一登录与授权', icon: 'shield' },
      { path: '/admin/updates', label: '应用更新托管', icon: 'upload' },
      { path: '/admin/proxy', label: '网页反代', icon: 'globe' },
      { path: '/personal-space', label: '个人空间', icon: 'home' },
      { path: '/admin/api', label: 'API 接入', icon: 'api' },
    ],
  },
]

/** 按完整路径段匹配，避免 /admin/ai 误吞 /admin/ai-chat。 */
export function isAdminNavItemActive(itemPath: string, pathname: string): boolean {
  if (itemPath === '/admin') {
    return pathname === '/admin' || pathname.startsWith('/admin/edit/')
  }
  return pathname === itemPath || pathname.startsWith(`${itemPath}/`)
}
