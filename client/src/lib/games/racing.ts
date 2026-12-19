/**
 * 暮光飞驰（racing）纯逻辑引擎 —— 不依赖 three.js / DOM / localStorage。
 *
 * 设计取向是「有手感的街机竞速」而不是拟真模拟：
 *   - 任意方向自由转向，镜头追尾，赛道两侧有碰撞护栏；
 *   - 按住漂移蓄力、松开换成分级小涡轮；氮气可积攒并主动释放；
 *   - 紧跟对手进入尾流会补氮气；领先时 AI 稍慢、落后时 AI 稍快（温和橡皮筋）；
 *   - 5 名 AI 沿预计算的过弯限速曲线行驶，会走内线、避让并偶尔失误；
 *   - 冲过终点立即结算名次、圈速、表现分与 LineWeb 战绩输入。
 *
 * 所有随机性来自 race.seed，因此同一 seed 的对局完全可复现。
 */

import {
  RACING_TRACKS,
  RACING_TRACK_IDS,
  formatRacingClock,
  formatRacingTime,
  getRacingTrackRuntime,
  getRacingTrackMap,
  mapRacingWorldToMap,
  projectToRacingTrack,
  racingTrackPosition,
  sampleRacingTrack,
  wrapRacingS,
  type RacingTrackId,
  type RacingTrackMap,
  type RacingTrackRuntime,
} from './racingTracks'

export {
  RACING_TRACK_IDS,
  RACING_TRACKS,
  formatRacingClock,
  formatRacingTime,
  getRacingTrackMap,
  getRacingTrackRuntime,
  mapRacingWorldToMap,
  sampleRacingTrack,
  type RacingTrackId,
  type RacingTrackMap,
  type RacingTrackRuntime,
}

// ============================================================
// 常量与数据表
// ============================================================

export const RACING_CAR_IDS = ['solar', 'zephyr', 'nocturne'] as const
export type RacingCarId = typeof RACING_CAR_IDS[number]

export const RACING_MODES = ['grandprix', 'timetrial', 'daily'] as const
export type RacingMode = typeof RACING_MODES[number]

export const RACING_DIFFICULTIES = ['rookie', 'pro', 'legend'] as const
export type RacingDifficulty = typeof RACING_DIFFICULTIES[number]

export interface RacingCarDef {
  id: RacingCarId
  name: string
  english: string
  role: string
  tagline: string
  primary: string
  secondary: string
  accent: string
  /** 极速（m/s） */
  topSpeed: number
  /** 直道加速度（m/s²） */
  accel: number
  /** 制动减速度（m/s²） */
  brake: number
  /** 转向角速度（rad/s，低速满舵时） */
  turnRate: number
  /** 正常状态侧向抓地系数（1/s） */
  grip: number
  /** 漂移蓄力倍率 */
  driftCharge: number
  /** 氮气/小涡轮倍率 */
  boost: number
}

export const RACING_CARS: Readonly<Record<RacingCarId, RacingCarDef>> = {
  solar: {
    id: 'solar',
    name: '落日号',
    english: 'Solaris',
    role: '均衡 · 首选',
    tagline: '不偏科的全能车：直线够快，弯里也听话。',
    primary: '#F25C3D',
    secondary: '#F7EBDD',
    accent: '#F5B955',
    topSpeed: 55,
    accel: 17.5,
    brake: 31,
    turnRate: 2.15,
    grip: 8,
    driftCharge: 1,
    boost: 1,
  },
  zephyr: {
    id: 'zephyr',
    name: '海风号',
    english: 'Zephyr',
    role: '灵巧 · 弯道',
    tagline: '转向最轻、漂移充能最快；在连续弯里像水一样切过去。',
    primary: '#2B8C83',
    secondary: '#F4EDDF',
    accent: '#F5C469',
    topSpeed: 52,
    accel: 19.5,
    brake: 32,
    turnRate: 2.5,
    grip: 9,
    driftCharge: 1.08,
    boost: 1.02,
  },
  nocturne: {
    id: 'nocturne',
    name: '夜行者',
    english: 'Nocturne',
    role: '极速 · 直线',
    tagline: '全场最高极速，进弯前要早半拍刹车；直道尽头是它的主场。',
    primary: '#24262B',
    secondary: '#F4EDDF',
    accent: '#F5B955',
    topSpeed: 59,
    accel: 15.4,
    brake: 28.5,
    turnRate: 1.92,
    grip: 7.6,
    driftCharge: 0.96,
    boost: 0.94,
  },
}

export interface RacingRivalColor {
  name: string
  primary: string
  secondary: string
  accent: string
}

/** AI 车手的车漆（与玩家使用的车漆区分开） */
export const RACING_RIVAL_COLORS: readonly RacingRivalColor[] = [
  { name: '沙金', primary: '#E0B04B', secondary: '#F6EEDD', accent: '#24262B' },
  { name: '海盐', primary: '#7FD6CA', secondary: '#F6EEDD', accent: '#154744' },
  { name: '暮紫', primary: '#8D7FB8', secondary: '#F4EDDF', accent: '#F5B955' },
  { name: '青柠', primary: '#9FCB6B', secondary: '#1E2A1B', accent: '#F7EEDC' },
  { name: '天蓝', primary: '#5BA4D8', secondary: '#F4EDDF', accent: '#F5B955' },
  { name: '砖红', primary: '#B84937', secondary: '#F0E6D2', accent: '#F5B955' },
]

export interface RacingDifficultyDef {
  id: RacingDifficulty
  label: string
  english: string
  blurb: string
  skillMin: number
  skillMax: number
  mistakeChance: number
  rubberBand: number
}

export const RACING_DIFFICULTY_DEFS: Readonly<Record<RacingDifficulty, RacingDifficultyDef>> = {
  rookie: {
    id: 'rookie',
    label: '新秀',
    english: 'ROOKIE',
    blurb: '对手保守，适合熟悉走线与漂移。',
    skillMin: 0.83,
    skillMax: 0.9,
    mistakeChance: 0.5,
    rubberBand: 0.035,
  },
  pro: {
    id: 'pro',
    label: '职业',
    english: 'PRO',
    blurb: '会咬住你的尾流，也会在弯前挡住内线。',
    skillMin: 0.925,
    skillMax: 0.975,
    mistakeChance: 0.3,
    rubberBand: 0.05,
  },
  legend: {
    id: 'legend',
    label: '传奇',
    english: 'LEGEND',
    blurb: '几乎不犯错。想上台，先把每一个漂移都用上。',
    skillMin: 1,
    skillMax: 1.045,
    mistakeChance: 0.18,
    rubberBand: 0.06,
  },
}

