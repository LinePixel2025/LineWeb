import * as THREE from 'three'

/**
 * 暮光飞驰的程序化贴图：全部用 Canvas 在运行时生成，不依赖任何图片资源。
 * 这样首屏没有图片请求，三条赛道可以共享配色逻辑，又能保留各自的气质。
 */

type Ctx2D = CanvasRenderingContext2D

function makeCanvas(width: number, height: number): { canvas: HTMLCanvasElement; ctx: Ctx2D } {
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('浏览器不支持 2D Canvas')
  return { canvas, ctx }
}

function makeRng(seed: number): () => number {
  let state = seed >>> 0 || 1
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0
    return state / 4294967296
  }
}

function tex(canvas: HTMLCanvasElement, options: {
  wrapS?: THREE.Wrapping
  wrapT?: THREE.Wrapping
  sRGB?: boolean
} = {}): THREE.CanvasTexture {
  const texture = new THREE.CanvasTexture(canvas)
  texture.colorSpace = options.sRGB === false ? THREE.NoColorSpace : THREE.SRGBColorSpace
  texture.wrapS = options.wrapS ?? THREE.ClampToEdgeWrapping
  texture.wrapT = options.wrapT ?? THREE.ClampToEdgeWrapping
  texture.anisotropy = 4
  return texture
}

function roundRect(ctx: Ctx2D, x: number, y: number, w: number, h: number, r: number): void {
  const rr = Math.min(r, w / 2, h / 2)
  ctx.beginPath()
  ctx.moveTo(x + rr, y)
  ctx.arcTo(x + w, y, x + w, y + h, rr)
  ctx.arcTo(x + w, y + h, x, y + h, rr)
  ctx.arcTo(x, y + h, x, y, rr)
  ctx.arcTo(x, y, x + w, y, rr)
  ctx.closePath()
}

// ============================================================
// 路面 / 路缘 / 格子旗
// ============================================================

const ASPHALT_THEME = {
  harbor: { base: '#30373d', warm: '#4e5355', line: '#f1e5cd', dash: '#f1e5cd' },
  ridge: { base: '#4c4d46', warm: '#66665a', line: '#efe6d0', dash: '#efe6d0' },
  metro: { base: '#1b1e26', warm: '#2d313a', line: '#f0c373', dash: '#e9e2d4' },
} as const

/** 512×512 沥青贴图：横向 u 对应路面宽度，纵向 v 每 12 米循环一次 */
export function createAsphaltTexture(theme: keyof typeof ASPHALT_THEME): THREE.CanvasTexture {
  const { canvas, ctx } = makeCanvas(512, 512)
  const palette = ASPHALT_THEME[theme]
  ctx.fillStyle = palette.base
  ctx.fillRect(0, 0, 512, 512)

  // 骨料颗粒
  const rng = makeRng(theme === 'harbor' ? 11 : theme === 'ridge' ? 22 : 33)
  for (let i = 0; i < 15000; i += 1) {
    const x = rng() * 512
    const y = rng() * 512
    const light = rng() > 0.52
    const alpha = 0.025 + rng() * 0.07
    ctx.fillStyle = light ? `rgba(255,248,232,${alpha})` : `rgba(0,0,0,${alpha})`
    const size = 1 + rng() * 2.2
    ctx.fillRect(x, y, size, size)
  }

  // 轮胎磨出的两条深色轮迹
  for (const center of [0.25, 0.75]) {
    const gradient = ctx.createLinearGradient((center - 0.09) * 512, 0, (center + 0.09) * 512, 0)
    gradient.addColorStop(0, 'rgba(0,0,0,0)')
    gradient.addColorStop(0.5, 'rgba(0,0,0,0.2)')
    gradient.addColorStop(1, 'rgba(0,0,0,0)')
    ctx.fillStyle = gradient
    ctx.fillRect((center - 0.1) * 512, 0, 0.2 * 512, 512)
  }

  // 边线
  ctx.fillStyle = palette.line
  ctx.globalAlpha = 0.78
  ctx.fillRect(22, 0, 7, 512)
  ctx.fillRect(483, 0, 7, 512)

  // 车道虚线（两条）
  ctx.fillStyle = palette.dash
  ctx.globalAlpha = 0.68
  for (const x of [512 / 3 - 4, (512 * 2) / 3 - 4]) {
    for (let y = -60; y < 512; y += 208) {
      roundRect(ctx, x, y, 8, 128, 4)
      ctx.fill()
    }
  }
  ctx.globalAlpha = 1
  return tex(canvas, { wrapS: THREE.ClampToEdgeWrapping, wrapT: THREE.RepeatWrapping })
}

