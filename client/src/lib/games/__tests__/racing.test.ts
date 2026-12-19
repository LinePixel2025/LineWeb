import { describe, expect, it } from 'vitest'
import {
  RACING_CAR_IDS,
  RACING_COUNTDOWN_MS,
  RACING_DRIFT_LEVEL1,
  RACING_NITRO_COST,
  RACING_TRACK_IDS,
  createRacingRace,
  getRacingDailyInfo,
  getRacingOrder,
  getRacingTrackMap,
  getRacingTrackRuntime,
  mapRacingWorldToMap,
  racingRecordInput,
  resetRacingPlayer,
  sampleRacingTrack,
  stepRacingRace,
  type RacingEvent,
  type RacingInput,
  type RacingRaceState,
} from '../racing'
import { racingTrackPosition } from '../racingTracks'
import {
  GAME_RACING_ROUTE,
  getGameCatalogEntry,
  isGamePlayable,
} from '../catalog'

const STEP = 1000 / 60

function wrapAngle(value: number): number {
  let angle = value
  while (angle > Math.PI) angle -= Math.PI * 2
  while (angle < -Math.PI) angle += Math.PI * 2
  return angle
}

function runCountdown(state: RacingRaceState, holdThrottle = false): RacingEvent[] {
  const events: RacingEvent[] = []
  let guard = 0
  while (state.phase === 'countdown' && guard < 500) {
    stepRacingRace(state, STEP, { throttle: holdThrottle ? 1 : 0 })
    events.push(...state.events)
    guard += 1
  }
  return events
}

function placePlayerAt(state: RacingRaceState, s: number, speed: number, lateral = 0): void {
  const runtime = getRacingTrackRuntime(state.trackId)
  const point = racingTrackPosition(runtime, s, lateral)
  const p = state.player
  p.x = point.x
  p.z = point.z
  p.heading = point.heading
  p.vx = Math.sin(point.heading) * speed
  p.vz = Math.cos(point.heading) * speed
  p.speed = speed
  p.s = point.s
  p.lastProgressS = point.s
  p.lastSampleIndex = sampleRacingTrack(runtime, point.s).index
  p.steer = 0
}

/** 测试用自动驾驶：沿中心线瞄准前方点，按 AI 限速曲线收油/刹车 */
function autopilot(state: RacingRaceState): RacingInput {
  const runtime = getRacingTrackRuntime(state.trackId)
  const p = state.player
  if (state.phase === 'countdown') return { throttle: 1 }
  const target = racingTrackPosition(runtime, p.s + 12 + p.speed * 0.5, 0)
  const angle = Math.atan2(target.x - p.x, target.z - p.z)
  const steer = Math.max(-1, Math.min(1, wrapAngle(angle - p.heading) / 0.5))
  const idx = Math.floor(((p.s + 10) % runtime.lengthM + runtime.lengthM) % runtime.lengthM / runtime.lengthM * runtime.samples.length) % runtime.samples.length
  const targetSpeed = runtime.speedProfile[idx] * 0.84
  return {
    throttle: p.speed < targetSpeed ? 1 : 0.25,
    brake: p.speed > targetSpeed + 4 ? 1 : 0,
    steer,
    drift: false,
    nitro: p.nitro >= 25 && Math.abs(steer) < 0.25,
  }
}

function finishWithAutopilot(state: RacingRaceState, maxFrames = 60 * 240): RacingEvent[] {
  const events: RacingEvent[] = []
  let frames = 0
  while (state.phase !== 'finished' && frames < maxFrames) {
    stepRacingRace(state, STEP, autopilot(state))
    events.push(...state.events)
    frames += 1
  }
  return events
}