export interface RacingLapOption {
  laps: number
  label: string
  blurb: string
}

export const RACING_LAP_OPTIONS: readonly RacingLapOption[] = [
  { laps: 2, label: '2 圈', blurb: '快节奏，适合热身' },
  { laps: 3, label: '3 圈', blurb: '标准赛程' },
  { laps: 5, label: '5 圈', blurb: '长距离耐力赛' },
]

const RIVAL_NAME_POOL = ['海盐汽水', '弯道诗人', '老船长', '日落捕手', '晚风代驾', '雾港电台', '第七档', '信号灯']
const RIVALS_COUNT = 5
const RACING_SEED_FALLBACK = 0x51f15e

export const RACING_COUNTDOWN_MS = 3000
export const RACING_NITRO_MAX = 100
export const RACING_NITRO_COST = 25
export const RACING_NITRO_PERFECT_BONUS = 30
export const RACING_NITRO_BOOST_MS = 1700
export const RACING_NITRO_BOOST_POWER = 0.18
export const RACING_DRAFT_NITRO_PER_SEC = 10
export const RACING_OVERTAKE_NITRO = 6
export const RACING_DRIFT_LEVEL1 = 32
export const RACING_DRIFT_LEVEL2 = 80
export const RACING_DRIFT_CHARGE_PER_SEC = 31
export const RACING_DRIFT_BOOST1_MS = 900
export const RACING_DRIFT_BOOST2_MS = 1500
export const RACING_DRIFT_BOOST1_POWER = 0.09
export const RACING_DRIFT_BOOST2_POWER = 0.14
export const RACING_DRIFT_SCORE1 = 60
export const RACING_DRIFT_SCORE2 = 150
export const RACING_TRACK_LIMIT_MARGIN = 0.2
export const RACING_CAR_COLLISION_DISTANCE = 2.05
export const RACING_TIME_TRIAL_TARGET_SPEED = 40
export const RACING_DAILY_MULTIPLIER = 1.25
export const RACING_DEFAULT_LAPS = 3
export const RACING_DEFAULT_CAR: RacingCarId = 'solar'
export const RACING_DEFAULT_TRACK: RacingTrackId = 'harbor'
export const RACING_DEFAULT_DIFFICULTY: RacingDifficulty = 'pro'

const PLACEMENT_SCORES = [0, 520, 400, 320, 260, 210, 170]
const GRID_SLOTS: ReadonlyArray<{ offset: number; lateral: number }> = [
  { offset: 8, lateral: -2.7 },
  { offset: 8, lateral: 2.7 },
  { offset: 15, lateral: -2.7 },
  { offset: 15, lateral: 2.7 },
  { offset: 22, lateral: -2.7 },
  { offset: 22, lateral: 2.7 },
]
const PLAYER_GRID_INDEX = 5

// ============================================================
// 类型
// ============================================================

export type RacingPhase = 'countdown' | 'racing' | 'finished'
export type RacingOutcome = 'win' | 'draw' | 'loss'

export interface RacingInput {
  throttle?: number
  brake?: number
  steer?: number
  drift?: boolean
  nitro?: boolean
}

export type RacingEvent =
  | { type: 'countdown'; second: number }
  | { type: 'go'; perfect: boolean }
  | { type: 'perfect-start' }
  | { type: 'lap'; lapNumber: number; lapMs: number; best: boolean; final: boolean }
  | { type: 'final-lap' }
  | { type: 'finish' }
  | { type: 'wall'; strength: number }
  | { type: 'collision'; strength: number }
  | { type: 'overtake'; position: number }
  | { type: 'drift-start' }
  | { type: 'drift-boost'; level: 1 | 2; charge: number }
  | { type: 'drift-end'; charge: number }
  | { type: 'nitro' }
  | { type: 'draft-start' }
  | { type: 'reset' }

export interface RacingPlayerState {
  id: 'player'
  name: string
  carId: RacingCarId
  x: number
  z: number
  vx: number
  vz: number
  heading: number
  steer: number
  speed: number
  lastSampleIndex: number
  s: number
  lastProgressS: number
  dist: number
  startOffset: number
  lapsCompleted: number
  lapTimesMs: number[]
  lapStartClockMs: number
  lastLapMs: number | null
  bestLapMs: number | null
  finishTimeMs: number | null
  drifting: boolean
  driftDir: 1 | -1
  driftCharge: number
  driftScore: number
  driftBoosts: number
  boostMs: number
  boostPower: number
  nitro: number
  overtakes: number
  wallHits: number
  topSpeed: number
  position: number
  perfectStart: boolean
  perfectStartArmed: boolean
  resetCount: number
}

export interface RacingRivalState {
  id: string
  name: string
  colorIndex: number
  skill: number
  laneBias: number
  startOffset: number
  startS: number
  dist: number
  s: number
  x: number
  z: number
  heading: number
  speed: number
  lateral: number
  lapsCompleted: number
  lapTimesMs: number[]
  bestLapMs: number | null
  lapStartClockMs: number
  finished: boolean
  finishTimeMs: number | null
  nextMistakeAt: number
  mistakeUntil: number
  bumpMs: number
}

export interface RacingResultStanding {
  racerId: string
  name: string
  isPlayer: boolean
  colorIndex: number | null
  placement: number
  finished: boolean
  totalTimeMs: number | null
  gapMs: number | null
}

export interface RacingResult {
  mode: RacingMode
  trackId: RacingTrackId
  carId: RacingCarId
  difficulty: RacingDifficulty
  totalLaps: number
  placement: number
  totalTimeMs: number
  bestLapMs: number
  lapTimesMs: number[]
  topSpeedKmh: number
  driftScore: number
  driftBoosts: number
  overtakes: number
  wallHits: number
  perfectStart: boolean
  cleanRace: boolean
  score: number
  outcome: RacingOutcome
  dailyMultiplier: number
  targetTimeMs: number
  standings: RacingResultStanding[]
}

