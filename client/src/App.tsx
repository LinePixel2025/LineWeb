import { Component, lazy, Suspense, useEffect, type ReactNode } from 'react'
import { BrowserRouter, Route, Routes } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { AuthProvider, useAuth } from './contexts/AuthContext'
import { FeatureProvider } from './contexts/FeatureContext'
import { ThemeProvider } from './contexts/ThemeContext'
import Layout from './components/Layout'
import { AdminRoute, RequireAuth, RequireFeature } from './components/Guards'

const HomePage = lazy(() => import('./pages/HomePage'))
const AdminLayout = lazy(() => import('./components/AdminLayout'))
const LoginPage = lazy(() => import('./pages/LoginPage'))
const RegisterPage = lazy(() => import('./pages/RegisterPage'))
const PostsPage = lazy(() => import('./pages/PostsPage'))
const PostPage = lazy(() => import('./pages/PostPage'))
const CalculatorPage = lazy(() => import('./pages/CalculatorPage'))
const FeaturesPage = lazy(() => import('./pages/FeaturesPage'))
const WebProxyPage = lazy(() => import('./pages/WebProxyPage'))
const WebProxyViewPage = lazy(() => import('./pages/WebProxyViewPage'))
const ProfilePage = lazy(() => import('./pages/ProfilePage'))
const DynamicPage = lazy(() => import('./pages/DynamicPage'))
const AppCenterPage = lazy(() => import('./pages/AppCenterPage'))
const PersonalSpacePage = lazy(() => import('./pages/PersonalSpacePage'))
const SsoPage = lazy(() => import('./pages/SsoPage'))
const AuthorizePage = lazy(() => import('./pages/AuthorizePage'))
const AdminPage = lazy(() => import('./pages/AdminPage'))
const EditorPage = lazy(() => import('./pages/EditorPage'))
const CommentAdminPage = lazy(() => import('./pages/admin/CommentAdminPage'))
const PageList = lazy(() => import('./pages/admin/PageList'))
const PageEditor = lazy(() => import('./pages/admin/PageEditor'))
const UserAdminPage = lazy(() => import('./pages/admin/UserAdminPage'))
const DeviceMonitorPage = lazy(() => import('./pages/admin/DeviceMonitorPage'))
const AiAdminPage = lazy(() => import('./pages/admin/AiAdminPage'))
const ApiDocsPage = lazy(() => import('./pages/admin/ApiDocsPage'))
const AppAdminPage = lazy(() => import('./pages/admin/AppAdminPage'))
const UpdateAdminPage = lazy(() => import('./pages/admin/UpdateAdminPage'))
const ProxyAdminPage = lazy(() => import('./pages/admin/ProxyAdminPage'))
const FeatureAdminPage = lazy(() => import('./pages/admin/FeatureAdminPage'))
const AnnouncementAdminPage = lazy(() => import('./pages/admin/AnnouncementAdminPage'))

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 5 * 60 * 1000,
      gcTime: 30 * 60 * 1000,
      retry: 1,
      refetchOnWindowFocus: false,
    },
  },
})

function RouteLoading() {
  return (
    <div style={{ display: 'flex', justifyContent: 'center', alignItems: 'center', minHeight: '60vh' }}>
      <div className="gh-spinner" />
    </div>
  )
}

interface RouteErrorBoundaryState {
  error: Error | null
}

class RouteErrorBoundary extends Component<{ children: ReactNode }, RouteErrorBoundaryState> {
  state: RouteErrorBoundaryState = { error: null }

  static getDerivedStateFromError(error: Error): RouteErrorBoundaryState {
    return { error }
  }

  render() {
    if (!this.state.error) return this.props.children

    return (
      <main className="gh-route-error" role="alert">
        <div className="gh-route-error-card">
          <p className="gh-route-error-eyebrow">页面加载失败</p>
          <h1 className="gh-route-error-title">暂时无法打开这个页面</h1>
          <p className="gh-route-error-message">请重新加载页面。若问题持续，请先重启开发服务或清理浏览器缓存。</p>
          <button className="gh-btn gh-btn--primary" onClick={() => window.location.reload()}>
            重新加载
          </button>
        </div>
      </main>
    )
  }
}

/** 登出/换号时清空 React Query 缓存，避免上一个账号的数据串号。 */
function AuthCacheReset() {
  const { user } = useAuth()
  useEffect(() => {
    if (!user) queryClient.clear()
  }, [user])
  return null
}

export default function App() {
  return (
    <BrowserRouter>
      <QueryClientProvider client={queryClient}>
        <AuthProvider>
          <AuthCacheReset />
          <FeatureProvider>
            <ThemeProvider>
              <RouteErrorBoundary>
                <Suspense fallback={<RouteLoading />}>
                  <Routes>
                    <Route element={<Layout />}>
                      <Route path="/login" element={<LoginPage />} />
                      <Route path="/sso" element={<SsoPage />} />
                      <Route path="/register" element={<RegisterPage />} />
                      <Route element={<RequireAuth />}>
                        <Route path="/" element={<HomePage />} />
                        <Route element={<RequireFeature feature="posts" />}>
                          <Route path="/posts" element={<PostsPage />} />
                          <Route path="/posts/:slug" element={<PostPage />} />
                        </Route>
                        <Route element={<RequireFeature feature="pages" />}>
                          <Route path="/features" element={<FeaturesPage />} />
                          <Route path="/page/:slug" element={<DynamicPage />} />
                        </Route>
                        <Route element={<RequireFeature feature="calculator" />}>
                          <Route path="/calculator" element={<CalculatorPage />} />
                        </Route>
                        <Route element={<RequireFeature feature="webProxy" />}>
                          <Route path="/webproxy" element={<WebProxyPage />} />
                          <Route path="/webproxy/:siteId" element={<WebProxyViewPage />} />
                        </Route>
                        <Route element={<RequireFeature feature="oauthApps" />}>
                          <Route path="/authorize" element={<AuthorizePage />} />
                        </Route>
                        <Route path="/profile" element={<ProfilePage />} />
                        <Route path="/apps" element={<AppCenterPage />} />
                      </Route>
                    </Route>

                    <Route element={<AdminRoute><AdminLayout /></AdminRoute>}>
                      <Route path="/admin" element={<AdminPage />} />
                      <Route path="/admin/new" element={<EditorPage />} />
                      <Route path="/admin/edit/:id" element={<EditorPage />} />
                      <Route path="/admin/comments" element={<CommentAdminPage />} />
                      <Route path="/admin/pages" element={<PageList />} />
                      <Route path="/admin/pages/new" element={<PageEditor />} />
                      <Route path="/admin/pages/:id/edit" element={<PageEditor />} />
                      <Route path="/admin/announcements" element={<AnnouncementAdminPage />} />
                      <Route path="/admin/users" element={<UserAdminPage />} />
                      <Route path="/admin/devices" element={<DeviceMonitorPage />} />
                      <Route path="/admin/features" element={<FeatureAdminPage />} />
                      <Route path="/admin/api" element={<ApiDocsPage />} />
                      <Route path="/admin/ai" element={<AiAdminPage />} />
                      <Route path="/admin/apps" element={<AppAdminPage />} />
                      <Route path="/admin/updates" element={<UpdateAdminPage />} />
                      <Route path="/admin/proxy" element={<ProxyAdminPage />} />
                      <Route path="/personal-space" element={<PersonalSpacePage />} />
                    </Route>
                  </Routes>
                </Suspense>
              </RouteErrorBoundary>
            </ThemeProvider>
          </FeatureProvider>
        </AuthProvider>
      </QueryClientProvider>
    </BrowserRouter>
  )
}
