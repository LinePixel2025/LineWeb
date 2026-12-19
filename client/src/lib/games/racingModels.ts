import * as THREE from 'three'
import { createNameplateTexture, createNumberTexture } from './racingTextures'

/**
 * 暮光飞驰的赛车模型：用 ExtrudeGeometry 从侧面轮廓挤出低多边形超跑，
 * 没有外部模型依赖。每辆车包含可转向前轮、滚动轮组、刹车灯、氮气尾焰与
 * 3D 名牌（AI 车手）。造型刻意保持「海报里的楔形超跑」而不是拟真。
 */

export interface RacingCarPaint {
  primary: string
  secondary: string
  accent: string
}

export interface RacingCarModelOptions {
  paint: RacingCarPaint
  number: number
  /** 有名字才显示头顶名牌（AI 车手用） */
  name?: string
  /** 名牌描边与尾焰配色 */
  flameColor?: string
}

export interface RacingCarModel {
  group: THREE.Group
  /** 独立于车身的软阴影，场景里单独放平 */
  shadow: THREE.Mesh
  frontPivots: THREE.Group[]
  wheelSpinners: THREE.Group[]
  brakeMaterial: THREE.MeshStandardMaterial
  flameGroup: THREE.Group
  nameplate: THREE.Sprite | null
}

function extrudeSideProfile(points: ReadonlyArray<readonly [number, number]>, width: number, bevel = 0.04): THREE.ExtrudeGeometry {
  const shape = new THREE.Shape()
  points.forEach(([z, y], index) => {
    if (index === 0) shape.moveTo(z, y)
    else shape.lineTo(z, y)
  })
  shape.closePath()
  const geometry = new THREE.ExtrudeGeometry(shape, {
    depth: Math.max(0.05, width - bevel * 2),
    bevelEnabled: true,
    bevelSegments: 2,
    bevelSize: bevel,
    bevelThickness: bevel,
    curveSegments: 4,
  })
  // 侧面轮廓在 XY 平面、沿 Z 挤出；转成车身坐标：X=车宽，Z=车长
  geometry.rotateY(-Math.PI / 2)
  geometry.translate(width / 2, 0, 0)
  geometry.computeVertexNormals()
  return geometry
}

function prepareGeometry(geometry: THREE.BufferGeometry): THREE.BufferGeometry {
  geometry.computeVertexNormals()
  return geometry
}

