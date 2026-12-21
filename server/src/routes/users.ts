import { Router, Request, Response } from 'express'
import bcrypt from 'bcryptjs'
import prisma from '../lib/prisma.js'
import { parsePagination, parseId, getErrorMessage, getErrorStatus } from '../lib/utils.js'
import busboy from 'busboy'
import { adminSetAvatar } from '../services/avatarService.js'
import { sendCommand, isNodeConnected } from '../services/storageTunnel.js'
import { updateUserSchema, updateUserStatusSchema, updateUserRateLimitSchema } from '../config/index.js'
import { authenticate, requireCapability } from '../middleware/auth.js'
import { invalidateUserTokens } from '../services/authService.js'

const router = Router()

// 所有路由需要 user:manage 能力（admin 自动具备）
router.use(authenticate, requireCapability('user:manage'))

// 列出用户（分页）
router.get('/', async (req: Request, res: Response) => {
  const { page, limit, skip } = parsePagination(req.query)
  const statusQuery = typeof req.query.status === 'string' ? req.query.status : ''
  if (statusQuery && !['pending', 'active', 'rejected'].includes(statusQuery)) {
    res.status(400).json({ error: '无效的审核状态' })
    return
  }
  const where = statusQuery ? { status: statusQuery } : {}

  const [users, total, statusGroups] = await Promise.all([
    prisma.user.findMany({
      where,
      skip,
      take: limit,
      select: {
        id: true,
        username: true,
        email: true,
        role: true,
        status: true,
        apiRateLimit: true,
        createdAt: true,
      },
      orderBy: { createdAt: 'desc' },
    }),
    prisma.user.count({ where }),
    prisma.user.groupBy({ by: ['status'], _count: { _all: true } }),
  ])

  const counts = { pending: 0, active: 0, rejected: 0 }
  for (const row of statusGroups) {
    if (row.status in counts) counts[row.status as keyof typeof counts] = row._count._all
  }

  res.json({
    users,
    total,
    page,
    limit,
    totalPages: Math.ceil(total / limit),
    counts,
  })
})

// 待审核数量（管理端角标）— 必须放在 /:id 之前
router.get('/pending-count', async (_req: Request, res: Response) => {
  const pending = await prisma.user.count({ where: { status: 'pending' } })
  res.json({ pending })
})

// 查看单个用户
router.get('/:id', async (req: Request, res: Response) => {
  const id = parseId(req.params.id)
  if (id === null) {
    res.status(400).json({ error: '无效的用户 ID' })
    return
  }

  const user = await prisma.user.findUnique({
    where: { id },
    select: {
      id: true,
      username: true,
      email: true,
      role: true,
      status: true,
      apiRateLimit: true,
      createdAt: true,
    },
  })

  if (!user) {
    res.status(404).json({ error: '用户不存在' })
    return
  }

  res.json(user)
})

// 更新用户（角色 / 密码）
router.put('/:id', async (req: Request, res: Response) => {
  const id = parseId(req.params.id)
  if (id === null) {
    res.status(400).json({ error: '无效的用户 ID' })
    return
  }

  const parsed = updateUserSchema.safeParse(req.body)
  if (!parsed.success) {
    res.status(400).json({ error: '输入数据无效', details: parsed.error.flatten() })
    return
  }

  // 自保护：不能修改自己的角色
  if (req.user!.userId === id && parsed.data.role) {
    res.status(400).json({ error: '不能修改自己的角色' })
    return
  }

  const user = await prisma.user.findUnique({ where: { id } })
  if (!user) {
    res.status(404).json({ error: '用户不存在' })
    return
  }

  const data: { role?: string; password?: string } = {}
  if (parsed.data.role) data.role = parsed.data.role
  if (parsed.data.password) {
    data.password = await bcrypt.hash(parsed.data.password, 12)
  }

  const updated = await prisma.user.update({
    where: { id },
    data,
    select: {
      id: true,
      username: true,
      email: true,
      role: true,
      status: true,
      apiRateLimit: true,
      createdAt: true,
    },
  })

  res.json(updated)
})

