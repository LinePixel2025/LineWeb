import { useEffect, useState, type FormEvent } from 'react'
import { Alert, Button, Input } from '../../components/ui'
import api from '../../lib/api'
import '../../styles/update-admin.css'

interface App {
  id: string
  name: string
  latest: string | null
  highest: string | null
  count: number
  downloads: number
}
interface Release {
  version: string
  filename: string
  publishedAt: string
  size: number
  notes: string
  sha256: string
  downloadUrl: string
  downloads: number
  removed: boolean
}
type Secret = { id: string; publishKey: string }
type HistoryPage = { releases: Release[]; nextBefore: string | null }
const base = '/updates/manage'
const historyPage = (id: string, before?: string) =>
  api.get<HistoryPage>(base + '/' + id + '/history' + (before ? '?before=' + before : ''))

export default function UpdateAdminPage() {
  const [apps, setApps] = useState<App[]>([])
  const [id, setId] = useState('')
  const [query, setQuery] = useState('')
  const [rows, setRows] = useState<Release[]>([])
  const [next, setNext] = useState<string | null>(null)
  const [busy, setBusy] = useState(true)
  const [error, setError] = useState('')
  const [message, setMessage] = useState('')
  const [panel, setPanel] = useState<'register' | 'publish' | null>(null)
  const [secret, setSecret] = useState<Secret | null>(null)
  const app = apps.find(item => item.id === id)
  const visible = apps.filter(item => (item.name + ' ' + item.id).toLowerCase().includes(query.trim().toLowerCase()))

  async function run(action: () => Promise<void>) {
    setBusy(true)
    setError('')
    setMessage('')
    try {
      await action()
    } catch (e) {
      setError(e instanceof Error ? e.message : '操作失败，请刷新后重试')
    } finally {
      setBusy(false)
    }
  }

  async function select(target: string) {
    const page = await historyPage(target)
    setRows(page.releases)
    setNext(page.nextBefore)
    setId(target)
    setPanel(null)
  }

  async function refresh(target = id) {
    const result = await api.get<{ apps: App[] }>(base)
    const selected = result.apps.find(item => item.id === target) ?? result.apps[0]
    if (selected) await select(selected.id)
    else setId('')
    setApps(result.apps)
  }

  useEffect(() => { void run(() => refresh()) }, [])

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const data = new FormData(event.currentTarget)
    void run(async () => {
      if (panel === 'register') {
        const result = await api.post<Secret>('/updates/register', Object.fromEntries(data))
        setSecret(result)
        setPanel(null)
        setQuery('')
        await refresh(result.id)
      } else {
        const version = String(data.get('version'))
        const file = data.get('package') as File
        if (!file.size || file.size > 1024 ** 3) throw new Error('请选择非空且不超过 1 GiB 的安装包')
        if (new Blob([String(data.get('notes'))]).size >= 65536) throw new Error('更新日志须小于 64 KiB')
        data.delete('version')
        await api.postForm(base + '/' + id + '/releases/' + version, data, { timeoutMs: 1800000 })
        setPanel(null)
        setMessage('已发布 ' + version)
        await refresh()
      }
    })
  }

  function resetKey() {
    if (!window.confirm('重置 ' + id + ' 的发布密钥？旧密钥会立即失效，请同步更新 CLI 和自动发布配置。')) return
    void run(async () => setSecret(await api.post<Secret>(base + '/' + id + '/reset-key')))
  }

  function remove(row: Release) {
    const warning = row.version === app?.latest ? '客户端将改为检查剩余最高版本。' : ''
    if (!window.confirm('永久删除 ' + id + ' 的 ' + row.version + ' 安装包？' + warning + '日志和下载次数会保留，版本号不可复用。')) return
    void run(async () => {
      await api.delete(base + '/' + id + '/releases/' + row.version)
      setMessage('已删除 ' + row.version + ' 安装包')
      await refresh()
    })
  }

  return <div className="update-admin" aria-busy={busy}>
    <div className="gh-page-header ua-bar">
      <h1>应用更新托管</h1>
      <div className="ua-actions">
        <Button size="sm" disabled={busy || !!panel} onClick={() => run(() => refresh())}>刷新</Button>
        <Button size="sm" disabled={busy || !!panel || !!secret} onClick={() => setPanel('register')}>注册应用</Button>
      </div>
    </div>
    {error && <Alert variant="danger">{error}</Alert>}
    {message && <Alert variant="success">{message}</Alert>}
    {secret && <Alert variant="warning" title={secret.id + ' 的发布密钥仅显示一次'}>
      <code>{secret.publishKey}</code>
      <div className="ua-actions">
        <Button size="sm" disabled={busy} onClick={() => run(async () => {
          if (!navigator.clipboard) throw new Error('请手动复制发布密钥')
          await navigator.clipboard.writeText(secret.publishKey)
          setMessage('密钥已复制')
        })}>复制密钥</Button>
        <Button size="sm" onClick={() => { setSecret(null); setMessage('') }}>已保存，关闭</Button>
      </div>
    </Alert>}
    {panel && <form className="gh-box ua-form" onSubmit={submit}>
      {panel === 'register' ? <>
        <h2>注册应用</h2>
        <label>应用名称<Input name="name" required maxLength={100} fullWidth /></label>
        <label>应用 ID<Input name="id" required pattern="[a-z0-9][a-z0-9_\-]{0,63}" placeholder="例如 demo-win-x64" fullWidth /></label>
      </> : <>
        <h2>发布新版本 · {id}</h2>
        <label>版本号{app?.highest && '（须高于 ' + app.highest + '）'}
          <Input name="version" required pattern="[0-9]+[.][0-9]+[.][0-9]+" placeholder="1.2.0" fullWidth />
        </label>
        <label>安装包（最大 1 GiB）<Input type="file" name="package" required fullWidth /></label>
        <label>更新日志<textarea className="gh-input" name="notes" required rows={5} /></label>
        <small>发布后，任何人都可以查看日志和下载安装包。</small>
      </>}
      <div className="ua-actions">
        <Button type="submit" variant="primary" disabled={busy}>{busy ? '提交中…' : panel === 'register' ? '确认注册' : '上传并发布'}</Button>
        <Button type="button" disabled={busy} onClick={() => setPanel(null)}>取消</Button>
      </div>
    </form>}
    {!app ? <div className="gh-box ua-empty">{busy ? '正在读取应用…' : error ? '暂时无法读取应用' : '暂无应用。注册应用后即可发布第一个版本。'}</div> :
      <div className="ua-grid">
        <aside className="gh-box ua-list">
          <Input type="search" aria-label="搜索应用" placeholder={'搜索 ' + apps.length + ' 个应用'} value={query} onChange={e => setQuery(e.target.value)} fullWidth />
          {visible.map(item => <button key={item.id} aria-pressed={id === item.id} disabled={busy || !!panel}
            onClick={() => run(() => select(item.id))}>
            <strong>{item.name}</strong><code>{item.id}</code>
            <small>{item.latest ?? '未发布'} · {item.downloads.toLocaleString()} 次下载</small>
          </button>)}
          {!visible.length && <small>没有匹配的应用</small>}
        </aside>
        <section className="gh-box ua-detail">
          <div className="ua-bar">
            <div><h2>{app.name}</h2><code>{id}</code></div>
            <div className="ua-actions">
              <Button size="sm" disabled={busy || !!panel || !!secret} onClick={resetKey}>重置发布密钥</Button>
              <Button size="sm" variant="primary" disabled={busy || !!panel} onClick={() => setPanel('publish')}>发布新版本</Button>
            </div>
          </div>
          <p className="ua-summary" title="按完整文件响应统计，不含分段下载">
            {app.count} 个可用版本 · 累计下载 <b>{app.downloads.toLocaleString()}</b> 次
          </p>
          {!rows.length && <p className="ua-empty">还没有版本，点击「发布新版本」上传安装包。</p>}
          {rows.map(row => <article key={row.version}>
            <div className="ua-bar">
              <h3>{row.version} {row.removed ? <small>已删除安装包</small> : app.latest === row.version && <em>最新</em>}</h3>
              <span>{row.downloads.toLocaleString()} 次下载</span>
            </div>
            <small>{new Date(row.publishedAt).toLocaleString()} · {row.filename} · {(row.size / 1048576).toFixed(2)} MiB</small>
            <details>
              <summary>更新日志与校验值</summary>
              <p>{row.notes}</p><code>SHA-256 {row.sha256}</code>
            </details>
            {!row.removed && <div className="ua-actions">
              <a className="gh-btn gh-btn--secondary gh-btn--sm" href={row.downloadUrl} download>下载安装包</a>
              <Button size="sm" variant="danger" disabled={busy || !!panel} onClick={() => remove(row)}>删除安装包</Button>
            </div>}
          </article>)}
          {next && <Button disabled={busy} onClick={() => run(async () => {
            const page = await historyPage(id, next)
            setRows([...rows, ...page.releases])
            setNext(page.nextBefore)
          })}>加载更早版本</Button>}
        </section>
      </div>}
  </div>
}
