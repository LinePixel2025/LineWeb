import { useState, useEffect } from 'react'
import UserAvatar from '../../components/UserAvatar'
import { Button, Badge } from '../../components/ui'
import Pagination from '../../components/Pagination'
import api from '../../lib/api'
import { useAuth } from '../../contexts/AuthContext'
import { roleLabel } from '../../lib/permissions'

/* ---------- types ---------- */

interface UserItem {
  id: number
  username: string
  email: string
  role: string
  status: 'pending' | 'active' | 'rejected'
  /** 全局 API 限额（次/15min，0=不限；管理员恒不受限） */
  apiRateLimit: number
  createdAt: string
}

type EditableRole = 'user' | 'author' | 'admin'
type StatusFilter = 'all' | 'pending' | 'active' | 'rejected'

interface UserListResponse {
  users: UserItem[]
  total: number
  page: number
  totalPages: number
  counts?: { pending: number; active: number; rejected: number }
}

const STATUS_LABELS: Record<UserItem['status'], string> = {
  pending: '待审核',
  active: '已通过',
  rejected: '已拒绝',
}

function statusBadgeVariant(status: UserItem['status']): 'warning' | 'success' | 'danger' {
  if (status === 'pending') return 'warning'
  if (status === 'rejected') return 'danger'
  return 'success'
}

const ROLE_OPTIONS: { value: EditableRole; label: string }[] = [
  { value: 'user', label: '用户' },
  { value: 'author', label: '作者' },
  { value: 'admin', label: '管理员' },
]

/* ---------- role → capability 说明（与 server/src/lib/permissions.ts 一致） ---------- */

const ROLE_HINTS: Record<string, string> = {
  admin: '拥有全部管理能力：内容、评论、用户、站点统计、设备监控、AI 配置、应用授权、网页反代、功能开关与个人空间；管理员不受 API 限额与功能开关限制',
  author: '内容编辑（content:write）：可创建、编辑、发布、删除自己的文章，并使用 AI 写作辅助',
  user: '无管理能力：可浏览内容、发表评论，并使用数字健康和个人资料等基础功能',
}

/** 列表里的角色能力概览（角色徽章下方的小字） */
const ROLE_SUMMARIES: Record<string, string> = {
  admin: '全部管理能力',
  author: '内容编辑（自己的文章）',
  user: '仅基础访问',
}

function roleBadgeVariant(role: string): 'accent' | 'success' | 'default' {
  if (role === 'admin') return 'accent'
  if (role === 'author') return 'success'
  return 'default'
}

/* ---------- main component ---------- */