export interface RacingRaceState {
  seed: number
  trackId: RacingTrackId
  carId: RacingCarId
  mode: RacingMode
  difficulty: RacingDifficulty
  totalLaps: number
  phase: RacingPhase
  countdownMs: number
  raceTimeMs: number
  finishTimeMs: number | null
  lengthM: number
  targetTimeMs: number
  rngState: number
  player: RacingPlayerState
  rivals: RacingRivalState[]
  wallCooldownMs: number
  collisionCooldownMs: number
  drafting: boolean
  wasDrafting: boolean
  prevThrottleInput: boolean
  prevNitroInput: boolean
  events: RacingEvent[]
  result: RacingResult | null
}

export interface CreateRacingRaceOptions {
  seed: number
  trackId?: RacingTrackId
  carId?: RacingCarId
  mode?: RacingMode
  difficulty?: RacingDifficulty
  laps?: number
  /** 每日巡回用：上海时区日序号；不传则按当前时间计算 */
  dayIndex?: number
}

export interface RacingOrderEntry {
  racerId: string
  name: string
  isPlayer: boolean
  colorIndex: number | null
  position: number
  paceM: number
  lap: number
  finished: boolean
  finishTimeMs: number | null
  speed: number
  gapToLeaderM: number
}

export interface RacingDailyInfo {
  dayIndex: number
  dateKey: string
  trackId: RacingTrackId
  laps: number
  startOffset: number
  targetTimeMs: number
  multiplier: number
}

// ============================================================
// 基础工具
// ============================================================

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value))
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t
}

function approach(current: number, target: number, maxDelta: number): number {
  if (current < target) return Math.min(target, current + maxDelta)
  if (current > target) return Math.max(target, current - maxDelta)
  return target
}

function wrapDelta(delta: number, lengthM: number): number {
  const half = lengthM / 2
  let value = delta % lengthM
  if (value > half) value -= lengthM
  if (value < -half) value += lengthM
  return value
}

function normalizeLaps(laps: unknown): number {
  if (typeof laps !== 'number' || !Number.isFinite(laps)) return RACING_DEFAULT_LAPS
  return clamp(Math.round(laps), 1, 9)
}

function normalizeCar(value: unknown): RacingCarId {
  return (RACING_CAR_IDS as readonly string[]).includes(value as string)
    ? value as RacingCarId
    : RACING_DEFAULT_CAR
}

function normalizeTrack(value: unknown): RacingTrackId {
  return (RACING_TRACK_IDS as readonly string[]).includes(value as string)
    ? value as RacingTrackId
    : RACING_DEFAULT_TRACK
}

function normalizeDifficulty(value: unknown): RacingDifficulty {
  return (RACING_DIFFICULTIES as readonly string[]).includes(value as string)
    ? value as RacingDifficulty
    : RACING_DEFAULT_DIFFICULTY
}

function normalizeMode(value: unknown): RacingMode {
  return (RACING_MODES as readonly string[]).includes(value as string)
    ? value as RacingMode
    : 'grandprix'
}

function normalizeInput(raw: RacingInput): Required<RacingInput> {
  return {
    throttle: clamp(Number.isFinite(raw.throttle) ? raw.throttle! : 0, 0, 1),
    brake: clamp(Number.isFinite(raw.brake) ? raw.brake! : 0, 0, 1),
    steer: clamp(Number.isFinite(raw.steer) ? raw.steer! : 0, -1, 1),
    drift: Boolean(raw.drift),
    nitro: Boolean(raw.nitro),
  }
}

/** 32 位线性同余随机数：修改 state.rngState 并返回 [0,1) */
function nextRandom(state: { rngState: number }): number {
  let t = (state.rngState + 0x6d2b79f5) >>> 0
  state.rngState = t
  t = Math.imul(t ^ (t >>> 15), t | 1)
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296
}

/** 上海时区（UTC+8）自然日序号；用于每日巡回的确定性轮换 */
export function getShanghaiDayIndex(nowMs: number = Date.now()): number {
  return Math.floor((nowMs + 8 * 60 * 60 * 1000) / 86_400_000)
}

function shanghaiDateKey(nowMs: number): string {
  const shanghai = new Date(nowMs + 8 * 60 * 60 * 1000)
  const year = shanghai.getUTCFullYear()
  const month = String(shanghai.getUTCMonth() + 1).padStart(2, '0')
  const day = String(shanghai.getUTCDate()).padStart(2, '0')
  return `${year}-${month}-${day}`
}

/** 每日巡回：上海时区自然日决定赛道（2 圈 / 职业级 / 表现分 ×1.25） */
export function getRacingDailyInfo(nowMs: number = Date.now()): RacingDailyInfo {
  const dayIndex = getShanghaiDayIndex(nowMs)
  const rawIndex = ((dayIndex % RACING_TRACK_IDS.length) + RACING_TRACK_IDS.length) % RACING_TRACK_IDS.length
  const trackId = RACING_TRACK_IDS[rawIndex]
  const runtime = getRacingTrackRuntime(trackId)
  const startOffset = 10 + (rawIndex % 3) * 2
  return {
    dayIndex,
    dateKey: shanghaiDateKey(nowMs),
    trackId,
    laps: 2,
    startOffset,
    targetTimeMs: Math.round(((runtime.lengthM * 2 + startOffset) / RACING_TIME_TRIAL_TARGET_SPEED) * 1000),
    multiplier: RACING_DAILY_MULTIPLIER,
  }
}

function shuffle<T>(items: readonly T[], state: { rngState: number }): T[] {
  const copy = items.slice()
  for (let i = copy.length - 1; i > 0; i -= 1) {
    const j = Math.floor(nextRandom(state) * (i + 1))
    ;[copy[i], copy[j]] = [copy[j], copy[i]]
  }
  return copy
}

function lapForPace(paceM: number, lengthM: number, totalLaps: number, finished: boolean): number {
  if (finished) return totalLaps
  const completed = Math.floor(Math.max(0, paceM) / lengthM)
  return clamp(completed + 1, 1, totalLaps)
}

// ============================================================
// 初始状态
// ============================================================

