import { Link } from 'react-router-dom'
import { useState } from 'react'
import { Alert, Badge, Button } from '../../components/ui'
import { useAuth } from '../../contexts/AuthContext'
import { CAPABILITIES, capabilityLabel, roleLabel } from '../../lib/permissions'

const ENDPOINTS = [
  ['认证与功能开关', [
    ['POST', '/api/auth/login', '账号登录，返回访问令牌'],
    ['POST', '/api/auth/register', '提交注册申请'],
    ['GET', '/api/auth/me', '当前账号信息与能力'],
    ['GET', '/api/features', '公开功能开关'],
    ['GET', '/api/admin/features', '功能开关管理（feature:manage）'],
  ]],
  ['内容', [
    ['GET', '/api/posts', '文章列表（需登录）'],
    ['POST', '/api/posts', '创建文章（content:write）'],
    ['PUT', '/api/posts/:id', '更新文章（content:write）'],
    ['DELETE', '/api/posts/:id', '删除文章（content:write）'],
    ['POST', '/api/comments', '发表评论（需登录）'],
    ['GET', '/api/pages', '页面管理列表（content:manage）'],
    ['POST', '/api/pages', '创建自定义页面（content:manage）'],
  ]],
  ['账号与健康', [
    ['GET', '/api/users', '用户管理（user:manage）'],
    ['PUT', '/api/users/:id/status', '审核用户（user:manage）'],
    ['GET', '/api/health/screen-time', '今日屏幕时间（仅本人）'],
    ['POST', '/api/health/push', '设备推送屏幕时间'],
    ['GET', '/api/stats', '站点统计（stats:view）'],
  ]],
  ['系统', [
    ['PATCH', '/api/proxy/sites/:id', '网页反代站点管理（需登录）'],
    ['PUT', '/api/personal-space', '个人空间配置（personal:manage）'],
    ['GET', '/api', 'API 自描述清单（需登录）'],
  ]],
] as const

const CURL_EXAMPLE = `curl -X POST http://localhost:3001/api/auth/login \\
  -H "Content-Type: application/json" \\
  -d '{"identifier":"admin","password":"你的密码"}'

curl http://localhost:3001/api/auth/me \\
  -H "Authorization: Bearer <token>"`

export default function ApiDocsPage() {
  const { user, can, isAdmin } = useAuth()
  const [copied, setCopied] = useState(false)

  const copyExample = async () => {
    try {
      await navigator.clipboard.writeText(CURL_EXAMPLE)
      setCopied(true)
      setTimeout(() => setCopied(false), 2000)
    } catch {
      alert('复制失败，请手动选择文本复制')
    }
  }

  return (
    <div>
      <div className="gh-page-header">
        <h1>API 接入</h1>
        <p>LineWeb 当前只保留内容、账号、运维工具与第三方应用授权相关的 API。</p>
      </div>

      <Alert variant="info">
        所有业务请求统一使用 <code>Authorization: Bearer &lt;登录令牌&gt;</code>。
        娱乐、聊天与网盘端点已移除，不再属于公开接口。
      </Alert>

      <div style={{ display: 'grid', gap: 'var(--gh-space-4)', marginTop: 'var(--gh-space-4)' }}>
        <div className="gh-box" style={{ padding: 'var(--gh-space-4)' }}>
          <h2 style={{ marginTop: 0, fontSize: 'var(--gh-text-lg)' }}>当前账号权限</h2>
          <p className="gh-text-secondary" style={{ marginTop: 0 }}>
            角色：<strong>{roleLabel(user?.role)}</strong>{isAdmin && ' — 自动拥有全部能力'}
          </p>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 'var(--gh-space-2)' }}>
            {CAPABILITIES.map((capability) => (
              <Badge key={capability} variant={can(capability) ? 'success' : 'default'}>
                {can(capability) ? '✓ ' : '— '}
                {capabilityLabel(capability)}
              </Badge>
            ))}
          </div>
        </div>

        <div className="gh-box" style={{ padding: 'var(--gh-space-4)' }}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 'var(--gh-space-3)' }}>
            <h2 style={{ margin: 0, fontSize: 'var(--gh-text-lg)' }}>登录示例</h2>
            <Button variant="secondary" size="sm" onClick={copyExample}>
              {copied ? '✓ 已复制' : '复制'}
            </Button>
          </div>
          <pre style={{
            padding: 'var(--gh-space-3)',
            borderRadius: 'var(--gh-radius)',
            background: 'var(--gh-canvas-inset)',
            border: '1px solid var(--gh-border)',
            fontFamily: 'var(--gh-font-mono)',
            fontSize: 'var(--gh-text-xs)',
            whiteSpace: 'pre-wrap',
          }}>
            {CURL_EXAMPLE}
          </pre>
        </div>

        <div className="gh-box" style={{ padding: 'var(--gh-space-4)' }}>
          <h2 style={{ marginTop: 0, fontSize: 'var(--gh-text-lg)' }}>常用端点</h2>
          <div className="gh-table-wrap">
            <table className="gh-table">
              <thead>
                <tr><th>方法</th><th>路径</th><th>说明</th></tr>
              </thead>
              <tbody>
                {ENDPOINTS.flatMap(([group, items]) => [
                  <tr key={group}>
                    <td colSpan={3} style={{ fontWeight: 600, background: 'var(--gh-canvas-subtle)' }}>{group}</td>
                  </tr>,
                  ...items.map(([method, path, note]) => (
                    <tr key={`${method}-${path}`}>
                      <td><code>{method}</code></td>
                      <td><code>{path}</code></td>
                      <td className="gh-text-secondary">{note}</td>
                    </tr>
                  )),
                ])}
              </tbody>
            </table>
          </div>
          <p className="gh-text-tertiary" style={{ marginBottom: 0 }}>
            完整清单可在登录后请求 <code>GET /api</code> 获取。第三方应用使用 OAuth 2.0 授权码 + PKCE，详情见仓库 <code>docs/app-auth-api.md</code>。
          </p>
        </div>

        <div className="gh-box" style={{ padding: 'var(--gh-space-4)' }}>
          <h2 style={{ marginTop: 0, fontSize: 'var(--gh-text-lg)' }}>第三方应用接入</h2>
          <p className="gh-text-secondary" style={{ lineHeight: 1.9 }}>
            第三方应用不应保存用户密码，而应使用 OAuth 2.0 授权码 + PKCE 流程。授权在
            <code> /authorize </code> 页面确认，应用令牌只能访问白名单端点。应用需先在
            <Link to="/admin/apps"> 统一登录与授权</Link> 页面注册。
          </p>
        </div>
      </div>
    </div>
  )
}
