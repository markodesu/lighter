import * as THREE from 'three'
import { FILTER_WORDS, LAST_MESSAGE, MESSAGES, NAME, PAPER_WORDS, SMOKE_WORDS } from './words.js'

// ── Cigarette dimensions (lies along the X axis, filter at -X, ember at +X)
const LENGTH = 8.4
const RADIUS = 0.62
const FILTER = 2.1
const ROWS = 15
const TIP = LENGTH / 2
const FILTER_EDGE = -TIP + FILTER
const BURN_START = TIP - 0.3 // where the ember sits once lit
const BURN_END = FILTER_EDGE + 0.45
const ASH_LENGTH = 0.75 // ash longer than this falls off
const BURN_SPEED = 0.4 // units per second while inhaling
const MIN_DRAG = 1 // seconds, so a quick tap still counts
const MAX_DRAG = 2.4

const FONT = (px) => `800 ${px}px "Sofia Sans Extra Condensed Variable", sans-serif`
const EM = 96 // atlas font size in px
const CELL = 128 // atlas row height in px

const rgb = (hex) => [(hex >> 16) / 255, ((hex >> 8) & 255) / 255, (hex & 255) / 255]
const PAPER = [0xfff8ea, 0xf4ecdc, 0xd9d2c6].map(rgb)
const CORK = [0xf0a85c, 0xe39a4f, 0xc97f38].map(rgb)
const GOLD = rgb(0xffd58a)

const clamp01 = (v) => Math.min(1, Math.max(0, v))

// ── Every unique word is drawn once into a single texture ────────────────
function buildAtlas(words, anisotropy) {
  const measure = document.createElement('canvas').getContext('2d')
  measure.font = FONT(EM)
  const size = 2048
  const cells = new Map()
  let x = 0
  let y = 0
  for (const word of new Set(words)) {
    const w = Math.min(size, Math.ceil(measure.measureText(word).width) + 12)
    if (x + w > size) { x = 0; y += CELL }
    cells.set(word, { x, y, w })
    x += w
  }
  const height = THREE.MathUtils.ceilPowerOfTwo(y + CELL)
  const canvas = document.createElement('canvas')
  canvas.width = size
  canvas.height = height
  const ctx = canvas.getContext('2d')
  ctx.font = FONT(EM)
  ctx.fillStyle = '#fff'
  ctx.textBaseline = 'middle'
  for (const [word, c] of cells) {
    ctx.fillText(word, c.x + 6, c.y + CELL / 2, size - 12)
    Object.assign(c, {
      u0: c.x / size, u1: (c.x + c.w) / size,
      v0: 1 - (c.y + CELL) / height, v1: 1 - c.y / height,
    })
  }
  const texture = new THREE.CanvasTexture(canvas)
  texture.anisotropy = anisotropy
  return { texture, cells }
}