export function UsersPanel() {
  const { user: authUser } = useAuth()

  const [users, setUsers] = useState<UserItem[]>([])
  const [loading, setLoading] = useState(true)
  const [page, setPage] = useState(1)
  const [totalPages, setTotalPages] = useState(1)
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all')
  const [counts, setCounts] = useState({ pending: 0, active: 0, rejected: 0 })

  const [editingId, setEditingId] = useState<number | null>(null)
  const [editRole, setEditRole] = useState<EditableRole>('user')
  const [editPassword, setEditPassword] = useState('')
  // API 限额输入（次/15min）；留空表示不修改
  const [editRateLimit, setEditRateLimit] = useState('')

  const fetchUsers = () => {
    setLoading(true)
    const query = new URLSearchParams({ page: String(page), limit: '20' })
    if (statusFilter !== 'all') query.set('status', statusFilter)
    api.get<UserListResponse>(`/users?${query.toString()}`)
      .then(d => {
        setUsers(d.users)
        setTotalPages(d.totalPages)
        if (d.counts) setCounts(d.counts)
      })
      .catch(console.error)
      .finally(() => setLoading(false))
  }

  useEffect(() => { fetchUsers() }, [page, statusFilter])

  const changeStatusFilter = (next: StatusFilter) => {
    setStatusFilter(next)
    setPage(1)
    setEditingId(null)
  }

  const startEdit = (u: UserItem) => {
    setEditingId(u.id)
    setEditRole(u.role as EditableRole)
    setEditPassword('')
    setEditRateLimit(String(u.apiRateLimit ?? 600))
  }

  const cancelEdit = () => {
    setEditingId(null)
    setEditPassword('')
    setEditRateLimit('')
  }

  const handleUpdate = async (u: UserItem) => {
    // API 限额：留空不修改；0 表示不限业务配额
    const rateInput = editRateLimit.trim()
    let rateLimit: number | null = null
    if (rateInput !== '') {
      const value = Number(rateInput)
      if (!Number.isInteger(value) || value < 0 || value > 100000) {
        alert('API 限额请填写 0–100000 的整数（0 表示不限）')
        return
      }
      if (value !== u.apiRateLimit) rateLimit = value
    }

    try {
      // 角色 / 密码仍走 PUT /api/users/:id；只在确有变化时才提交，避免触发「不能修改自己的角色」之类无谓错误
      const body: { role?: string; password?: string } = {}
      if (editRole !== u.role) body.role = editRole
      if (editPassword.trim()) body.password = editPassword
      if (body.role || body.password) {
        await api.put(`/users/${u.id}`, body)
      }

      if (rateLimit !== null) {
        await api.put(`/users/${u.id}/rate-limit`, { apiRateLimit: rateLimit })
      }

      setEditingId(null)
      setEditPassword('')
      setEditRateLimit('')
      fetchUsers()
    } catch (err: unknown) {
      alert(err instanceof Error ? err.message : '更新失败')
    }
  }

  const handleDelete = async (id: number, username: string) => {
    if (!confirm(`确定要删除用户 ${username} 吗？`)) return
    try { await api.delete(`/users/${id}`); fetchUsers() }
    catch { alert('删除失败') }
  }

  const handleStatus = async (u: UserItem, status: 'active' | 'rejected') => {
    if (status === 'rejected' && !confirm(`确定拒绝 ${u.username} 的注册申请吗？`)) return
    try {
      await api.put(`/users/${u.id}/status`, { status })
      fetchUsers()
    } catch (err: unknown) {
      alert(err instanceof Error ? err.message : '操作失败')
    }
  }

  return (
    <div>
      <div className="gh-page-header">
        <h1>用户管理</h1>
        <p>审核注册申请，管理角色与 API 限额</p>
      </div>

      <div className="gh-tabnav" style={{ marginBottom: 'var(--gh-space-4)' }}>
        {([
          ['all', `全部（${counts.pending + counts.active + counts.rejected}）`],
          ['pending', `待审核（${counts.pending}）`],
          ['active', `已通过（${counts.active}）`],
          ['rejected', `已拒绝（${counts.rejected}）`],
        ] as Array<[StatusFilter, string]>).map(([value, label]) => (
          <button
            key={value}
            type="button"
            className={`gh-tabnav-item ${statusFilter === value ? 'gh-tabnav-item--active' : ''}`}
            onClick={() => changeStatusFilter(value)}
          >
            {label}
          </button>
        ))}
      </div>

      {loading ? (
        <div style={{ display: 'flex', justifyContent: 'center', padding: 'var(--gh-space-7)' }}>
          <div className="gh-spinner" />
        </div>
      ) : users.length === 0 ? (
        <div className="gh-box" style={{ padding: '40px', textAlign: 'center' }}>
          <p className="gh-text-secondary">暂无用户</p>
        </div>
      ) : (
        <div className="gh-box gh-table-wrap" style={{ padding: 0 }}>
          <table className="gh-table">
            <thead>
              <tr>
                <th>用户名</th>
                <th style={{ width: '18%' }}>邮箱</th>
                <th>角色</th>
                <th>状态</th>
                <th style={{ width: '150px' }}>API 限额</th>
                <th>注册时间</th>
                <th style={{ textAlign: 'right' }}>操作</th>
              </tr>
            </thead>
            <tbody>
              {users.map((u) => {
                const isEditing = editingId === u.id
                const hasChanges = isEditing && (
                  editRole !== u.role
                  || editPassword.trim() !== ''
                  || (editRateLimit.trim() !== '' && Number(editRateLimit) !== u.apiRateLimit)
                )
                return (
                  <tr key={u.id}>
                    <td>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '8px', fontWeight: 500 }}>
                        <UserAvatar userId={u.id} username={u.username} size="sm" />
                        {u.username}
                      </div>
                    </td>
                    <td>
                      <code style={{ fontSize: 'var(--gh-text-xs)', color: 'var(--gh-text-secondary)', fontFamily: 'var(--gh-font-mono)' }}>
                        {u.email}
                      </code>
                    </td>
                    <td>
                      {isEditing ? (
                        <select
                          className="gh-input"
                          value={editRole}
                          onChange={e => setEditRole(e.target.value as EditableRole)}
                          style={{ padding: '4px 8px', fontSize: 'var(--gh-text-xs)', width: 'auto' }}
                        >
                          {ROLE_OPTIONS.map(option => (
                            <option key={option.value} value={option.value}>{option.label}</option>
                          ))}
                        </select>
                      ) : (
                        <Badge variant={roleBadgeVariant(u.role)}>
                          {roleLabel(u.role)}
                        </Badge>
                      )}
                      {isEditing ? (
                        <p className="gh-text-tertiary" style={{ fontSize: 'var(--gh-text-xs)', margin: '6px 0 0', maxWidth: 260 }}>
                          {ROLE_HINTS[editRole]}
                        </p>
                      ) : (
                        <p className="gh-text-tertiary" style={{ fontSize: 'var(--gh-text-xs)', margin: '6px 0 0', maxWidth: 260 }}>
                          {ROLE_SUMMARIES[u.role] ?? '未知角色'}
                        </p>
                      )}
                    </td>
                    <td>
                      <Badge variant={statusBadgeVariant(u.status)}>
                        {STATUS_LABELS[u.status] ?? u.status}
                      </Badge>
                    </td>
                    <td>
                      {isEditing ? (
                        <div style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
                          <input
                            className="gh-input"
                            type="number"
                            min="0"
                            max="100000"
                            step="1"
                            value={editRateLimit}
                            onChange={e => setEditRateLimit(e.target.value)}
                            disabled={u.role === 'admin'}
                            style={{ width: '110px', padding: '4px 8px', fontSize: 'var(--gh-text-xs)' }}
                            aria-label={`${u.username} 的 API 限额（次/15 分钟）`}
                          />
                          <span className="gh-text-tertiary" style={{ fontSize: 'var(--gh-text-xs)' }}>
                            {u.role === 'admin' ? '管理员不受限' : '次/15min，0=不限'}
                          </span>
                        </div>
                      ) : (
                        <div style={{ fontSize: 'var(--gh-text-xs)' }}>
                          {u.role === 'admin'
                            ? '管理员不受限'
                            : u.apiRateLimit === 0 ? '不限' : `${u.apiRateLimit} 次/15min`}
                        </div>
                      )}
                    </td>
                    <td className="gh-text-tertiary">
                      {new Date(u.createdAt).toLocaleString('zh-CN')}
                    </td>
                    <td>
                      {isEditing ? (
                        <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
                          <input
                            className="gh-input"
                            type="password"
                            placeholder="新密码（留空不修改）"
                            value={editPassword}
                            onChange={e => setEditPassword(e.target.value)}
                            style={{ width: '140px', padding: '4px 8px', fontSize: 'var(--gh-text-xs)' }}
                          />
                          <Button
                            variant="primary"
                            size="sm"
                            disabled={!hasChanges}
                            onClick={() => handleUpdate(u)}
                          >
                            保存
                          </Button>
                          <Button variant="ghost" size="sm" onClick={cancelEdit}>取消</Button>
                        </div>
                      ) : (
                        <div className="gh-actions">
                          {u.status === 'pending' && (
                            <>
                              <Button variant="primary" size="sm" onClick={() => handleStatus(u, 'active')}>通过</Button>
                              <Button variant="danger" size="sm" onClick={() => handleStatus(u, 'rejected')}>拒绝</Button>
                            </>
                          )}
                          {u.status === 'rejected' && (
                            <Button variant="primary" size="sm" onClick={() => handleStatus(u, 'active')}>通过</Button>
                          )}
                          <Button variant="secondary" size="sm" onClick={() => startEdit(u)}>编辑</Button>
                          {u.id === authUser?.id ? (
                            <Button variant="secondary" size="sm" disabled>删除</Button>
                          ) : (
                            <Button variant="danger" size="sm" onClick={() => handleDelete(u.id, u.username)}>删除</Button>
                          )}
                        </div>
                      )}
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      )}

      {totalPages > 1 && (
        <Pagination
          page={page}
          totalPages={totalPages}
          onPageChange={setPage}
        />
      )}
    </div>
  )
}

// 独立用户管理页面入口
export default UsersPanel
