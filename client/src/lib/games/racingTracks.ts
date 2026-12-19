/**
 * 暮光飞驰（racing）赛道数据与纯函数几何 —— 不依赖 three.js / DOM。
 *
 * 三条环线都由闭合 Catmull-Rom 样条生成：
 *   - 海湾暮光：最长、最快的海岸长弯；
 *   - 茶山云脊：连续 S 弯与紧凑发卡弯；
 *   - 中环夜灯：短促的街区赛道，适合漂移连击。
 *
 * 采样点同时供物理、AI 速度曲线、SVG 小地图和 3D 路面使用，
 * 保证玩家看到的路线与服务端/测试中的路线完全一致。
 */

export const RACING_TRACK_IDS = ['harbor', 'ridge', 'metro'] as const
export type RacingTrackId = typeof RACING_TRACK_IDS[number]

export interface RacingTrackDef {
  id: RacingTrackId
  name: string
  english: string
  location: string
  character: string
  level: string
  blurb: string
  width: number
  accent: string
  /** 起始胎温推荐（展示用）：赛道长度、弯道数与难度点 */
  corners: number
  controls: ReadonlyArray<readonly [number, number]>
}

function polar(centerX: number, centerZ: number, radii: readonly number[], phase = 0): Array<[number, number]> {
  return radii.map((radius, index) => {
    const angle = phase + (index * Math.PI * 2) / radii.length
    return [centerX + Math.cos(angle) * radius, centerZ + Math.sin(angle) * radius] as [number, number]
  })
}

export const RACING_TRACKS: Readonly<Record<RacingTrackId, RacingTrackDef>> = {
  harbor: {
    id: 'harbor',
    name: '海湾暮光',
    english: 'Harbor Dusk',
    location: 'LINEBAY COAST · 18:42',
    character: '高速流畅',
    level: '入门',
    blurb: '沿海高架上的长弯与落日直道：先把油门踩到底，再学会在入弯前收油。',
    width: 16,
    accent: '#F25C3D',
    corners: 7,
    controls: polar(70, 25, [170, 160, 132, 145, 176, 165, 141, 121, 110, 114, 128, 152, 167, 156, 132, 123]),
  },
  ridge: {
    id: 'ridge',
    name: '茶山云脊',
    english: 'Tea Ridge',
    location: 'CLOUDLINE PASS · 06:15',
    character: '连续 S 弯',
    level: '进阶',
    blurb: '山脊茶田间的连续变向与紧凑弯心，刹车点比马力更能决定圈速。',
    width: 15,
    accent: '#7B9C58',
    corners: 9,
    controls: polar(45, 10, [152, 123, 141, 136, 101, 117, 154, 145, 134, 112, 110, 123, 141, 156, 143, 130], 0.15),
  },
  metro: {
    id: 'metro',
    name: '中环夜灯',
    english: 'Midnight Loop',
    location: 'CENTRAL DISTRICT · 23:10',
    character: '街区漂移',
    level: '挑战',
    blurb: '楼宇夹出的紧凑街道，短弯一个接一个：按住漂移，把每个弯都换成加速。',
    width: 13.8,
    accent: '#F5B955',
    corners: 11,
    controls: polar(35, 15, [110, 120, 107, 127, 122, 97, 87, 107, 127, 135, 110, 95, 102, 120, 130, 112, 105, 115], 0.4),
  },
}

/** 每条样条分段采样数：16 × 36 = 576 点左右，足以支持平滑弯道与精确投影 */
const SAMPLES_PER_SEGMENT = 36
/** AI 过弯允许的横向加速度（m/s²）与制动减速度（m/s²） */
const AI_LATERAL_ACCEL = 24.5
const AI_BRAKE_DECEL = 26
const AI_SPEED_CAP = 56
const AI_SPEED_FLOOR = 17

export interface RacingSample {
  x: number
  z: number
  /** 单位切线（前进方向） */
  tx: number
  tz: number
  /** 沿赛道累计距离（米） */
  s: number
  /** 有符号曲率（1/m）；正值 = 右转 */
  curvature: number
}

export interface RacingTrackRuntime {
  track: RacingTrackDef
  samples: readonly RacingSample[]
  lengthM: number
  /** AI 过弯目标速度曲线（未乘 AI 技巧系数） */
  speedProfile: readonly number[]
  maxCurvature: number
  minRadiusM: number
}

export interface RacingTrackPoint {
  x: number
  z: number
  tx: number
  tz: number
  s: number
  curvature: number
  /** 所在采样点下标 */
  index: number
}

