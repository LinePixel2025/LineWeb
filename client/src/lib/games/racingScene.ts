import * as THREE from 'three'
import {
  RACING_CARS,
  RACING_RIVAL_COLORS,
  type RacingEvent,
  type RacingRaceState,
} from './racing'
import {
  distanceToRacingCenterline,
  getRacingTrackRuntime,
  sampleRacingTrack,
  type RacingTrackId,
  type RacingTrackRuntime,
} from './racingTracks'
import { createRacingCarModel, disposeRacingCarSharedResources, type RacingCarModel, type RacingCarPaint } from './racingModels'
import {
  createAsphaltTexture,
  createBannerTexture,
  createCheckerTexture,
  createCurbTexture,
  createGlowTexture,
  createSmokeTexture,
  createSunTexture,
  createTerrainTexture,
  createWaterTexture,
  createWindowTexture,
} from './racingTextures'

/**
 * 暮光飞驰的 three.js 场景：三条环线共用一套物理布局，各自换一套
 * 天空 / 光照 / 路面材质 / 路侧环境。只负责渲染，不修改比赛状态。
 */

interface TrackTheme {
  skyTop: string
  skyHorizon: string
  skyBottom: string
  fog: string
  fogNear: number
  fogFar: number
  hemiSky: string
  hemiGround: string
  hemiIntensity: number
  sunColor: string
  sunIntensity: number
  sunCore: string
  sunGlow: string
  sunSize: number
  sunOffsetX: number
  sunOffsetZ: number
  sunHeight: number
  guard: string
  guardRail: string
  post: string
  lampColor: string
  lampOpacity: number
  smokeColor: string
}

const THEMES: Readonly<Record<RacingTrackId, TrackTheme>> = {
  harbor: {
    skyTop: '#1c1e46',
    skyHorizon: '#ee865f',
    skyBottom: '#623b4d',
    fog: '#d48778',
    fogNear: 75,
    fogFar: 430,
    hemiSky: '#ffd3ba',
    hemiGround: '#2b3544',
    hemiIntensity: 1.62,
    sunColor: '#ffd3a5',
    sunIntensity: 2.85,
    sunCore: '#ffe0a1',
    sunGlow: '#ff8c5d',
    sunSize: 180,
    sunOffsetX: -40,
    sunOffsetZ: -330,
    sunHeight: 66,
    guard: '#e8ddcb',
    guardRail: '#ee6542',
    post: '#3a3939',
    lampColor: '#ffc37f',
    lampOpacity: 0.3,
    smokeColor: '#e9cdbd',
  },
  ridge: {
    skyTop: '#476f9e',
    skyHorizon: '#f3d2a6',
    skyBottom: '#b7b3a0',
    fog: '#d6cbb2',
    fogNear: 70,
    fogFar: 400,
    hemiSky: '#e2efff',
    hemiGround: '#43542f',
    hemiIntensity: 1.78,
    sunColor: '#ffe2b5',
    sunIntensity: 2.72,
    sunCore: '#ffeec6',
    sunGlow: '#ffd38c',
    sunSize: 115,
    sunOffsetX: 130,
    sunOffsetZ: -270,
    sunHeight: 96,
    guard: '#e2d6bd',
    guardRail: '#a57e45',
    post: '#4c3f2b',
    lampColor: '#ffe5b0',
    lampOpacity: 0.1,
    smokeColor: '#e5dfd0',
  },
  metro: {
    skyTop: '#040711',
    skyHorizon: '#1a284b',
    skyBottom: '#0b1220',
    fog: '#0e172b',
    fogNear: 55,
    fogFar: 330,
    hemiSky: '#617ab4',
    hemiGround: '#14141b',
    hemiIntensity: 1.08,
    sunColor: '#bfd3ff',
    sunIntensity: 2.15,
    sunCore: '#e8f0ff',
    sunGlow: '#7f9eff',
    sunSize: 86,
    sunOffsetX: 220,
    sunOffsetZ: 160,
    sunHeight: 175,
    guard: '#2b3445',
    guardRail: '#f5b953',
    post: '#161b25',
    lampColor: '#ffd292',
    lampOpacity: 0.36,
    smokeColor: '#b6b4c4',
  },
}

function makeRng(seed: number): () => number {
  let state = seed >>> 0 || 1
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0
    return state / 4294967296
  }
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value))
}

function smooth01(t: number): number {
  const x = clamp(t, 0, 1)
  return x * x * (3 - 2 * x)
}

function damp(current: number, target: number, rate: number, dt: number): number {
  return current + (target - current) * (1 - Math.exp(-rate * dt))
}

interface Particle {
  x: number
  y: number
  z: number
  vx: number
  vy: number
  vz: number
  life: number
  maxLife: number
  size: number
  drag: number
  gravity: number
  color: THREE.Color
}

class ParticlePool {
  private readonly mesh: THREE.InstancedMesh
  private readonly particles: Particle[] = []
  private readonly dummy = new THREE.Object3D()
  private readonly geometry: THREE.PlaneGeometry
  private readonly material: THREE.MeshBasicMaterial
  private cursor = 0
  private readonly capacity: number

  constructor(
    scene: THREE.Scene,
    capacity: number,
    texture: THREE.Texture,
    options: { additive: boolean; opacity: number },
  ) {
    this.capacity = capacity
    this.geometry = new THREE.PlaneGeometry(1, 1)
    this.material = new THREE.MeshBasicMaterial({
      map: texture,
      transparent: true,
      depthWrite: false,
      opacity: options.opacity,
      blending: options.additive ? THREE.AdditiveBlending : THREE.NormalBlending,
      toneMapped: false,
    })
    this.mesh = new THREE.InstancedMesh(this.geometry, this.material, capacity)
    this.mesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(capacity * 3), 3)
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage)
    this.mesh.frustumCulled = false
    this.mesh.renderOrder = 4
    this.dummy.scale.setScalar(0)
    for (let i = 0; i < capacity; i += 1) {
      this.dummy.updateMatrix()
      this.mesh.setMatrixAt(i, this.dummy.matrix)
    }
    this.mesh.instanceMatrix.needsUpdate = true
    scene.add(this.mesh)
  }

  spawn(options: {
    x: number
    y: number
    z: number
    vx: number
    vy: number
    vz: number
    life: number
    size: number
    color: string | THREE.Color
    drag?: number
    gravity?: number
  }): void {
    const index = this.cursor
    this.cursor = (this.cursor + 1) % this.capacity
    const color = options.color instanceof THREE.Color ? options.color.clone() : new THREE.Color(options.color)
    const particle: Particle = {
      x: options.x,
      y: options.y,
      z: options.z,
      vx: options.vx,
      vy: options.vy,
      vz: options.vz,
      life: options.life,
      maxLife: options.life,
      size: options.size,
      drag: options.drag ?? 1.2,
      gravity: options.gravity ?? 0,
      color,
    }
    this.particles[index] = particle
    this.mesh.setColorAt(index, color)
    if (this.mesh.instanceColor) this.mesh.instanceColor.needsUpdate = true
  }

  update(dt: number, camera: THREE.Camera): void {
    for (let i = 0; i < this.capacity; i += 1) {
      const particle = this.particles[i]
      if (!particle || particle.life <= 0) {
        this.dummy.position.set(0, -1000, 0)
        this.dummy.scale.setScalar(0)
        this.dummy.quaternion.identity()
        this.dummy.updateMatrix()
        this.mesh.setMatrixAt(i, this.dummy.matrix)
        continue
      }
      particle.life -= dt
      if (particle.life <= 0) {
        this.dummy.position.set(0, -1000, 0)
        this.dummy.scale.setScalar(0)
        this.dummy.updateMatrix()
        this.mesh.setMatrixAt(i, this.dummy.matrix)
        continue
      }
      const dragFactor = Math.exp(-particle.drag * dt)
      particle.vx *= dragFactor
      particle.vz *= dragFactor
      particle.vy -= particle.gravity * dt
      particle.x += particle.vx * dt
      particle.y = Math.max(0.05, particle.y + particle.vy * dt)
      particle.z += particle.vz * dt
      const lifeRatio = particle.life / particle.maxLife
      const fade = Math.min(1, lifeRatio * 2.4)
      this.dummy.position.set(particle.x, particle.y, particle.z)
      this.dummy.quaternion.copy(camera.quaternion)
      this.dummy.scale.setScalar(Math.max(0.0001, particle.size * fade))
      this.dummy.updateMatrix()
      this.mesh.setMatrixAt(i, this.dummy.matrix)
    }
    this.mesh.instanceMatrix.needsUpdate = true
  }

  clear(): void {
    this.particles.length = 0
    for (let i = 0; i < this.capacity; i += 1) {
      this.dummy.position.set(0, -1000, 0)
      this.dummy.scale.setScalar(0)
      this.dummy.updateMatrix()
      this.mesh.setMatrixAt(i, this.dummy.matrix)
    }
    this.mesh.instanceMatrix.needsUpdate = true
  }
}