export function createCurbTexture(theme: keyof typeof ASPHALT_THEME): THREE.CanvasTexture {
  const { canvas, ctx } = makeCanvas(64, 64)
  const colors: Record<string, [string, string]> = {
    harbor: ['#f2e8d5', '#dd5737'],
    ridge: ['#f4e8ca', '#3e3e31'],
    metro: ['#f6b953', '#1b1d23'],
  }
  const [a, b] = colors[theme]
  ctx.fillStyle = a
  ctx.fillRect(0, 0, 64, 32)
  ctx.fillStyle = b
  ctx.fillRect(0, 32, 64, 32)
  // 轻微污渍，避免纯色塑料感
  const rng = makeRng(77)
  for (let i = 0; i < 170; i += 1) {
    ctx.fillStyle = `rgba(0,0,0,${rng() * 0.12})`
    ctx.fillRect(rng() * 64, rng() * 64, 2 + rng() * 4, 1 + rng() * 2)
  }
  return tex(canvas, { wrapS: THREE.RepeatWrapping, wrapT: THREE.RepeatWrapping })
}

export function createCheckerTexture(): THREE.CanvasTexture {
  const { canvas, ctx } = makeCanvas(512, 64)
  const cell = 32
  for (let row = 0; row < 2; row += 1) {
    for (let col = 0; col < 16; col += 1) {
      ctx.fillStyle = (row + col) % 2 === 0 ? '#f4ecdc' : '#181a1b'
      ctx.fillRect(col * cell, row * cell, cell, cell)
    }
  }
  return tex(canvas)
}

// ============================================================
// 车队横幅 / 起点龙门架
// ============================================================

export function createBannerTexture(trackName: string, english: string, accent: string): THREE.CanvasTexture {
  const { canvas, ctx } = makeCanvas(1024, 256)
  ctx.fillStyle = '#151716'
  ctx.fillRect(0, 0, 1024, 256)

  // 速度线
  for (let i = 0; i < 9; i += 1) {
    ctx.fillStyle = `${accent}${i % 2 === 0 ? 'c0' : '60'}`
    ctx.fillRect(620 + (i % 3) * 128, 28 + i * 6, 320, 2)
  }
  ctx.fillStyle = accent
  ctx.fillRect(0, 0, 14, 256)
  ctx.fillRect(0, 242, 1024, 14)

  ctx.fillStyle = '#e8dfcd'
  ctx.font = '600 22px ui-monospace, "Cascadia Mono", Consolas, monospace'
  ctx.textBaseline = 'top'
  ctx.fillText('DUSKLINE GP  /  LINEBAY  /  START · FINISH', 46, 24)

  ctx.fillStyle = '#f7efe1'
  ctx.font = '800 94px "Microsoft YaHei", "PingFang SC", "Noto Sans SC", sans-serif'
  ctx.fillText(trackName, 42, 66)

  ctx.fillStyle = accent
  ctx.font = 'italic 400 56px Georgia, "Times New Roman", serif'
  ctx.fillText(english, 520, 102)

  ctx.fillStyle = 'rgba(244,236,220,0.55)'
  ctx.font = '500 20px ui-monospace, Consolas, monospace'
  ctx.fillText('LINEBAY MOTOR CLUB  ·  EST. 2026', 46, 194)
  ctx.fillText('03 / 03 LIGHTS', 850, 194)

  return tex(canvas)
}

// ============================================================
// 建筑 / 环境
// ============================================================

