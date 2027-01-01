// Clouds.jsx — cinematic sky: a cloud deck baked into a texture plus moving
// cloud shadows on the ground.
//
// Two pieces live here:
//   1. SkyDome — a large sphere (BackSide, depthWrite/depthTest off) that
//      renders the sky gradient (zenith/horizon), a soft sun glow and a soft
//      cloud deck, all tinted by the time-of-day uniform. The cloud mask is a
//      baked, tiling fbm texture sampled per pixel, which keeps coverage
//      predictable and never turns the sky solid black. The dome follows the
//      camera every frame so it always surrounds the view.
//   2. CloudShadows — a low-resolution procedural cloud-density texture
//      (generated on a canvas) projected onto the ground along the sun
//      direction. This casts slowly moving soft shadows.

import { useEffect, useMemo, useRef } from 'react'
import * as THREE from 'three'
import { useFrame } from '@react-three/fiber'
import { useSettings } from '../store/settings.js'

// Time-of-day color palette. Returns sky zenith/horizon colors and sun
// color for a given t in [0,1]: 0=sunrise, 0.5=noon, 1=sunset.
function skyColors(t) {
  const zenithDay = new THREE.Color('#2a72cf')
  const zenithNoon = new THREE.Color('#2f82e0')
  const zenithSun = new THREE.Color('#424c8a')
  const horizonDay = new THREE.Color('#bcd6f2')
  const horizonSun = new THREE.Color('#eea97a')
  const sunWarm = new THREE.Color('#ffd9a0')
  const sunNoon = new THREE.Color('#fff6e6')
  // 1 at noon, 0 at sunrise/sunset.
  const noonWeight = 1 - Math.abs(t - 0.5) * 2
  const zenith = new THREE.Color().lerpColors(zenithSun, zenithNoon, noonWeight)
  zenith.lerp(zenithDay, (1 - noonWeight) * 0.35)
  const horizon = new THREE.Color().lerpColors(horizonSun, horizonDay, noonWeight)
  const sun = new THREE.Color().lerpColors(sunWarm, sunNoon, noonWeight)
  return { zenith, horizon, sun }
}

// Sun direction from time-of-day. 0=sunrise (east, low), 0.5=noon (high),
// 1=sunset (west, low). Returns a unit vector pointing toward the sun.
function sunDirection(t) {
  const elevation = Math.sin(Math.PI * t) // 0 at ends, 1 at noon
  const azimuth = -Math.PI / 2 + Math.PI * t // east -> west
  const horiz = Math.cos(elevation * Math.PI / 2)
  const v = new THREE.Vector3(
    Math.cos(azimuth) * horiz,
    Math.max(Math.sin(elevation * Math.PI / 2), 0.06),
    Math.sin(azimuth) * horiz
  ).normalize()
  return v
}

// --- Baked sky cloud mask ---------------------------------------------------

// A tiling, contrast-shaped fbm mask (0 = clear sky, 1 = thick cloud) baked on
// a canvas once. The sky shader samples it on a virtual cloud plane, which is
// far cheaper and much more predictable than evaluating 3D noise per pixel.
function makeSkyCloudTexture(size = 512) {
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = size
  const ctx = canvas.getContext('2d')
  const img = ctx.createImageData(size, size)
  const data = img.data

  const hash = (x, y) => {
    const s = Math.sin(x * 127.1 + y * 311.7) * 43758.5453
    return s - Math.floor(s)
  }
  const vnoise = (x, y) => {
    const xi = Math.floor(x)
    const yi = Math.floor(y)
    const xf = x - xi
    const yf = y - yi
    const u = xf * xf * (3 - 2 * xf)
    const v = yf * yf * (3 - 2 * yf)
    const a = hash(xi, yi)
    const b = hash(xi + 1, yi)
    const c = hash(xi, yi + 1)
    const d = hash(xi + 1, yi + 1)
    return a * (1 - u) * (1 - v) + b * u * (1 - v) + c * (1 - u) * v + d * u * v
  }
  const fbm = (x, y) => {
    let val = 0
    let amp = 0.5
    let freq = 1
    for (let i = 0; i < 5; i++) {
      val += amp * vnoise(x * freq, y * freq)
      freq *= 2
      amp *= 0.5
    }
    return val
  }
  const smoothstep = (a, b, x) => {
    const t = Math.max(0, Math.min(1, (x - a) / (b - a)))
    return t * t * (3 - 2 * t)
  }

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      // Two scales of noise make puffier clusters with wispy edges.
      const base = fbm(x * 0.012, y * 0.012)
      const detail = fbm(x * 0.035 + 40, y * 0.035)
      const mask = smoothstep(0.40, 0.66, base * 0.78 + detail * 0.22)
      const b = Math.floor(mask * 255)
      const idx = (y * size + x) * 4
      data[idx] = b
      data[idx + 1] = b
      data[idx + 2] = b
      data[idx + 3] = 255
    }
  }
  ctx.putImageData(img, 0, 0)

  const tex = new THREE.CanvasTexture(canvas)
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping
  tex.colorSpace = THREE.NoColorSpace
  // No mipmaps: the cloud dome projection produces very large UV derivatives
  // near the horizon, which collapsed every sample to the highest mip level and
  // turned the whole sky into flat grey haze.
  tex.generateMipmaps = false
  tex.minFilter = THREE.LinearFilter
  tex.magFilter = THREE.LinearFilter
  tex.anisotropy = 8
  tex.needsUpdate = true
  return tex
}

