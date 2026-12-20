import { useEffect, useRef, useState } from 'react'
import { Link, Navigate, useLocation } from 'react-router-dom'
import { Alert, Badge, Button } from '../components/ui'
import { useAuth } from '../contexts/AuthContext'
import api from '../lib/api'
import { identityLabel, type ConsentMode } from '../lib/oidc'

interface Consent {
  name: string
  description: string | null
  fields: string[]
  mode: ConsentMode
  callbackOrigin: string
  revoked: boolean
  revision: string
}

type Reply = Consent | { redirect: string }

export default function SsoPage() {
  const { user, loading } = useAuth()
  const { search } = useLocation()
  const query = search.slice(1)
  const [consent, setConsent] = useState<Consent | null>(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const silent = new URLSearchParams(search).get('prompt') === 'none'
  const request = useRef<{ key: string; result: Promise<Reply> } | null>(null)

  function handle(reply: Reply) {
    if ('redirect' in reply) {
      window.location.replace(reply.redirect)
      return
    }
    setConsent(reply)
    setBusy(false)
  }

  useEffect(() => {
    if (loading) return
    if (!user) {
      if (silent) window.location.replace('/oidc/no-session' + search)
      return
    }
    let active = true
    const key = user.id + ':' + query
    if (request.current?.key !== key) {
      setConsent(null)
      setError('')
      request.current = { key, result: api.post<Reply>('/oauth/oidc', { query, decision: 'check' }, { noRedirect: silent }) }
    }
    request.current.result.then(reply => {
      if (active) handle(reply)
    }).catch(err => {
      if (active) setError(err instanceof Error ? err.message : '无法验证登录请求')
    })
    return () => { active = false }
  }, [loading, user, query, search, silent])

  async function decide(decision: 'allow' | 'deny') {
    setBusy(true)
    setError('')
    try {
      handle(await api.post<Reply>('/oauth/oidc', { query, decision, revision: consent?.revision }))
    } catch (err) {
      setError(err instanceof Error ? err.message : '暂时无法提交，请重试')
      setBusy(false)
    }
  }

  if (!loading && !user && !silent) {
    return <Navigate replace to={'/login?returnTo=' + encodeURIComponent('/sso' + search)} />
  }

  return (
    <div className="gh-page-container gh-auth-page">
      <div className="gh-box gh-auth-card" style={{ width: 'min(100%, 460px)' }}>
        <h2>LineWeb 统一登录</h2>
        {error && <Alert variant="danger">{error}</Alert>}
        {!consent && (error ? <Link to="/">返回首页</Link> : <p role="status">正在验证登录请求…</p>)}
        {consent && <>
          <div className="gh-consent-app">
            <div className="gh-consent-app-name">{consent.name}</div>
            <div className="gh-consent-app-desc">{consent.callbackOrigin}</div>
            {consent.description && <p>{consent.description}</p>}
          </div>
          {consent.revoked && <Alert variant="warning">你曾撤销此服务的授权，只有同意后才会恢复登录。</Alert>}
          <p>以 <strong>{user?.username}</strong> 登录并授权以下内容</p>
          {consent.fields.includes('offline_access') && <Alert variant="warning">
            允许应用在你离开后继续使用本次授权。每次续期后有效期为 30 天，可在个人资料中撤销。
          </Alert>}
          {consent.fields.includes('healthSync') && <Alert variant="warning">
            允许此应用在后台上报每日屏幕时长，每次登录申请的同步凭证有效期为 30 天。同一天的上报会覆盖其他设备的记录。可在个人资料中撤销。
          </Alert>}
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            {consent.fields.map(field => <Badge key={field}>{identityLabel(field)}</Badge>)}
          </div>
          <p className="gh-consent-account">
            {consent.mode === 'always' ? '每次登录都需要确认。' : '可在个人资料中撤销授权。'}
            退出 LineWeb 后，此服务仍可能保持登录。
          </p>
          <div className="gh-consent-actions">
            <Button fullWidth disabled={busy} variant="secondary" onClick={() => decide('deny')}>拒绝</Button>
            <Button fullWidth disabled={busy} variant="primary" onClick={() => decide('allow')}>同意并登录</Button>
          </div>
        </>}
      </div>
    </div>
  )
}