function createPlayer(
  runtime: RacingTrackRuntime,
  carId: RacingCarId,
  startOffset: number,
  lateral: number,
): RacingPlayerState {
  const startS = wrapRacingS(runtime.lengthM - startOffset, runtime.lengthM)
  const point = sampleRacingTrack(runtime, startS)
  return {
    id: 'player',
    name: '你',
    carId,
    x: point.x + point.tz * lateral,
    z: point.z - point.tx * lateral,
    vx: 0,
    vz: 0,
    heading: Math.atan2(point.tx, point.tz),
    steer: 0,
    speed: 0,
    lastSampleIndex: point.index,
    s: startS,
    lastProgressS: startS,
    dist: 0,
    startOffset,
    lapsCompleted: 0,
    lapTimesMs: [],
    lapStartClockMs: 0,
    lastLapMs: null,
    bestLapMs: null,
    finishTimeMs: null,
    drifting: false,
    driftDir: 1,
    driftCharge: 0,
    driftScore: 0,
    driftBoosts: 0,
    boostMs: 0,
    boostPower: 0,
    nitro: 0,
    overtakes: 0,
    wallHits: 0,
    topSpeed: 0,
    position: RIVALS_COUNT + 1,
    perfectStart: false,
    perfectStartArmed: false,
    resetCount: 0,
  }
}

function createRival(
  runtime: RacingTrackRuntime,
  index: number,
  name: string,
  skill: number,
  laneBias: number,
  grid: { offset: number; lateral: number },
  state: { rngState: number },
): RacingRivalState {
  const startS = wrapRacingS(runtime.lengthM - grid.offset, runtime.lengthM)
  const point = sampleRacingTrack(runtime, startS)
  return {
    id: `rival-${index}`,
    name,
    colorIndex: index % RACING_RIVAL_COLORS.length,
    skill,
    laneBias,
    startOffset: grid.offset,
    startS,
    dist: 0,
    s: startS,
    x: point.x + point.tz * grid.lateral,
    z: point.z - point.tx * grid.lateral,
    heading: Math.atan2(point.tx, point.tz),
    speed: 0,
    lateral: grid.lateral,
    lapsCompleted: 0,
    lapTimesMs: [],
    bestLapMs: null,
    lapStartClockMs: 0,
    finished: false,
    finishTimeMs: null,
    nextMistakeAt: 6000 + nextRandom(state) * 9000,
    mistakeUntil: 0,
    bumpMs: 0,
  }
}

/**
 * 创建一场比赛。
 *
 * 计时赛无 AI；大奖赛 5 名 AI + 玩家从末位发车；每日巡回按上海自然日
 * 选择赛道（2 圈，职业级，胜利/表现分 ×1.25）。
 */
export function createRacingRace(options: CreateRacingRaceOptions): RacingRaceState {
  const seed = Number.isFinite(options.seed) ? ((options.seed >>> 0) || RACING_SEED_FALLBACK) : RACING_SEED_FALLBACK
  const mode = normalizeMode(options.mode)
  const difficulty = mode === 'timetrial' || mode === 'daily'
    ? 'pro'
    : normalizeDifficulty(options.difficulty)
  const daily = mode === 'daily' ? getRacingDailyInfoFromDayIndex(options.dayIndex ?? getShanghaiDayIndex()) : null
  const trackId = daily ? daily.trackId : normalizeTrack(options.trackId)
  const carId = normalizeCar(options.carId)
  const totalLaps = daily ? daily.laps : normalizeLaps(options.laps)
  const runtime = getRacingTrackRuntime(trackId)
  const rng = { rngState: seed }

  const playerGrid = mode === 'timetrial'
    ? { offset: 10, lateral: 0 }
    : daily
      ? { offset: daily.startOffset, lateral: 0 }
      : GRID_SLOTS[PLAYER_GRID_INDEX]
  const player = createPlayer(runtime, carId, playerGrid.offset, playerGrid.lateral)

  const rivals: RacingRivalState[] = []
  if (mode !== 'timetrial') {
    const names = shuffle(RIVAL_NAME_POOL, rng).slice(0, RIVALS_COUNT)
    const difficultyDef = RACING_DIFFICULTY_DEFS[difficulty]
    for (let i = 0; i < RIVALS_COUNT; i += 1) {
      const skill = lerp(difficultyDef.skillMin, difficultyDef.skillMax, nextRandom(rng))
      const laneBias = lerp(-1.7, 1.7, nextRandom(rng))
      rivals.push(createRival(runtime, i, names[i], skill, laneBias, GRID_SLOTS[i], rng))
    }
  }

  const targetTimeMs = Math.round(((runtime.lengthM * totalLaps + player.startOffset) / RACING_TIME_TRIAL_TARGET_SPEED) * 1000)
  const state: RacingRaceState = {
    seed,
    trackId,
    carId,
    mode,
    difficulty,
    totalLaps,
    phase: 'countdown',
    countdownMs: RACING_COUNTDOWN_MS,
    raceTimeMs: 0,
    finishTimeMs: null,
    lengthM: runtime.lengthM,
    targetTimeMs,
    rngState: rng.rngState,
    player,
    rivals,
    wallCooldownMs: 0,
    collisionCooldownMs: 0,
    drafting: false,
    wasDrafting: false,
    prevThrottleInput: false,
    prevNitroInput: false,
    events: [{ type: 'countdown', second: Math.ceil(RACING_COUNTDOWN_MS / 1000) }],
    result: null,
  }
  const order = sortRaceEntries(state)
  player.position = order.findIndex((entry) => entry.isPlayer) + 1
  return state
}

function getRacingDailyInfoFromDayIndex(dayIndex: number): RacingDailyInfo {
  // 与 getRacingDailyInfo 保持相同公式，但允许测试/回放传入 dayIndex
  const raw = Math.trunc(dayIndex)
  const index = ((raw % RACING_TRACK_IDS.length) + RACING_TRACK_IDS.length) % RACING_TRACK_IDS.length
  const trackId = RACING_TRACK_IDS[index]
  const runtime = getRacingTrackRuntime(trackId)
  const startOffset = 10 + (index % 3) * 2
  return {
    dayIndex: raw,
    dateKey: '',
    trackId,
    laps: 2,
    startOffset,
    targetTimeMs: Math.round(((runtime.lengthM * 2 + startOffset) / RACING_TIME_TRIAL_TARGET_SPEED) * 1000),
    multiplier: RACING_DAILY_MULTIPLIER,
  }
}

// ============================================================
// 排名 / 发车顺序
// ============================================================

interface RaceSortable {
  racerId: string
  name: string
  isPlayer: boolean
  colorIndex: number | null
  paceM: number
  finished: boolean
  finishTimeMs: number | null
  speed: number
  seedOrder: number
}