// ── The cigarette: one geometry, one curved patch per word ───────────────
function buildCigarette(cells) {
  const a = { position: [], normal: [], uv: [], aCenter: [], aColor: [], aSeed: [] }
  const index = []
  const words = [] // vertex range + position of each word, used to drop ash

  // place(s, t) maps s,t in [-.5,.5] to { p, n }
  const addPatch = (word, color, place, segS, segT) => {
    const c = cells.get(word)
    const first = a.position.length / 3
    const center = place(0, 0).p
    const seed = [Math.random(), Math.random(), Math.random()]
    for (let j = 0; j <= segT; j++) {
      for (let i = 0; i <= segS; i++) {
        const s = i / segS
        const t = j / segT
        const { p, n } = place(s - 0.5, t - 0.5)
        a.position.push(...p)
        a.normal.push(...n)
        a.uv.push(c.u0 + (c.u1 - c.u0) * s, c.v0 + (c.v1 - c.v0) * t)
        a.aCenter.push(...center)
        a.aColor.push(...color)
        a.aSeed.push(...seed)
      }
    }
    const w = segS + 1
    for (let j = 0; j < segT; j++) {
      for (let i = 0; i < segS; i++) {
        const k = first + j * w + i
        index.push(k, k + 1, k + w, k + 1, k + w + 1, k + w)
      }
    }
    words.push({ first, count: a.position.length / 3 - first, x: center[0], fallen: false })
  }

  // A point on the paper. Rows increase clockwise so text reads the right way up.
  const surface = (x, angle) => {
    const n = [0, Math.sin(angle), Math.cos(angle)]
    return { p: [x, n[1] * RADIUS, n[2] * RADIUS], n }
  }

  const rowHeight = (Math.PI * 2 * RADIUS) / ROWS
  const unit = (rowHeight * 1.02) / EM // world size of one atlas pixel
  const gap = 0.07

  const fillRow = (list, colors, angle, x0, x1) => {
    const row = []
    let used = 0
    let bag = []
    let misses = 0
    while (misses < list.length * 2) {
      if (!bag.length) bag = [...list].sort(() => Math.random() - 0.5)
      const word = bag.pop()
      const w = cells.get(word).w * unit
      if (row.includes(word) || used + w + gap > (x1 - x0) * 1.04) { misses++; continue }
      row.push(word)
      used += w + gap
    }
    const stretch = Math.min(1.35, (x1 - x0) / used) // justify the row edge to edge
    let x = x0
    for (const word of row) {
      const w = cells.get(word).w * unit * stretch
      const xc = x + w / 2
      const h = CELL * unit
      const color = colors[Math.floor(Math.random() * colors.length)]
      addPatch(word, color, (s, t) => surface(xc + s * w, angle + (t * h) / RADIUS), Math.max(2, Math.ceil(w / 0.2)), 3)
      x += w + gap * stretch
    }
  }

  for (let r = 0; r < ROWS; r++) {
    const angle = (r / ROWS) * Math.PI * 2
    fillRow(FILTER_WORDS, CORK, angle, -TIP, FILTER_EDGE - 0.16)
    fillRow(PAPER_WORDS, PAPER, angle, FILTER_EDGE + 0.16, TIP)
  }

  // His name stamped around the join, like the brand on a real one.
  const nameWidth = cells.get(NAME).w * unit
  const repeats = Math.max(1, Math.floor((Math.PI * 2 * RADIUS) / (nameWidth + 0.12)))
  for (let i = 0; i < repeats; i++) {
    const mid = (i / repeats) * Math.PI * 2
    addPatch(NAME, GOLD, (s, t) => surface(FILTER_EDGE - t * CELL * unit, mid + (s * nameWidth) / RADIUS), 10, 1)
  }

  // Filter end: a sunflower spiral of little plus signs.
  for (let i = 0; i < 60; i++) {
    const r = Math.sqrt((i + 0.5) / 60) * RADIUS * 0.93
    const th = i * 2.39996
    const w = cells.get('+').w * unit * 0.75
    const h = CELL * unit * 0.75
    addPatch('+', CORK[i % 3], (s, t) => ({
      p: [-TIP, Math.sin(th) * r + t * h, Math.cos(th) * r + s * w], n: [-1, 0, 0],
    }), 1, 1)
  }

  const g = new THREE.BufferGeometry()
  for (const [name, data] of Object.entries(a)) {
    g.setAttribute(name, new THREE.Float32BufferAttribute(data, name === 'uv' ? 2 : 3))
  }
  g.setAttribute('aDetach', new THREE.Float32BufferAttribute(new Float32Array(a.position.length / 3).fill(-1), 1))
  g.setIndex(index)
  return { geometry: g, words }
}