describe('racing tracks', () => {
  it('builds three finite closed circuits with usable curvature profiles', () => {
    expect(RACING_TRACK_IDS).toEqual(['harbor', 'ridge', 'metro'])
    for (const trackId of RACING_TRACK_IDS) {
      const runtime = getRacingTrackRuntime(trackId)
      expect(runtime.lengthM).toBeGreaterThan(700)
      expect(runtime.lengthM).toBeLessThan(1100)
      expect(runtime.samples.length).toBeGreaterThan(500)
      expect(runtime.minRadiusM).toBeGreaterThan(12)
      expect(Math.max(...runtime.speedProfile)).toBeLessThanOrEqual(56)
      expect(Math.min(...runtime.speedProfile)).toBeGreaterThan(15)
      for (const sample of runtime.samples) {
        expect(Number.isFinite(sample.x)).toBe(true)
        expect(Number.isFinite(sample.z)).toBe(true)
        expect(Math.hypot(sample.tx, sample.tz)).toBeCloseTo(1, 5)
      }
      const first = runtime.samples[0]
      expect(runtime.samples[runtime.samples.length - 1].s).toBeLessThan(runtime.lengthM)
      expect(first.s).toBe(0)
    }
  })

  it('produces a closed SVG path and a world→map projection matching start line', () => {
    for (const trackId of RACING_TRACK_IDS) {
      const map = getRacingTrackMap(trackId)
      expect(map.path.startsWith('M')).toBe(true)
      expect(map.path.endsWith(' Z')).toBe(true)
      expect(map.points.length).toBeGreaterThan(80)
      const start = getRacingTrackRuntime(trackId).samples[0]
      const mapped = mapRacingWorldToMap(map, start.x, start.z)
      expect(mapped.x).toBeGreaterThanOrEqual(0)
      expect(mapped.x).toBeLessThanOrEqual(map.width)
      expect(mapped.y).toBeGreaterThanOrEqual(0)
      expect(mapped.y).toBeLessThanOrEqual(map.height)
    }
  })

  it('is registered in the game catalog', () => {
    const entry = getGameCatalogEntry('racing')
    expect(entry?.name).toBe('暮光飞驰')
    expect(entry?.modes).toEqual(['single'])
    expect(entry?.route).toBe(GAME_RACING_ROUTE)
    expect(entry?.onlineRoute).toBeNull()
    expect(isGamePlayable('racing')).toBe(true)
  })
})