export interface RacingTrackProjection extends RacingTrackPoint {
  /** 相对赛道中心线的有符号横向偏移（米，右侧为正） */
  lateral: number
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value))
}

function wrapAngle(angle: number): number {
  let value = angle
  while (value > Math.PI) value -= Math.PI * 2
  while (value < -Math.PI) value += Math.PI * 2
  return value
}

export function wrapRacingS(value: number, lengthM: number): number {
  const wrapped = value % lengthM
  return wrapped < 0 ? wrapped + lengthM : wrapped
}

/** 闭合 Catmull-Rom：第 i 段从 controls[i] 到 controls[i+1] */
function sampleClosedSpline(controls: ReadonlyArray<readonly [number, number]>, perSegment: number): Array<[number, number]> {
  const count = controls.length
  const points: Array<[number, number]> = []
  for (let i = 0; i < count; i += 1) {
    const p0 = controls[(i - 1 + count) % count]
    const p1 = controls[i]
    const p2 = controls[(i + 1) % count]
    const p3 = controls[(i + 2) % count]
    for (let step = 0; step < perSegment; step += 1) {
      const t = step / perSegment
      const t2 = t * t
      const t3 = t2 * t
      const x = 0.5 * (
        2 * p1[0]
        + (-p0[0] + p2[0]) * t
        + (2 * p0[0] - 5 * p1[0] + 4 * p2[0] - p3[0]) * t2
        + (-p0[0] + 3 * p1[0] - 3 * p2[0] + p3[0]) * t3
      )
      const z = 0.5 * (
        2 * p1[1]
        + (-p0[1] + p2[1]) * t
        + (2 * p0[1] - 5 * p1[1] + 4 * p2[1] - p3[1]) * t2
        + (-p0[1] + 3 * p1[1] - 3 * p2[1] + p3[1]) * t3
      )
      points.push([x, z])
    }
  }
  return points
}

function buildRuntime(track: RacingTrackDef): RacingTrackRuntime {
  const raw = sampleClosedSpline(track.controls, SAMPLES_PER_SEGMENT)
  const n = raw.length
  const cumulative: number[] = new Array(n).fill(0)
  for (let i = 1; i < n; i += 1) {
    cumulative[i] = cumulative[i - 1] + Math.hypot(raw[i][0] - raw[i - 1][0], raw[i][1] - raw[i - 1][1])
  }
  const closing = Math.hypot(raw[0][0] - raw[n - 1][0], raw[0][1] - raw[n - 1][1])
  const lengthM = cumulative[n - 1] + closing

  const tangents: Array<[number, number]> = []
  for (let i = 0; i < n; i += 1) {
    const prev = raw[(i - 1 + n) % n]
    const next = raw[(i + 1) % n]
    const dx = next[0] - prev[0]
    const dz = next[1] - prev[1]
    const len = Math.hypot(dx, dz) || 1
    tangents.push([dx / len, dz / len])
  }

  const headings = tangents.map(([tx, tz]) => Math.atan2(tx, tz))
  const segmentOf = (i: number): number => {
    const next = (i + 1) % n
    return next === 0 ? closing : cumulative[next] - cumulative[i]
  }
  const curvature: number[] = new Array(n).fill(0)
  for (let i = 0; i < n; i += 1) {
    const prev = (i - 1 + n) % n
    const next = (i + 1) % n
    const dTheta = wrapAngle(headings[next] - headings[prev])
    const ds = segmentOf(prev) + segmentOf(i)
    curvature[i] = ds > 1e-6 ? dTheta / ds : 0
  }

  const samples: RacingSample[] = raw.map(([x, z], i) => ({
    x,
    z,
    tx: tangents[i][0],
    tz: tangents[i][1],
    s: cumulative[i],
    curvature: curvature[i],
  }))

  const maxCurvature = samples.reduce((max, sample) => Math.max(max, Math.abs(sample.curvature)), 0)
  const speedProfile = samples.map((sample) =>
    clamp(Math.sqrt(AI_LATERAL_ACCEL / Math.max(Math.abs(sample.curvature), 1e-4)), AI_SPEED_FLOOR, AI_SPEED_CAP),
  )
  // 从弯心向后倒推制动距离（绕圈迭代 3 轮，连跨起点线的弯也能覆盖）
  for (let pass = 0; pass < 3; pass += 1) {
    for (let i = n - 1; i >= 0; i -= 1) {
      const next = (i + 1) % n
      const ds = i === n - 1 ? lengthM - samples[i].s + samples[0].s : samples[next].s - samples[i].s
      if (ds <= 0) continue
      const brakingLimit = Math.sqrt(speedProfile[next] * speedProfile[next] + 2 * AI_BRAKE_DECEL * ds)
      if (speedProfile[i] > brakingLimit) speedProfile[i] = brakingLimit
    }
  }
  for (let i = 0; i < n; i += 1) speedProfile[i] = Math.max(AI_SPEED_FLOOR, speedProfile[i])

  return {
    track,
    samples,
    lengthM,
    speedProfile,
    maxCurvature,
    minRadiusM: maxCurvature > 1e-6 ? 1 / maxCurvature : Number.POSITIVE_INFINITY,
  }
}

