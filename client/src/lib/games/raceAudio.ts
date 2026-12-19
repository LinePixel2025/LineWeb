import type { RacingEvent, RacingRaceState } from './racing'

/**
 * 暮光飞驰的程序化音频：引擎、风噪、轮胎、倒计时提示音与一段 120BPM 的
 * 轻合成器电台。全部用 Web Audio 现场合成，不加载任何外部音频文件。
 *
 * 浏览器要求用户交互后才能出声：首次解锁前 unlock() 会尝试 resume，
 * 失败时静默等待 view 在 pointerdown / keydown 时再次调用 unlock()。
 */

type AudioContextCtor = typeof AudioContext

const STEP_SECONDS = 0.225 // 8 分音符，约 133 BPM
const CHORDS: ReadonlyArray<{ bass: number; arp: number[] }> = [
  { bass: 110.0, arp: [440.0, 523.25, 659.25, 523.25] }, // A minor
  { bass: 87.31, arp: [349.23, 440.0, 523.25, 440.0] }, // F major
  { bass: 65.41, arp: [523.25, 659.25, 783.99, 659.25] }, // C major
  { bass: 98.0, arp: [392.0, 493.88, 587.33, 493.88] }, // G major
]

export class RaceAudio {
  private ctx: AudioContext | null = null
  private master: GainNode | null = null
  private musicGain: GainNode | null = null
  private engineGain: GainNode | null = null
  private windGain: GainNode | null = null
  private tireGain: GainNode | null = null
  private engineOscA: OscillatorNode | null = null
  private engineOscB: OscillatorNode | null = null
  private engineFilter: BiquadFilterNode | null = null
  private windSource: AudioBufferSourceNode | null = null
  private windFilter: BiquadFilterNode | null = null
  private tireSource: AudioBufferSourceNode | null = null
  private tireFilter: BiquadFilterNode | null = null
  private noiseBuffer: AudioBuffer | null = null
  private musicTimer: number | null = null
  private nextMusicTime = 0
  private step = 0
  private enabled = true
  private paused = false
  private disposed = false
  private wasDrifting = false
  private wasBoosting = false

  get isEnabled(): boolean {
    return this.enabled
  }

  /** 必须在用户手势内调用；没有上下文时创建，有上下文时尝试恢复 */
  unlock(): void {
    if (this.disposed || !this.enabled) return
    if (!this.ctx) this.createContext()
    if (this.ctx && this.ctx.state === 'suspended') {
      void this.ctx.resume().catch(() => {})
    }
  }

  setEnabled(enabled: boolean): void {
    this.enabled = enabled
    if (enabled) this.unlock()
    if (this.master && this.ctx) {
      const now = this.ctx.currentTime
      this.master.gain.cancelScheduledValues(now)
      this.master.gain.setTargetAtTime(enabled ? 0.82 : 0, now, 0.04)
    }
  }

  setPaused(paused: boolean): void {
    this.paused = paused
    if (this.musicGain && this.ctx) {
      this.musicGain.gain.setTargetAtTime(paused ? 0 : 0.5, this.ctx.currentTime, 0.08)
    }
    if (paused) this.silenceCarAudio()
  }