const wordVertex = /* glsl */ `
  attribute vec3 aCenter, aColor, aSeed;
  attribute float aDetach;
  uniform float uTime, uAssemble, uBurn;
  varying vec2 vUv;
  varying vec3 vColor;
  varying float vD, vAlpha, vFacing;

  mat3 rot(vec3 k, float a) {
    float c = cos(a), s = sin(a), i = 1.0 - c;
    return mat3(
      c + k.x*k.x*i,     k.y*k.x*i + k.z*s, k.z*k.x*i - k.y*s,
      k.x*k.y*i - k.z*s, c + k.y*k.y*i,     k.z*k.y*i + k.x*s,
      k.x*k.z*i + k.y*s, k.y*k.z*i - k.x*s, c + k.z*k.z*i);
  }

  void main() {
    vUv = uv;
    vColor = aColor;
    vD = position.x - uBurn;

    // intro: words tumble in from everywhere and lock into place
    float p = clamp(uAssemble * 1.7 - aSeed.x * 0.7, 0.0, 1.0);
    p = 1.0 - pow(1.0 - p, 4.0);
    vec3 dir = normalize(aSeed - 0.5 + 0.001);
    vec3 centre = mix(aCenter + dir * (5.0 + 5.0 * aSeed.y), aCenter, p);
    float spin = (1.0 - p) * 5.0;

    // ash: once detached, tumble down and fade
    float fall = aDetach < 0.0 ? 0.0 : uTime - aDetach;
    spin += fall * (1.0 + 2.0 * aSeed.z);

    mat3 r = rot(dir, spin);
    vec4 world = modelMatrix * vec4(centre + r * (position - aCenter), 1.0);
    world.y -= fall * fall * (0.6 + 0.5 * aSeed.y);
    world.x += sin(fall * 2.0 + aSeed.x * 6.28) * 0.25 * min(fall, 1.0);

    vec3 n = normalize(mat3(modelMatrix) * (r * normal));
    vFacing = dot(n, normalize(cameraPosition - world.xyz));
    vAlpha = smoothstep(0.0, 0.25, p) * (1.0 - smoothstep(0.7, 2.2, fall));
    gl_Position = projectionMatrix * viewMatrix * world;
  }`

const wordFragment = /* glsl */ `
  uniform sampler2D uAtlas;
  uniform float uTime, uLit, uHeat, uDim;
  varying vec2 vUv;
  varying vec3 vColor;
  varying float vD, vAlpha, vFacing;

  void main() {
    float mask = texture2D(uAtlas, vUv).a;
    float ash = smoothstep(0.0, 0.14, vD) * uLit;
    float scorch = smoothstep(-0.32, -0.04, vD) * uLit;
    vec3 col = mix(vColor, vec3(0.36, 0.20, 0.13), scorch * 0.8);
    col = mix(col, vec3(0.56, 0.57, 0.60), ash);

    float flicker = 0.88 + 0.12 * sin(uTime * 7.0 + vD * 20.0);
    float reach = mix(0.10, 0.24, uHeat);
    float glow = exp(-vD * vD / (reach * reach)) * uLit * flicker;
    col = mix(col, mix(vec3(1.0, 0.27, 0.06), vec3(1.0, 0.80, 0.38), uHeat * glow), min(1.0, glow * 1.3));

    // round it off: bright facing you, dark at the edges, faint on the far side
    float shade = vFacing > 0.0 ? 0.38 + 0.62 * smoothstep(0.0, 0.75, vFacing) : 0.17;
    shade = max(shade, glow * 0.85);
    gl_FragColor = vec4(col, mask * vAlpha * shade * uDim);
    if (gl_FragColor.a < 0.01) discard;
  }`

// ── Idle smoke: small words curling up off the ember ─────────────────────
function buildSmoke(cells, count) {
  const g = new THREE.InstancedBufferGeometry()
  const plane = new THREE.PlaneGeometry(1, 1)
  g.index = plane.index
  g.setAttribute('position', plane.attributes.position)
  g.setAttribute('uv', plane.attributes.uv)
  const rect = []
  const info = []
  for (let i = 0; i < count; i++) {
    const c = cells.get(SMOKE_WORDS[i % SMOKE_WORDS.length])
    rect.push(c.u0, c.v0, c.u1, c.v1)
    info.push(c.w / CELL, i / count, Math.random())
  }
  g.setAttribute('aRect', new THREE.InstancedBufferAttribute(new Float32Array(rect), 4))
  g.setAttribute('aInfo', new THREE.InstancedBufferAttribute(new Float32Array(info), 3))
  g.instanceCount = count
  return g
}

