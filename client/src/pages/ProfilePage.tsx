import { useEffect, useState } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { useAuth } from '../contexts/AuthContext'
import UserAvatar from '../components/UserAvatar'
import AvatarCropDialog from '../components/AvatarCropDialog'
import DigitalHealthSection from '../components/DigitalHealthSection'
import { Alert, Badge, Button, Icon, Input, SegmentedControl } from '../components/ui'
import api from '../lib/api'
import { identityLabel } from '../lib/oidc'
import { appScopeLabel, isHighRiskScope } from '../lib/appScopes'
import { roleLabel } from '../lib/permissions'
import { useLowPerformanceMode } from '../lib/performanceMode'

interface UserGrant {
  oidc?: boolean
  id: number
  scopes: string[]
  createdAt: string
  lastUsedAt: string | null
  client: {
    name: string
    description: string | null
    homepage: string | null
  }
}

export default function ProfilePage() {
  const { user, logout, updateProfile } = useAuth()
  const [lowPerformanceMode, setLowPerformanceMode] = useLowPerformanceMode()
  const navigate = useNavigate()
  const location = useLocation()
  const [activeTab, setActiveTab] = useState(() => location.hash === '#digital-health' ? 'digital-health' : 'overview')
  const [cropFile, setCropFile] = useState<File | null>(null)
  const [username, setUsername] = useState(user?.username ?? '')
  const [usernameError, setUsernameError] = useState('')
  const [usernameSuccess, setUsernameSuccess] = useState(false)
  const [updatingUsername, setUpdatingUsername] = useState(false)
  const [currentPassword, setCurrentPassword] = useState('')
  const [newPassword, setNewPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [passwordError, setPasswordError] = useState('')
  const [passwordSuccess, setPasswordSuccess] = useState(false)
  const [updatingPassword, setUpdatingPassword] = useState(false)
  const [grants, setGrants] = useState<UserGrant[]>([])
  const [grantsLoading, setGrantsLoading] = useState(true)
  const [grantsError, setGrantsError] = useState('')
  const [revokingId, setRevokingId] = useState<number | null>(null)

  const fetchGrants = () => {
    setGrantsLoading(true)
    api.get<{ grants: UserGrant[] }>('/oauth/grants')
      .then((data) => {
        setGrants(data.grants)
        setGrantsError('')
      })
      .catch((error: unknown) => setGrantsError(error instanceof Error ? error.message : '加载已授权应用失败'))
      .finally(() => setGrantsLoading(false))
  }

  useEffect(() => {
    fetchGrants()
  }, [])

  useEffect(() => {
    if (location.hash === '#digital-health') setActiveTab('digital-health')
  }, [location.hash])

  useEffect(() => {
    setUsername(user?.username ?? '')
  }, [user?.username])

  const handleLogout = () => {
    void logout()
    navigate('/')
  }

  const handleRevoke = async (grant: UserGrant) => {
    if (!confirm(`确定要撤销「${grant.client.name}」的授权吗？授权令牌将失效。`)) return
    setRevokingId(grant.id)
    try {
      await api.delete(`/oauth/grants/${grant.id}`)
      setGrants((previous) => previous.filter((item) => item.id !== grant.id))
    } catch (error: unknown) {
      setGrantsError(error instanceof Error ? error.message : '撤销失败')
    } finally {
      setRevokingId(null)
    }
  }

  const handleUsernameSubmit = async (event: React.FormEvent) => {
    event.preventDefault()
    setUsernameError('')
    setUsernameSuccess(false)
    setUpdatingUsername(true)
    try {
      await updateProfile({ username: username.trim() })
      setUsernameSuccess(true)
    } catch (error: unknown) {
      setUsernameError(error instanceof Error ? error.message : '修改用户名失败')
    } finally {
      setUpdatingUsername(false)
    }
  }

  const handlePasswordSubmit = async (event: React.FormEvent) => {
    event.preventDefault()
    setPasswordError('')
    setPasswordSuccess(false)
    if (newPassword !== confirmPassword) {
      setPasswordError('两次输入的新密码不一致')
      return
    }
    setUpdatingPassword(true)
    try {
      await updateProfile({ currentPassword, newPassword })
      setPasswordSuccess(true)
      setCurrentPassword('')
      setNewPassword('')
      setConfirmPassword('')
    } catch (error: unknown) {
      setPasswordError(error instanceof Error ? error.message : '修改密码失败')
    } finally {
      setUpdatingPassword(false)
    }
  }

  const handleFileSelect = (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0]
    if (!file) return
    if (file.size > 2 * 1024 * 1024) {
      alert('文件大小不能超过 2MB')
      event.target.value = ''
      return
    }
    setCropFile(file)
    event.target.value = ''
  }

  const handleAvatarRemove = async () => {
    try {
      await api.delete('/auth/avatar')
      window.location.reload()
    } catch {
      alert('删除失败')
    }
  }

  return (
    <div className="gh-page-container">
      <div className="gh-page-header">
        <h1 className="gh-page-title">个人资料</h1>
        <p className="gh-page-subtitle">管理账号信息、安全设置与已授权应用</p>
      </div>

      <div className="gh-profile">
        <aside className="gh-profile-side">
          <div className="gh-identity-card gh-identity-card--profile">
            <UserAvatar userId={user!.id} username={user!.username} size="xl" />
            <div className="gh-identity-copy">
              <h2 className="gh-identity-name">{user?.username}</h2>
              <p className="gh-identity-meta">{user?.email}</p>
              <div className="gh-identity-badges">
                <Badge variant={user?.role === 'admin' ? 'accent' : user?.role === 'author' ? 'success' : 'default'}>
                  {roleLabel(user?.role)}
                </Badge>
              </div>
            </div>
            <div className="gh-profile-avatar-actions">
              <label className="gh-btn gh-btn--secondary gh-btn--sm gh-file-btn">
                上传头像
                <input type="file" accept="image/*" className="sr-only" onChange={handleFileSelect} />
              </label>
              <Button variant="ghost" size="sm" onClick={handleAvatarRemove}>移除头像</Button>
            </div>
            <Button variant="danger" size="sm" fullWidth onClick={handleLogout}>退出登录</Button>
          </div>
        </aside>

        <div className="gh-profile-main">
          <SegmentedControl
            tabs={[
              { value: 'overview', label: '概览' },
              { value: 'digital-health', label: '数字健康' },
            ]}
            active={activeTab}
            onChange={setActiveTab}
          />

          {activeTab === 'overview' && (
            <div className="gh-profile-panels">
              <section className="gh-settings-group" aria-labelledby="profile-account-title">
                <div className="gh-settings-head">
                  <span className="gh-settings-icon" aria-hidden="true"><Icon name="user" size={16} /></span>
                  <div>
                    <h2 className="gh-settings-title" id="profile-account-title">账号信息</h2>
                    <p className="gh-settings-desc">当前账号的基础身份与权限。</p>
                  </div>
                </div>
                <div className="gh-settings-list">
                  <div className="gh-settings-row"><span className="gh-settings-label">用户名</span><span className="gh-settings-value">{user?.username}</span></div>
                  <div className="gh-settings-row"><span className="gh-settings-label">邮箱</span><span className="gh-settings-value">{user?.email}</span></div>
                  <div className="gh-settings-row"><span className="gh-settings-label">角色</span><span className="gh-settings-value">{roleLabel(user?.role)}</span></div>
                </div>
              </section>

              <section className="gh-settings-group">
                <div className="gh-settings-head">
                  <span className="gh-settings-icon" aria-hidden="true"><Icon name="edit" size={16} /></span>
                  <div>
                    <h2 className="gh-settings-title">修改用户名</h2>
                    <p className="gh-settings-desc">用于登录与站内展示，2–50 个字符。</p>
                  </div>
                </div>
                <form className="gh-settings-form" onSubmit={handleUsernameSubmit}>
                  <Input
                    type="text"
                    value={username}
                    onChange={(event) => setUsername(event.target.value)}
                    placeholder="新用户名（2-50 字符）"
                    required
                    minLength={2}
                    maxLength={50}
                    fullWidth
                  />
                  <div className="gh-settings-form-actions">
                    <Button type="submit" variant="primary" disabled={updatingUsername || !username.trim() || username.trim() === user?.username}>
                      {updatingUsername ? '保存中…' : '保存'}
                    </Button>
                  </div>
                </form>
                {usernameSuccess && <Alert variant="success">用户名已更新</Alert>}
                {usernameError && <Alert variant="danger">{usernameError}</Alert>}
              </section>

              <section className="gh-settings-group">
                <div className="gh-settings-head">
                  <span className="gh-settings-icon" aria-hidden="true"><Icon name="lock" size={16} /></span>
                  <div>
                    <h2 className="gh-settings-title">修改密码</h2>
                    <p className="gh-settings-desc">修改后其他设备上的登录令牌会立即失效。</p>
                  </div>
                </div>
                <form className="gh-settings-form" onSubmit={handlePasswordSubmit}>
                  <Input type="password" value={currentPassword} onChange={(event) => setCurrentPassword(event.target.value)} placeholder="当前密码" required autoComplete="current-password" fullWidth />
                  <Input type="password" value={newPassword} onChange={(event) => setNewPassword(event.target.value)} placeholder="新密码（至少 6 位）" required minLength={6} autoComplete="new-password" fullWidth />
                  <Input type="password" value={confirmPassword} onChange={(event) => setConfirmPassword(event.target.value)} placeholder="确认新密码" required minLength={6} autoComplete="new-password" fullWidth />
                  <div className="gh-settings-form-actions">
                    <Button type="submit" variant="primary" disabled={updatingPassword}>
                      {updatingPassword ? '修改中…' : '修改密码'}
                    </Button>
                  </div>
                </form>
                {passwordSuccess && <Alert variant="success">密码已修改，其他设备已退出登录</Alert>}
                {passwordError && <Alert variant="danger">{passwordError}</Alert>}
              </section>

              <section className="gh-settings-group" aria-labelledby="profile-perf-title">
                <div className="gh-settings-head">
                  <span className="gh-settings-icon" aria-hidden="true"><Icon name="sparkles" size={16} /></span>
                  <div>
                    <h2 className="gh-settings-title" id="profile-perf-title">性能与动效</h2>
                    <p className="gh-settings-desc">老旧设备、集成显卡或开启省电模式时，可以削弱界面上的动态特效。</p>
                  </div>
                </div>
                <div className="gh-settings-list">
                  <label className="gh-settings-row gh-perf-row">
                    <span className="gh-settings-label">
                      <span className="gh-perf-row-title">低性能模式</span>
                      <span className="gh-perf-row-hint">关闭粒子、旋转光晕与扫光。设置只保存在这台设备。</span>
                    </span>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={lowPerformanceMode}
                      aria-label={`低性能模式：${lowPerformanceMode ? '已开启' : '已关闭'}`}
                      className={`gh-feature-switch ${lowPerformanceMode ? 'gh-feature-switch--on' : ''}`}
                      onClick={() => setLowPerformanceMode(!lowPerformanceMode)}
                    >
                      <span className="gh-feature-switch-knob" />
                    </button>
                  </label>
                </div>
              </section>

              <section className="gh-settings-group">
                <div className="gh-settings-head">
                  <span className="gh-settings-icon" aria-hidden="true"><Icon name="shield" size={16} /></span>
                  <div>
                    <h2 className="gh-settings-title">已授权的应用</h2>
                    <p className="gh-settings-desc">撤销后，应用令牌会立即失效。</p>
                  </div>
                </div>
                {grantsError && <Alert variant="danger">{grantsError}</Alert>}
                {grantsLoading ? (
                  <div className="gh-loading-row"><div className="gh-spinner" /></div>
                ) : grants.length === 0 ? (
                  <p className="gh-settings-hint">目前没有已授权的应用</p>
                ) : (
                  <div className="gh-grant-list">
                    {grants.map((grant) => (
                      <div key={grant.id} className="gh-grant-row">
                        <div className="gh-grant-copy">
                          <div className="gh-grant-name">
                            {grant.client.name}
                            {grant.oidc && <Badge variant="accent">统一登录</Badge>}
                          </div>
                          {grant.client.description && <p className="gh-settings-hint">{grant.client.description}</p>}
                          <div className="gh-grant-scopes">
                            {grant.scopes.map((scope) => (
                              <Badge key={scope} variant={isHighRiskScope(scope) ? 'warning' : 'default'}>
                                {grant.oidc ? identityLabel(scope) : appScopeLabel(scope)}
                              </Badge>
                            ))}
                          </div>
                          <p className="gh-grant-time">授权于 {new Date(grant.createdAt).toLocaleString('zh-CN')}</p>
                        </div>
                        <Button
                          type="button"
                          variant="danger"
                          size="sm"
                          disabled={revokingId === grant.id}
                          onClick={() => void handleRevoke(grant)}
                        >
                          {revokingId === grant.id ? '撤销中…' : '撤销授权'}
                        </Button>
                      </div>
                    ))}
                  </div>
                )}
              </section>
            </div>
          )}

          {activeTab === 'digital-health' && <DigitalHealthSection />}
        </div>
      </div>

      {cropFile && <AvatarCropDialog file={cropFile} onClose={() => setCropFile(null)} />}
    </div>
  )
}