  private createContext(): void {
    if (this.disposed) return
    const AudioCtor: AudioContextCtor | undefined = window.AudioContext
      || (window as unknown as { webkitAudioContext?: AudioContextCtor }).webkitAudioContext
    if (!AudioCtor) return
    let ctx: AudioContext
    try {
      ctx = new AudioCtor()
    } catch {
      return
    }
    this.ctx = ctx
    this.master = ctx.createGain()
    this.master.gain.value = this.enabled ? 0.82 : 0
    this.master.connect(ctx.destination)

    this.musicGain = ctx.createGain()
    this.musicGain.gain.value = this.paused ? 0 : 0.5
    this.musicGain.connect(this.master)

    // 噪声缓冲供风噪 / 胎噪 / 鼓组共用
    const bufferLength = Math.floor(ctx.sampleRate * 1.0)
    const buffer = ctx.createBuffer(1, bufferLength, ctx.sampleRate)
    const data = buffer.getChannelData(0)
    for (let i = 0; i < bufferLength; i += 1) data[i] = Math.random() * 2 - 1
    this.noiseBuffer = buffer

    // 引擎：两个失谐锯齿波 → 低通 → engineGain
    this.engineFilter = ctx.createBiquadFilter()
    this.engineFilter.type = 'lowpass'
    this.engineFilter.frequency.value = 360
    this.engineFilter.Q.value = 1.1
    this.engineGain = ctx.createGain()
    this.engineGain.gain.value = 0
    this.engineOscA = ctx.createOscillator()
    this.engineOscA.type = 'sawtooth'
    this.engineOscA.frequency.value = 58
    this.engineOscB = ctx.createOscillator()
    this.engineOscB.type = 'square'
    this.engineOscB.frequency.value = 29.4
    const oscBGain = ctx.createGain()
    oscBGain.gain.value = 0.35
    this.engineOscA.connect(this.engineFilter)
    this.engineOscB.connect(oscBGain)
    oscBGain.connect(this.engineFilter)
    this.engineFilter.connect(this.engineGain)
    this.engineGain.connect(this.master)
    this.engineOscA.start()
    this.engineOscB.start()

    // 风噪：循环噪声 → 高通 → windGain
    this.windFilter = ctx.createBiquadFilter()
    this.windFilter.type = 'highpass'
    this.windFilter.frequency.value = 480
    this.windGain = ctx.createGain()
    this.windGain.gain.value = 0
    this.windSource = ctx.createBufferSource()
    this.windSource.buffer = buffer
    this.windSource.loop = true
    this.windSource.connect(this.windFilter)
    this.windFilter.connect(this.windGain)
    this.windGain.connect(this.master)
    this.windSource.start()

    // 胎噪：循环噪声 → 带通 → tireGain
    this.tireFilter = ctx.createBiquadFilter()
    this.tireFilter.type = 'bandpass'
    this.tireFilter.frequency.value = 1850
    this.tireFilter.Q.value = 0.9
    this.tireGain = ctx.createGain()
    this.tireGain.gain.value = 0
    this.tireSource = ctx.createBufferSource()
    this.tireSource.buffer = buffer
    this.tireSource.loop = true
    this.tireSource.connect(this.tireFilter)
    this.tireFilter.connect(this.tireGain)
    this.tireGain.connect(this.master)
    this.tireSource.start()

    this.nextMusicTime = ctx.currentTime + 0.12
    this.step = 0
    this.musicTimer = window.setInterval(() => this.scheduleMusic(), 180)
  }

  private silenceCarAudio(): void {
    if (!this.ctx) return
    const now = this.ctx.currentTime
    this.engineGain?.gain.setTargetAtTime(0, now, 0.06)
    this.windGain?.gain.setTargetAtTime(0, now, 0.06)
    this.tireGain?.gain.setTargetAtTime(0, now, 0.06)
  }

  private scheduleMusic(): void {
    const ctx = this.ctx
    if (!ctx || this.disposed || ctx.state !== 'running') return
    while (this.nextMusicTime < ctx.currentTime + 0.42) {
      this.scheduleStep(this.step, this.nextMusicTime)
      this.step = (this.step + 1) % 32
      this.nextMusicTime += STEP_SECONDS
    }
  }

  private scheduleStep(step: number, when: number): void {
    if (!this.musicGain || !this.noiseBuffer) return
    const beat = step % 16
    const chord = CHORDS[Math.floor(step / 8) % CHORDS.length]

    // 底鼓：每拍一次，第二拍与第四拍略轻
    if (beat % 4 === 0) {
      const osc = this.ctx!.createOscillator()
      const gain = this.ctx!.createGain()
      osc.type = 'sine'
      osc.frequency.setValueAtTime(132, when)
      osc.frequency.exponentialRampToValueAtTime(43, when + 0.15)
      gain.gain.setValueAtTime(beat % 8 === 0 ? 0.56 : 0.4, when)
      gain.gain.exponentialRampToValueAtTime(0.001, when + 0.2)
      osc.connect(gain)
      gain.connect(this.musicGain)
      osc.start(when)
      osc.stop(when + 0.22)
    }

    // 贝斯：每两拍换一次音，跟着和弦根音
    if (beat % 2 === 0) {
      const osc = this.ctx!.createOscillator()
      const filter = this.ctx!.createBiquadFilter()
      const gain = this.ctx!.createGain()
      osc.type = 'sawtooth'
      osc.frequency.value = chord.bass
      filter.type = 'lowpass'
      filter.frequency.value = 430
      filter.Q.value = 0.7
      gain.gain.setValueAtTime(0.0001, when)
      gain.gain.linearRampToValueAtTime(0.19, when + 0.015)
      gain.gain.exponentialRampToValueAtTime(0.001, when + STEP_SECONDS * 1.7)
      osc.connect(filter)
      filter.connect(gain)
      gain.connect(this.musicGain)
      osc.start(when)
      osc.stop(when + STEP_SECONDS * 1.85)
    }

    // 细碎的合成器琶音
    {
      const note = chord.arp[(beat + Math.floor(step / 16)) % chord.arp.length]
      const osc = this.ctx!.createOscillator()
      const gain = this.ctx!.createGain()
      osc.type = 'triangle'
      osc.frequency.value = note * 1.0
      gain.gain.setValueAtTime(0.0001, when)
      gain.gain.linearRampToValueAtTime(0.052, when + 0.012)
      gain.gain.exponentialRampToValueAtTime(0.0008, when + 0.24)
      osc.connect(gain)
      gain.connect(this.musicGain)
      osc.start(when)
      osc.stop(when + 0.27)
    }

    // 八分音符的踩镲 / 军鼓轻击
    if (beat % 2 === 1 || beat === 6 || beat === 14) {
      const source = this.ctx!.createBufferSource()
      source.buffer = this.noiseBuffer
      const filter = this.ctx!.createBiquadFilter()
      filter.type = 'highpass'
      filter.frequency.value = beat % 4 === 2 ? 1400 : 6800
      const gain = this.ctx!.createGain()
      gain.gain.setValueAtTime(beat % 4 === 2 ? 0.085 : 0.034, when)
      gain.gain.exponentialRampToValueAtTime(0.001, when + 0.07)
      source.connect(filter)
      filter.connect(gain)
      gain.connect(this.musicGain)
      source.start(when, Math.random() * 0.4, 0.09)
    }
  }