describe('racing start & controls', () => {
  it('creates a grand prix with five rivals and starts in last place', () => {
    const state = createRacingRace({ seed: 42, trackId: 'harbor', carId: 'solar', difficulty: 'pro', laps: 3 })
    expect(state.phase).toBe('countdown')
    expect(state.rivals).toHaveLength(5)
    expect(state.totalLaps).toBe(3)
    expect(state.player.position).toBe(6)
    expect(state.lengthM).toBeCloseTo(getRacingTrackRuntime('harbor').lengthM, 6)
    expect(getRacingOrder(state)[0].isPlayer).toBe(false)
    expect(new Set(state.rivals.map((rival) => rival.name)).size).toBe(5)
  })

  it('runs 3-2-1 countdown and fires GO', () => {
    const state = createRacingRace({ seed: 1, trackId: 'harbor' })
    const events: RacingEvent[] = []
    let guard = 0
    while (state.phase === 'countdown' && guard < 400) {
      stepRacingRace(state, STEP, {})
      events.push(...state.events)
      guard += 1
    }
    expect(state.phase).toBe('racing')
    expect(state.raceTimeMs).toBe(0)
    expect(events.filter((event) => event.type === 'countdown').map((event) => (event as { second: number }).second)).toEqual([2, 1])
    expect(events.some((event) => event.type === 'go')).toBe(true)
  })

  it('arms a perfect start only on a fresh throttle press inside the last 0.45s', () => {
    const state = createRacingRace({ seed: 2, trackId: 'harbor' })
    // 过早踩住油门不算：应该错过窗口
    runCountdown(state, true)
    expect(state.player.perfectStart).toBe(false)
    expect(state.player.nitro).toBe(0)

    const late = createRacingRace({ seed: 3, trackId: 'harbor' })
    let guard = 0
    while (late.phase === 'countdown' && guard < 500) {
      // countdownMs 在 2960 左右先松油门，进入 450ms 窗口后再从 0 变为 1（上升沿）
      const nearWindow = late.countdownMs <= 430
      stepRacingRace(late, STEP, { throttle: nearWindow ? 1 : 0 })
      guard += 1
    }
    expect(late.player.perfectStart).toBe(true)
    expect(late.player.nitro).toBe(30)
  })

  it('accelerates, brakes, and steers', () => {
    const state = createRacingRace({ seed: 4, trackId: 'harbor', mode: 'timetrial' })
    runCountdown(state)
    const startHeading = state.player.heading
    for (let i = 0; i < 120; i += 1) stepRacingRace(state, STEP, autopilot(state))
    expect(state.player.speed).toBeGreaterThan(15)
    expect(state.player.dist).toBeGreaterThan(15)

    for (let i = 0; i < 120; i += 1) stepRacingRace(state, STEP, autopilot(state))
    expect(state.player.speed).toBeGreaterThan(25)

    placePlayerAt(state, 10, 20)
    for (let i = 0; i < 15; i += 1) stepRacingRace(state, STEP, { steer: 1, throttle: 0.5 })
    expect(state.player.heading).not.toBeCloseTo(startHeading, 3)

    const beforeBrake = state.player.speed
    for (let i = 0; i < 60; i += 1) {
      const steer = autopilot(state).steer
      stepRacingRace(state, STEP, { brake: 1, steer })
    }
    expect(state.player.speed).toBeLessThan(beforeBrake * 0.25)
  })

  it('activates drift, charges it, and releases a mini-turbo with score', () => {
    const state = createRacingRace({ seed: 5, trackId: 'harbor', mode: 'timetrial' })
    runCountdown(state)
    placePlayerAt(state, 5, 30)
    state.player.steer = 1
    stepRacingRace(state, STEP, { drift: true, steer: 1, throttle: 1 })
    expect(state.player.drifting).toBe(true)

    state.player.driftCharge = RACING_DRIFT_LEVEL1 + 5
    stepRacingRace(state, STEP, { throttle: 1, steer: 0, drift: false })
    expect(state.player.drifting).toBe(false)
    expect(state.player.driftBoosts).toBe(1)
    expect(state.player.boostMs).toBeGreaterThan(0)
    expect(state.player.driftScore).toBeGreaterThan(0)
  })

  it('spends nitro on a fresh press, boosts, and cannot fire below 25', () => {
    const state = createRacingRace({ seed: 6, trackId: 'harbor', mode: 'timetrial' })
    runCountdown(state)
    placePlayerAt(state, 5, 20)
    state.player.nitro = 20
    stepRacingRace(state, STEP, { throttle: 1, nitro: true })
    expect(state.player.boostMs).toBe(0)
    expect(state.player.nitro).toBe(20)

    state.player.nitro = 100
    stepRacingRace(state, STEP, { throttle: 1, nitro: false })
    stepRacingRace(state, STEP, { throttle: 1, nitro: true })
    expect(state.player.nitro).toBe(100 - RACING_NITRO_COST)
    expect(state.player.boostMs).toBeGreaterThan(0)
    expect(state.events.some((event) => event.type === 'nitro')).toBe(true)
  })

  it('clamps the car at the barrier, records a wall hit, and reset returns it to the racing line', () => {
    const state = createRacingRace({ seed: 7, trackId: 'harbor', mode: 'timetrial' })
    runCountdown(state)
    const runtime = getRacingTrackRuntime('harbor')
    const point = sampleRacingTrack(runtime, 0)
    const off = runtime.track.width / 2 + 3
    const p = state.player
    p.x = point.x + point.tz * off
    p.z = point.z - point.tx * off
    p.vx = point.tz * 25
    p.vz = -point.tx * 25
    p.heading = Math.atan2(point.tx, point.tz)
    p.lastSampleIndex = point.index
    p.s = point.s
    p.lastProgressS = point.s
    stepRacingRace(state, STEP, {})
    expect(state.player.wallHits).toBe(1)
    expect(state.events.some((event) => event.type === 'wall')).toBe(true)

    expect(resetRacingPlayer(state)).toBe(true)
    const runtimeAfter = getRacingTrackRuntime('harbor')
    const center = sampleRacingTrack(runtimeAfter, state.player.s)
    expect(state.player.speed).toBe(0)
    expect(state.player.steer).toBe(0)
    expect(state.player.x).toBeCloseTo(center.x, 3)
    expect(state.player.z).toBeCloseTo(center.z, 3)
    expect(state.events.some((event) => event.type === 'reset')).toBe(true)
  })
})

