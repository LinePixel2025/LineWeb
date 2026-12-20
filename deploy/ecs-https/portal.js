(() => {
  const rootElement = document.documentElement
  const accents = new Set(['blue', 'violet', 'cyan', 'green', 'amber', 'indigo', 'orange', 'rose'])
  const state = { services: [], posts: null, postsError: false, quota: null }
  let sidebarServices = []
  let rendering = false
  let lastHomeSignature = ''
  let contentToken = ''
  let contentLoading = false

  function isAdminWorkspace() {
    const path = location.pathname
    return path === '/admin' || path.startsWith('/admin/') || path === '/personal-space'
  }

  function el(tag, className, text) {
    const node = document.createElement(tag)
    if (className) node.className = className
    if (text !== undefined) node.textContent = text
    return node
  }

  function icon(name) {
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
    svg.setAttribute('viewBox', '0 0 24 24')
    svg.setAttribute('width', '18')
    svg.setAttribute('height', '18')
    svg.setAttribute('fill', 'none')
    svg.setAttribute('stroke', 'currentColor')
    svg.setAttribute('stroke-width', '1.7')
    svg.setAttribute('stroke-linecap', 'round')
    svg.setAttribute('stroke-linejoin', 'round')
    svg.setAttribute('aria-hidden', 'true')
    const paths = {
      grid: ['M3 3h7v7H3z M14 3h7v7h-7z M3 14h7v7H3z M14 14h7v7h-7z'],
      user: ['M16 7a4 4 0 1 1-8 0 4 4 0 1 1 8 0 M4 21a8 7 0 0 1 16 0'],
      book: ['M4 5.5A2.5 2.5 0 0 1 6.5 3H11v16H6.5A2.5 2.5 0 0 0 4 21V5.5Z', 'M20 5.5A2.5 2.5 0 0 0 17.5 3H13v16h4.5A2.5 2.5 0 0 1 20 21V5.5Z'],
      folder: ['M3 7a2 2 0 0 1 2-2h5l2 2h7a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7Z'],
      arrow: ['M7 17 17 7', 'M8 7h9v9'],
    }
    for (const d of paths[name] || []) {
      const path = document.createElementNS('http://www.w3.org/2000/svg', 'path')
      path.setAttribute('d', d)
      svg.append(path)
    }
    return svg
  }

  function validServices(value) {
    if (!Array.isArray(value)) return []
    return value.filter(item =>
      item &&
      typeof item.name === 'string' &&
      typeof item.path === 'string' &&
      /^\/(?:[a-z0-9-]+\/)*$/.test(item.path) &&
      typeof item.group === 'string'
    ).map(item => ({
      name: item.name.slice(0, 48),
      path: item.path,
      group: item.group.slice(0, 24),
      description: typeof item.description === 'string' ? item.description.slice(0, 80) : '',
      icon: typeof item.icon === 'string' ? item.icon.slice(0, 2) : item.name.slice(0, 1).toUpperCase(),
      accent: accents.has(item.accent) ? item.accent : 'blue',
      sidebar: item.sidebar !== false,
    }))
  }

  async function getJson(url) {
    const response = await fetch(url, { cache: 'no-store', credentials: 'same-origin' })
    if (!response.ok) throw new Error(`HTTP ${response.status}`)
    return response.json()
  }

  async function apiGet(path) {
    const headers = { Accept: 'application/json' }
    const token = localStorage.getItem('lineweb_token')
    if (token) headers.Authorization = `Bearer ${token}`
    const response = await fetch(`/api${path}`, { headers, credentials: 'same-origin', cache: 'no-store' })
    if (!response.ok) throw new Error(`HTTP ${response.status}`)
    return response.json()
  }

  function navigate(path, event) {
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) return
    event.preventDefault()
    window.history.pushState({}, '', path)
    window.dispatchEvent(new PopStateEvent('popstate'))
  }

  function sidebarSection(services) {
    const section = el('div', 'gh-sidebar-section ecs-sidebar-section')
    section.append(el('div', 'gh-sidebar-section-title', 'ECS 服务'))
    for (const service of services.filter(item => item.sidebar)) {
      const link = el('a', `gh-sidebar-item ecs-sidebar-link ecs-accent-${service.accent}`)
      link.href = service.path
      link.dataset.ecsService = service.path
      const mark = el('span', 'ecs-sidebar-mark', service.icon)
      const label = el('span', 'gh-sidebar-label', service.name)
      link.append(mark, label)
      section.append(link)
    }
    section.append(el('div', 'ecs-sidebar-divider'))
    for (const [name, path, iconName] of [
      ['文章', '/posts', 'book'], ['网盘', '/drive', 'folder'],
      ['应用中心', '/apps', 'grid'], ['个人资料', '/profile', 'user'],
    ]) {
      const link = el('a', 'gh-sidebar-item ecs-sidebar-link ecs-sidebar-core-link')
      link.href = path
      link.dataset.ecsInternal = path
      const mark = el('span', 'ecs-sidebar-mark ecs-sidebar-core-mark')
      mark.append(icon(iconName))
      link.append(mark, el('span', 'gh-sidebar-label', name))
      link.addEventListener('click', event => navigate(path, event))
      section.append(link)
    }
    return section
  }

  function applySidebar() {
    const nav = document.querySelector('.gh-layout-root:not(.gh-layout-root--auth):not(.gh-layout-root--admin) .gh-sidebar .gh-sidebar-nav')
    if (!nav) return
    if (nav.dataset.ecsNav !== 'true') nav.dataset.ecsNav = 'true'
    let custom = nav.querySelector(':scope > .ecs-sidebar-section')
    const serviceSignature = sidebarServices.map(service => service.path).join(',')
    if (!custom || custom.dataset.services !== serviceSignature) {
      if (custom) custom.remove()
      custom = sidebarSection(sidebarServices)
      custom.dataset.services = serviceSignature
      nav.append(custom)
    }
    for (const link of custom.querySelectorAll('[data-ecs-internal]')) {
      link.classList.toggle('gh-sidebar-item--active', location.pathname === link.dataset.ecsInternal)
    }
  }

  function formatDate(value) {
    const date = new Date(value)
    if (Number.isNaN(date.getTime())) return ''
    return `${date.getMonth() + 1}月${date.getDate()}日`
  }

  function formatBytes(value) {
    let bytes = Number(value)
    if (!Number.isFinite(bytes) || bytes < 0) return '0 B'
    const units = ['B', 'KB', 'MB', 'GB', 'TB']
    let unit = 0
    while (bytes >= 1024 && unit < units.length - 1) {
      bytes /= 1024
      unit += 1
    }
    return `${bytes >= 10 || unit === 0 ? bytes.toFixed(0) : bytes.toFixed(1)} ${units[unit]}`
  }

  function serviceCard(service) {
    const card = el('a', `ecs-service-card ecs-accent-${service.accent}`)
    card.href = service.path
    if (service.path === '/') card.setAttribute('aria-current', 'page')
    const top = el('div', 'ecs-service-top')
    top.append(el('span', 'ecs-service-mark', service.icon))
    if (service.path !== '/') {
      const arrow = el('span', 'ecs-service-arrow')
      arrow.append(icon('arrow'))
      top.append(arrow)
    } else {
      top.append(el('span', 'ecs-service-current', '当前页面'))
    }
    card.append(top)
    card.append(el('h3', 'ecs-service-name', service.name))
    card.append(el('p', 'ecs-service-description', service.description))
    card.append(el('code', 'ecs-service-path', service.path))
    return card
  }

  function renderServices() {
    const block = el('section', 'ecs-home-section')
    block.setAttribute('aria-labelledby', 'ecs-services-heading')
    const head = el('div', 'ecs-home-section-head')
    const titleWrap = el('div')
    titleWrap.append(el('p', 'ecs-home-kicker', '统一 HTTPS 入口'))
    const title = el('h2', 'ecs-home-title', 'ECS 服务')
    title.id = 'ecs-services-heading'
    titleWrap.append(title)
    head.append(titleWrap, el('span', 'ecs-service-count', `${state.services.length} 个服务入口`))
    block.append(head)
    const groups = new Map()
    for (const service of state.services) {
      if (!groups.has(service.group)) groups.set(service.group, [])
      groups.get(service.group).push(service)
    }
    for (const [group, services] of groups) {
      const groupNode = el('div', 'ecs-service-group')
      groupNode.append(el('h3', 'ecs-service-group-title', group))
      const grid = el('div', 'ecs-service-grid')
      for (const service of services) grid.append(serviceCard(service))
      groupNode.append(grid)
      block.append(groupNode)
    }
    return block
  }

  function internalLink(label, path, className) {
    const link = el('a', className, label)
    link.href = path
    link.dataset.ecsInternal = path
    link.addEventListener('click', event => navigate(path, event))
    return link
  }

  function renderArticles() {
    const panel = el('section', 'ecs-home-panel ecs-articles-panel')
    panel.setAttribute('aria-labelledby', 'ecs-articles-heading')
    const head = el('div', 'ecs-home-section-head ecs-home-section-head--compact')
    const titleWrap = el('div')
    titleWrap.append(el('p', 'ecs-home-kicker', 'ARTICLES'))
    const title = el('h2', 'ecs-home-title ecs-home-title--small', '文章')
    title.id = 'ecs-articles-heading'
    titleWrap.append(title)
    head.append(titleWrap, internalLink('全部文章 →', '/posts', 'ecs-text-link'))
    panel.append(head)
    if (state.postsError) {
      panel.append(internalLink('进入文章库，浏览全部文章 →', '/posts', 'ecs-empty-state'))
      return panel
    }
    if (state.posts === null) {
      const loading = el('div', 'ecs-posts-loading')
      for (let index = 0; index < 3; index += 1) loading.append(el('div', 'ecs-skeleton-line'))
      panel.append(loading)
      return panel
    }
    if (state.posts.length === 0) {
      panel.append(el('div', 'ecs-empty-state', '还没有发布文章'))
      return panel
    }
    const list = el('div', 'ecs-post-list')
    for (const post of state.posts.slice(0, 3)) {
      const path = `/posts/${encodeURIComponent(post.slug)}`
      const item = internalLink('', path, 'ecs-post-row')
      item.append(el('h3', 'ecs-post-title', post.title))
      item.append(el('p', 'ecs-post-excerpt', post.excerpt || post.summary || ''))
      const meta = el('div', 'ecs-post-meta')
      const time = el('time', '', formatDate(post.createdAt))
      if (post.createdAt) time.dateTime = post.createdAt
      meta.append(el('span', '', post.author?.username || 'LineWeb'), el('span', 'ecs-meta-dot', '·'), time)
      if (typeof post.readingTime === 'number') {
        meta.append(el('span', 'ecs-meta-dot', '·'), el('span', '', `约 ${post.readingTime} 分钟`))
      }
      item.append(meta)
      list.append(item)
    }
    panel.append(list)
    return panel
  }

  function renderDrive() {
    const panel = el('section', 'ecs-home-panel ecs-drive-panel')
    panel.setAttribute('aria-labelledby', 'ecs-drive-heading')
    const head = el('div', 'ecs-home-section-head ecs-home-section-head--compact')
    const titleWrap = el('div')
    titleWrap.append(el('p', 'ecs-home-kicker', 'CLOUD DRIVE'))
    const title = el('h2', 'ecs-home-title ecs-home-title--small', '网盘')
    title.id = 'ecs-drive-heading'
    titleWrap.append(title)
    head.append(titleWrap, internalLink('打开网盘 →', '/drive', 'ecs-text-link'))
    panel.append(head)
    const card = internalLink('', '/drive', 'ecs-drive-entry')
    const mark = el('span', 'ecs-drive-mark')
    mark.append(icon('folder'))
    const copy = el('span', 'ecs-drive-copy')
    copy.append(el('strong', '', '我的网盘'), el('span', '', '上传、整理与下载你的文件'))
    card.append(mark, copy)
    panel.append(card)
    if (state.quota) {
      const usage = el('div', 'ecs-drive-usage')
      const used = Number(state.quota.used)
      if (state.quota.unlimited) {
        usage.append(el('span', '', '已用空间 '), el('strong', '', formatBytes(used)))
      } else {
        const total = Number(state.quota.quota)
        const percent = total > 0 ? Math.min(100, Math.max(0, (used / total) * 100)) : 0
        const labels = el('div', 'ecs-drive-usage-labels')
        labels.append(el('span', '', '已用空间'), el('strong', '', `${formatBytes(used)} / ${formatBytes(total)}`))
        const track = el('div', 'ecs-drive-track')
        const fill = el('span')
        fill.style.width = `${percent.toFixed(1)}%`
        track.append(fill)
        usage.append(labels, track)
      }
      panel.append(usage)
    }
    const note = el('div', 'ecs-drive-note')
    note.append(el('span', 'ecs-drive-dot'), el('span', '', '公共网盘可在网盘页面顶部切换'))
    panel.append(note)
    return panel
  }

  function renderHome() {
    const home = document.querySelector('.gh-layout-root:not(.gh-layout-root--auth) .gh-home')
    if (!home) return
    if (home.dataset.ecsHome !== 'true') home.dataset.ecsHome = 'true'
    const signature = [
      state.services.length,
      state.posts === null ? 'loading' : state.postsError ? 'error' : `posts:${state.posts.length}:${state.posts[0]?.id || ''}`,
      state.quota ? `${state.quota.used}:${state.quota.quota}:${state.quota.unlimited}` : '',
    ].join('|')
    if (signature === lastHomeSignature && home.querySelector(':scope > .ecs-home-dashboard')) return
    lastHomeSignature = signature
    const dashboard = el('div', 'ecs-home-dashboard')
    const hero = el('section', 'ecs-home-hero')
    const heroCopy = el('div', 'ecs-home-hero-copy')
    heroCopy.append(el('p', 'ecs-home-kicker', 'LINEWEB · ECS'))
    heroCopy.append(el('h1', 'ecs-home-hero-title', '服务与内容，一处直达'))
    heroCopy.append(el('p', 'ecs-home-hero-subtitle', '通过统一 HTTPS 入口访问 ECS 服务，管理文章与网盘。'))
    const security = el('div', 'ecs-home-security')
    security.append(el('span', 'ecs-home-security-dot'))
    const securityCopy = el('div')
    securityCopy.append(el('strong', '', 'HTTPS 已启用'), el('small', '', '120.24.223.65 · 443'))
    security.append(securityCopy)
    heroCopy.append(internalLink('前往应用中心 →', '/apps', 'ecs-text-link'))
    hero.append(heroCopy, security)
    dashboard.append(hero)
    if (state.services.length) dashboard.append(renderServices())
    const lower = el('div', 'ecs-home-lower')
    lower.append(renderArticles(), renderDrive())
    dashboard.append(lower)
    const previous = home.querySelector(':scope > .ecs-home-dashboard')
    if (previous) previous.replaceWith(dashboard)
    else home.append(dashboard)
  }

  function applyAll() {
    if (rendering) return
    rendering = true
    try {
      // 管理后台使用自己的信息架构；ECS 工作台覆盖层只作用于主站。
      if (isAdminWorkspace()) {
        rootElement.classList.remove('ecs-clean')
        return
      }
      if (rootElement.hasAttribute('data-lw-theme')) rootElement.removeAttribute('data-lw-theme')
      if (!rootElement.classList.contains('ecs-clean')) rootElement.classList.add('ecs-clean')
      applySidebar()
      renderHome()
      loadContent()
    } finally {
      rendering = false
    }
  }

  const observer = new MutationObserver(() => applyAll())
  observer.observe(document.documentElement, {
    childList: true,
    subtree: true,
    attributes: true,
    attributeFilter: ['data-lw-theme'],
  })
  window.addEventListener('popstate', applyAll)
  applyAll()

  function loadContent() {
    const token = localStorage.getItem('lineweb_token') || ''
    if (!token || contentLoading || contentToken === token) return
    contentToken = token
    contentLoading = true
    Promise.all([
      apiGet('/posts?page=1&limit=3').then(data => ({ data })).catch(error => ({ error })),
      apiGet('/drive/quota').then(data => ({ data })).catch(error => ({ error })),
    ]).then(([postsResult, quotaResult]) => {
      lastHomeSignature = ''
      if ('data' in postsResult) state.posts = Array.isArray(postsResult.data.posts) ? postsResult.data.posts : []
      else state.postsError = true
      if ('data' in quotaResult) state.quota = quotaResult.data
    }).finally(() => {
      contentLoading = false
      applyAll()
    })
  }

  getJson('/ecs-portal/services.json').then(validServices).catch(() => []).then(services => {
    state.services = services
    sidebarServices = services
    lastHomeSignature = ''
    applyAll()
  })
})()