function sortRaceEntries(state: RacingRaceState): RaceSortable[] {
  const entries: RaceSortable[] = state.rivals.map((rival, index) => ({
    racerId: rival.id,
    name: rival.name,
    isPlayer: false,
    colorIndex: rival.colorIndex,
    paceM: rival.dist - rival.startOffset,
    finished: rival.finished,
    finishTimeMs: rival.finishTimeMs,
    speed: rival.speed,
    seedOrder: index,
  }))
  entries.push({
    racerId: 'player',
    name: state.player.name,
    isPlayer: true,
    colorIndex: null,
    paceM: state.player.dist - state.player.startOffset,
    finished: state.player.lapsCompleted >= state.totalLaps,
    finishTimeMs: state.player.finishTimeMs,
    speed: state.player.speed,
    seedOrder: RIVALS_COUNT,
  })
  entries.sort((a, b) => {
    if (a.finished !== b.finished) return a.finished ? -1 : 1
    if (a.finished && b.finished) {
      return (a.finishTimeMs ?? Number.POSITIVE_INFINITY) - (b.finishTimeMs ?? Number.POSITIVE_INFINITY)
    }
    if (b.paceM !== a.paceM) return b.paceM - a.paceM
    return a.seedOrder - b.seedOrder
  })
  return entries
}

/** 当前实时排名（HUD 排名条 / 小地图） */
export function getRacingOrder(state: RacingRaceState): RacingOrderEntry[] {
  const sorted = sortRaceEntries(state)
  const leaderPace = sorted.length > 0 ? sorted[0].paceM : 0
  return sorted.map((entry, index) => ({
    racerId: entry.racerId,
    name: entry.name,
    isPlayer: entry.isPlayer,
    colorIndex: entry.colorIndex,
    position: index + 1,
    paceM: entry.paceM,
    lap: lapForPace(entry.paceM, state.lengthM, state.totalLaps, entry.finished),
    finished: entry.finished,
    finishTimeMs: entry.finishTimeMs,
    speed: entry.speed,
    gapToLeaderM: Math.max(0, leaderPace - entry.paceM),
  }))
}

// ============================================================
// 漂移 / 氮气
// ============================================================

function cancelDrift(player: RacingPlayerState, state: RacingRaceState): void {
  if (!player.drifting) return
  const charge = Math.round(player.driftCharge)
  player.drifting = false
  player.driftCharge = 0
  state.events.push({ type: 'drift-end', charge })
}

function finishDrift(player: RacingPlayerState, state: RacingRaceState): void {
  if (!player.drifting) return
  const charge = Math.round(player.driftCharge)
  const car = RACING_CARS[player.carId]
  const level = charge >= RACING_DRIFT_LEVEL2 ? 2 : charge >= RACING_DRIFT_LEVEL1 ? 1 : 0
  player.drifting = false
  player.driftCharge = 0
  if (level === 2) {
    player.boostPower = Math.max(player.boostPower, RACING_DRIFT_BOOST2_POWER * car.boost)
    player.boostMs = Math.max(player.boostMs, RACING_DRIFT_BOOST2_MS)
    player.driftScore += RACING_DRIFT_SCORE2
    player.driftBoosts += 1
    state.events.push({ type: 'drift-boost', level: 2, charge })
  } else if (level === 1) {
    player.boostPower = Math.max(player.boostPower, RACING_DRIFT_BOOST1_POWER * car.boost)
    player.boostMs = Math.max(player.boostMs, RACING_DRIFT_BOOST1_MS)
    player.driftScore += RACING_DRIFT_SCORE1
    player.driftBoosts += 1
    state.events.push({ type: 'drift-boost', level: 1, charge })
  } else {
    state.events.push({ type: 'drift-end', charge })
  }
}

// ============================================================
// 单步推进
// ============================================================

function updateRivals(
  state: RacingRaceState,
  runtime: RacingTrackRuntime,
  dtMs: number,
  dt: number,
): void {
  const lengthM = runtime.lengthM
  const limitLat = runtime.track.width / 2 - RACING_TRACK_LIMIT_MARGIN
  const difficulty = RACING_DIFFICULTY_DEFS[state.difficulty]
  const playerPace = state.player.dist - state.player.startOffset
  const previousRacers: Array<{ x: number; z: number }> = [
    { x: state.player.x, z: state.player.z },
    ...state.rivals.map((rival) => ({ x: rival.x, z: rival.z })),
  ]

  for (let index = 0; index < state.rivals.length; index += 1) {
    const rival = state.rivals[index]
    if (rival.bumpMs > 0) rival.bumpMs = Math.max(0, rival.bumpMs - dtMs)

    // 偶发失误：给玩家制造超车窗口（难度越低越常见）
    if (!rival.finished && state.raceTimeMs >= rival.nextMistakeAt) {
      if (nextRandom(state) < difficulty.mistakeChance) {
        rival.mistakeUntil = state.raceTimeMs + 450 + nextRandom(state) * 850
      }
      rival.nextMistakeAt = state.raceTimeMs + 6500 + nextRandom(state) * 9000
    }
    const inMistake = state.raceTimeMs < rival.mistakeUntil

    const beforeS = wrapRacingS(rival.startS + rival.dist, lengthM)
    const currentPoint = sampleRacingTrack(runtime, beforeS)
    let targetSpeed = runtime.speedProfile[currentPoint.index] * rival.skill
    if (rival.finished) {
      targetSpeed = 24
    } else {
      const rivalPace = rival.dist - rival.startOffset
      // 温和橡皮筋：玩家领先时 AI 略快，玩家落后时 AI 略慢
      const diffM = clamp((playerPace - rivalPace) / 100, -1, 1.3)
      targetSpeed *= clamp(1 + diffM * difficulty.rubberBand, 0.94, 1.08)
      if (inMistake) targetSpeed *= 0.76
    }

    // 内线倾向 + 个体车道偏好
    let desiredLateral = clamp(currentPoint.curvature * 36 + rival.laneBias, -limitLat + 1.1, limitLat - 1.1)

    // 避让：前方 16 米内有车就向空的一侧挪，同时略微收油
    for (let otherIndex = 0; otherIndex < previousRacers.length; otherIndex += 1) {
      const other = previousRacers[otherIndex]
      if (otherIndex === index + 1) continue
      const dx = other.x - rival.x
      const dz = other.z - rival.z
      const distance = Math.hypot(dx, dz)
      if (distance < 0.01 || distance > 16) continue
      const sinH = Math.sin(rival.heading)
      const cosH = Math.cos(rival.heading)
      const ahead = dx * sinH + dz * cosH
      if (ahead <= 0.8 || ahead > 16) continue
      const side = dx * cosH - dz * sinH
      if (Math.abs(side) > 3.1) continue
      const room = 3.1 - Math.abs(side)
      desiredLateral += (side >= 0 ? -1 : 1) * room * 0.95
      if (ahead < 7.5 && Math.abs(side) < 2.2) targetSpeed = Math.min(targetSpeed, rival.speed * 0.94)
    }
    desiredLateral = clamp(desiredLateral, -limitLat + 1, limitLat - 1)
    rival.lateral = approach(rival.lateral, desiredLateral, 4.2 * dt)

    // 加减速
    if (rival.speed < targetSpeed) {
      rival.speed = Math.min(targetSpeed, rival.speed + (rival.finished ? 6 : 14.5) * dt)
    } else {
      rival.speed = Math.max(targetSpeed, rival.speed - 28 * dt)
    }
    rival.speed = Math.max(0, rival.speed)
    rival.dist += rival.speed * dt

    const s = wrapRacingS(rival.startS + rival.dist, lengthM)
    const point = sampleRacingTrack(runtime, s)
    rival.s = s
    rival.x = point.x + point.tz * rival.lateral
    rival.z = point.z - point.tx * rival.lateral
    rival.heading = Math.atan2(point.tx, point.tz)

    // 圈数（只在尚未完赛时推进）
    if (!rival.finished) {
      const paceM = rival.dist - rival.startOffset
      while (
        rival.lapsCompleted < state.totalLaps
        && paceM >= (rival.lapsCompleted + 1) * lengthM
      ) {
        const lapMs = Math.max(1, Math.round(state.raceTimeMs - rival.lapStartClockMs))
        rival.lapTimesMs.push(lapMs)
        rival.lapStartClockMs = state.raceTimeMs
        rival.bestLapMs = rival.bestLapMs == null ? lapMs : Math.min(rival.bestLapMs, lapMs)
        rival.lapsCompleted += 1
        if (rival.lapsCompleted >= state.totalLaps && !rival.finished) {
          rival.finished = true
          rival.finishTimeMs = state.raceTimeMs
          rival.speed = Math.min(rival.speed, 28)
          break
        }
      }
    }
  }
}