  private tone(
    frequency: number,
    duration: number,
    options: { type?: OscillatorType; volume?: number; endFrequency?: number; when?: number } = {},
  ): void {
    const ctx = this.ctx
    if (!ctx || !this.master || this.paused) return
    const when = options.when ?? ctx.currentTime
    const osc = ctx.createOscillator()
    const gain = ctx.createGain()
    osc.type = options.type ?? 'sine'
    osc.frequency.setValueAtTime(frequency, when)
    if (options.endFrequency) {
      osc.frequency.exponentialRampToValueAtTime(Math.max(20, options.endFrequency), when + duration)
    }
    const volume = options.volume ?? 0.15
    gain.gain.setValueAtTime(0.0001, when)
    gain.gain.linearRampToValueAtTime(volume, when + 0.012)
    gain.gain.exponentialRampToValueAtTime(0.0001, when + duration)
    osc.connect(gain)
    gain.connect(this.master)
    osc.start(when)
    osc.stop(when + duration + 0.03)
  }

  private noiseBurst(duration: number, options: { frequency?: number; volume?: number; sweep?: number } = {}): void {
    const ctx = this.ctx
    if (!ctx || !this.master || !this.noiseBuffer || this.paused) return
    const when = ctx.currentTime
    const source = ctx.createBufferSource()
    source.buffer = this.noiseBuffer
    const filter = ctx.createBiquadFilter()
    filter.type = 'bandpass'
    filter.frequency.value = options.frequency ?? 600
    filter.Q.value = 0.75
    if (options.sweep) {
      filter.frequency.exponentialRampToValueAtTime(Math.max(80, options.sweep), when + duration)
    }
    const gain = ctx.createGain()
    gain.gain.setValueAtTime(options.volume ?? 0.18, when)
    gain.gain.exponentialRampToValueAtTime(0.0008, when + duration)
    source.connect(filter)
    filter.connect(gain)
    gain.connect(this.master)
    source.start(when, Math.random() * 0.5, duration + 0.02)
  }

  /** 每帧调用：根据赛车状态调发动机 / 风噪 / 胎噪 */
  update(state: RacingRaceState, dt: number): void {
    const ctx = this.ctx
    if (!ctx || !this.enabled || this.disposed) return
    if (ctx.state !== 'running') return
    const now = ctx.currentTime
    const player = state.player
    const car = player.speed
    const ratio = Math.min(1.2, car / 55)
    const countdownRev = state.phase === 'countdown' ? 0.18 : 0
    const boosting = player.boostMs > 0
    const targetEngine = this.paused ? 0 : 0.034 + ratio * 0.07 + (boosting ? 0.025 : 0) + countdownRev
    this.engineGain?.gain.setTargetAtTime(targetEngine, now, 0.08)
    const frequency = 52 + ratio * 148 + (boosting ? 28 : 0) + countdownRev * 70
    this.engineOscA?.frequency.setTargetAtTime(frequency, now, 0.06)
    this.engineOscB?.frequency.setTargetAtTime(frequency * 0.5, now, 0.06)
    this.engineFilter?.frequency.setTargetAtTime(240 + ratio * 940 + (boosting ? 420 : 0), now, 0.08)

    const targetWind = this.paused ? 0 : Math.min(0.12, ratio * ratio * 0.1 + (boosting ? 0.025 : 0))
    this.windGain?.gain.setTargetAtTime(targetWind, now, 0.1)
    this.windFilter?.frequency.setTargetAtTime(430 + ratio * 640, now, 0.1)

    this.tireGain?.gain.setTargetAtTime(
      this.paused ? 0 : player.drifting ? 0.06 + Math.min(0.08, Math.abs(player.vx * Math.cos(player.heading) - player.vz * Math.sin(player.heading)) * 0.006) : 0,
      now,
      0.06,
    )
    this.tireFilter?.frequency.setTargetAtTime(1650 + ratio * 500, now, 0.1)

    if (player.drifting !== this.wasDrifting) this.wasDrifting = player.drifting
    if (boosting !== this.wasBoosting) this.wasBoosting = boosting
    void dt
  }