const runtimeCache = new Map<RacingTrackId, RacingTrackRuntime>()

export function getRacingTrackRuntime(trackId: RacingTrackId): RacingTrackRuntime {
  let runtime = runtimeCache.get(trackId)
  if (!runtime) {
    runtime = buildRuntime(RACING_TRACKS[trackId])
    runtimeCache.set(trackId, runtime)
  }
  return runtime
}

/** 按沿赛道距离取中心线与切线（线性插值采样点） */
export function sampleRacingTrack(runtime: RacingTrackRuntime, distanceS: number): RacingTrackPoint {
  const lengthM = runtime.lengthM
  const samples = runtime.samples
  const n = samples.length
  const s = wrapRacingS(distanceS, lengthM)
  let low = 0
  let high = n - 1
  while (low < high) {
    const mid = (low + high + 1) >> 1
    if (samples[mid].s <= s) low = mid
    else high = mid - 1
  }
  const a = samples[low]
  const bIndex = (low + 1) % n
  const b = samples[bIndex]
  const sNext = bIndex === 0 ? lengthM : b.s
  const span = sNext - a.s
  const t = span > 1e-6 ? clamp((s - a.s) / span, 0, 1) : 0
  const ttx = a.tx + (b.tx - a.tx) * t
  const ttz = a.tz + (b.tz - a.tz) * t
  const tlen = Math.hypot(ttx, ttz) || 1
  return {
    x: a.x + (b.x - a.x) * t,
    z: a.z + (b.z - a.z) * t,
    tx: ttx / tlen,
    tz: ttz / tlen,
    s,
    curvature: a.curvature + (b.curvature - a.curvature) * t,
    index: low,
  }
}

/** 赛道坐标：沿赛道 s 米处、横向偏移 lateral 米（右正）的世界坐标 */
export function racingTrackPosition(
  runtime: RacingTrackRuntime,
  distanceS: number,
  lateral: number,
): { x: number; z: number; tx: number; tz: number; heading: number; s: number } {
  const point = sampleRacingTrack(runtime, distanceS)
  return {
    x: point.x + point.tz * lateral,
    z: point.z - point.tx * lateral,
    tx: point.tx,
    tz: point.tz,
    heading: Math.atan2(point.tx, point.tz),
    s: point.s,
  }
}

/**
 * 把世界坐标投影到赛道：返回最近的采样下标、沿赛道距离（s）、
 * 横向偏移（右正）与切线。hint 用于逐帧加速——玩家只会移动几米。
 */
export function projectToRacingTrack(
  runtime: RacingTrackRuntime,
  x: number,
  z: number,
  hintIndex?: number,
): RacingTrackProjection {
  const samples = runtime.samples
  const n = samples.length
  let bestIndex = 0
  let bestDist2 = Number.POSITIVE_INFINITY

  const consider = (index: number): void => {
    const sample = samples[index]
    const dx = x - sample.x
    const dz = z - sample.z
    const dist2 = dx * dx + dz * dz
    if (dist2 < bestDist2) {
      bestDist2 = dist2
      bestIndex = index
    }
  }

  if (hintIndex !== undefined && hintIndex >= 0 && hintIndex < n) {
    const window = 26
    for (let offset = -window; offset <= window; offset += 1) {
      consider((hintIndex + offset + n * 4) % n)
    }
  }
  if (!Number.isFinite(bestDist2) || bestDist2 > (runtime.track.width * 2.5) ** 2) {
    bestDist2 = Number.POSITIVE_INFINITY
    for (let i = 0; i < n; i += 1) consider(i)
  }

  const sample = samples[bestIndex]
  const dx = x - sample.x
  const dz = z - sample.z
  // 沿切线方向做一次局部修正，避免离散采样让 s 一跳一跳
  const along = dx * sample.tx + dz * sample.tz
  const lateral = dx * sample.tz - dz * sample.tx
  const s = wrapRacingS(sample.s + along, runtime.lengthM)
  return {
    x: sample.x,
    z: sample.z,
    tx: sample.tx,
    tz: sample.tz,
    s,
    curvature: sample.curvature,
    index: bestIndex,
    lateral,
  }
}