export function createWindowTexture(tone: 'warm' | 'cool'): THREE.CanvasTexture {
  const { canvas, ctx } = makeCanvas(128, 256)
  const base = tone === 'warm' ? '#281f1d' : '#121b26'
  ctx.fillStyle = base
  ctx.fillRect(0, 0, 128, 256)
  const rng = makeRng(tone === 'warm' ? 101 : 202)
  const cols = 5
  const rows = 13
  const cellW = 128 / cols
  const cellH = 256 / rows
  for (let r = 0; r < rows; r += 1) {
    for (let c = 0; c < cols; c += 1) {
      const lit = rng() < 0.43
      const flicker = rng()
      if (lit) {
        ctx.fillStyle = tone === 'warm'
          ? `rgba(255,${176 + Math.floor(flicker * 38)},${104 + Math.floor(flicker * 44)},${0.68 + flicker * 0.32})`
          : `rgba(${112 + Math.floor(flicker * 42)},${204 + Math.floor(flicker * 34)},255,${0.62 + flicker * 0.3})`
      } else {
        ctx.fillStyle = tone === 'warm' ? 'rgba(72,58,49,0.6)' : 'rgba(34,53,70,0.65)'
      }
      roundRect(ctx, c * cellW + 5, r * cellH + 5, cellW - 10, cellH - 10, 2)
      ctx.fill()
    }
  }
  // 楼层横线
  ctx.fillStyle = 'rgba(0,0,0,0.35)'
  for (let r = 0; r <= rows; r += 1) ctx.fillRect(0, r * cellH - 1, 128, 2)
  return tex(canvas, { wrapS: THREE.RepeatWrapping, wrapT: THREE.RepeatWrapping })
}

export function createWaterTexture(): THREE.CanvasTexture {
  const { canvas, ctx } = makeCanvas(256, 256)
  ctx.fillStyle = '#173f4b'
  ctx.fillRect(0, 0, 256, 256)
  const rng = makeRng(303)
  for (let i = 0; i < 130; i += 1) {
    const x = rng() * 256
    const y = rng() * 256
    const len = 8 + rng() * 46
    const alpha = 0.05 + rng() * 0.14
    ctx.strokeStyle = rng() > 0.45 ? `rgba(255,204,160,${alpha})` : `rgba(120,212,212,${alpha})`
    ctx.lineWidth = 1 + rng() * 2
    ctx.beginPath()
    ctx.moveTo(x, y)
    ctx.quadraticCurveTo(x + len * 0.5, y - 2 - rng() * 3, x + len, y)
    ctx.stroke()
  }
  // 让海面能首尾相接
  const gradient = ctx.createLinearGradient(0, 0, 0, 256)
  gradient.addColorStop(0, 'rgba(7,22,32,0.24)')
  gradient.addColorStop(0.5, 'rgba(255,183,110,0.08)')
  gradient.addColorStop(1, 'rgba(7,22,32,0.24)')
  ctx.fillStyle = gradient
  ctx.fillRect(0, 0, 256, 256)
  return tex(canvas, { wrapS: THREE.RepeatWrapping, wrapT: THREE.RepeatWrapping })
}

export function createTerrainTexture(): THREE.CanvasTexture {
  const { canvas, ctx } = makeCanvas(256, 256)
  ctx.fillStyle = '#5e7342'
  ctx.fillRect(0, 0, 256, 256)
  const rng = makeRng(404)
  for (let i = 0; i < 1400; i += 1) {
    const colors = ['#6e844d', '#4f6339', '#7f9058', '#425635', '#8a8a54']
    ctx.fillStyle = colors[Math.floor(rng() * colors.length)]
    ctx.globalAlpha = 0.1 + rng() * 0.24
    const radius = 3 + rng() * 14
    ctx.beginPath()
    ctx.ellipse(rng() * 256, rng() * 256, radius, radius * (0.35 + rng() * 0.5), rng() * Math.PI, 0, Math.PI * 2)
    ctx.fill()
  }
  ctx.globalAlpha = 1
  return tex(canvas, { wrapS: THREE.RepeatWrapping, wrapT: THREE.RepeatWrapping })
}

// ============================================================
// 光晕 / 粒子 / 阴影
// ============================================================

export function createGlowTexture(): THREE.CanvasTexture {
  const { canvas, ctx } = makeCanvas(128, 128)
  const gradient = ctx.createRadialGradient(64, 64, 0, 64, 64, 64)
  gradient.addColorStop(0, 'rgba(255,255,255,1)')
  gradient.addColorStop(0.18, 'rgba(255,255,255,0.9)')
  gradient.addColorStop(0.46, 'rgba(255,255,255,0.34)')
  gradient.addColorStop(1, 'rgba(255,255,255,0)')
  ctx.fillStyle = gradient
  ctx.fillRect(0, 0, 128, 128)
  return tex(canvas, { sRGB: false })
}

