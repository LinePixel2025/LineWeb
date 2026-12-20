import { describe, expect, it } from 'vitest'
import {
  ADMIN_NAV_SECTIONS,
  isAdminNavItemActive,
} from '../adminNavigation'

const navItems = ADMIN_NAV_SECTIONS.flatMap(section => section.items)

describe('管理区独立导航', () => {
  it('保留内容、用户与 AI 的独立管理入口', () => {
    expect(navItems.map(item => item.path)).toEqual(expect.arrayContaining([
      '/admin',
      '/admin/new',
      '/admin/comments',
      '/admin/pages',
      '/admin/announcements',
      '/admin/users',
      '/admin/devices',
      '/admin/ai',
      '/admin/ai-chat',
    ]))
  })

  it('保留后续新增的非游戏管理入口', () => {
    expect(navItems.map(item => item.path)).toEqual(expect.arrayContaining([
      '/admin/chat',
      '/admin/points',
      '/admin/crisis',
      '/admin/company',
      '/admin/features',
      '/admin/apps',
      '/admin/updates',
      '/admin/proxy',
      '/personal-space',
      '/admin/api',
    ]))
  })

  it('不包含游戏管理入口', () => {
    expect(navItems.some(item => /game|游戏/i.test(`${item.path} ${item.label}`))).toBe(false)
  })
})

describe('管理导航激活路径', () => {
  it('文章首页不会误激活其它管理页', () => {
    expect(isAdminNavItemActive('/admin', '/admin')).toBe(true)
    expect(isAdminNavItemActive('/admin', '/admin/users')).toBe(false)
  })

  it('编辑文章时保持激活文章管理', () => {
    expect(isAdminNavItemActive('/admin', '/admin/edit/42')).toBe(true)
  })

  it('AI 助手与 AI 对话不会互相抢占激活态', () => {
    expect(isAdminNavItemActive('/admin/ai', '/admin/ai')).toBe(true)
    expect(isAdminNavItemActive('/admin/ai', '/admin/ai-chat')).toBe(false)
    expect(isAdminNavItemActive('/admin/ai-chat', '/admin/ai-chat')).toBe(true)
  })

  it('页面编辑器保持激活页面管理', () => {
    expect(isAdminNavItemActive('/admin/pages', '/admin/pages')).toBe(true)
    expect(isAdminNavItemActive('/admin/pages', '/admin/pages/12/edit')).toBe(true)
    expect(isAdminNavItemActive('/admin/pages', '/admin/pages-other')).toBe(false)
  })
})
