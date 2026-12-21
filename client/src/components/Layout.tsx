import { memo, useEffect, useState } from 'react'
import { Outlet, useLocation } from 'react-router-dom'
import Header from './Header'
import Sidebar from './Sidebar'
import SiteAnnouncementBar from './SiteAnnouncementBar'
import SiteAnnouncementAckGate from './SiteAnnouncementAckGate'
import { SiteAnnouncementProvider } from '../contexts/SiteAnnouncementContext'
import { useFeature } from '../contexts/FeatureContext'
import { useAuth } from '../contexts/AuthContext'
import { onMediaQueryChange } from '../lib/mediaQuery'

export default memo(function Layout() {
  const [collapsed, setCollapsed] = useState(false)
  const [mobileOpen, setMobileOpen] = useState(false)
  const { isEnabled } = useFeature()
  const { user } = useAuth()
  const location = useLocation()
  const isProxyViewRoute = /^\/webproxy\/\d+/.test(location.pathname)
  const isAuthRoute = location.pathname === '/login'
    || location.pathname === '/register'
    || location.pathname === '/sso'

  useEffect(() => setMobileOpen(false), [location.pathname])

  useEffect(() => {
    return onMediaQueryChange('(max-width: 1279px)', (matches) => {
      if (!matches) setMobileOpen(false)
    })
  }, [])

  useEffect(() => {
    if (!mobileOpen) return
    const previousOverflow = document.body.style.overflow
    const handleEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setMobileOpen(false)
    }
    document.body.style.overflow = 'hidden'
    window.addEventListener('keydown', handleEscape)
    return () => {
      document.body.style.overflow = previousOverflow
      window.removeEventListener('keydown', handleEscape)
    }
  }, [mobileOpen])

  if (isProxyViewRoute) {
    return (
      <div className="gh-layout-root gh-layout-root--immersive">
        <main className="gh-proxy-immersive">
          <Outlet />
        </main>
      </div>
    )
  }

  return (
    <SiteAnnouncementProvider>
      <div className={`gh-layout-root${isAuthRoute ? ' gh-layout-root--auth' : ''}`}>
        <Header onMenuToggle={() => setMobileOpen((open) => !open)} />
        {!isAuthRoute && (
          <Sidebar
            collapsed={collapsed}
            mobileOpen={mobileOpen}
            onClose={() => setMobileOpen(false)}
            onToggleCollapse={() => setCollapsed((value) => !value)}
          />
        )}
        <main className={`gh-content ${collapsed ? 'gh-content--collapsed' : ''} ${isAuthRoute ? 'gh-content--auth' : ''}`}>
          <SiteAnnouncementBar />
          <SiteAnnouncementAckGate />
          <Outlet />
          {!isAuthRoute && (
            <footer className="gh-footer">
              <p className="gh-footer-copy">© {new Date().getFullYear()} LineWeb</p>
              <div className="gh-footer-links">
                {user && isEnabled('pages') && <a href="/features">关于</a>}
                {user && isEnabled('posts') && <a href="/posts">文章</a>}
              </div>
            </footer>
          )}
        </main>
      </div>
    </SiteAnnouncementProvider>
  )
})