export function createSunTexture(core: string, glow: string): THREE.CanvasTexture {
  const { canvas, ctx } = makeCanvas(256, 256)
  const gradient = ctx.createRadialGradient(128, 128, 0, 128, 128, 128)
  gradient.addColorStop(0, '#fff9ea')
  gradient.addColorStop(0.18, core)
  gradient.addColorStop(0.29, core)
  gradient.addColorStop(0.42, `${glow}cc`)
  gradient.addColorStop(0.68, `${glow}40`)
  gradient.addColorStop(1, `${glow}00`)
  ctx.fillStyle = gradient
  ctx.fillRect(0, 0, 256, 256)
  return tex(canvas)
}

export function createSmokeTexture(): THREE.CanvasTexture {
  const { canvas, ctx } = makeCanvas(128, 128)
  const rng = makeRng(505)
  for (let i = 0; i < 9; i += 1) {
    const x = 36 + rng() * 56
    const y = 36 + rng() * 56
    const radius = 20 + rng() * 26
    const gradient = ctx.createRadialGradient(x, y, 0, x, y, radius)
    gradient.addColorStop(0, `rgba(255,255,255,${0.2 + rng() * 0.16})`)
    gradient.addColorStop(0.55, 'rgba(255,255,255,0.1)')
    gradient.addColorStop(1, 'rgba(255,255,255,0)')
    ctx.fillStyle = gradient
    ctx.beginPath()
    ctx.arc(x, y, radius, 0, Math.PI * 2)
    ctx.fill()
  }
  return tex(canvas, { sRGB: false })
}

export function createShadowTexture(): THREE.CanvasTexture {
  const { canvas, ctx } = makeCanvas(128, 128)
  const gradient = ctx.createRadialGradient(64, 64, 3, 64, 64, 62)
  gradient.addColorStop(0, 'rgba(0,0,0,0.65)')
  gradient.addColorStop(0.55, 'rgba(0,0,0,0.42)')
  gradient.addColorStop(1, 'rgba(0,0,0,0)')
  ctx.fillStyle = gradient
  ctx.fillRect(0, 0, 128, 128)
  return tex(canvas, { sRGB: false })
}

// ============================================================
// 赛车号码布 / 车手名牌
// ============================================================

export function createNumberTexture(number: number, accent: string): THREE.CanvasTexture {
  const { canvas, ctx } = makeCanvas(128, 128)
  ctx.fillStyle = '#f2e7d5'
  ctx.beginPath()
  ctx.arc(64, 64, 58, 0, Math.PI * 2)
  ctx.fill()
  ctx.strokeStyle = accent
  ctx.lineWidth = 7
  ctx.beginPath()
  ctx.arc(64, 64, 50, 0, Math.PI * 2)
  ctx.stroke()
  ctx.fillStyle = '#1a1b1c'
  ctx.font = '900 62px "Arial Black", Impact, "Microsoft YaHei", sans-serif'
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.fillText(String(number).padStart(2, '0'), 64, 68)
  return tex(canvas)
}

export function createNameplateTexture(name: string, accent: string): THREE.CanvasTexture {
  const { canvas, ctx } = makeCanvas(384, 80)
  ctx.clearRect(0, 0, 384, 80)
  ctx.fillStyle = 'rgba(14,16,18,0.82)'
  roundRect(ctx, 2, 12, 380, 56, 16)
  ctx.fill()
  ctx.strokeStyle = `${accent}aa`
  ctx.lineWidth = 2
  roundRect(ctx, 2, 12, 380, 56, 16)
  ctx.stroke()
  ctx.fillStyle = accent
  ctx.beginPath()
  ctx.arc(34, 40, 7, 0, Math.PI * 2)
  ctx.fill()
  ctx.fillStyle = '#f7efe1'
  ctx.font = '600 28px "Microsoft YaHei", "PingFang SC", "Noto Sans SC", sans-serif'
  ctx.textAlign = 'left'
  ctx.textBaseline = 'middle'
  ctx.fillText(name, 54, 42)
  return tex(canvas)
}