const smokeVertex = /* glsl */ `
  attribute vec4 aRect;
  attribute vec3 aInfo;
  uniform float uTime, uLit;
  uniform vec3 uEmit, uTrail;
  varying vec2 vUv;
  varying float vAlpha;
  void main() {
    vUv = mix(aRect.xy, aRect.zw, uv);
    float age = fract(uTime * 0.075 + aInfo.y);
    float wave = age * 7.0 - uTime * 0.5;
    vec3 p = mix(uEmit, uTrail, age);
    p.y += 0.15 + age * 5.2;
    p.x += sin(wave) * age * 0.9 + (aInfo.z - 0.5) * age * 1.6;
    p.z += cos(wave * 0.8) * age * 0.7;
    float size = 0.13 + age * 0.26;
    float tilt = sin(wave + aInfo.z * 6.28) * 0.5;
    vec2 q = position.xy * vec2(aInfo.x, 1.0) * size;
    q = mat2(cos(tilt), sin(tilt), -sin(tilt), cos(tilt)) * q;
    vec4 mv = viewMatrix * vec4(p, 1.0);
    mv.xy += q;
    vAlpha = smoothstep(0.0, 0.1, age) * pow(1.0 - age, 1.3) * 0.75 * uLit;
    gl_Position = projectionMatrix * mv;
  }`

const smokeFragment = /* glsl */ `
  uniform sampler2D uAtlas;
  uniform float uDim;
  varying vec2 vUv;
  varying float vAlpha;
  void main() {
    gl_FragColor = vec4(0.80, 0.84, 0.92, texture2D(uAtlas, vUv).a * vAlpha * uDim);
  }`

// ── Exhale: smoke made of 0s and 1s that settles into a message ──────────
//    (the bits really are the message, in UTF-8)
const MAX_BITS = 5200

function bitTexture() {
  const c = document.createElement('canvas')
  c.width = 128
  c.height = 64
  const ctx = c.getContext('2d')
  ctx.font = FONT(68)
  ctx.fillStyle = '#fff'
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.fillText('0', 32, 34)
  ctx.fillText('1', 96, 34)
  const t = new THREE.CanvasTexture(c)
  t.flipY = false
  return t
}

function sampleMessage([big, small]) {
  const W = 1000
  const H = 420
  const c = document.createElement('canvas')
  c.width = W
  c.height = H
  const ctx = c.getContext('2d', { willReadFrequently: true })
  ctx.fillStyle = '#fff'
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  const fit = (text, max) => {
    ctx.font = FONT(100)
    return Math.min(max, (100 * (W - 30)) / ctx.measureText(text).width)
  }
  const s1 = fit(big, 235)
  const s2 = fit(small, 135)
  const total = s1 + s2 * 0.95
  ctx.font = FONT(s1)
  ctx.fillText(big, W / 2, H / 2 - total / 2 + s1 / 2)
  ctx.font = FONT(s2)
  ctx.fillText(small, W / 2, H / 2 + total / 2 - s2 / 2)
  const data = ctx.getImageData(0, 0, W, H).data
  let step = 5
  let pts
  do {
    pts = []
    for (let y = 0; y < H; y += step) {
      for (let x = 0; x < W; x += step) {
        if (data[(y * W + x) * 4 + 3] > 120) pts.push((x - W / 2) / W, -(y - H / 2) / W)
      }
    }
    step++
  } while (pts.length / 2 > MAX_BITS)
  return { pts, step: (step - 1) / W }
}

