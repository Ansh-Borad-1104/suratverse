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
  const zenithDay = new THREE.Color('#1859bd')
  const zenithNoon = new THREE.Color('#1b64cf')
  const zenithSun = new THREE.Color('#33417e')
  const horizonDay = new THREE.Color('#aecceb')
  const horizonSun = new THREE.Color('#f2ab7d')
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
  // A real solar arc: 0 = sunrise in the east, 0.5 = noon, 1 = sunset in the
  // west. The peak altitude is capped at 64 deg (Surat's latitude in summer is
  // a little over 70), which keeps the sun out of the zenith so surfaces always
  // get some modelling instead of flat top-down light.
  const alt = Math.sin(Math.PI * t) * THREE.MathUtils.degToRad(64)
  const azimuth = -Math.PI / 2 + Math.PI * t // east -> west
  const horiz = Math.cos(alt)
  const v = new THREE.Vector3(
    Math.cos(azimuth) * horiz,
    Math.max(Math.sin(alt), 0.055),
    Math.sin(azimuth) * horiz
  ).normalize()
  return v
}

// --- Sky dome: gradient, haze and a procedural cloud deck ---------------------------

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
      // Deck frequency, fixed in the shader: a constant here can never be lost
      // to a uniform that a driver decides not to update.
      const float CLOUD_FREQ = 0.9;
      uniform float uTime;
      uniform float uTimeOfDay;
      uniform vec3 uSunDir;
      uniform vec3 uSunColor;
      uniform vec3 uZenith;
      uniform vec3 uHorizon;
      uniform float uCloudScale;
      uniform vec3 uCloudColor;

      // --- Noise ------------------------------------------------------------
      // Hash-based value noise: no texture lookups, so the cloud deck can never
      // depend on a texture upload or a canvas being rasterised.
      float hash21(vec2 p) {
        p = fract(p * vec2(123.34, 456.21));
        p += dot(p, p + 45.32);
        return fract(p.x * p.y);
      }
      float vnoise(vec2 p) {
        vec2 i = floor(p);
        vec2 f = fract(p);
        f = f * f * (3.0 - 2.0 * f);
        float a = hash21(i);
        float b = hash21(i + vec2(1.0, 0.0));
        float c = hash21(i + vec2(0.0, 1.0));
        float d = hash21(i + vec2(1.0, 1.0));
        return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
      }
      float fbm(vec2 p) {
        float v = 0.0;
        float a = 0.5;
        for (int i = 0; i < 5; i++) {
          v += a * vnoise(p);
          p = p * 2.03 + 17.1;
          a *= 0.5;
        }
        return v;
      }

      void main() {
        vec3 rd = normalize(vDir);
        // Blue sky gradient: horizon at rd.y=0, zenith overhead.
        float elev = clamp(rd.y, 0.0, 1.0);
        vec3 sky = mix(uHorizon, uZenith, pow(elev, 0.42));

        // --- Cloud deck -----------------------------------------------------
        // Project the view ray onto a virtual plane at cloud altitude. This is
        // what makes a real deck compress towards the horizon instead of
        // looking like a flat texture pasted on the sky.
        float up = max(rd.y, 0.035);
        vec2 p = (rd.xz / up) * CLOUD_FREQ;
        p += vec2(uTime * 0.004, uTime * 0.0025);
        // Domain-warped sine stack. Deterministic, cheap, and it can never
        // collapse to a flat value the way a hash/noise lookup can on drivers
        // with low float precision: every term is a large-amplitude
        // trigonometric function of the (varying) view direction.
        float warpX = sin(p.y * 0.9 + 1.7) * 1.6 + sin(p.y * 0.31 - 4.1) * 2.3;
        float warpY = sin(p.x * 0.8 - 0.6) * 1.7 + sin(p.x * 0.27 + 2.9) * 2.1;
        float n = 0.5 + 0.5 * sin(p.x * 1.15 + warpX + uTime * 0.01);
        n *= 0.5 + 0.5 * sin(p.y * 1.35 + warpY - uTime * 0.008);
        n += 0.32 * (0.5 + 0.5 * sin(p.x * 2.9 - p.y * 2.3 + warpX * 1.4));
        n *= 0.5 + 0.5 * sin(p.x * 3.7 + p.y * 3.1 + warpY * 0.8);
        n = clamp(n, 0.0, 1.0);

        // Value-noise fbm clusters around 0.46 (sd ~0.1), so the coverage band
        // sits just under the mean — that leaves ~45% of the sky in cloud with
        // soft broken edges. Thinner cover near the horizon, where the deck is
        // seen edge-on.
        float horizonFade = smoothstep(0.004, 0.10, rd.y);
        float cover = smoothstep(0.16, 0.55, n) * horizonFade;

        float sunDot = max(dot(rd, uSunDir), 0.0);
        // Sunlit tops, cooler shaded bases.
        float lit = 0.5 + 0.6 * smoothstep(0.2, 0.8, n) + 0.3 * sunDot;
        vec3 cloudBase = mix(uCloudColor * 0.5, uCloudColor, smoothstep(0.15, 0.75, n));
        vec3 cloudCol = mix(cloudBase, uSunColor, 0.35) * lit;
        // Silver lining where the deck overlaps the sun.
        cloudCol += uSunColor * pow(sunDot, 8.0) * 0.5;

        // Soft sun disc + wide atmospheric halo.
        float sunAmt = pow(sunDot, 900.0) * 1.2;
        float sunHalo = pow(sunDot, 9.0) * 0.22 + pow(sunDot, 2.0) * 0.06;

        vec3 col = mix(sky, cloudCol, clamp(cover, 0.0, 1.0))
          + uSunColor * (sunAmt + sunHalo);

        // Haze band that softens the horizon line into the distance.
        float haze = 1.0 - smoothstep(0.0, 0.14, rd.y);
        col = mix(col, uHorizon * 1.02, haze * 0.6);
        // Fade out below eye level so no seam appears at y=0.
        float below = 1.0 - smoothstep(-0.12, 0.0, rd.y);
        col = mix(col, uHorizon * 0.92, below * 0.5);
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

  // One shader per dome; all animation happens through its uniforms.
  const shader = useMemo(() => skyShader(), [])

  useFrame((state) => {
    const mat = matRef.current
    // Keep the dome centered on the camera so it always surrounds the view.
    if (meshRef.current) meshRef.current.position.copy(state.camera.position)
    if (!mat) return
    elapsed.current = performance.now() * 0.001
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
    elapsed.current = performance.now() * 0.001
    const t = elapsed.current
    mat.uniforms.uTime.value = t
    mat.uniforms.uSunDir.value.copy(sunDirection(timeOfDay))
    mat.uniforms.uOffset.value.set(t * 0.001, t * 0.0006)
  })

  return (
    <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.02, 0]} receiveShadow>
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
          uShadowStrength: { value: 0.15 },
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