class SkidPool {
  private readonly mesh: THREE.InstancedMesh
  private readonly particles: Array<{ x: number; z: number; heading: number; width: number; life: number; maxLife: number }> = []
  private readonly dummy = new THREE.Object3D()
  private cursor = 0
  private readonly capacity: number

  constructor(scene: THREE.Scene, capacity: number) {
    this.capacity = capacity
    const geometry = new THREE.PlaneGeometry(0.3, 0.74)
    geometry.rotateX(-Math.PI / 2)
    const material = new THREE.MeshBasicMaterial({
      color: '#07090c',
      transparent: true,
      opacity: 0.34,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
      toneMapped: false,
    })
    this.mesh = new THREE.InstancedMesh(geometry, material, capacity)
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage)
    this.mesh.frustumCulled = false
    this.mesh.renderOrder = 1
    this.dummy.scale.setScalar(0)
    for (let i = 0; i < capacity; i += 1) {
      this.dummy.updateMatrix()
      this.mesh.setMatrixAt(i, this.dummy.matrix)
    }
    this.mesh.instanceMatrix.needsUpdate = true
    scene.add(this.mesh)
  }

  spawn(x: number, z: number, heading: number, width = 1): void {
    const index = this.cursor
    this.cursor = (this.cursor + 1) % this.capacity
    this.particles[index] = { x, z, heading, width, life: 6.5, maxLife: 6.5 }
  }

  update(dt: number): void {
    for (let i = 0; i < this.capacity; i += 1) {
      const particle = this.particles[i]
      if (!particle || particle.life <= 0) {
        this.dummy.position.set(0, -1000, 0)
        this.dummy.scale.setScalar(0)
        this.dummy.updateMatrix()
        this.mesh.setMatrixAt(i, this.dummy.matrix)
        continue
      }
      particle.life -= dt
      const fade = Math.min(1, particle.life / 0.8)
      this.dummy.position.set(particle.x, 0.034, particle.z)
      this.dummy.rotation.set(0, particle.heading, 0)
      this.dummy.scale.set(particle.width * fade, 1, 1)
      this.dummy.updateMatrix()
      this.mesh.setMatrixAt(i, this.dummy.matrix)
    }
    this.mesh.instanceMatrix.needsUpdate = true
  }
}

export class RacingScene {
  readonly scene: THREE.Scene
  readonly camera: THREE.PerspectiveCamera
  private readonly canvas: HTMLCanvasElement
  private readonly renderer: THREE.WebGLRenderer
  private readonly runtime: RacingTrackRuntime
  private readonly theme: TrackTheme
  private readonly state: RacingRaceState
  private readonly playerModel: RacingCarModel
  private readonly rivalModels = new Map<string, RacingCarModel>()
  private readonly rivalWheelSpin = new Map<string, number>()
  private readonly rivalLastSpeed = new Map<string, number>()
  private readonly sky: THREE.Mesh
  private readonly skyMaterial: THREE.ShaderMaterial
  private readonly startLightMats: THREE.MeshBasicMaterial[] = []
  private waterTexture: THREE.Texture | null = null
  private readonly particlePools: Array<{ pool: ParticlePool }> = []
  private smokePool!: ParticlePool
  private sparkPool!: ParticlePool
  private sparkPoolWarm!: ParticlePool
  private skidPool!: SkidPool
  private cameraPos = new THREE.Vector3()
  private cameraLook = new THREE.Vector3()
  private cameraFov = 58
  private cameraShake = 0
  private shakeTime = 0
  private lastPlayerSpeed = 0
  private playerWheelSpin = 0
  private driftAccumulator = 0
  private skidAccumulator = 0
  private time = 0
  private disposed = false