const bitVertex = /* glsl */ `
  attribute vec2 aTarget;
  attribute vec3 aSeed;
  attribute float aBit;
  uniform float uT, uWidth, uPointPx, uTime;
  uniform vec3 uMouth, uCentre;
  varying float vBit, vAlpha;
  void main() {
    vBit = aBit;
    float t = clamp((uT - aSeed.x * 0.7) / 1.5, 0.0, 1.0);
    float e = 1.0 - pow(1.0 - t, 3.0);
    vec3 target = uCentre + vec3(aTarget * uWidth, 0.0);
    vec3 p = mix(uMouth, target, e);
    float loose = sin(e * 3.14159);
    p += vec3(sin(aSeed.y * 6.28 + uT * 2.0), cos(aSeed.z * 6.28 + uT * 1.6) + 0.4, aSeed.y - 0.5) * loose * 0.9;
    p.y += sin(uTime * 1.3 + target.x * 1.2) * 0.03 * e;

    float out_ = clamp((uT - 5.2 - aSeed.y * 0.8) / 1.8, 0.0, 1.0);
    p += vec3((aSeed.x - 0.5) * 1.8 + sin(p.y * 2.0 + uTime) * 0.5, 1.6 + aSeed.z, 0.0) * out_ * out_;
    vAlpha = smoothstep(0.0, 0.15, t) * (1.0 - out_) * (0.7 + 0.3 * aSeed.z);
    gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0);
    gl_PointSize = uPointPx * (1.0 + (1.0 - e) * 0.8 + out_);
  }`

const bitFragment = /* glsl */ `
  uniform sampler2D uBits;
  uniform float uGain;
  varying float vBit, vAlpha;
  void main() {
    vec2 uv = vec2((gl_PointCoord.x + vBit) * 0.5, gl_PointCoord.y);
    gl_FragColor = vec4(0.96, 0.97, 1.0, min(1.0, texture2D(uBits, uv).a * uGain) * vAlpha);
  }`

function glowTexture() {
  const c = document.createElement('canvas')
  c.width = c.height = 128
  const ctx = c.getContext('2d')
  const g = ctx.createRadialGradient(64, 64, 0, 64, 64, 64)
  g.addColorStop(0, 'rgba(255,150,60,1)')
  g.addColorStop(0.25, 'rgba(255,90,30,.5)')
  g.addColorStop(1, 'rgba(255,70,20,0)')
  ctx.fillStyle = g
  ctx.fillRect(0, 0, 128, 128)
  const t = new THREE.CanvasTexture(c)
  t.colorSpace = THREE.SRGBColorSpace
  return t
}