describe('racing race flow & results', () => {
  it('keeps the same seed deterministic', () => {
    const a = createRacingRace({ seed: 12345, trackId: 'ridge', carId: 'zephyr', difficulty: 'pro', laps: 2 })
    const b = createRacingRace({ seed: 12345, trackId: 'ridge', carId: 'zephyr', difficulty: 'pro', laps: 2 })
    runCountdown(a)
    runCountdown(b)
    for (let i = 0; i < 600; i += 1) {
      stepRacingRace(a, STEP, autopilot(a))
      stepRacingRace(b, STEP, autopilot(b))
    }
    expect(a.player.x).toBeCloseTo(b.player.x, 8)
    expect(a.rivals.map((rival) => rival.dist)).toEqual(b.rivals.map((rival) => rival.dist))
    expect(getRacingOrder(a).map((entry) => entry.racerId)).toEqual(getRacingOrder(b).map((entry) => entry.racerId))
  })

  it('completes a two-lap grand prix and produces a valid result', () => {
    const state = createRacingRace({ seed: 20261217, trackId: 'harbor', carId: 'solar', difficulty: 'rookie', laps: 2 })
    finishWithAutopilot(state)
    expect(state.phase).toBe('finished')
    const result = state.result
    expect(result).not.toBeNull()
    if (!result) return
    expect(result.totalLaps).toBe(2)
    expect(result.lapTimesMs).toHaveLength(2)
    expect(result.totalTimeMs).toBeGreaterThan(result.bestLapMs)
    expect(result.bestLapMs).toBe(Math.min(...result.lapTimesMs))
    expect(result.placement).toBeGreaterThanOrEqual(1)
    expect(result.placement).toBeLessThanOrEqual(6)
    expect(result.standings).toHaveLength(6)
    expect(result.standings[0].placement).toBe(1)
    expect(result.standings.some((entry) => entry.isPlayer)).toBe(true)
    expect(result.score).toBeGreaterThan(0)
    expect(['win', 'draw']).toContain(result.outcome)
    expect(result.outcome).toBe(result.placement === 1 ? 'win' : 'draw')
    expect(result.totalTimeMs).toBe(Math.round(state.finishTimeMs ?? 0))

    const input = racingRecordInput(result)
    expect(input.game).toBe('racing')
    expect(input.variant).toBe(result.trackId)
    expect(input.timeMs).toBe(result.totalTimeMs)
    expect(state.events.some((event) => event.type === 'finish')).toBe(true)

    // finished 后继续 step 不应改变结果
    const frozen = JSON.stringify(result)
    stepRacingRace(state, STEP, { throttle: 1 })
    expect(JSON.stringify(state.result)).toBe(frozen)
  })

  it('runs a rival-free time trial and scores it as a draw', () => {
    const state = createRacingRace({ seed: 9, trackId: 'harbor', mode: 'timetrial', carId: 'zephyr', laps: 2 })
    expect(state.rivals).toHaveLength(0)
    expect(state.player.position).toBe(1)
    finishWithAutopilot(state)
    expect(state.phase).toBe('finished')
    expect(state.result?.placement).toBe(1)
    expect(state.result?.outcome).toBe('draw')
    expect(state.result?.standings).toHaveLength(1)
    expect(state.result?.standings[0].isPlayer).toBe(true)
  })

  it('rotates the daily circuit by Shanghai day and applies the daily rules', () => {
    const info = getRacingDailyInfo(Date.UTC(2026, 11, 17, 12))
    expect(info.laps).toBe(2)
    expect(info.multiplier).toBe(1.25)
    expect(RACING_TRACK_IDS).toContain(info.trackId)
    const next = getRacingDailyInfo(Date.UTC(2026, 11, 18, 12))
    expect(next.trackId).not.toBe(info.trackId)
    expect(next.dateKey).not.toBe(info.dateKey)

    const state = createRacingRace({ seed: 10, mode: 'daily', dayIndex: info.dayIndex, carId: 'solar' })
    expect(state.trackId).toBe(info.trackId)
    expect(state.totalLaps).toBe(2)
    expect(state.difficulty).toBe('pro')
    expect(state.rivals).toHaveLength(5)
    expect(state.player.startOffset).toBe(info.startOffset)
    expect(state.targetTimeMs).toBe(info.targetTimeMs)
  })

  it('validates all three cars and clamps lap counts', () => {
    for (const carId of RACING_CAR_IDS) {
      const state = createRacingRace({ seed: 1, trackId: 'metro', carId, laps: 99 })
      expect(state.carId).toBe(carId)
      expect(state.totalLaps).toBe(9)
      expect(state.player.carId).toBe(carId)
    }
    const zero = createRacingRace({ seed: 1, trackId: 'metro', laps: 0 })
    expect(zero.totalLaps).toBe(1)
    expect(RACING_COUNTDOWN_MS).toBe(3000)
  })
})