  playEvent(event: RacingEvent): void {
    if (!this.enabled || this.paused || this.disposed || !this.ctx) return
    const ctx = this.ctx
    if (ctx.state !== 'running') return
    const now = ctx.currentTime

    switch (event.type) {
      case 'countdown':
        this.tone(event.second === 1 ? 740 : 620, 0.13, { type: 'triangle', volume: 0.16, when: now })
        break
      case 'go':
        this.tone(880, 0.26, { type: 'triangle', volume: 0.2, when: now })
        this.tone(1320, 0.24, { type: 'sine', volume: 0.09, when: now + 0.04 })
        break
      case 'perfect-start':
        this.tone(1046, 0.14, { type: 'sine', volume: 0.12, when: now + 0.03 })
        this.tone(1568, 0.2, { type: 'sine', volume: 0.1, when: now + 0.1 })
        break
      case 'lap':
        this.tone(784, 0.11, { type: 'triangle', volume: 0.13, when: now })
        this.tone(1046, 0.17, { type: 'triangle', volume: 0.13, when: now + 0.11 })
        break
      case 'final-lap':
        this.tone(659, 0.15, { type: 'sawtooth', volume: 0.08, when: now })
        this.tone(880, 0.15, { type: 'sawtooth', volume: 0.08, when: now + 0.16 })
        this.tone(1318, 0.26, { type: 'triangle', volume: 0.14, when: now + 0.32 })
        break
      case 'drift-boost':
        this.tone(event.level === 2 ? 392 : 330, event.level === 2 ? 0.32 : 0.22, {
          type: 'sawtooth',
          volume: event.level === 2 ? 0.11 : 0.08,
          endFrequency: event.level === 2 ? 990 : 760,
          when: now,
        })
        this.noiseBurst(0.22, { frequency: 1400, sweep: 3600, volume: 0.06 })
        break
      case 'nitro':
        this.noiseBurst(0.5, { frequency: 320, sweep: 2800, volume: 0.16 })
        this.tone(164, 0.45, { type: 'sawtooth', volume: 0.1, endFrequency: 520, when: now })
        break
      case 'wall':
        this.tone(96, 0.2, { type: 'sine', volume: 0.18 + event.strength * 0.12, endFrequency: 42, when: now })
        this.noiseBurst(0.14, { frequency: 280, volume: 0.12 })
        break
      case 'collision':
        this.tone(120, 0.16, { type: 'sine', volume: 0.16 + event.strength * 0.08, endFrequency: 48, when: now })
        this.noiseBurst(0.1, { frequency: 480, volume: 0.08 })
        break
      case 'overtake':
        this.tone(880, 0.07, { type: 'triangle', volume: 0.09, when: now })
        this.tone(1175, 0.12, { type: 'triangle', volume: 0.1, when: now + 0.06 })
        break
      case 'reset':
        this.tone(440, 0.09, { type: 'sine', volume: 0.07, endFrequency: 330, when: now })
        break
      case 'finish':
        this.tone(523.25, 0.22, { type: 'triangle', volume: 0.14, when: now })
        this.tone(659.25, 0.22, { type: 'triangle', volume: 0.14, when: now + 0.14 })
        this.tone(783.99, 0.22, { type: 'triangle', volume: 0.14, when: now + 0.28 })
        this.tone(1046.5, 0.5, { type: 'triangle', volume: 0.16, when: now + 0.42 })
        break
      default:
        break
    }
  }

  dispose(): void {
    if (this.disposed) return
    this.disposed = true
    if (this.musicTimer != null) {
      window.clearInterval(this.musicTimer)
      this.musicTimer = null
    }
    try {
      this.engineOscA?.stop()
      this.engineOscB?.stop()
      this.windSource?.stop()
      this.tireSource?.stop()
    } catch {
      // 节点可能已经结束，忽略
    }
    const ctx = this.ctx
    this.ctx = null
    if (ctx && ctx.state !== 'closed') {
      void ctx.close().catch(() => {})
    }
  }
}