// ─────────────────────────────────────────────────────────────────────────
export async function createScene(canvas, { onPhase, onMessage }) {
  const atlasWords = [NAME, '+', ...PAPER_WORDS, ...FILTER_WORDS, ...SMOKE_WORDS]
  const everything = [...atlasWords, ...MESSAGES.flat(), ...LAST_MESSAGE, '01'].join('')
  await document.fonts.load(FONT(EM), everything)

  const calm = matchMedia('(prefers-reduced-motion: reduce)').matches
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true })
  const scene = new THREE.Scene()
  const camera = new THREE.PerspectiveCamera(32, 1, 0.1, 100)

  const { texture: atlas, cells } = buildAtlas(atlasWords, renderer.capabilities.getMaxAnisotropy())
  const { geometry, words } = buildCigarette(cells)

  const u = {
    uAtlas: { value: atlas }, uTime: { value: 0 }, uAssemble: { value: calm ? 1 : 0 },
    uBurn: { value: TIP + 1 }, uLit: { value: 0 }, uHeat: { value: 0 }, uDim: { value: 1 },
    uEmit: { value: new THREE.Vector3() }, uTrail: { value: new THREE.Vector3() },
  }

  // tilt (screen angle) > orbit (your drag) > roll (constant spin)
  const tilt = new THREE.Group()
  const orbit = new THREE.Group()
  const roll = new THREE.Group()
  scene.add(tilt)
  tilt.add(orbit)
  orbit.add(roll)

  const wordMaterial = (side) => new THREE.ShaderMaterial({
    uniforms: u, vertexShader: wordVertex, fragmentShader: wordFragment,
    side, transparent: true, depthWrite: false, depthTest: false,
  })
  ;[THREE.BackSide, THREE.FrontSide].forEach((side, i) => {
    const mesh = new THREE.Mesh(geometry, wordMaterial(side))
    mesh.frustumCulled = false
    mesh.renderOrder = i * 2 // far side first, ember glow between, near side last
    roll.add(mesh)
  })

  const glow = new THREE.Sprite(new THREE.SpriteMaterial({
    map: glowTexture(), blending: THREE.AdditiveBlending, transparent: true, depthWrite: false, depthTest: false,
  }))
  glow.renderOrder = 1
  roll.add(glow)

  const smoke = new THREE.Mesh(buildSmoke(cells, 34), new THREE.ShaderMaterial({
    uniforms: u, vertexShader: smokeVertex, fragmentShader: smokeFragment,
    transparent: true, depthWrite: false, depthTest: false,
  }))
  smoke.frustumCulled = false
  smoke.renderOrder = 3
  scene.add(smoke)

  const bu = {
    uBits: { value: bitTexture() }, uT: { value: 0 }, uTime: u.uTime, uWidth: { value: 1 },
    uPointPx: { value: 6 }, uGain: { value: 1 }, uMouth: { value: new THREE.Vector3() }, uCentre: { value: new THREE.Vector3() },
  }
  const bitGeometry = new THREE.BufferGeometry()
  bitGeometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array(MAX_BITS * 3), 3))
  bitGeometry.setAttribute('aTarget', new THREE.BufferAttribute(new Float32Array(MAX_BITS * 2), 2))
  bitGeometry.setAttribute('aBit', new THREE.BufferAttribute(new Float32Array(MAX_BITS), 1))
  bitGeometry.setAttribute('aSeed', new THREE.BufferAttribute(new Float32Array(MAX_BITS * 3).map(Math.random), 3))
  const bits = new THREE.Points(bitGeometry, new THREE.ShaderMaterial({
    uniforms: bu, vertexShader: bitVertex, fragmentShader: bitFragment,
    transparent: true, depthWrite: false, depthTest: false,
  }))
  bits.frustumCulled = false
  bits.renderOrder = 4
  bits.visible = false
  scene.add(bits)

  // ── layout ──────────────────────────────────────────────────────────────
  let bitStep = 0.005
  const sizePoints = () => {
    const d = camera.position.z - bu.uCentre.value.z
    const pxPerUnit = renderer.domElement.height / (2 * d * Math.tan((camera.fov * Math.PI) / 360))
    bu.uPointPx.value = Math.max(2, bitStep * bu.uWidth.value * pxPerUnit * 1.5)
    bu.uGain.value = THREE.MathUtils.clamp(14 / bu.uPointPx.value, 1.2, 3.5) // tiny bits need a boost to read
  }
  const resize = () => {
    const w = canvas.clientWidth
    const h = canvas.clientHeight
    if (!w || !h) return
    renderer.setPixelRatio(Math.min(devicePixelRatio, 2))
    renderer.setSize(w, h, false)
    camera.aspect = w / h
    const portrait = clamp01((1.25 - camera.aspect) / 0.6)
    tilt.rotation.z = THREE.MathUtils.lerp(0.14, 1.02, portrait)
    // pull the camera back until the whole cigarette fits both ways
    const halfW = (LENGTH / 2) * Math.cos(tilt.rotation.z) + 0.9
    const halfH = (LENGTH / 2) * Math.sin(tilt.rotation.z) + 2.1
    const tan = Math.tan((camera.fov * Math.PI) / 360)
    camera.position.z = Math.max(halfH / tan, halfW / (tan * camera.aspect))
    camera.updateProjectionMatrix()
    const viewH = camera.position.z * tan
    tilt.position.y = -viewH * THREE.MathUtils.lerp(0.3, 0.06, portrait)
    bu.uCentre.value.set(0, viewH * THREE.MathUtils.lerp(0.42, 0.36, portrait), 1)
    bu.uWidth.value = Math.min(viewH * 1.75, viewH * camera.aspect * 2 * 0.84)
    sizePoints()
  }
  const observer = new ResizeObserver(resize)
  observer.observe(canvas)
  resize()

  // ── drag to turn ────────────────────────────────────────────────────────
  let grab = null
  let yaw = 0
  let pitch = 0
  let vYaw = 0
  let vPitch = 0
  const down = (e) => {
    grab = { x: e.clientX, y: e.clientY }
    canvas.setPointerCapture(e.pointerId)
  }
  const move = (e) => {
    if (!grab) return
    vYaw = (e.clientX - grab.x) * 0.008
    vPitch = (e.clientY - grab.y) * 0.008
    yaw += vYaw
    pitch += vPitch
    grab = { x: e.clientX, y: e.clientY }
  }
  const up = () => { grab = null }
  canvas.addEventListener('pointerdown', down)
  canvas.addEventListener('pointermove', move)
  canvas.addEventListener('pointerup', up)
  canvas.addEventListener('pointercancel', up)

  // ── smoking ─────────────────────────────────────────────────────────────
  let phase = 'loading'
  let burn = BURN_START
  let held = 0
  let wantsOut = false
  let turn = 0
  let exhaleAt = -1
  const setPhase = (p) => { phase = p; onPhase(p) }

  const say = (message) => {
    const { pts, step } = sampleMessage(message)
    const n = pts.length / 2
    const bytes = new TextEncoder().encode(message.join(' '))
    const bit = bitGeometry.attributes.aBit
    bitGeometry.attributes.aTarget.array.set(pts)
    for (let i = 0; i < n; i++) bit.array[i] = (bytes[(i >> 3) % bytes.length] >> (7 - (i & 7))) & 1
    bitGeometry.attributes.aTarget.needsUpdate = true
    bit.needsUpdate = true
    bitGeometry.setDrawRange(0, n)
    bitStep = step
    sizePoints()
    bu.uMouth.value.set(-TIP - 0.3, 0, 0).applyMatrix4(roll.matrixWorld)
    bits.visible = true
    exhaleAt = u.uTime.value
    onMessage(message.join(', '))
  }

  const dropAsh = (all) => {
    const detach = geometry.attributes.aDetach
    let changed = false
    for (const w of words) {
      if (w.fallen || (!all && w.x < burn + ASH_LENGTH) || w.x < burn) continue
      w.fallen = true
      detach.array.fill(u.uTime.value + Math.random() * 0.3, w.first, w.first + w.count)
      changed = true
    }
    if (changed) detach.needsUpdate = true
  }

  const finishDrag = () => {
    wantsOut = false
    if (burn <= BURN_END) {
      dropAsh(true)
      say(LAST_MESSAGE)
      setPhase('done')
    } else {
      say(MESSAGES[turn++ % MESSAGES.length])
      setPhase('exhaling')
    }
  }

  const inhale = () => {
    if (phase !== 'ready' && phase !== 'exhaling') return
    held = 0
    wantsOut = false
    // clear any message that is still hanging in the air
    if (exhaleAt >= 0) exhaleAt = Math.min(exhaleAt, u.uTime.value - 5.2)
    setPhase('inhaling')
  }
  const exhale = () => { if (phase === 'inhaling') wantsOut = true }

  const relight = () => {
    if (phase !== 'done') return
    for (const w of words) w.fallen = false
    geometry.attributes.aDetach.array.fill(-1)
    geometry.attributes.aDetach.needsUpdate = true
    burn = BURN_START
    turn = 0
    u.uLit.value = 0
    u.uAssemble.value = calm ? 1 : 0
    if (exhaleAt >= 0) exhaleAt = Math.min(exhaleAt, u.uTime.value - 5.2)
    setPhase('loading')
  }

  // ── loop ────────────────────────────────────────────────────────────────
  let last = performance.now()
  const damp = THREE.MathUtils.damp
  const tick = (now) => {
    const dt = Math.min(0.05, Math.max(0, (now - last) / 1000))
    last = now
    const time = (u.uTime.value += dt)

    if (u.uAssemble.value < 1) u.uAssemble.value = Math.min(1, u.uAssemble.value + dt / 3.2)
    else if (u.uLit.value < 1) {
      u.uLit.value = Math.min(1, u.uLit.value + dt / 0.9)
      if (u.uLit.value === 1 && phase === 'loading') setPhase('ready')
    }

    if (phase === 'inhaling') {
      held += dt
      burn = Math.max(BURN_END, burn - BURN_SPEED * dt)
      dropAsh(false)
      if ((wantsOut && held >= MIN_DRAG) || held >= MAX_DRAG || burn <= BURN_END) finishDrag()
    }
    u.uBurn.value = burn
    const heat = phase === 'inhaling' ? 1 : phase === 'done' ? 0 : 0.25
    u.uHeat.value = damp(u.uHeat.value, heat, 5, dt)
    if (phase === 'done') u.uLit.value = Math.max(0.25, u.uLit.value) // stays warm

    if (exhaleAt >= 0) {
      bu.uT.value = time - exhaleAt
      if (bu.uT.value > 8) {
        exhaleAt = -1
        bits.visible = false
        if (phase === 'exhaling') setPhase('ready')
      }
    }
    const talking = exhaleAt >= 0 && bu.uT.value < 5.6
    u.uDim.value = damp(u.uDim.value, talking ? 0.26 : 1, 3, dt)

    if (!grab) {
      vYaw *= Math.exp(-3 * dt)
      vPitch *= Math.exp(-3 * dt)
      yaw += vYaw
      pitch += vPitch
      // ease back to the nearest readable side
      const home = Math.round(yaw / (Math.PI * 2)) * Math.PI * 2
      const homeP = Math.round(pitch / (Math.PI * 2)) * Math.PI * 2
      yaw = damp(yaw, home, 0.7, dt)
      pitch = damp(pitch, homeP, 0.7, dt)
    }
    const sway = calm ? 0 : Math.sin(time * 0.45) * 0.42
    orbit.rotation.set(pitch, yaw + sway, 0)
    roll.rotation.x += dt * (calm ? 0.06 : 0.28)

    glow.position.x = burn
    const pulse = 1 + Math.sin(time * 7) * 0.04
    glow.scale.setScalar((1.5 + u.uHeat.value * 2.4) * pulse)
    glow.material.opacity = u.uLit.value * (0.25 + u.uHeat.value * 0.55) * (phase === 'done' ? 0.4 : 1) * u.uDim.value

    scene.updateMatrixWorld()
    u.uEmit.value.set(burn + 0.1, 0, 0).applyMatrix4(roll.matrixWorld)
    if (time < 0.2) u.uTrail.value.copy(u.uEmit.value)
    u.uTrail.value.lerp(u.uEmit.value, 1 - Math.exp(-0.8 * dt))
    renderer.render(scene, camera)
  }
  renderer.setAnimationLoop(tick)

  return {
    inhale, exhale, relight,
    dispose() {
      renderer.setAnimationLoop(null)
      observer.disconnect()
      canvas.removeEventListener('pointerdown', down)
      canvas.removeEventListener('pointermove', move)
      canvas.removeEventListener('pointerup', up)
      canvas.removeEventListener('pointercancel', up)
      scene.traverse((o) => { o.geometry?.dispose(); o.material?.map?.dispose(); o.material?.dispose() })
      atlas.dispose()
      bu.uBits.value.dispose()
      renderer.dispose()
    },
  }
}