// 审核用户（通过 / 拒绝）
router.put('/:id/status', async (req: Request, res: Response) => {
  const id = parseId(req.params.id)
  if (id === null) {
    res.status(400).json({ error: '无效的用户 ID' })
    return
  }

  const parsed = updateUserStatusSchema.safeParse(req.body)
  if (!parsed.success) {
    res.status(400).json({ error: '输入数据无效', details: parsed.error.flatten() })
    return
  }

  if (req.user!.userId === id) {
    res.status(400).json({ error: '不能修改自己的审核状态' })
    return
  }

  const user = await prisma.user.findUnique({ where: { id }, select: { id: true, status: true } })
  if (!user) {
    res.status(404).json({ error: '用户不存在' })
    return
  }

  const target = parsed.data.status
  const allowed =
    (user.status === 'pending' && (target === 'active' || target === 'rejected')) ||
    (user.status === 'rejected' && target === 'active')
  if (!allowed) {
    res.status(409).json({ error: '当前审核状态不允许该操作' })
    return
  }

  await prisma.user.update({ where: { id }, data: { status: target } })

  if (target === 'rejected') {
    await invalidateUserTokens(id)
  }

  res.json({ id, status: target })
})

// 调整用户的 API 限额（0=不限业务配额）
router.put('/:id/rate-limit', async (req: Request, res: Response) => {
  const id = parseId(req.params.id)
  if (id === null) {
    res.status(400).json({ error: '无效的用户 ID' })
    return
  }

  const parsed = updateUserRateLimitSchema.safeParse(req.body)
  if (!parsed.success) {
    res.status(400).json({ error: '输入数据无效', details: parsed.error.flatten() })
    return
  }

  const user = await prisma.user.findUnique({ where: { id }, select: { id: true } })
  if (!user) {
    res.status(404).json({ error: '用户不存在' })
    return
  }

  const updated = await prisma.user.update({
    where: { id },
    data: { apiRateLimit: parsed.data.apiRateLimit },
    select: { id: true, apiRateLimit: true, role: true },
  })

  res.json({ ...updated, unlimited: updated.role === 'admin' || updated.apiRateLimit === 0 })
})

// 管理员设置用户头像
router.put('/:id/avatar', async (req: Request, res: Response) => {
  const id = parseId(req.params.id)
  if (id === null) {
    res.status(400).json({ error: '无效的用户 ID' })
    return
  }

  const user = await prisma.user.findUnique({ where: { id } })
  if (!user) {
    res.status(404).json({ error: '用户不存在' })
    return
  }

  let fileBuffer: Buffer | null = null
  let fileMimeType = ''

  try {
    await new Promise<void>((resolve, reject) => {
      const bb = busboy({ headers: req.headers })
      bb.on('file', (_fieldname, stream, info) => {
        fileMimeType = info.mimeType
        const chunks: Buffer[] = []
        stream.on('data', (chunk: Buffer) => chunks.push(chunk))
        stream.on('end', () => { fileBuffer = Buffer.concat(chunks) })
      })
      bb.on('finish', () => resolve())
      bb.on('error', (err: Error) => reject(err))
      req.pipe(bb)
    })
  } catch {
    res.status(400).json({ error: '文件解析失败' })
    return
  }

  if (!fileBuffer) {
    res.status(400).json({ error: '请提供头像文件' })
    return
  }

  try {
    const avatarPath = await adminSetAvatar(id, fileBuffer, fileMimeType)
    res.json({ avatarPath })
  } catch (err: unknown) {
    const status = getErrorStatus(err)
    res.status(status).json({ error: getErrorMessage(err) })
  }
})

// 删除用户（级联删除其评论和文章）
router.delete('/:id', async (req: Request, res: Response) => {
  const id = parseId(req.params.id)
  if (id === null) {
    res.status(400).json({ error: '无效的用户 ID' })
    return
  }

  // 自保护：不能删除自己
  if (req.user!.userId === id) {
    res.status(400).json({ error: '不能删除自己' })
    return
  }

  const user = await prisma.user.findUnique({ where: { id } })
  if (!user) {
    res.status(404).json({ error: '用户不存在' })
    return
  }

  // 删除存储节点上的头像文件（如果存在）
  if (user.avatarPath && isNodeConnected()) {
    await sendCommand({ type: 'delete_file', path: user.avatarPath }).catch(() => {})
  }

  // 使用事务：先删除评论，再删除文章，最后删除用户
  await prisma.$transaction([
    prisma.comment.deleteMany({ where: { authorId: id } }),
    prisma.post.deleteMany({ where: { authorId: id } }),
    prisma.user.delete({ where: { id } }),
  ])

  res.json({ message: '已删除' })
})

export default router