// --- Sky dome with texture-baked volumetric clouds ---------------------------

function skyShader() {
  return {
    uniforms: {
      uTime: { value: 0 },
      uTimeOfDay: { value: 0.5 },
      uSunDir: { value: new THREE.Vector3(0, 1, 0) },
      uSunColor: { value: new THREE.Color('#fff6e6') },
      uZenith: { value: new THREE.Color('#2f82e0') },
      uHorizon: { value: new THREE.Color('#bcd6f2') },
      uCloudTop: { value: 2700.0 },
      uCloudScale: { value: 2.4 },
      uCloudTex: { value: null },
      uCloudColor: { value: new THREE.Color('#ffffff') },
    },
    vertexShader: /* glsl */ `
      varying vec3 vDir;
      void main() {
        vec4 worldPos = modelMatrix * vec4(position, 1.0);
        vDir = normalize(worldPos.xyz - cameraPosition);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      varying vec3 vDir;
      uniform float uTime;
      uniform float uTimeOfDay;
      uniform vec3 uSunDir;
      uniform vec3 uSunColor;
      uniform vec3 uZenith;
      uniform vec3 uHorizon;
      uniform float uCloudTop;
      uniform float uCloudScale;
      uniform sampler2D uCloudTex;
      uniform vec3 uCloudColor;

      void main() {
        vec3 rd = normalize(vDir);
        // Blue sky gradient: horizon at rd.y=0, zenith overhead.
        float elev = clamp(rd.y, 0.0, 1.0);
        vec3 sky = mix(uHorizon, uZenith, pow(elev, 0.55));

        // Soft, painterly cloud deck: the view direction is projected onto a
        // cloud dome and sampled from a baked fbm mask.
        vec2 cuv = rd.xz * uCloudScale + vec2(uTime * 0.004, uTime * 0.002);
        float n = texture2D(uCloudTex, cuv).r;
        float cover = n * smoothstep(0.06, 0.18, rd.y);
        float lit = 0.84 + 0.3 * n + 0.08 * max(dot(rd, uSunDir), 0.0);
        vec3 cloudCol = mix(uCloudColor * 0.82, uSunColor, 0.3) * lit;

        // Soft sun disc + halo.
        float sunDot = max(dot(rd, uSunDir), 0.0);
        float sunAmt = pow(sunDot, 420.0) * 0.7;
        float sunHalo = pow(sunDot, 12.0) * 0.12;

        vec3 col = mix(sky, cloudCol, clamp(cover, 0.0, 1.0) * 0.55)
          + uSunColor * (sunAmt + sunHalo);
        // Fade into the horizon below eye level so no seam appears at y=0.
        float below = 1.0 - smoothstep(-0.12, 0.0, rd.y);
        col = mix(col, uHorizon * 0.9, below * 0.45);
        gl_FragColor = vec4(max(col, vec3(0.0)), 1.0);
      }
    `,
  }
}

function SkyDome() {
  const { timeOfDay, cloudNoiseScale } = useSettings()
  const meshRef = useRef()
  const matRef = useRef()
  const elapsed = useRef(0)

  // Baked cloud mask, shared by every quality preset.
  const cloudTex = useMemo(() => makeSkyCloudTexture(512), [])
  useEffect(() => () => cloudTex.dispose(), [cloudTex])

  const shader = useMemo(() => {
    const sh = skyShader()
    sh.uniforms.uCloudTex.value = cloudTex
    return sh
  }, [cloudTex])

  useFrame((state) => {
    const mat = matRef.current
    // Keep the dome centered on the camera so it always surrounds the view.
    if (meshRef.current) meshRef.current.position.copy(state.camera.position)
    if (!mat) return
    elapsed.current += state.delta
    const colors = skyColors(timeOfDay)
    mat.uniforms.uTime.value = elapsed.current
    mat.uniforms.uTimeOfDay.value = timeOfDay
    mat.uniforms.uSunColor.value.copy(colors.sun)
    mat.uniforms.uZenith.value.copy(colors.zenith)
    mat.uniforms.uHorizon.value.copy(colors.horizon)
    mat.uniforms.uSunDir.value.copy(sunDirection(timeOfDay))
    // cloudNoiseScale is a preset multiplier (0.7..1.1) on the base world scale.
    mat.uniforms.uCloudScale.value = 2.4 * cloudNoiseScale
  })

  return (
    <mesh ref={meshRef} scale={1} frustumCulled={false} renderOrder={-1000}>
      <sphereGeometry args={[10000, 32, 16]} />
      <shaderMaterial
        ref={matRef}
        uniforms={shader.uniforms}
        vertexShader={shader.vertexShader}
        fragmentShader={shader.fragmentShader}
        side={THREE.BackSide}
        depthWrite={false}
        depthTest={false}
        toneMapped={false}
      />
    </mesh>
  )
}

