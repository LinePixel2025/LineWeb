import { useQuery } from '@tanstack/react-query'
import { Icon } from '../components/ui'
import api from '../lib/api'
import { formatFileSize } from '../lib/format'
import '../styles/app-center.css'

interface HostedApp {
  id: string
  name: string
  version: string
  filename: string
  size: number
  publishedAt: string
  notes: string
}

export default function AppCenterPage() {
  const { data, isLoading, isError, refetch } = useQuery({
    queryKey: ['updates', 'catalog'],
    queryFn: () => api.get<{ apps: HostedApp[] }>('/updates/catalog'),
  })
  return (
    <div className="gh-page-container">
      <header className="gh-page-header">
        <h1 className="gh-page-title">应用中心</h1>
        <p className="gh-page-subtitle">下载托管在 LineWeb 的应用，按最近更新时间排列。</p>
      </header>
      {isLoading && <p role="status">正在加载应用…</p>}
      {isError && <p role="alert">应用列表加载失败。 <button className="gh-btn gh-btn--secondary gh-btn--sm" onClick={() => refetch()}>重试</button></p>}
      {data?.apps.length === 0 && <p>暂无可下载的应用。</p>}
      <div className="lw-catalog">
        {data?.apps.map(app => (
          <article key={app.id}>
            <div className="lw-app-row">
              <span className="lw-app-icon" aria-hidden="true">{Array.from(app.name)[0]}</span>
              <div>
                <h2>{app.name}</h2>
                <small>v{app.version} · {new Date(app.publishedAt).toLocaleDateString('zh-CN')}</small>
              </div>
            </div>
            <details>
              <summary>更新日志</summary>
              <p>{app.notes}</p>
            </details>
            <div className="lw-app-row">
              <small>{app.filename} · {formatFileSize(app.size)}</small>
              <a className="gh-btn gh-btn--primary gh-btn--md" download={app.filename}
                aria-label={`下载 ${app.name} v${app.version}`}
                href={`/api/updates/${app.id}/download/${app.version}`}>
                <Icon name="download" size={16} />下载
              </a>
            </div>
          </article>
        ))}
      </div>
    </div>
  )
}
