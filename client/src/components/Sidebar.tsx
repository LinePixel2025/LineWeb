import { memo } from 'react'
import { Link, useLocation } from 'react-router-dom'
import { useAuth } from '../contexts/AuthContext'
import { useFeature } from '../contexts/FeatureContext'
import { canAccessAdminPath } from '../lib/permissions'
import Icon, { type IconName } from './ui/Icon'

interface Props {
  collapsed: boolean
  mobileOpen: boolean
  onClose: () => void
  onToggleCollapse: () => void
}

interface SidebarItem {
  path: string
  label: string
  icon: IconName
  feature?: 'posts' | 'pages' | 'calculator' | 'webProxy'
}

const sections: { title: string; requireAuth?: boolean; items: SidebarItem[] }[] = [
  { title: '首页', items: [{ path: '/', label: '概览', icon: 'home' }] },
  {
    title: '内容',
    items: [
      { path: '/posts', label: '文章', icon: 'book', feature: 'posts' },
      { path: '/features', label: '自定义页面', icon: 'compass', feature: 'pages' },
      { path: '/calculator', label: '科学计算器', icon: 'settings', feature: 'calculator' },
    ],
  },
  {
    title: '工具',
    items: [
      { path: '/webproxy', label: '网页反代', icon: 'globe', feature: 'webProxy' },
      { path: '/apps', label: '应用中心', icon: 'grid' },
      { path: '/profile', label: '个人资料', icon: 'user' },
    ],
  },
  {
    title: '管理',
    requireAuth: true,
    items: [{ path: '/admin', label: '管理面板', icon: 'dashboard' }],
  },
]

export default memo(function Sidebar({ collapsed, mobileOpen, onClose, onToggleCollapse }: Props) {
  const { user } = useAuth()
  const { isEnabled } = useFeature()
  const location = useLocation()

  const isActive = (path: string) => {
    if (path === '/') return location.pathname === '/'
    return location.pathname.startsWith(path)
  }

  return (
    <>
      {mobileOpen && <div className="gh-sidebar-overlay" onClick={onClose} />}
      <aside
        className={`gh-sidebar ${collapsed ? 'gh-sidebar--collapsed' : ''} ${mobileOpen ? 'gh-sidebar--open' : ''}`}
        aria-label="主导航"
      >
        <div className="gh-sidebar-brand gh-sidebar-brand--drawer">
          <Link to="/" className="gh-sidebar-brand-link" onClick={onClose}>
            <Icon name="logo" size={22} />
            <span className="gh-sidebar-brand-name">LineWeb</span>
          </Link>
          <button className="gh-sidebar-close" onClick={onClose} aria-label="关闭导航菜单">
            <Icon name="close" size={16} />
          </button>
        </div>

        <nav className="gh-sidebar-nav">
          {sections.map((section) => {
            if (section.requireAuth && !user) return null
            const visibleItems = section.items.filter((item) => {
              if (!user && item.path !== '/') return false
              if (item.feature && !isEnabled(item.feature)) return false
              if (item.path.startsWith('/admin') && !canAccessAdminPath(user, item.path)) return false
              return true
            })
            if (visibleItems.length === 0) return null
            return (
              <div key={section.title} className="gh-sidebar-section">
                <div className="gh-sidebar-section-title">{section.title}</div>
                {visibleItems.map((item) => (
                  <Link
                    key={item.path}
                    to={item.path}
                    className={`gh-sidebar-item ${isActive(item.path) ? 'gh-sidebar-item--active' : ''}`}
                    aria-current={isActive(item.path) ? 'page' : undefined}
                    onClick={onClose}
                  >
                    <Icon name={item.icon} size={18} className="gh-sidebar-icon" />
                    <span className="gh-sidebar-label">{item.label}</span>
                  </Link>
                ))}
              </div>
            )
          })}
        </nav>

        <div className="gh-sidebar-footer">
          <button
            className="gh-sidebar-item gh-sidebar-collapse-btn"
            onClick={() => {
              if (window.matchMedia('(max-width: 1279px)').matches) {
                onClose()
                return
              }
              onToggleCollapse()
            }}
            title={collapsed ? '展开侧栏' : '收起侧栏'}
            aria-label={collapsed ? '展开侧栏' : '收起侧栏'}
          >
            <Icon name={collapsed ? 'chevron-right' : 'chevron-left'} size={18} className="gh-sidebar-icon" />
            <span className="gh-sidebar-label">{collapsed ? '展开' : '收起'}</span>
          </button>
        </div>
      </aside>
    </>
  )
})