// --- Ground cloud shadows ---------------------------------------------------

// Generate a low-resolution cloud-density texture on a canvas (procedural
// fbm). Grayscale; whiter = thicker cloud. Tiled across the ground.
function makeCloudTexture(size = 256) {
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = size
  const ctx = canvas.getContext('2d')
  const img = ctx.createImageData(size, size)
  const data = img.data

  const hash = (x, y) => {
    const s = Math.sin(x * 127.1 + y * 311.7) * 43758.5453
    return s - Math.floor(s)
  }
  const vnoise = (x, y) => {
    const xi = Math.floor(x)
    const yi = Math.floor(y)
    const xf = x - xi
    const yf = y - yi
    const u = xf * xf * (3 - 2 * xf)
    const v = yf * yf * (3 - 2 * yf)
    const a = hash(xi, yi)
    const b = hash(xi + 1, yi)
    const c = hash(xi, yi + 1)
    const d = hash(xi + 1, yi + 1)
    return a * (1 - u) * (1 - v) + b * u * (1 - v) + c * (1 - u) * v + d * u * v
  }
  const fbm = (x, y) => {
    let val = 0
    let amp = 0.5
    let freq = 1
    for (let i = 0; i < 4; i++) {
      val += amp * vnoise(x * freq, y * freq)
      freq *= 2
      amp *= 0.5
    }
    return val
  }

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const v = fbm(x * 0.04, y * 0.04) * 0.7 +
        fbm(x * 0.09 + 100, y * 0.09) * 0.3
      const b = Math.min(255, Math.floor(v * 255 * 2.2))
      const idx = (y * size + x) * 4
      data[idx] = b
      data[idx + 1] = b
      data[idx + 2] = b
      data[idx + 3] = 255
    }
  }
  ctx.putImageData(img, 0, 0)

  const tex = new THREE.CanvasTexture(canvas)
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping
  tex.anisotropy = 4
  return tex
}

function CloudShadows() {
  const { timeOfDay } = useSettings()
  const matRef = useRef()
  const elapsed = useRef(0)
  const texture = useMemo(() => makeCloudTexture(256), [])

  useFrame((state) => {
    const mat = matRef.current
    if (!mat) return
    elapsed.current += state.delta
    const t = elapsed.current
    mat.uniforms.uTime.value = t
    mat.uniforms.uSunDir.value.copy(sunDirection(timeOfDay))
    mat.uniforms.uOffset.value.set(t * 0.001, t * 0.0006)
  })

  return (
    <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.35, 0]} receiveShadow>
      <planeGeometry args={[40000, 40000]} />
      <shaderMaterial
        ref={matRef}
        uniforms={{
          uCloudTex: { value: texture },
          uSunDir: { value: sunDirection(timeOfDay) },
          uTime: { value: 0 },
          uOffset: { value: new THREE.Vector2(0, 0) },
          uCloudSize: { value: 6000 },
          uCloudHeight: { value: 2600 },
          uShadowStrength: { value: 0.22 },
        }}
        vertexShader={/* glsl */ `
          varying vec3 vWorld;
          void main() {
            vec4 wp = modelMatrix * vec4(position, 1.0);
            vWorld = wp.xyz;
            gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
          }
        `}
        fragmentShader={/* glsl */ `
          varying vec3 vWorld;
          uniform sampler2D uCloudTex;
          uniform vec3 uSunDir;
          uniform vec2 uOffset;
          uniform float uCloudSize;
          uniform float uCloudHeight;
          uniform float uShadowStrength;
          void main() {
            float t = (uCloudHeight - vWorld.y) / max(uSunDir.y, 0.08);
            vec2 hitXZ = vWorld.xz + uSunDir.xz * t;
            vec2 uv = hitXZ / uCloudSize + 0.5 + uOffset;
            float density = texture2D(uCloudTex, uv).r;
            density = smoothstep(0.45, 0.85, density);
            float dist = length(vWorld.xz);
            float fade = 1.0 - smoothstep(11000.0, 17000.0, dist);
            float shadow = density * fade * uShadowStrength;
            gl_FragColor = vec4(vec3(1.0 - shadow), 1.0);
          }
        `}
        transparent={true}
        depthWrite={false}
        blending={THREE.MultiplyBlending}
        premultipliedAlpha={true}
        toneMapped={false}
      />
    </mesh>
  )
}

export default function Clouds() {
  return (
    <>
      <SkyDome />
      <CloudShadows />
    </>
  )
}

// Export the sun direction helper so the sun light and water can share it.
export { sunDirection, skyColors }