/** 以世界坐标为输入，直接得到中心线距离与横向偏移的便捷函数 */
export function distanceToRacingCenterline(runtime: RacingTrackRuntime, x: number, z: number): number {
  const projection = projectToRacingTrack(runtime, x, z)
  return Math.abs(projection.lateral)
}

// === SVG 小地图投影 ===

export interface RacingTrackMap {
  width: number
  height: number
  path: string
  points: ReadonlyArray<readonly [number, number]>
  scale: number
  offsetX: number
  offsetY: number
}

const mapCache = new Map<string, RacingTrackMap>()

/**
 * 生成赛道中心线的 SVG path 与坐标变换参数。
 * 相同 (track, width, height, padding) 复用；不同尺寸可各自缓存。
 */
export function getRacingTrackMap(
  trackId: RacingTrackId,
  width = 176,
  height = 108,
  padding = 10,
): RacingTrackMap {
  const cacheKey = `${trackId}:${width}:${height}:${padding}`
  const cached = mapCache.get(cacheKey)
  if (cached) return cached

  const runtime = getRacingTrackRuntime(trackId)
  const step = Math.max(1, Math.floor(runtime.samples.length / 160))
  let minX = Number.POSITIVE_INFINITY
  let maxX = Number.NEGATIVE_INFINITY
  let minZ = Number.POSITIVE_INFINITY
  let maxZ = Number.NEGATIVE_INFINITY
  for (const sample of runtime.samples) {
    if (sample.x < minX) minX = sample.x
    if (sample.x > maxX) maxX = sample.x
    if (sample.z < minZ) minZ = sample.z
    if (sample.z > maxZ) maxZ = sample.z
  }
  const spanX = Math.max(1, maxX - minX)
  const spanZ = Math.max(1, maxZ - minZ)
  const innerW = Math.max(1, width - padding * 2)
  const innerH = Math.max(1, height - padding * 2)
  const scale = Math.min(innerW / spanX, innerH / spanZ)
  const offsetX = (width - spanX * scale) / 2 - minX * scale
  const offsetY = (height - spanZ * scale) / 2 - minZ * scale

  const points: Array<readonly [number, number]> = []
  for (let i = 0; i < runtime.samples.length; i += step) {
    const sample = runtime.samples[i]
    points.push([Number((sample.x * scale + offsetX).toFixed(1)), Number((sample.z * scale + offsetY).toFixed(1))])
  }
  const path = points.map(([px, py], index) => `${index === 0 ? 'M' : 'L'}${px} ${py}`).join(' ') + ' Z'
  const map: RacingTrackMap = { width, height, path, points, scale, offsetX, offsetY }
  mapCache.set(cacheKey, map)
  return map
}

/** 将世界坐标 (x, z) 映射到与 getRacingTrackMap 同一张 SVG 上 */
export function mapRacingWorldToMap(map: RacingTrackMap, x: number, z: number): { x: number; y: number } {
  return { x: x * map.scale + map.offsetX, y: z * map.scale + map.offsetY }
}

/** 比赛计时格式：m:ss.mmm；用于圈速/总成绩 */
export function formatRacingTime(ms: number | null | undefined): string {
  if (ms == null || !Number.isFinite(ms) || ms < 0) return '—'
  const totalMs = Math.round(ms)
  const minutes = Math.floor(totalMs / 60000)
  const seconds = Math.floor((totalMs % 60000) / 1000)
  const millis = totalMs % 1000
  return `${minutes}:${String(seconds).padStart(2, '0')}.${String(millis).padStart(3, '0')}`
}

/** 更紧凑的计时显示：小于 1 分钟不显示前导 0，用于 HUD 主计时 */
export function formatRacingClock(ms: number | null | undefined): string {
  if (ms == null || !Number.isFinite(ms) || ms < 0) return '0:00.0'
  const totalTenths = Math.floor(ms / 100)
  const minutes = Math.floor(totalTenths / 600)
  const seconds = Math.floor((totalTenths % 600) / 10)
  const tenths = totalTenths % 10
  return `${minutes}:${String(seconds).padStart(2, '0')}.${tenths}`
}