function finishRace(state: RacingRaceState): void {
  if (state.phase === 'finished') return
  state.phase = 'finished'
  const player = state.player
  const sorted = sortRaceEntries(state)
  const placement = sorted.findIndex((entry) => entry.isPlayer) + 1
  player.position = placement

  const totalTimeMs = Math.max(1, Math.round(state.finishTimeMs ?? state.raceTimeMs))
  const lapTimesMs = player.lapTimesMs.length > 0 ? player.lapTimesMs.slice() : [totalTimeMs]
  const bestLapMs = Math.min(...lapTimesMs)
  const mode = state.mode
  let base: number
  if (mode === 'timetrial') {
    const deltaSeconds = (state.targetTimeMs - totalTimeMs) / 1000
    base = 300 + clamp(Math.round(deltaSeconds) * 5, -150, 300)
  } else {
    base = PLACEMENT_SCORES[clamp(placement, 1, PLACEMENT_SCORES.length - 1)]
  }
  const cleanRace = player.wallHits === 0
  const rawScore = base
    + player.driftScore
    + player.overtakes * 15
    + (player.perfectStart ? 30 : 0)
    + (cleanRace ? 80 : 0)
  const dailyMultiplier = mode === 'daily' ? RACING_DAILY_MULTIPLIER : 1
  const score = Math.max(50, Math.round(rawScore * dailyMultiplier))
  const outcome: RacingOutcome = mode !== 'timetrial' && placement === 1 ? 'win' : 'draw'

  const standings: RacingResultStanding[] = sorted.map((entry, index) => {
    const total = entry.finished
      ? (entry.isPlayer ? totalTimeMs : (entry.finishTimeMs == null ? null : Math.round(entry.finishTimeMs)))
      : null
    return {
      racerId: entry.racerId,
      name: entry.name,
      isPlayer: entry.isPlayer,
      colorIndex: entry.colorIndex,
      placement: index + 1,
      finished: entry.finished,
      totalTimeMs: total,
      gapMs: total == null ? null : total - totalTimeMs,
    }
  })

  state.result = {
    mode,
    trackId: state.trackId,
    carId: state.carId,
    difficulty: state.difficulty,
    totalLaps: state.totalLaps,
    placement,
    totalTimeMs,
    bestLapMs,
    lapTimesMs,
    topSpeedKmh: Math.round(player.topSpeed * 3.6),
    driftScore: player.driftScore,
    driftBoosts: player.driftBoosts,
    overtakes: player.overtakes,
    wallHits: player.wallHits,
    perfectStart: player.perfectStart,
    cleanRace,
    score,
    outcome,
    dailyMultiplier,
    targetTimeMs: state.targetTimeMs,
    standings,
  }
  state.events.push({ type: 'finish' })
}

/**
 * 推进一帧。dtMs 会被夹在 0–100ms；调用方以固定 60Hz 子步推进更稳妥。
 * 每次调用都会清空上一帧的 state.events，调用方需在单步后立即读取。
 */