export function createRacingCarModel(options: RacingCarModelOptions): RacingCarModel {
  const { paint, number, name } = options
  const flameColor = options.flameColor ?? '#ffb356'
  const group = new THREE.Group()
  group.name = name ? `car-${name}` : 'car-player'

  const paintMaterial = new THREE.MeshStandardMaterial({
    color: paint.primary,
    metalness: 0.52,
    roughness: 0.34,
  })
  const secondaryMaterial = new THREE.MeshStandardMaterial({
    color: paint.secondary,
    metalness: 0.25,
    roughness: 0.45,
  })
  const accentMaterial = new THREE.MeshStandardMaterial({
    color: paint.accent,
    metalness: 0.64,
    roughness: 0.3,
  })
  const glassMaterial = new THREE.MeshStandardMaterial({
    color: '#182a31',
    metalness: 0.72,
    roughness: 0.16,
  })
  const trimMaterial = new THREE.MeshStandardMaterial({
    color: '#131516',
    metalness: 0.32,
    roughness: 0.68,
  })
  const tireMaterial = new THREE.MeshStandardMaterial({
    color: '#0b0c0e',
    roughness: 0.94,
    metalness: 0.02,
  })
  const rimMaterial = new THREE.MeshStandardMaterial({
    color: paint.accent,
    metalness: 0.86,
    roughness: 0.24,
  })

  // 主车身
  const bodyGeometry = extrudeSideProfile([
    [-2.08, 0.43], [2.05, 0.43], [2.16, 0.55], [1.97, 0.68], [1.4, 0.72],
    [0.58, 0.79], [-0.86, 0.82], [-1.66, 0.77], [-2.02, 0.7], [-2.13, 0.57],
  ], 1.78, 0.06)
  const body = new THREE.Mesh(bodyGeometry, paintMaterial)
  body.castShadow = false
  group.add(body)

  // 玻璃座舱
  const cabinGeometry = extrudeSideProfile([
    [0.68, 0.75], [0.14, 1.12], [-0.63, 1.14], [-1.24, 0.77],
  ], 1.4, 0.045)
  const cabin = new THREE.Mesh(cabinGeometry, glassMaterial)
  group.add(cabin)

  // 车顶细条
  const roofStrip = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.02, 0.78), secondaryMaterial)
  roofStrip.position.set(0, 1.148, -0.24)
  group.add(roofStrip)

  // 前唇 / 侧裙 / 后扩散器
  const splitter = new THREE.Mesh(new THREE.BoxGeometry(1.96, 0.055, 0.42), trimMaterial)
  splitter.position.set(0, 0.35, 2.04)
  group.add(splitter)
  const splitterAccent = new THREE.Mesh(new THREE.BoxGeometry(1.42, 0.036, 0.26), accentMaterial)
  splitterAccent.position.set(0, 0.385, 2.06)
  group.add(splitterAccent)

  for (const side of [-1, 1]) {
    const skirt = new THREE.Mesh(new THREE.BoxGeometry(0.035, 0.075, 2.3), secondaryMaterial)
    skirt.position.set(side * 0.9, 0.45, 0)
    group.add(skirt)
  }

  const diffuser = new THREE.Mesh(new THREE.BoxGeometry(1.86, 0.12, 0.28), trimMaterial)
  diffuser.position.set(0, 0.4, -2.05)
  group.add(diffuser)
  for (const x of [-0.5, 0, 0.5]) {
    const fin = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.2, 0.24), trimMaterial)
    fin.position.set(x, 0.5, -2.04)
    group.add(fin)
  }

  // 小尾翼
  const wing = new THREE.Mesh(new THREE.BoxGeometry(1.7, 0.065, 0.36), secondaryMaterial)
  wing.position.set(0, 1.07, -1.86)
  wing.rotation.x = -0.06
  group.add(wing)
  const wingAccent = new THREE.Mesh(new THREE.BoxGeometry(1.44, 0.028, 0.08), accentMaterial)
  wingAccent.position.set(0, 1.115, -1.86)
  group.add(wingAccent)
  for (const x of [-0.55, 0.55]) {
    const strut = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.33, 0.12), trimMaterial)
    strut.position.set(x, 0.89, -1.83)
    group.add(strut)
  }

  // 后视镜
  for (const side of [-1, 1]) {
    const mirror = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.08, 0.12), paintMaterial)
    mirror.position.set(side * 0.95, 0.88, 0.52)
    group.add(mirror)
  }

  // 车门号码布
  const numberTexture = createNumberTexture(number, paint.accent)
  const numberMaterial = new THREE.MeshBasicMaterial({ map: numberTexture, transparent: true, depthWrite: false })
  for (const side of [-1, 1]) {
    const roundel = new THREE.Mesh(new THREE.PlaneGeometry(0.48, 0.48), numberMaterial)
    roundel.position.set(side * 0.905, 0.67, -0.35)
    roundel.rotation.y = side * Math.PI / 2
    group.add(roundel)
  }

  // 车灯
  const headlightMaterial = new THREE.MeshBasicMaterial({ color: '#fff3c9' })
  for (const side of [-1, 1]) {
    const headlight = new THREE.Mesh(new THREE.BoxGeometry(0.44, 0.07, 0.035), headlightMaterial)
    headlight.position.set(side * 0.58, 0.63, 2.1)
    headlight.rotation.y = side * -0.14
    group.add(headlight)
  }
  const brakeMaterial = new THREE.MeshStandardMaterial({
    color: '#590b08',
    emissive: '#ff2f1b',
    emissiveIntensity: 0.65,
    metalness: 0.2,
    roughness: 0.4,
  })
  const brakeBar = new THREE.Mesh(new THREE.BoxGeometry(1.36, 0.075, 0.035), brakeMaterial)
  brakeBar.position.set(0, 0.69, -2.12)
  group.add(brakeBar)

  // 轮组
  const tireGeometry = prepareGeometry(new THREE.CylinderGeometry(0.37, 0.37, 0.3, 20, 1, false))
  tireGeometry.rotateZ(Math.PI / 2)
  const rimGeometry = prepareGeometry(new THREE.CylinderGeometry(0.22, 0.22, 0.31, 12, 1, false))
  rimGeometry.rotateZ(Math.PI / 2)
  const hubGeometry = prepareGeometry(new THREE.CylinderGeometry(0.075, 0.075, 0.325, 10, 1, false))
  hubGeometry.rotateZ(Math.PI / 2)

  const frontPivots: THREE.Group[] = []
  const wheelSpinners: THREE.Group[] = []
  for (const [x, z, isFront] of [[-0.92, 1.36, 1], [0.92, 1.36, 1], [-0.92, -1.36, 0], [0.92, -1.36, 0]] as const) {
    const pivot = new THREE.Group()
    pivot.position.set(x, 0.37, z)
    const spinner = new THREE.Group()

    const tire = new THREE.Mesh(tireGeometry, tireMaterial)
    const rim = new THREE.Mesh(rimGeometry, rimMaterial)
    const hub = new THREE.Mesh(hubGeometry, trimMaterial)
    spinner.add(tire, rim, hub)

    // 轮辐：用 5 条细条让轮圈转起来有可见的滚动感
    for (let spoke = 0; spoke < 5; spoke += 1) {
      const bar = new THREE.Mesh(new THREE.BoxGeometry(0.035, 0.05, 0.42), trimMaterial)
      bar.position.x = x > 0 ? 0.155 : -0.155
      bar.rotation.x = (spoke / 5) * Math.PI
      spinner.add(bar)
    }

    pivot.add(spinner)
    group.add(pivot)
    wheelSpinners.push(spinner)
    if (isFront) frontPivots.push(pivot)
  }

  // 氮气尾焰（默认隐藏）
  const flameGroup = new THREE.Group()
  const flameGeometry = new THREE.ConeGeometry(0.17, 1.25, 8, 1, true)
  flameGeometry.rotateX(-Math.PI / 2)
  flameGeometry.translate(0, 0, -0.58)
  const flameInnerGeometry = new THREE.ConeGeometry(0.075, 0.72, 7, 1, true)
  flameInnerGeometry.rotateX(-Math.PI / 2)
  flameInnerGeometry.translate(0, 0, -0.34)
  const flameMaterial = new THREE.MeshBasicMaterial({
    color: flameColor,
    transparent: true,
    opacity: 0.78,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    side: THREE.DoubleSide,
  })
  const flameCoreMaterial = new THREE.MeshBasicMaterial({
    color: '#fff4cb',
    transparent: true,
    opacity: 0.9,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    side: THREE.DoubleSide,
  })
  for (const side of [-1, 1]) {
    const outer = new THREE.Mesh(flameGeometry, flameMaterial)
    outer.position.set(side * 0.34, 0.48, -2.08)
    const inner = new THREE.Mesh(flameInnerGeometry, flameCoreMaterial)
    inner.position.set(side * 0.34, 0.48, -2.08)
    flameGroup.add(outer, inner)
  }
  flameGroup.visible = false
  group.add(flameGroup)

  // 3D 名牌（AI）
  let nameplate: THREE.Sprite | null = null
  if (name) {
    const texture = createNameplateTexture(name, paint.accent)
    const material = new THREE.SpriteMaterial({
      map: texture,
      transparent: true,
      depthWrite: false,
      depthTest: true,
      opacity: 0.95,
    })
    nameplate = new THREE.Sprite(material)
    nameplate.position.set(0, 2.02, 0)
    nameplate.scale.set(3.7, 0.77, 1)
    group.add(nameplate)
  }

  // 车身下方的软阴影（单独的平面，不让它跟着车身俯仰）
  const shadowMaterial = new THREE.MeshBasicMaterial({
    map: createShadowTextureForCar(),
    transparent: true,
    opacity: 0.64,
    depthWrite: false,
    color: '#000000',
  })
  const shadow = new THREE.Mesh(new THREE.PlaneGeometry(2.8, 5.2), shadowMaterial)
  shadow.rotation.x = -Math.PI / 2
  shadow.position.y = 0.015

  group.traverse((child) => {
    if ((child as THREE.Mesh).isMesh) {
      child.frustumCulled = false
    }
  })

  return { group, shadow, frontPivots, wheelSpinners, brakeMaterial, flameGroup, nameplate }
}

let sharedShadowTexture: THREE.CanvasTexture | null = null

/** 延迟创建一张共享的椭圆阴影贴图，避免每辆车都生成一张相同画布 */
function createShadowTextureForCar(): THREE.CanvasTexture {
  if (sharedShadowTexture) return sharedShadowTexture
  const canvas = document.createElement('canvas')
  canvas.width = 128
  canvas.height = 128
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('浏览器不支持 2D Canvas')
  const gradient = ctx.createRadialGradient(64, 64, 3, 64, 64, 62)
  gradient.addColorStop(0, 'rgba(0,0,0,0.7)')
  gradient.addColorStop(0.55, 'rgba(0,0,0,0.45)')
  gradient.addColorStop(1, 'rgba(0,0,0,0)')
  ctx.fillStyle = gradient
  ctx.fillRect(0, 0, 128, 128)
  const texture = new THREE.CanvasTexture(canvas)
  texture.colorSpace = THREE.NoColorSpace
  sharedShadowTexture = texture
  return texture
}

/** 回到无地图时释放共享阴影（场景 dispose 只需要调用一次） */
export function disposeRacingCarSharedResources(): void {
  sharedShadowTexture?.dispose()
  sharedShadowTexture = null
}