  constructor(canvas: HTMLCanvasElement, state: RacingRaceState) {
    this.canvas = canvas
    this.state = state
    this.runtime = getRacingTrackRuntime(state.trackId)
    this.theme = THEMES[state.trackId]

    const coarsePointer = typeof window !== 'undefined'
      && typeof window.matchMedia === 'function'
      && window.matchMedia('(pointer: coarse)').matches
    this.renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: !coarsePointer,
      powerPreference: 'high-performance',
    })
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, coarsePointer ? 1.4 : 2))
    this.renderer.outputColorSpace = THREE.SRGBColorSpace
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping
    this.renderer.toneMappingExposure = state.trackId === 'metro' ? 1.12 : 1.03
    this.renderer.setClearColor(this.theme.skyHorizon, 1)

    this.scene = new THREE.Scene()
    this.scene.fog = new THREE.Fog(this.theme.fog, this.theme.fogNear, this.theme.fogFar)

    this.camera = new THREE.PerspectiveCamera(58, 1, 0.1, 900)
    this.camera.position.set(0, 5, -10)

    // 天空穹顶
    this.skyMaterial = new THREE.ShaderMaterial({
      uniforms: {
        uTop: { value: new THREE.Color(this.theme.skyTop) },
        uHorizon: { value: new THREE.Color(this.theme.skyHorizon) },
        uBottom: { value: new THREE.Color(this.theme.skyBottom) },
      },
      vertexShader: [
        'varying vec3 vDir;',
        'void main() {',
        '  vDir = normalize(position);',
        '  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);',
        '}',
      ].join('\n'),
      fragmentShader: [
        'uniform vec3 uTop;',
        'uniform vec3 uHorizon;',
        'uniform vec3 uBottom;',
        'varying vec3 vDir;',
        'void main() {',
        '  float h = normalize(vDir).y;',
        '  vec3 color = mix(uHorizon, uTop, smoothstep(-0.02, 0.58, h));',
        '  color = mix(color, uBottom, smoothstep(0.01, -0.42, h));',
        '  gl_FragColor = vec4(color, 1.0);',
        '}',
      ].join('\n'),
      side: THREE.BackSide,
      depthWrite: false,
      fog: false,
    })
    this.sky = new THREE.Mesh(new THREE.SphereGeometry(520, 28, 16), this.skyMaterial)
    this.sky.frustumCulled = false
    this.sky.renderOrder = -10
    this.scene.add(this.sky)

    this.scene.add(new THREE.HemisphereLight(this.theme.hemiSky, this.theme.hemiGround, this.theme.hemiIntensity))
    const trackCenter = this.getTrackCenter()
    const sun = new THREE.DirectionalLight(this.theme.sunColor, this.theme.sunIntensity)
    sun.position.set(
      trackCenter.x + this.theme.sunOffsetX * 0.25,
      this.theme.sunHeight + 70,
      trackCenter.y + this.theme.sunOffsetZ * 0.25,
    )
    this.scene.add(sun)
    this.scene.add(sun.target)
    sun.target.position.set(trackCenter.x, 0, trackCenter.y)

    this.buildSkyDecor(trackCenter)
    this.buildTrack()

    // 玩家车
    const playerSpec = RACING_CARS[state.carId]
    this.playerModel = createRacingCarModel({
      paint: { primary: playerSpec.primary, secondary: playerSpec.secondary, accent: playerSpec.accent },
      number: 7,
      flameColor: '#ffb24f',
    })
    this.scene.add(this.playerModel.group, this.playerModel.shadow)

    // AI 车辆
    for (let index = 0; index < state.rivals.length; index += 1) {
      const rival = state.rivals[index]
      const color = RACING_RIVAL_COLORS[index % RACING_RIVAL_COLORS.length]
      const model = createRacingCarModel({
        paint: color,
        number: [12, 27, 33, 58, 86][index % 5],
        name: rival.name,
        flameColor: '#ffd27b',
      })
      this.scene.add(model.group, model.shadow)
      this.rivalModels.set(rival.id, model)
      this.rivalWheelSpin.set(rival.id, 0)
      this.rivalLastSpeed.set(rival.id, 0)
    }

    this.buildEnvironment(trackCenter)
    this.buildParticles()
    this.placeCars(state, 1 / 60)
    this.syncCamera(state, 0.016, true)
    this.render()
  }

  // ============================================================
  // 公共 API
  // ============================================================

  resize(): void {
    if (this.disposed) return
    const parent = this.canvas.parentElement
    const width = Math.max(1, this.canvas.clientWidth || parent?.clientWidth || window.innerWidth)
    const height = Math.max(1, this.canvas.clientHeight || parent?.clientHeight || window.innerHeight)
    this.renderer.setSize(width, height, false)
    this.camera.aspect = width / height
    this.camera.updateProjectionMatrix()
  }

  update(state: RacingRaceState, dtSeconds: number): void {
    if (this.disposed) return
    const dt = clamp(Number.isFinite(dtSeconds) ? dtSeconds : 0.016, 0, 0.05)
    this.time += dt
    this.placeCars(state, dt)
    this.syncCamera(state, dt, false)
    this.spawnDriftEffects(state, dt)
    for (const entry of this.particlePools) entry.pool.update(dt, this.camera)
    this.skidPool.update(dt)
    this.updateStartLights(state)

    // 水面高光随时间流动
    if (this.waterTexture) {
      this.waterTexture.offset.x = (this.waterTexture.offset.x + dt * 0.0045) % 1
      this.waterTexture.offset.y = (this.waterTexture.offset.y + dt * 0.0022) % 1
    }

    if (this.cameraShake > 0) {
      this.cameraShake = Math.max(0, this.cameraShake - dt * 3.8)
    }
    this.shakeTime += dt * 38
    this.sky.position.copy(this.camera.position)
    this.render()
  }

  triggerEvent(event: RacingEvent, state: RacingRaceState): void {
    if (this.disposed) return
    const player = state.player
    const forwardX = Math.sin(player.heading)
    const forwardZ = Math.cos(player.heading)
    const rightX = forwardZ
    const rightZ = -forwardX

    if (event.type === 'wall') {
      this.cameraShake = Math.max(this.cameraShake, 0.35 + event.strength * 0.62)
      for (let i = 0; i < 14; i += 1) {
        const speed = 2 + Math.random() * 7
        this.sparkPoolWarm.spawn({
          x: player.x + (Math.random() - 0.5) * 2.4,
          y: 0.35 + Math.random() * 0.5,
          z: player.z + (Math.random() - 0.5) * 2.4,
          vx: (Math.random() - 0.5) * 6 + rightX * (Math.random() - 0.5) * speed,
          vy: 1.5 + Math.random() * 4,
          vz: (Math.random() - 0.5) * 6 + rightZ * (Math.random() - 0.5) * speed,
          life: 0.32 + Math.random() * 0.35,
          size: 0.16 + Math.random() * 0.22,
          color: '#ffc364',
          drag: 1.4,
          gravity: 9,
        })
      }
    } else if (event.type === 'collision') {
      this.cameraShake = Math.max(this.cameraShake, 0.28 + event.strength * 0.55)
      for (let i = 0; i < 10; i += 1) {
        this.sparkPoolWarm.spawn({
          x: player.x + forwardX * 1.8 + (Math.random() - 0.5) * 1.8,
          y: 0.45 + Math.random() * 0.5,
          z: player.z + forwardZ * 1.8 + (Math.random() - 0.5) * 1.8,
          vx: (Math.random() - 0.5) * 8,
          vy: 1 + Math.random() * 3.6,
          vz: (Math.random() - 0.5) * 8,
          life: 0.28 + Math.random() * 0.3,
          size: 0.14 + Math.random() * 0.2,
          color: '#ffd27b',
          drag: 1.6,
          gravity: 10,
        })
      }
    } else if (event.type === 'drift-boost' || event.type === 'nitro') {
      this.cameraShake = Math.max(this.cameraShake, event.type === 'nitro' ? 0.22 : 0.12)
      const count = event.type === 'nitro' ? 16 : 10
      for (let i = 0; i < count; i += 1) {
        this.sparkPool.spawn({
          x: player.x - forwardX * 2.1 + (Math.random() - 0.5) * 1.2,
          y: 0.35 + Math.random() * 0.3,
          z: player.z - forwardZ * 2.1 + (Math.random() - 0.5) * 1.2,
          vx: -forwardX * (3 + Math.random() * 6) + (Math.random() - 0.5) * 4,
          vy: 0.3 + Math.random() * 2.2,
          vz: -forwardZ * (3 + Math.random() * 6) + (Math.random() - 0.5) * 4,
          life: 0.28 + Math.random() * 0.36,
          size: 0.28 + Math.random() * 0.38,
          color: event.type === 'nitro' ? '#8ee8ff' : '#ffd27b',
          drag: 1.8,
          gravity: -0.4,
        })
      }
    } else if (event.type === 'reset') {
      for (let i = 0; i < 8; i += 1) {
        this.smokePool.spawn({
          x: player.x + (Math.random() - 0.5) * 2,
          y: 0.2 + Math.random() * 0.3,
          z: player.z + (Math.random() - 0.5) * 2,
          vx: (Math.random() - 0.5) * 1.6,
          vy: 0.6 + Math.random() * 0.8,
          vz: (Math.random() - 0.5) * 1.6,
          life: 0.6 + Math.random() * 0.4,
          size: 0.9 + Math.random() * 0.8,
          color: this.theme.smokeColor,
          drag: 1.2,
          gravity: -0.3,
        })
      }
    }
  }

  dispose(): void {
    if (this.disposed) return
    this.disposed = true
    const geometries = new Set<THREE.BufferGeometry>()
    const materials = new Set<THREE.Material>()
    const textures = new Set<THREE.Texture>()
    this.scene.traverse((object) => {
      const mesh = object as THREE.Mesh
      if (mesh.geometry) geometries.add(mesh.geometry)
      const material = (mesh as unknown as { material?: THREE.Material | THREE.Material[] }).material
      if (Array.isArray(material)) {
        for (const item of material) materials.add(item)
      } else if (material) {
        materials.add(material)
      }
    })
    for (const material of materials) {
      const record = material as unknown as Record<string, unknown>
      for (const key of [
        'map', 'alphaMap', 'emissiveMap', 'normalMap', 'roughnessMap', 'metalnessMap',
        'bumpMap', 'aoMap', 'specularMap', 'envMap',
      ]) {
        const value = record[key]
        if (value instanceof THREE.Texture) textures.add(value)
      }
      material.dispose()
    }
    for (const geometry of geometries) geometry.dispose()
    for (const texture of textures) texture.dispose()
    disposeRacingCarSharedResources()
    this.renderer.dispose()
    this.scene.clear()
  }

  // ============================================================
  // 渲染主循环内部
  // ============================================================

  private getTrackCenter(): THREE.Vector2 {
    let x = 0
    let z = 0
    for (const sample of this.runtime.samples) {
      x += sample.x
      z += sample.z
    }
    return new THREE.Vector2(x / this.runtime.samples.length, z / this.runtime.samples.length)
  }

  private placeCars(state: RacingRaceState, dt: number): void {
    const p = state.player
    const speed = Math.hypot(p.vx, p.vz)
    const previousSpeed = this.lastPlayerSpeed
    const accel = dt > 0 ? (speed - previousSpeed) / dt : 0
    this.lastPlayerSpeed = speed
    this.playerWheelSpin += speed * dt / 0.37
    const playerModel = this.playerModel
    playerModel.group.position.set(p.x, 0.025, p.z)
    const roll = p.steer * Math.min(1, speed / 35) * 0.07
    const pitch = clamp(-accel * 0.0018, -0.032, 0.032)
    playerModel.group.rotation.order = 'YXZ'
    playerModel.group.rotation.set(pitch, p.heading, roll)
    for (const spinner of playerModel.wheelSpinners) spinner.rotation.x = this.playerWheelSpin
    for (const pivot of playerModel.frontPivots) pivot.rotation.y = p.steer * 0.48
    playerModel.brakeMaterial.emissiveIntensity = speed < previousSpeed - 0.08 || p.drifting ? 2.6 : 0.7
    playerModel.flameGroup.visible = p.boostMs > 0
    if (p.boostMs > 0) {
      const flicker = 0.84 + Math.sin(this.time * 48) * 0.16
      playerModel.flameGroup.scale.set(1, 1, flicker + Math.min(1.2, p.boostPower * 4))
    }
    playerModel.shadow.position.set(p.x, 0.015, p.z)
    playerModel.shadow.rotation.set(-Math.PI / 2, 0, -p.heading)

    for (const rival of state.rivals) {
      const model = this.rivalModels.get(rival.id)
      if (!model) continue
      const rivalSpeed = rival.speed
      const spin = (this.rivalWheelSpin.get(rival.id) ?? 0) + rivalSpeed * dt / 0.37
      this.rivalWheelSpin.set(rival.id, spin)
      const lastSpeed = this.rivalLastSpeed.get(rival.id) ?? rivalSpeed
      this.rivalLastSpeed.set(rival.id, rivalSpeed)
      model.group.position.set(rival.x, 0.025, rival.z)
      model.group.rotation.order = 'YXZ'
      model.group.rotation.set(0, rival.heading, Math.sin(this.time * 1.3 + rival.colorIndex) * 0.008)
      for (const spinner of model.wheelSpinners) spinner.rotation.x = spin
      model.brakeMaterial.emissiveIntensity = rivalSpeed < lastSpeed - 0.12 ? 2.2 : 0.55
      model.flameGroup.visible = false
      if (model.nameplate) model.nameplate.material.opacity = 0.86
      model.shadow.position.set(rival.x, 0.015, rival.z)
      model.shadow.rotation.set(-Math.PI / 2, 0, -rival.heading)
    }
  }

  private syncCamera(state: RacingRaceState, dt: number, immediate: boolean): void {
    const p = state.player
    const fwdX = Math.sin(p.heading)
    const fwdZ = Math.cos(p.heading)
    const rightX = fwdZ
    const rightZ = -fwdX
    const speed = Math.max(p.speed, Math.hypot(p.vx, p.vz))
    const ratio = clamp(speed / (RACING_CARS[state.carId].topSpeed * 1.2), 0, 1)

    let targetPosX = p.x - fwdX * 8
    let targetPosY = 3.5
    let targetPosZ = p.z - fwdZ * 8
    let lookX = p.x + fwdX * 7
    let lookY = 1.05
    let lookZ = p.z + fwdZ * 7
    let fovTarget = 58 + ratio * 15 + (p.boostMs > 0 ? 5 : 0)

    if (state.phase === 'countdown') {
      const progress = 1 - clamp(state.countdownMs / 3000, 0, 1)
      const eased = smooth01(progress)
      const offset = 0.82 + (Math.PI - 0.82) * eased
      const radius = 9.6 - 1.2 * eased
      targetPosX = p.x + Math.sin(p.heading + offset) * radius
      targetPosY = 2.25 + 1.15 * eased
      targetPosZ = p.z + Math.cos(p.heading + offset) * radius
      lookX = p.x
      lookY = 0.9
      lookZ = p.z
      fovTarget = 51 + 7 * eased
    } else if (state.phase === 'finished') {
      const orbit = Math.PI * 0.82 + this.time * 0.28
      targetPosX = p.x + Math.sin(p.heading + orbit) * 9.4
      targetPosY = 3.0
      targetPosZ = p.z + Math.cos(p.heading + orbit) * 9.4
      lookX = p.x
      lookY = 0.85
      lookZ = p.z
      fovTarget = 50
    } else {
      targetPosX = p.x - fwdX * (7.4 + ratio * 2.2) + rightX * -p.steer * 0.65
      targetPosY = 3.15 + ratio * 0.35
      targetPosZ = p.z - fwdZ * (7.4 + ratio * 2.2) + rightZ * -p.steer * 0.65
      lookX = p.x + fwdX * 7.5
      lookY = 1.0
      lookZ = p.z + fwdZ * 7.5
    }

    if (immediate || state.phase === 'countdown') {
      this.cameraPos.set(targetPosX, targetPosY, targetPosZ)
      this.cameraLook.set(lookX, lookY, lookZ)
      this.cameraFov = fovTarget
    } else {
      this.cameraPos.x = damp(this.cameraPos.x, targetPosX, 5.2, dt)
      this.cameraPos.y = damp(this.cameraPos.y, targetPosY, 4.6, dt)
      this.cameraPos.z = damp(this.cameraPos.z, targetPosZ, 5.2, dt)
      this.cameraLook.x = damp(this.cameraLook.x, lookX, 6.5, dt)
      this.cameraLook.y = damp(this.cameraLook.y, lookY, 6.5, dt)
      this.cameraLook.z = damp(this.cameraLook.z, lookZ, 6.5, dt)
      this.cameraFov = damp(this.cameraFov, fovTarget, 4.5, dt)
    }

    const shake = this.cameraShake * this.cameraShake
    const shakeX = Math.sin(this.shakeTime * 1.7) * shake * 0.36 + (Math.random() - 0.5) * shake * 0.2
    const shakeY = Math.cos(this.shakeTime * 2.3) * shake * 0.24
    this.camera.position.set(this.cameraPos.x + shakeX, this.cameraPos.y + shakeY, this.cameraPos.z)
    this.camera.lookAt(this.cameraLook.x + shakeX * 0.4, this.cameraLook.y + shakeY * 0.25, this.cameraLook.z)
    this.camera.fov = this.cameraFov
    this.camera.updateProjectionMatrix()
  }

  private updateStartLights(state: RacingRaceState): void {
    if (this.startLightMats.length === 0) return
    let lit = '#271513'
    if (state.phase === 'countdown') {
      lit = state.countdownMs > 0 ? '#ff3c26' : '#49f38a'
    } else if (state.phase === 'racing' && state.raceTimeMs < 950) {
      lit = '#4af18a'
    }
    for (const material of this.startLightMats) material.color.set(lit)
  }

  private spawnDriftEffects(state: RacingRaceState, dt: number): void {
    if (state.phase !== 'racing') return
    const p = state.player
    if (!p.drifting || p.speed < 10) {
      this.driftAccumulator = 0
      this.skidAccumulator = 0
      return
    }
    const fwdX = Math.sin(p.heading)
    const fwdZ = Math.cos(p.heading)
    const rightX = fwdZ
    const rightZ = -fwdX
    this.driftAccumulator += dt
    this.skidAccumulator += dt
    const slip = clamp(p.driftCharge / 80, 0.2, 1)

    while (this.driftAccumulator >= 0.045) {
      this.driftAccumulator -= 0.045
      for (const side of [-1, 1]) {
        const wx = p.x - fwdX * 1.3 + rightX * side * 0.86
        const wz = p.z - fwdZ * 1.3 + rightZ * side * 0.86
        this.smokePool.spawn({
          x: wx,
          y: 0.2 + Math.random() * 0.18,
          z: wz,
          vx: -fwdX * (0.6 + Math.random() * 1.1) + (Math.random() - 0.5) * 0.9,
          vy: 0.35 + Math.random() * 0.55,
          vz: -fwdZ * (0.6 + Math.random() * 1.1) + (Math.random() - 0.5) * 0.9,
          life: 0.55 + Math.random() * 0.45,
          size: 0.7 + slip * 0.9 + Math.random() * 0.4,
          color: this.theme.smokeColor,
          drag: 1.8,
          gravity: -0.18,
        })
        if (Math.random() < 0.42 + slip * 0.3) {
          this.sparkPoolWarm.spawn({
            x: wx - rightX * side * 0.1,
            y: 0.12,
            z: wz - rightZ * side * 0.1,
            vx: -fwdX * 1.8 + rightX * side * (0.8 + Math.random() * 2.4),
            vy: 0.8 + Math.random() * 2.2,
            vz: -fwdZ * 1.8 + rightZ * side * (0.8 + Math.random() * 2.4),
            life: 0.25 + Math.random() * 0.3,
            size: 0.12 + Math.random() * 0.16,
            color: slip > 0.6 ? '#ffd770' : '#ff9c4a',
            drag: 1.3,
            gravity: 7,
          })
        }
      }
    }
    while (this.skidAccumulator >= 0.05) {
      this.skidAccumulator -= 0.05
      for (const side of [-1, 1]) {
        this.skidPool.spawn(
          p.x - fwdX * 1.3 + rightX * side * 0.88,
          p.z - fwdZ * 1.3 + rightZ * side * 0.88,
          p.heading,
          0.9,
        )
      }
    }
  }

  // ============================================================
  // 天空 / 远景
  // ============================================================

  private buildSkyDecor(center: THREE.Vector2): void {
    if (this.state.trackId === 'metro') {
      const rng = makeRng(777)
      const positions: number[] = []
      for (let i = 0; i < 260; i += 1) {
        const theta = rng() * Math.PI * 2
        const phi = Math.acos(0.15 + rng() * 0.85)
        const radius = 470
        positions.push(
          center.x + Math.sin(phi) * Math.cos(theta) * radius,
          40 + Math.cos(phi) * radius + 50,
          center.y + Math.sin(phi) * Math.sin(theta) * radius,
        )
      }
      const geometry = new THREE.BufferGeometry()
      geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3))
      const stars = new THREE.Points(geometry, new THREE.PointsMaterial({
        color: '#e6edff',
        size: 1.55,
        sizeAttenuation: false,
        transparent: true,
        opacity: 0.8,
        depthWrite: false,
        fog: false,
        toneMapped: false,
      }))
      stars.frustumCulled = false
      stars.renderOrder = -8
      this.scene.add(stars)
    }

    const sunTexture = createSunTexture(this.theme.sunCore, this.theme.sunGlow)
    const sunMaterial = new THREE.SpriteMaterial({
      map: sunTexture,
      color: '#ffffff',
      transparent: true,
      opacity: this.state.trackId === 'metro' ? 0.92 : 0.96,
      depthWrite: false,
      fog: false,
      blending: THREE.AdditiveBlending,
      toneMapped: false,
    })
    const sun = new THREE.Sprite(sunMaterial)
    const sunPos = new THREE.Vector3(
      center.x + this.theme.sunOffsetX,
      this.theme.sunHeight,
      center.y + this.theme.sunOffsetZ,
    )
    sun.position.copy(sunPos)
    sun.scale.setScalar(this.theme.sunSize)
    sun.renderOrder = -9
    this.scene.add(sun)

    if (this.state.trackId === 'ridge') {
      const smoke = createSmokeTexture()
      const cloudMat = new THREE.SpriteMaterial({
        map: smoke,
        color: '#fff6e2',
        transparent: true,
        opacity: 0.22,
        depthWrite: false,
        fog: false,
        toneMapped: false,
      })
      const rng = makeRng(282)
      for (let i = 0; i < 8; i += 1) {
        const angle = rng() * Math.PI * 2
        const radius = 250 + rng() * 140
        const cloud = new THREE.Sprite(cloudMat.clone())
        cloud.material.opacity = 0.12 + rng() * 0.12
        cloud.position.set(
          center.x + Math.cos(angle) * radius,
          75 + rng() * 65,
          center.y + Math.sin(angle) * radius,
        )
        cloud.scale.set(150 + rng() * 90, 46 + rng() * 26, 1)
        cloud.renderOrder = -7
        this.scene.add(cloud)
      }
    }
  }

  // ============================================================
  // 赛道本体
  // ============================================================

  private makeRibbonGeometry(innerLat: number, outerLat: number, y: number, vScale: number): THREE.BufferGeometry {
    const samples = this.runtime.samples
    const n = samples.length
    const positions: number[] = []
    const uvs: number[] = []
    const indices: number[] = []
    for (let i = 0; i <= n; i += 1) {
      const sample = samples[i % n]
      const s = i === n ? this.runtime.lengthM : sample.s
      for (const lateral of [innerLat, outerLat]) {
        positions.push(sample.x + sample.tz * lateral, y, sample.z - sample.tx * lateral)
      }
      uvs.push(0, s * vScale, 1, s * vScale)
      if (i < n) {
        const a = i * 2
        const b = a + 1
        const c = a + 2
        const d = a + 3
        indices.push(a, c, b, b, c, d)
      }
    }
    const geometry = new THREE.BufferGeometry()
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3))
    geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2))
    geometry.setIndex(indices)
    geometry.computeVertexNormals()
    return geometry
  }

  private makeBarrierGeometry(lateral: number, bottomY: number, topY: number, vScale: number): THREE.BufferGeometry {
    const samples = this.runtime.samples
    const n = samples.length
    const positions: number[] = []
    const uvs: number[] = []
    const indices: number[] = []
    for (let i = 0; i <= n; i += 1) {
      const sample = samples[i % n]
      const s = i === n ? this.runtime.lengthM : sample.s
      const x = sample.x + sample.tz * lateral
      const z = sample.z - sample.tx * lateral
      positions.push(x, bottomY, z, x, topY, z)
      uvs.push(0, s * vScale, 1, s * vScale)
      if (i < n) {
        const a = i * 2
        const b = a + 1
        const c = a + 2
        const d = a + 3
        indices.push(a, b, c, b, d, c)
      }
    }
    const geometry = new THREE.BufferGeometry()
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3))
    geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2))
    geometry.setIndex(indices)
    geometry.computeVertexNormals()
    return geometry
  }

  private buildTrack(): void {
    const runtime = this.runtime
    const track = runtime.track
    const half = track.width / 2
    const maxAniso = Math.min(8, this.renderer.capabilities.getMaxAnisotropy())

    const asphalt = createAsphaltTexture(this.state.trackId)
    const curb = createCurbTexture(this.state.trackId)
    asphalt.anisotropy = maxAniso
    curb.anisotropy = maxAniso

    const roadMaterial = new THREE.MeshStandardMaterial({
      map: asphalt,
      roughness: 0.93,
      metalness: 0.03,
    })
    const road = new THREE.Mesh(this.makeRibbonGeometry(-half, half, 0, 1 / 12), roadMaterial)
    road.renderOrder = 0
    this.scene.add(road)

    const curbMaterial = new THREE.MeshStandardMaterial({
      map: curb,
      roughness: 0.86,
      metalness: 0.02,
    })
    const leftCurb = new THREE.Mesh(this.makeRibbonGeometry(-(half + 0.62), -half, 0.022, 1 / 2.4), curbMaterial)
    const rightCurb = new THREE.Mesh(this.makeRibbonGeometry(half, half + 0.62, 0.022, 1 / 2.4), curbMaterial)
    this.scene.add(leftCurb, rightCurb)

    const guardMaterial = new THREE.MeshStandardMaterial({
      color: this.theme.guard,
      roughness: 0.62,
      metalness: 0.18,
      side: THREE.DoubleSide,
    })
    const railMaterial = new THREE.MeshStandardMaterial({
      color: this.theme.guardRail,
      roughness: 0.52,
      metalness: 0.12,
      side: THREE.DoubleSide,
    })
    for (const side of [-1, 1]) {
      const lateral = side * (half + 0.95)
      const guard = new THREE.Mesh(this.makeBarrierGeometry(lateral, 0.02, 0.62, 1 / 3), guardMaterial)
      const rail = new THREE.Mesh(this.makeBarrierGeometry(lateral, 0.62, 0.72, 1 / 3), railMaterial)
      this.scene.add(guard, rail)
    }

    // 护栏立柱
    const sampleCount = runtime.samples.length
    const stride = 5
    const postPositions: Array<{ x: number; z: number; heading: number }> = []
    for (let i = 0; i < sampleCount; i += stride) {
      const sample = runtime.samples[i]
      for (const side of [-1, 1]) {
        const lateral = side * (half + 1.0)
        postPositions.push({
          x: sample.x + sample.tz * lateral,
          z: sample.z - sample.tx * lateral,
          heading: Math.atan2(sample.tx, sample.tz),
        })
      }
    }
    const postGeometry = new THREE.BoxGeometry(0.12, 0.68, 0.12)
    const postMaterial = new THREE.MeshStandardMaterial({ color: this.theme.post, roughness: 0.71, metalness: 0.15 })
    const posts = new THREE.InstancedMesh(postGeometry, postMaterial, postPositions.length)
    const dummy = new THREE.Object3D()
    postPositions.forEach((post, index) => {
      dummy.position.set(post.x, 0.35, post.z)
      dummy.rotation.set(0, post.heading, 0)
      dummy.scale.set(1, 1, 1)
      dummy.updateMatrix()
      posts.setMatrixAt(index, dummy.matrix)
    })
    posts.instanceMatrix.needsUpdate = true
    posts.frustumCulled = false
    this.scene.add(posts)

    // 起终点格子旗
    const start = runtime.samples[0]
    const startHeading = Math.atan2(start.tx, start.tz)
    const checkerGroup = new THREE.Group()
    checkerGroup.position.set(start.x, 0.04, start.z)
    checkerGroup.rotation.y = startHeading
    const checkerMaterial = new THREE.MeshBasicMaterial({
      map: createCheckerTexture(),
      transparent: true,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
      toneMapped: false,
    })
    const checker = new THREE.Mesh(new THREE.PlaneGeometry(track.width - 1.2, 2.4), checkerMaterial)
    checker.rotation.x = -Math.PI / 2
    checkerGroup.add(checker)
    this.scene.add(checkerGroup)

    // 起终点龙门架
    const gantry = new THREE.Group()
    gantry.position.set(start.x, 0, start.z)
    gantry.rotation.y = startHeading
    const gantryMetal = new THREE.MeshStandardMaterial({ color: '#171a1e', roughness: 0.42, metalness: 0.62 })
    const gantryAccent = new THREE.MeshStandardMaterial({ color: track.accent, roughness: 0.48, metalness: 0.35 })
    const pillarHeight = 7.25
    const postX = half + 1.6
    for (const side of [-1, 1]) {
      const pillar = new THREE.Mesh(new THREE.BoxGeometry(0.46, pillarHeight, 0.46), gantryMetal)
      pillar.position.set(side * postX, pillarHeight / 2, 0)
      gantry.add(pillar)
      const foot = new THREE.Mesh(new THREE.BoxGeometry(0.86, 0.32, 0.86), gantryAccent)
      foot.position.set(side * postX, 0.16, 0)
      gantry.add(foot)
      const stripe = new THREE.Mesh(new THREE.BoxGeometry(0.08, 2.4, 0.48), gantryAccent)
      stripe.position.set(side * (postX - 0.24), 4.2, 0)
      gantry.add(stripe)
    }
    const beam = new THREE.Mesh(new THREE.BoxGeometry(postX * 2 + 0.6, 0.56, 0.56), gantryMetal)
    beam.position.set(0, 7.14, 0)
    gantry.add(beam)

    const bannerTexture = createBannerTexture(track.name, track.english, track.accent)
    const bannerWidth = Math.min(track.width + 2.5, 12.6)
    const bannerHeight = bannerWidth / 4
    const bannerMaterial = new THREE.MeshBasicMaterial({
      map: bannerTexture,
      transparent: false,
      side: THREE.DoubleSide,
      toneMapped: false,
    })
    const bannerBack = new THREE.Mesh(new THREE.PlaneGeometry(bannerWidth, bannerHeight), bannerMaterial)
    bannerBack.position.set(0, 6.05, -0.31)
    bannerBack.rotation.y = Math.PI
    const bannerFront = new THREE.Mesh(new THREE.PlaneGeometry(bannerWidth, bannerHeight), bannerMaterial)
    bannerFront.position.set(0, 6.05, 0.31)
    gantry.add(bannerBack, bannerFront)

    // 发车灯面板：始终面向驶来的车手（-Z 方向）
    const lightPanel = new THREE.Mesh(new THREE.BoxGeometry(4.1, 0.64, 0.2), gantryMetal)
    lightPanel.position.set(0, 4.45, -0.18)
    gantry.add(lightPanel)
    for (let i = 0; i < 5; i += 1) {
      const material = new THREE.MeshBasicMaterial({ color: '#281513' })
      const light = new THREE.Mesh(new THREE.CircleGeometry(0.16, 14), material)
      light.position.set((i - 2) * 0.7, 4.45, -0.3)
      light.rotation.y = Math.PI
      gantry.add(light)
      this.startLightMats.push(material)
    }
    this.scene.add(gantry)
  }

  // ============================================================
  // 路侧环境
  // ============================================================

  private buildEnvironment(center: THREE.Vector2): void {
    const trackId = this.state.trackId
    const runtime = this.runtime
    const half = runtime.track.width / 2

    if (trackId === 'harbor') {
      const water = createWaterTexture()
      water.repeat.set(64, 64)
      this.waterTexture = water
      const material = new THREE.MeshStandardMaterial({
        map: water,
        color: '#ffffff',
        roughness: 0.42,
        metalness: 0.22,
      })
      const plane = new THREE.Mesh(new THREE.PlaneGeometry(1900, 1900), material)
      plane.rotation.x = -Math.PI / 2
      plane.position.set(center.x, -0.66, center.y)
      this.scene.add(plane)

      this.addSkyline(center, 42, 225, 330, -0.66, 20, 70)
      this.addPalms(center, 18)
      this.addStreetlights(10)
    } else if (trackId === 'ridge') {
      const ground = createTerrainTexture()
      ground.repeat.set(30, 30)
      const groundMaterial = new THREE.MeshStandardMaterial({
        map: ground,
        color: '#e7e7d8',
        roughness: 1,
        metalness: 0,
      })
      const plane = new THREE.Mesh(new THREE.PlaneGeometry(1500, 1500), groundMaterial)
      plane.rotation.x = -Math.PI / 2
      plane.position.set(center.x, -0.55, center.y)
      this.scene.add(plane)

      this.addMountains(center)
      this.addPines(center, 78)
      this.addStreetlights(6)
    } else {
      const ground = new THREE.Mesh(
        new THREE.PlaneGeometry(1500, 1500),
        new THREE.MeshStandardMaterial({ color: '#0f121a', roughness: 0.9, metalness: 0.05 }),
      )
      ground.rotation.x = -Math.PI / 2
      ground.position.set(center.x, -0.42, center.y)
      this.scene.add(ground)

      this.addCityBlocks(center, 28)
      this.addSkyline(center, 30, 235, 345, -0.42, 35, 100)
      this.addStreetlights(15)
    }

    // 赛道两侧更远的空地上可以少放一点细节；这里补上必要的“路肩边界”
    void half
  }

  private addSkyline(
    center: THREE.Vector2,
    count: number,
    minRadius: number,
    maxRadius: number,
    baseY: number,
    minHeight: number,
    maxHeight: number,
  ): void {
    const warm: Array<{ x: number; z: number; w: number; d: number; h: number; rot: number }> = []
    const cool: Array<{ x: number; z: number; w: number; d: number; h: number; rot: number }> = []
    const rng = makeRng(this.state.trackId === 'harbor' ? 313 : 717)
    for (let i = 0; i < count; i += 1) {
      const angle = rng() * Math.PI * 2
      const radius = minRadius + rng() * (maxRadius - minRadius)
      const x = center.x + Math.cos(angle) * radius
      const z = center.y + Math.sin(angle) * radius
      const height = minHeight + rng() * (maxHeight - minHeight)
      const building = {
        x,
        z,
        w: 12 + rng() * 20,
        d: 10 + rng() * 16,
        h: height,
        rot: rng() * Math.PI * 0.5,
      }
      if (this.state.trackId === 'harbor' && distanceToRacingCenterline(this.runtime, x, z) < this.runtime.track.width / 2 + 8) continue
      if (rng() < 0.55) warm.push(building)
      else cool.push(building)
    }
    this.addBuildingInstances(warm, cool, baseY)
  }

  private addBuildingInstances(
    warm: Array<{ x: number; z: number; w: number; d: number; h: number; rot: number }>,
    cool: Array<{ x: number; z: number; w: number; d: number; h: number; rot: number }>,
    baseY: number,
  ): void {
    const geometry = new THREE.BoxGeometry(1, 1, 1)
    geometry.translate(0, 0.5, 0)
    const warmTexture = createWindowTexture('warm')
    const coolTexture = createWindowTexture('cool')
    const makeMaterial = (texture: THREE.Texture): THREE.MeshStandardMaterial => new THREE.MeshStandardMaterial({
      map: texture,
      emissiveMap: texture,
      emissive: '#ffffff',
      emissiveIntensity: this.state.trackId === 'metro' ? 1.45 : 0.9,
      roughness: 0.86,
      metalness: 0.06,
    })
    const dummy = new THREE.Object3D()
    const build = (items: typeof warm, material: THREE.MeshStandardMaterial): void => {
      if (items.length === 0) return
      const mesh = new THREE.InstancedMesh(geometry, material, items.length)
      items.forEach((item, index) => {
        dummy.position.set(item.x, baseY, item.z)
        dummy.rotation.set(0, item.rot, 0)
        dummy.scale.set(item.w, item.h, item.d)
        dummy.updateMatrix()
        mesh.setMatrixAt(index, dummy.matrix)
      })
      mesh.instanceMatrix.needsUpdate = true
      mesh.frustumCulled = false
      this.scene.add(mesh)
    }
    build(warm, makeMaterial(warmTexture))
    build(cool, makeMaterial(coolTexture))
  }

  private addCityBlocks(center: THREE.Vector2, attemptsPerSide: number): void {
    const runtime = this.runtime
    const half = runtime.track.width / 2
    const rng = makeRng(606)
    const warm: Array<{ x: number; z: number; w: number; d: number; h: number; rot: number }> = []
    const cool: Array<{ x: number; z: number; w: number; d: number; h: number; rot: number }> = []
    for (let i = 0; i < attemptsPerSide; i += 1) {
      const sample = sampleRacingTrack(runtime, ((i + 0.5) / attemptsPerSide) * runtime.lengthM)
      for (const side of [-1, 1]) {
        const w = 8 + rng() * 8
        const d = 8 + rng() * 8
        const lateral = side * (half + Math.max(w, d) * 0.62 + 4 + rng() * 10)
        const x = sample.x + sample.tz * lateral
        const z = sample.z - sample.tx * lateral
        const minClear = half + Math.max(w, d) * 0.62 + 2.4
        if (distanceToRacingCenterline(runtime, x, z) < minClear) continue
        const building = {
          x,
          z,
          w,
          d,
          h: 14 + rng() * 36,
          rot: Math.atan2(sample.tx, sample.tz) + (rng() - 0.5) * 0.25,
        }
        if (rng() < 0.55) warm.push(building)
        else cool.push(building)
      }
    }
    // 少量更远的塔楼，丰富天际线
    for (let i = 0; i < 20; i += 1) {
      const angle = rng() * Math.PI * 2
      const radius = 185 + rng() * 105
      const x = center.x + Math.cos(angle) * radius
      const z = center.y + Math.sin(angle) * radius
      if (distanceToRacingCenterline(runtime, x, z) < half + 16) continue
      const building = {
        x,
        z,
        w: 14 + rng() * 14,
        d: 14 + rng() * 14,
        h: 42 + rng() * 62,
        rot: rng() * Math.PI * 0.5,
      }
      if (rng() < 0.5) warm.push(building)
      else cool.push(building)
    }
    this.addBuildingInstances(warm, cool, -0.42)
  }

  private addMountains(center: THREE.Vector2): void {
    const rng = makeRng(5050)
    const geometry = new THREE.ConeGeometry(1, 1, 7, 1, false)
    geometry.translate(0, 0.5, 0)
    const material = new THREE.MeshStandardMaterial({
      color: '#657a5e',
      roughness: 1,
      flatShading: true,
    })
    const farMaterial = new THREE.MeshStandardMaterial({
      color: '#8a9a87',
      roughness: 1,
      flatShading: true,
    })
    const counts = [13, 11]
    const offsets: Array<{ x: number; z: number; r: number; h: number; rot: number }> = []
    for (let i = 0; i < counts[0] + counts[1]; i += 1) {
      const angle = rng() * Math.PI * 2
      const radius = 260 + rng() * 170
      offsets.push({
        x: center.x + Math.cos(angle) * radius,
        z: center.y + Math.sin(angle) * radius,
        r: 75 + rng() * 84,
        h: 55 + rng() * 92,
        rot: rng() * Math.PI,
      })
    }
    const first = offsets.slice(0, counts[0])
    const second = offsets.slice(counts[0])
    const dummy = new THREE.Object3D()
    const build = (items: typeof offsets, mat: THREE.Material): void => {
      const mesh = new THREE.InstancedMesh(geometry, mat, items.length)
      items.forEach((item, index) => {
        dummy.position.set(item.x, -0.6, item.z)
        dummy.rotation.set(0, item.rot, 0)
        dummy.scale.set(item.r, item.h, item.r)
        dummy.updateMatrix()
        mesh.setMatrixAt(index, dummy.matrix)
      })
      mesh.instanceMatrix.needsUpdate = true
      mesh.frustumCulled = false
      this.scene.add(mesh)
    }
    build(first, material)
    build(second, farMaterial)
  }

  private addPines(center: THREE.Vector2, count: number): void {
    const runtime = this.runtime
    const half = runtime.track.width / 2
    const rng = makeRng(4141)
    const spots: Array<{ x: number; z: number; scale: number; tone: number }> = []
    let attempts = 0
    while (spots.length < count && attempts < count * 6) {
      attempts += 1
      const sample = sampleRacingTrack(runtime, rng() * runtime.lengthM)
      const side = rng() > 0.5 ? 1 : -1
      const lateral = side * (half + 4 + rng() * 15)
      const x = sample.x + sample.tz * lateral
      const z = sample.z - sample.tx * lateral
      if (distanceToRacingCenterline(runtime, x, z) < half + 3.4) continue
      spots.push({ x, z, scale: 0.8 + rng() * 0.75, tone: rng() })
    }
    const trunkGeometry = new THREE.CylinderGeometry(0.14, 0.22, 1.8, 6)
    trunkGeometry.translate(0, 0.9, 0)
    const foliageGeometry = new THREE.ConeGeometry(1.55, 4.4, 7)
    const trunkMaterial = new THREE.MeshStandardMaterial({ color: '#5a4432', roughness: 0.95 })
    const foliageMaterial = new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.96, flatShading: true })
    const trunks = new THREE.InstancedMesh(trunkGeometry, trunkMaterial, spots.length)
    const leaves = new THREE.InstancedMesh(foliageGeometry, foliageMaterial, spots.length)
    const dummy = new THREE.Object3D()
    const color = new THREE.Color()
    spots.forEach((spot, index) => {
      dummy.position.set(spot.x, -0.55, spot.z)
      dummy.rotation.set(0, rng() * Math.PI * 2, 0)
      dummy.scale.set(spot.scale, spot.scale, spot.scale)
      dummy.updateMatrix()
      trunks.setMatrixAt(index, dummy.matrix)
      dummy.position.set(spot.x, -0.55 + 1.1 + 2.2 * spot.scale, spot.z)
      dummy.updateMatrix()
      leaves.setMatrixAt(index, dummy.matrix)
      color.setHSL(0.27 + spot.tone * 0.04, 0.28 + spot.tone * 0.12, 0.24 + spot.tone * 0.1)
      leaves.setColorAt(index, color)
    })
    trunks.instanceMatrix.needsUpdate = true
    leaves.instanceMatrix.needsUpdate = true
    if (leaves.instanceColor) leaves.instanceColor.needsUpdate = true
    trunks.frustumCulled = false
    leaves.frustumCulled = false
    this.scene.add(trunks, leaves)
    void center
  }

  private addPalms(center: THREE.Vector2, count: number): void {
    const runtime = this.runtime
    const half = runtime.track.width / 2
    const rng = makeRng(8181)
    const spots: Array<{ x: number; z: number; scale: number; rot: number }> = []
    for (let i = 0; i < count; i += 1) {
      const sample = sampleRacingTrack(runtime, ((i + 0.4) / count) * runtime.lengthM)
      const side = i % 2 === 0 ? 1 : -1
      const lateral = side * (half + 4.1 + rng() * 4.2)
      const x = sample.x + sample.tz * lateral
      const z = sample.z - sample.tx * lateral
      if (distanceToRacingCenterline(runtime, x, z) < half + 3.1) continue
      spots.push({ x, z, scale: 0.85 + rng() * 0.35, rot: rng() * Math.PI * 2 })
    }
    if (spots.length === 0) return
    const dummy = new THREE.Object3D()

    const islandGeometry = new THREE.CylinderGeometry(2.35, 2.85, 0.42, 10)
    const islandMaterial = new THREE.MeshStandardMaterial({ color: '#ad9877', roughness: 1 })
    const islands = new THREE.InstancedMesh(islandGeometry, islandMaterial, spots.length)

    const trunkGeometry = new THREE.CylinderGeometry(0.1, 0.19, 3.7, 6)
    trunkGeometry.translate(0, 1.85, 0)
    const trunkMaterial = new THREE.MeshStandardMaterial({ color: '#6b5140', roughness: 0.92 })
    const trunks = new THREE.InstancedMesh(trunkGeometry, trunkMaterial, spots.length)

    const leafGeometry = new THREE.ConeGeometry(0.36, 2.8, 5)
    leafGeometry.rotateX(Math.PI / 2)
    leafGeometry.translate(0, 0, 1.15)
    const leafMaterial = new THREE.MeshStandardMaterial({ color: '#2f5a47', roughness: 0.86, flatShading: true })
    const leaves = new THREE.InstancedMesh(leafGeometry, leafMaterial, spots.length * 8)

    const baseY = -0.4
    spots.forEach((spot, index) => {
      dummy.position.set(spot.x, -0.58, spot.z)
      dummy.rotation.set(0, spot.rot, 0)
      dummy.scale.set(1, 1, 1)
      dummy.updateMatrix()
      islands.setMatrixAt(index, dummy.matrix)

      dummy.position.set(spot.x, baseY, spot.z)
      dummy.scale.set(spot.scale, spot.scale, spot.scale)
      dummy.updateMatrix()
      trunks.setMatrixAt(index, dummy.matrix)

      const crownY = baseY + 3.55 * spot.scale
      for (let leaf = 0; leaf < 8; leaf += 1) {
        const angle = spot.rot + (leaf / 8) * Math.PI * 2 + (rng() - 0.5) * 0.25
        dummy.position.set(spot.x, crownY - (leaf % 2 === 0 ? 0 : 0.08), spot.z)
        dummy.rotation.set(0, angle, 0)
        dummy.scale.set(
          (0.9 + (leaf % 3) * 0.1) * spot.scale,
          (leaf % 2 === 0 ? 0.16 : 0.24) * spot.scale,
          (0.82 + rng() * 0.28) * spot.scale,
        )
        dummy.updateMatrix()
        leaves.setMatrixAt(index * 8 + leaf, dummy.matrix)
      }
    })
    islands.instanceMatrix.needsUpdate = true
    trunks.instanceMatrix.needsUpdate = true
    leaves.instanceMatrix.needsUpdate = true
    islands.frustumCulled = false
    trunks.frustumCulled = false
    leaves.frustumCulled = false
    this.scene.add(islands, trunks, leaves)
    void center
  }

  private addStreetlights(perSide: number): void {
    if (perSide <= 0 || this.theme.lampOpacity <= 0) return
    const runtime = this.runtime
    const half = runtime.track.width / 2
    const rng = makeRng(9292)
    const lamps: Array<{ x: number; z: number; heading: number; side: number; s: number }> = []
    for (let i = 0; i < perSide; i += 1) {
      const s = ((i + 0.5) / perSide) * runtime.lengthM
      const point = sampleRacingTrack(runtime, s)
      for (const side of [-1, 1]) {
        if (rng() < 0.15) continue
        lamps.push({ x: point.x, z: point.z, heading: Math.atan2(point.tx, point.tz), side, s })
      }
    }
    if (lamps.length === 0) return
    const dummy = new THREE.Object3D()
    const baseY = -0.55

    const poleGeometry = new THREE.CylinderGeometry(0.075, 0.11, 5.4, 6)
    poleGeometry.translate(0, 2.7, 0)
    const poleMaterial = new THREE.MeshStandardMaterial({ color: this.theme.post, roughness: 0.55, metalness: 0.45 })
    const poles = new THREE.InstancedMesh(poleGeometry, poleMaterial, lamps.length)

    const armGeometry = new THREE.BoxGeometry(1, 1, 1)
    const arms = new THREE.InstancedMesh(armGeometry, poleMaterial, lamps.length)

    const headGeometry = new THREE.BoxGeometry(1, 1, 1)
    const headMaterial = new THREE.MeshBasicMaterial({ color: this.theme.lampColor, toneMapped: false })
    const heads = new THREE.InstancedMesh(headGeometry, headMaterial, lamps.length)

    const poolGeometry = new THREE.PlaneGeometry(1, 1)
    poolGeometry.rotateX(-Math.PI / 2)
    const poolMaterial = new THREE.MeshBasicMaterial({
      map: createGlowTexture(),
      color: this.theme.lampColor,
      transparent: true,
      opacity: this.theme.lampOpacity,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      toneMapped: false,
    })
    const pools = new THREE.InstancedMesh(poolGeometry, poolMaterial, lamps.length)

    lamps.forEach((lamp, index) => {
      const sinH = Math.sin(lamp.heading)
      const cosH = Math.cos(lamp.heading)
      const rightX = cosH
      const rightZ = -sinH
      const poleLat = lamp.side * (half + 1.95)
      dummy.position.set(lamp.x + rightX * poleLat, baseY, lamp.z + rightZ * poleLat)
      dummy.rotation.set(0, lamp.heading, 0)
      dummy.scale.set(1, 1, 1)
      dummy.updateMatrix()
      poles.setMatrixAt(index, dummy.matrix)

      // 横臂：从杆顶伸向路面上方
      dummy.position.set(
        lamp.x + rightX * lamp.side * (half + 0.9),
        baseY + 5.32,
        lamp.z + rightZ * lamp.side * (half + 0.9),
      )
      dummy.rotation.set(0, lamp.heading, 0)
      dummy.scale.set(2.05, 0.065, 0.09)
      dummy.updateMatrix()
      arms.setMatrixAt(index, dummy.matrix)

      dummy.position.set(
        lamp.x + rightX * lamp.side * (half - 0.2),
        baseY + 5.26,
        lamp.z + rightZ * lamp.side * (half - 0.2),
      )
      dummy.rotation.set(0, lamp.heading, 0)
      dummy.scale.set(1.2, 0.085, 0.3)
      dummy.updateMatrix()
      heads.setMatrixAt(index, dummy.matrix)

      dummy.position.set(
        lamp.x + rightX * lamp.side * (half - 2.1),
        0.045,
        lamp.z + rightZ * lamp.side * (half - 2.1),
      )
      dummy.rotation.set(0, lamp.heading, 0)
      dummy.scale.set(9, 1, 11.5)
      dummy.updateMatrix()
      pools.setMatrixAt(index, dummy.matrix)
    })
    poles.instanceMatrix.needsUpdate = true
    arms.instanceMatrix.needsUpdate = true
    heads.instanceMatrix.needsUpdate = true
    pools.instanceMatrix.needsUpdate = true
    poles.frustumCulled = false
    arms.frustumCulled = false
    heads.frustumCulled = false
    pools.frustumCulled = false
    pools.renderOrder = 2
    this.scene.add(poles, arms, heads, pools)
  }

  // ============================================================
  // 粒子
  // ============================================================

  private buildParticles(): void {
    const glow = createGlowTexture()
    const smoke = createSmokeTexture()
    this.sparkPool = new ParticlePool(this.scene, 140, glow, { additive: true, opacity: 0.92 })
    this.sparkPoolWarm = new ParticlePool(this.scene, 160, glow, { additive: true, opacity: 0.95 })
    this.smokePool = new ParticlePool(this.scene, 110, smoke, { additive: false, opacity: 0.55 })
    this.skidPool = new SkidPool(this.scene, 180)
    this.particlePools.push({ pool: this.sparkPool }, { pool: this.sparkPoolWarm }, { pool: this.smokePool })
    void smoke
  }

  private render(): void {
    this.renderer.render(this.scene, this.camera)
  }
}