export function stepRacingRace(state: RacingRaceState, dtMs: number, rawInput: RacingInput): void {
  state.events.length = 0
  if (!Number.isFinite(dtMs) || dtMs <= 0) return
  const stepMs = Math.min(100, dtMs)
  const dt = stepMs / 1000
  if (state.phase === 'finished') return

  const runtime = getRacingTrackRuntime(state.trackId)
  const lengthM = runtime.lengthM
  const car = RACING_CARS[state.carId]
  const input = normalizeInput(rawInput)
  const player = state.player

  if (state.phase === 'countdown') {
    const beforeSecond = Math.ceil(state.countdownMs / 1000)
    if (
      input.throttle > 0.5
      && !state.prevThrottleInput
      && state.countdownMs <= 450
      && state.countdownMs > 0
    ) {
      player.perfectStartArmed = true
    }
    state.prevThrottleInput = input.throttle > 0.5
    state.countdownMs = Math.max(0, state.countdownMs - stepMs)
    const afterSecond = Math.ceil(state.countdownMs / 1000)
    if (afterSecond >= 1 && afterSecond < beforeSecond) {
      state.events.push({ type: 'countdown', second: afterSecond })
    }
    if (state.countdownMs > 0) return

    state.phase = 'racing'
    state.raceTimeMs = 0
    const perfect = player.perfectStartArmed && input.throttle > 0.5
    player.perfectStart = perfect
    if (perfect) {
      player.nitro = Math.min(RACING_NITRO_MAX, player.nitro + RACING_NITRO_PERFECT_BONUS)
      state.events.push({ type: 'perfect-start' })
    }
    state.events.push({ type: 'go', perfect })
    return
  }

  state.raceTimeMs += stepMs
  const raceTimeMs = state.raceTimeMs
  const events = state.events
  const previousPosition = player.position
  state.wallCooldownMs = Math.max(0, state.wallCooldownMs - stepMs)
  state.collisionCooldownMs = Math.max(0, state.collisionCooldownMs - stepMs)

  // ---- 氮气：按下沿触发，消耗 25 点，刷新 1.7 秒强力加速 ----
  if (input.nitro && !state.prevNitroInput && player.nitro >= RACING_NITRO_COST) {
    player.nitro -= RACING_NITRO_COST
    player.boostPower = Math.max(player.boostPower, RACING_NITRO_BOOST_POWER * car.boost)
    player.boostMs = Math.max(player.boostMs, RACING_NITRO_BOOST_MS)
    events.push({ type: 'nitro' })
  }
  state.prevNitroInput = input.nitro

  // ---- 玩家：转向 / 漂移 ----
  let speed = Math.hypot(player.vx, player.vz)
  player.steer = approach(player.steer, input.steer, 7.5 * dt)

  if (!player.drifting) {
    if (input.drift && speed > 16 && Math.abs(player.steer) > 0.35) {
      player.drifting = true
      player.driftDir = player.steer >= 0 ? 1 : -1
      player.driftCharge = 0
      events.push({ type: 'drift-start' })
    }
  } else {
    const stillHolding = input.drift && speed > 11.5 && player.steer * player.driftDir > 0.05
    if (!stillHolding) finishDrift(player, state)
  }
  const drifting = player.drifting
  if (drifting) {
    player.driftCharge = Math.min(100, player.driftCharge + RACING_DRIFT_CHARGE_PER_SEC * car.driftCharge * dt)
  }

  const speedRatio = clamp(speed / car.topSpeed, 0, 1.2)
  const yawRate = player.steer
    * car.turnRate
    * (1 - 0.2 * Math.min(1, speedRatio))
    * (drifting ? 1.36 : 1)
    * clamp(speed / 6, 0, 1)
  player.heading += yawRate * dt

  const fwdX = Math.sin(player.heading)
  const fwdZ = Math.cos(player.heading)
  const rightX = fwdZ
  const rightZ = -fwdX
  let fwd = player.vx * fwdX + player.vz * fwdZ
  let lat = player.vx * rightX + player.vz * rightZ

  const boosting = player.boostMs > 0
  const dailyTopSpeed = state.mode === 'daily' ? 1.03 : 1
  const topSpeed = (car.topSpeed * (1 + player.boostPower) + (state.drafting ? 1.2 : 0)) * dailyTopSpeed

  // ---- 纵向动力 ----
  if (input.throttle > 0) {
    const ratio = clamp(fwd / Math.max(topSpeed, 1), 0, 1)
    let engineAccel = car.accel * Math.max(0.06, 1 - Math.pow(ratio, 1.8))
    if (boosting) engineAccel *= 1.42
    if (drifting) engineAccel *= 0.86
    fwd += engineAccel * input.throttle * dt
  }
  if (input.brake > 0) fwd = Math.max(0, fwd - car.brake * input.brake * dt)
  if (input.throttle <= 0.01 && input.brake <= 0.01) fwd -= fwd * 0.55 * dt
  fwd -= fwd * 0.06 * dt
  if (drifting) fwd -= fwd * 0.12 * dt
  if (fwd > topSpeed) fwd = Math.max(topSpeed, fwd - 24 * dt)
  if (fwd < 0) fwd = 0

  // ---- 侧向抓地：漂移时大幅降低，让车尾滑出去 ----
  const grip = car.grip * (drifting ? 0.24 : 1)
  lat *= Math.exp(-grip * dt)
  lat = clamp(lat, -24, 24)

  player.vx = fwdX * fwd + rightX * lat
  player.vz = fwdZ * fwd + rightZ * lat
  player.x += player.vx * dt
  player.z += player.vz * dt

  // ---- 赛道投影与护栏碰撞 ----
  let projection = projectToRacingTrack(runtime, player.x, player.z, player.lastSampleIndex)
  const latLimit = Math.max(1, runtime.track.width / 2 - RACING_TRACK_LIMIT_MARGIN)
  if (Math.abs(projection.lateral) > latLimit) {
    const side = projection.lateral > 0 ? 1 : -1
    const nx = projection.tz * side
    const nz = -projection.tx * side
    const overshoot = Math.abs(projection.lateral) - latLimit
    player.x -= nx * overshoot
    player.z -= nz * overshoot

    const outwardSpeed = player.vx * nx + player.vz * nz
    if (outwardSpeed > 0) {
      player.vx -= nx * outwardSpeed * 1.15
      player.vz -= nz * outwardSpeed * 1.15
      if (outwardSpeed > 2.5 && state.wallCooldownMs <= 0) {
        const factor = 1 - clamp(outwardSpeed * 0.018, 0.06, 0.25)
        player.vx *= factor
        player.vz *= factor
        player.wallHits += 1
        state.wallCooldownMs = 380
        if (player.drifting) cancelDrift(player, state)
        events.push({ type: 'wall', strength: clamp(outwardSpeed / 22, 0.15, 1) })
      } else {
        const scrape = Math.exp(-0.6 * dt)
        player.vx *= scrape
        player.vz *= scrape
      }
    }
    projection = projectToRacingTrack(runtime, player.x, player.z, projection.index)
  }

  player.lastSampleIndex = projection.index
  player.s = projection.s
  const deltaS = wrapDelta(projection.s - player.lastProgressS, lengthM)
  player.dist += deltaS
  player.lastProgressS = projection.s
  player.speed = Math.hypot(player.vx, player.vz)
  player.topSpeed = Math.max(player.topSpeed, player.speed)

  // ---- 圈数与冲线 ----
  let playerJustFinished = false
  while (player.lapsCompleted < state.totalLaps) {
    const thresholdDist = player.startOffset + (player.lapsCompleted + 1) * lengthM
    if (player.dist < thresholdDist) break
    const overshoot = player.dist - thresholdDist
    const crossingMs = Math.max(
      player.lapStartClockMs + 1,
      raceTimeMs - (player.speed > 1 ? (overshoot / player.speed) * 1000 : 0),
    )
    const lapMs = Math.max(1, Math.round(crossingMs - player.lapStartClockMs))
    const isBest = player.bestLapMs == null || lapMs < player.bestLapMs
    player.lapTimesMs.push(lapMs)
    player.lastLapMs = lapMs
    if (isBest) player.bestLapMs = lapMs
    player.lapStartClockMs = crossingMs
    player.lapsCompleted += 1
    const lapNumber = player.lapsCompleted
    const final = lapNumber >= state.totalLaps
    events.push({ type: 'lap', lapNumber, lapMs, best: isBest, final })
    if (final) {
      player.finishTimeMs = crossingMs
      state.finishTimeMs = crossingMs
      playerJustFinished = true
    } else if (lapNumber === state.totalLaps - 1) {
      events.push({ type: 'final-lap' })
    } else {
      // 进入新的一圈；这里不需要额外状态
    }
  }

  // ---- AI 更新 ----
  updateRivals(state, runtime, stepMs, dt)

  // ---- 玩家与 AI 的碰撞（圆形近似，推开并稍微减速） ----
  for (const rival of state.rivals) {
    let dx = rival.x - player.x
    let dz = rival.z - player.z
    let distance = Math.hypot(dx, dz)
    if (distance >= RACING_CAR_COLLISION_DISTANCE) continue
    if (distance < 1e-4) {
      dx = rightX
      dz = rightZ
      distance = 1
    }
    const nx = dx / distance
    const nz = dz / distance
    const overlap = RACING_CAR_COLLISION_DISTANCE - distance
    player.x -= nx * overlap * 0.62
    player.z -= nz * overlap * 0.62

    const rivalRightX = Math.cos(rival.heading)
    const rivalRightZ = -Math.sin(rival.heading)
    const lateralPush = nx * rivalRightX + nz * rivalRightZ
    rival.lateral = clamp(
      rival.lateral - lateralPush * overlap * 0.7,
      -latLimit + 1,
      latLimit - 1,
    )
    const rivalVx = Math.sin(rival.heading) * rival.speed
    const rivalVz = Math.cos(rival.heading) * rival.speed
    const relativeVx = player.vx - rivalVx
    const relativeVz = player.vz - rivalVz
    const closing = relativeVx * nx + relativeVz * nz
    if (closing < 0) {
      player.vx -= nx * closing * 1.12
      player.vz -= nz * closing * 1.12
    }
    if (state.collisionCooldownMs <= 0) {
      state.collisionCooldownMs = 460
      const strength = clamp(-closing / 16, 0.15, 1)
      player.vx *= 0.94
      player.vz *= 0.94
      rival.speed *= 0.94
      rival.bumpMs = 420
      if (player.drifting) cancelDrift(player, state)
      events.push({ type: 'collision', strength: Number.isFinite(strength) ? strength : 0.2 })
    }
  }
  // 碰撞推开后重新对齐赛道，确保不会被挤出护栏
  {
    const post = projectToRacingTrack(runtime, player.x, player.z, player.lastSampleIndex)
    player.lastSampleIndex = post.index
    player.s = post.s
    player.speed = Math.hypot(player.vx, player.vz)
    player.topSpeed = Math.max(player.topSpeed, player.speed)
  }

  // ---- 尾流：紧跟前方 15 米内的车会补氮气 ----
  let drafting = false
  for (const rival of state.rivals) {
    const dx = rival.x - player.x
    const dz = rival.z - player.z
    const ahead = dx * fwdX + dz * fwdZ
    const side = dx * rightX + dz * rightZ
    if (ahead > 2.8 && ahead < 15 && Math.abs(side) < 2.2 && player.speed > 22) {
      drafting = true
      break
    }
  }
  state.drafting = drafting
  if (drafting) {
    player.nitro = Math.min(RACING_NITRO_MAX, player.nitro + RACING_DRAFT_NITRO_PER_SEC * dt)
    if (!state.wasDrafting) events.push({ type: 'draft-start' })
  }
  state.wasDrafting = drafting

  // ---- 实时排名与超车奖励 ----
  const order = getRacingOrder(state)
  const currentPosition = order.findIndex((entry) => entry.isPlayer) + 1
  player.position = currentPosition
  if (currentPosition < previousPosition) {
    player.overtakes += 1
    player.nitro = Math.min(RACING_NITRO_MAX, player.nitro + RACING_OVERTAKE_NITRO)
    events.push({ type: 'overtake', position: currentPosition })
  }

  // ---- 计时器衰减 ----
  if (player.boostMs > 0) {
    player.boostMs = Math.max(0, player.boostMs - stepMs)
    if (player.boostMs === 0) player.boostPower = 0
  }

  if (playerJustFinished) finishRace(state)
}

