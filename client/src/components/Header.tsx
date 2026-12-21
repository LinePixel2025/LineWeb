import { memo, useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { useAuth } from '../contexts/AuthContext'
import { useTheme } from '../contexts/ThemeContext'
import UserAvatar from './UserAvatar'
import Icon from './ui/Icon'

interface Props {
  onMenuToggle: () => void
}

const themeIcons = {
  auto: 'auto',
  dark: 'moon',
  light: 'sun',
} as const

export default memo(function Header({ onMenuToggle }: Props) {
  const { user, hasAdminAccess, logout } = useAuth()
  const { theme, toggleTheme } = useTheme()
  const [userMenuOpen, setUserMenuOpen] = useState(false)
  const [scrolled, setScrolled] = useState(false)
  const menuRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!userMenuOpen) return
    const handler = (event: MouseEvent) => {
      if (!menuRef.current?.contains(event.target as Node)) setUserMenuOpen(false)
    }
    document.addEventListener('mousedown', handler)
    return () => document.removeEventListener('mousedown', handler)
  }, [userMenuOpen])

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 4)
    onScroll()
    window.addEventListener('scroll', onScroll, { passive: true })
    return () => window.removeEventListener('scroll', onScroll)
  }, [])

  return (
    <header className={`gh-header${scrolled ? ' gh-header--scrolled' : ''}`}>
      <div className="gh-header-inner">
        <button
          className="gh-header-menu-btn gh-visible-mobile"
          onClick={onMenuToggle}
          aria-label="打开导航菜单"
        >
          <Icon name="menu" size={20} />
        </button>

        <Link to="/" className="gh-header-logo" aria-label="LineWeb 首页">
          <Icon name="logo" size={26} className="gh-header-logo-mark" />
          <span className="gh-header-brand-name">LineWeb</span>
        </Link>

        <div className="gh-header-center" />

        <div className="gh-header-actions">
          <button
            className="gh-header-icon-btn gh-header-theme-btn"
            onClick={toggleTheme}
            title={`主题：${theme === 'auto' ? '跟随系统' : theme === 'dark' ? '深色' : '浅色'}`}
            aria-label="切换主题"
          >
            <Icon name={themeIcons[theme]} size={18} />
          </button>

          {user ? (
            <div ref={menuRef} className="gh-header-user-wrap">
              <button
                className="gh-header-user-btn"
                onClick={() => setUserMenuOpen((open) => !open)}
                aria-expanded={userMenuOpen}
                aria-label="打开用户菜单"
              >
                <UserAvatar userId={user.id} username={user.username} size="sm" />
                <span className="gh-hidden-mobile gh-header-username">{user.username}</span>
                <Icon name="chevron-down" size={13} className="gh-header-chevron gh-hidden-mobile" />
              </button>
              {userMenuOpen && (
                <div className="gh-popover gh-header-menu">
                  <Link to="/profile" className="gh-popover-item" onClick={() => setUserMenuOpen(false)}>
                    个人资料
                  </Link>
                  {hasAdminAccess && (
                    <Link to="/admin" className="gh-popover-item" onClick={() => setUserMenuOpen(false)}>
                      管理面板
                    </Link>
                  )}
                  <div className="gh-popover-divider" />
                  <button
                    className="gh-popover-item"
                    onClick={() => {
                      setUserMenuOpen(false)
                      void logout()
                    }}
                  >
                    退出登录
                  </button>
                </div>
              )}
            </div>
          ) : (
            <Link to="/login" className="gh-btn gh-btn--primary gh-btn--sm">登录</Link>
          )}
        </div>
      </div>
    </header>
  )
})