// ============================================================
// 重置 / 结算辅助
// ============================================================

/**
 * 把玩家放回当前赛道中心线并停稳（R 键脱困）。
 * 不重置圈数、不额外计时；对已经完成的比赛无效。
 */
export function resetRacingPlayer(state: RacingRaceState): boolean {
  if (state.phase !== 'racing') return false
  const runtime = getRacingTrackRuntime(state.trackId)
  const player = state.player
  const projection = projectToRacingTrack(runtime, player.x, player.z, player.lastSampleIndex)
  const center = racingTrackPosition(runtime, projection.s, 0)
  player.x = center.x
  player.z = center.z
  player.vx = 0
  player.vz = 0
  player.speed = 0
  player.steer = 0
  player.heading = center.heading
  player.s = center.s
  player.lastProgressS = center.s
  player.lastSampleIndex = projection.index
  player.drifting = false
  player.driftCharge = 0
  player.boostMs = 0
  player.boostPower = 0
  player.resetCount += 1
  state.wallCooldownMs = 350
  state.events.push({ type: 'reset' })
  return true
}

/** 把结算结果转换成 GameStatsContext.recordResult 接受的输入 */
export function racingRecordInput(result: RacingResult): {
  game: 'racing'
  variant: RacingTrackId
  outcome: RacingOutcome
  score: number
  timeMs: number
} {
  return {
    game: 'racing',
    variant: result.trackId,
    outcome: result.outcome,
    score: result.score,
    timeMs: result.totalTimeMs,
  }
}
