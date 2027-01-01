// Clouds.jsx — cinematic sky: a raymarched volumetric cloud layer plus
// moving cloud shadows on the ground.
//
// Two pieces live here:
//   1. SkyDome — a large sphere (BackSide) whose fragment shader raymarches
//      a 3D noise cloud volume above the city, lit by the sun. The same
//      shader renders the sky gradient (zenith/horizon) and a soft sun glow,
//      all tinted by the time-of-day uniform (sunrise / noon / sunset).
//   2. CloudShadows — a low-resolution procedural cloud-density texture
//      (generated on a canvas) projected onto the ground along the sun
//      direction. This is the "low-resolution cloud density texture sampled
//      by the ground" that casts slowly moving soft shadows.
//
// The shader step count is baked into the source as a #define so the GLSL
// loop stays within the constant-bounds rules of GLSL ES 1.00 (which three
// uses for ShaderMaterial by default). The material is rebuilt when the
// quality preset changes, swapping cloudSteps.

import { useMemo, useRef } from 'react'
import * as THREE from 'three'
import { useFrame } from '@react-three/fiber'
import { useSettings } from '../store/settings.js'

// --- Shared GLSL noise + sky helpers (injected into both shaders) -----------

// 3D hash + value noise + fbm. Constant octave count keeps the loop legal.
const GLSL_NOISE = /* glsl */ `
  float hash31(vec3 p) {
    p = fract(p * vec3(0.1031, 0.1030, 0.0973));
    p += dot(p, p.yxz + 33.33);
    return fract((p.x + p.y) * p.z);
  }
  float vnoise(vec3 p) {
    vec3 i = floor(p);
    vec3 f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    float n000 = hash31(i);
    float n100 = hash31(i + vec3(1.0, 0.0, 0.0));
    float n010 = hash31(i + vec3(0.0, 1.0, 0.0));
    float n110 = hash31(i + vec3(1.0, 1.0, 0.0));
    float n001 = hash31(i + vec3(0.0, 0.0, 1.0));
    float n101 = hash31(i + vec3(1.0, 0.0, 1.0));
    float n011 = hash31(i + vec3(0.0, 1.0, 1.0));
    float n111 = hash31(i + vec3(1.0, 1.0, 1.0));
    return mix(mix(mix(n000, n100, f.x), mix(n010, n110, f.x), f.y),
               mix(mix(n001, n101, f.x), mix(n011, n111, f.x), f.y), f.z);
  }
  float fbm3(vec3 p) {
    float v = 0.0;
    float a = 0.5;
    for (int i = 0; i < 4; i++) {
      v += a * vnoise(p);
      p = p * 2.03 + 1.7;
      a *= 0.5;
    }
    return v;
  }
`

// Time-of-day color palette. Returns sky zenith/horizon colors and sun
// color for a given t in [0,1]: 0=sunrise, 0.5=noon, 1=sunset.
function skyColors(t) {
  // A pleasing arc: warm at the ends, bright blue at noon.
  const zenith = new THREE.Color('#2a6cc8')
  const zenithNoon = new THREE.Color('#2f7fe0')
  const zenithSun = new THREE.Color('#3a3568')
  const horizon = new THREE.Color('#bcd6f2')
  const horizonSun = new THREE.Color('#f2a05a')
  const sunWarm = new THREE.Color('#ffd9a0')
  const sunNoon = new THREE.Color('#fff4e0')
  // Weight by distance from noon.
  const noonWeight = 1 - Math.abs(t - 0.5) * 2 // 1 at noon, 0 at ends
  const zenithOut = new THREE.Color().lerpColors(
    t < 0.5 ? zenithSun : zenithSun,
    zenithNoon,
    noonWeight
  )
  zenithOut.lerp(zenith, 1 - noonWeight * 0.5)
  const horizonOut = new THREE.Color().lerpColors(horizonSun, horizon, noonWeight)
  const sunOut = new THREE.Color().lerpColors(sunWarm, sunNoon, noonWeight)
  return {
    zenith: zenithOut,
    horizon: horizonOut,
    sun: sunOut,
  }
}

// Sun direction from time-of-day. 0=sunrise (east, low), 0.5=noon (high),
// 1=sunset (west, low). Returns a unit vector pointing toward the sun.
function sunDirection(t) {
  // Arc across the sky from east (-x) to west (+x), over the north (-z).
  const angle = Math.PI * (0.5 - t) // 0 -> PI/2 (east), PI/2 -> 0 (noon)... 
  // We want: sunrise t=0 -> low on the east horizon; noon t=0.5 -> high;
  // sunset t=1 -> low on the west horizon.
  const elevation = Math.sin(Math.PI * t) // 0 at ends, 1 at noon
  const azimuth = -Math.PI / 2 + Math.PI * t // east -> west
  const x = Math.cos(azimuth) * Math.cos(elevation * Math.PI / 2)
  const y = Math.sin(elevation * Math.PI / 2)
  const z = Math.sin(azimuth) * Math.cos(elevation * Math.PI / 2)
  const v = new THREE.Vector3(x, Math.max(y, 0.05), z).normalize()
  return v
}

// --- Sky dome with raymarched clouds --------------------------------------

function skyShader(steps) {
  return {
    uniforms: {
      uTime: { value: 0 },
      uSunDir: { value: new THREE.Vector3(0, 1, 0) },
      uSunColor: { value: new THREE.Color('#fff4e0') },
      uZenith: { value: new THREE.Color('#2a6cc8') },
      uHorizon: { value: new THREE.Color('#bcd6f2') },
      uCloudBase: { value: 1400.0 },
      uCloudTop: { value: 2700.0 },
      uCloudScale: { value: 0.85 },
      uCloudColor: { value: new THREE.Color('#ffffff') },
      uCloudTrail: { value: 5.0 },
    },
    vertexShader: /* glsl */ `
      varying vec3 vWorldPos;
      varying vec3 vDir;
      void main() {
        vec4 worldPos = modelMatrix * vec4(position, 1.0);
        vWorldPos = worldPos.xyz;
        vDir = normalize(worldPos.xyz - cameraPosition);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      ${GLSL_NOISE}
      #define CLOUD_STEPS ${steps}
      varying vec3 vWorldPos;
      varying vec3 vDir;
      uniform float uTime;
      uniform vec3 uSunDir;
      uniform vec3 uSunColor;
      uniform vec3 uZenith;
      uniform vec3 uHorizon;
      uniform float uCloudBase;
      uniform float uCloudTop;
      uniform float uCloudScale;
      uniform vec3 uCloudColor;
      uniform float uCloudTrail;

      float cloudDensity(vec3 p) {
        // Slow drift: shift the sampling origin with time.
        vec3 q = p * uCloudScale;
        q.xz += uTime * 0.05;
        float d = fbm3(q);
        // Remap and shape the layer vertically (soft top/bottom falloff).
        d = smoothstep(0.42, 0.8, d);
        float y = p.y;
        float layer = smoothstep(uCloudBase, uCloudBase + 250.0, y) *
                      smoothstep(uCloudTop, uCloudTop - 250.0, y);
        return d * layer;
      }

      void main() {
        vec3 rd = normalize(vDir);
        // Sky gradient background (based on ray elevation).
        float elev = clamp(rd.y * 0.5 + 0.5, 0.0, 1.0);
        vec3 sky = mix(uHorizon, uZenith, pow(elev, 0.6));

        // March the cloud slab: analytically find where the view ray enters
        // (uCloudBase) and exits (uCloudTop) the horizontal cloud layer, then
        // distribute the samples across that span. This covers the whole sky
        // (including near the horizon) with a fixed, small step count.
        vec3 ro = cameraPosition;
        float t0 = 0.0;
        float t1 = 0.0;
        if (rd.y > 0.001) {
          float tBase = (uCloudBase - ro.y) / rd.y;
          float tTop = (uCloudTop - ro.y) / rd.y;
          t0 = max(tBase, 0.0);
          t1 = max(tTop, 0.0);
        }
        float span = max(t1 - t0, 0.0);
        float stepLen = span / float(CLOUD_STEPS);
        vec3 cloudCol = vec3(0.0);
        float transmit = 1.0;
        for (int i = 0; i < CLOUD_STEPS; i++) {
          if (transmit < 0.01 || stepLen <= 0.0) break;
          float t = t0 + stepLen * (float(i) + 0.5);
          vec3 p = ro + rd * t;
          if (p.y < uCloudBase || p.y > uCloudTop) continue;
          float d = cloudDensity(p);
          if (d > 0.001) {
            // Approximate single-scatter lighting from the sun.
            float light = max(dot(rd, -uSunDir), 0.0) * 0.55 + 0.45;
            float alpha = 1.0 - exp(-d * stepLen * 1.6);
            cloudCol += transmit * alpha * uCloudColor * light * uSunColor;
            transmit *= (1.0 - alpha);
          }
        }

        // Sun glow: bright halo around the sun direction.
        float sunAmt = pow(max(dot(rd, uSunDir), 0.0), 220.0);
        float sunHalo = pow(max(dot(rd, uSunDir), 0.0), 8.0) * 0.25;

        // Blend accumulated cloud color over the sky by total opacity.
        float cloudAlpha = clamp(1.0 - transmit, 0.0, 1.0);
        vec3 col = mix(sky, cloudCol, cloudAlpha);
        col += uSunColor * (sunAmt + sunHalo);
        gl_FragColor = vec4(col, 1.0);
      }
    `,
  }
}

function SkyDome() {
  const { timeOfDay, cloudSteps, cloudNoiseScale, cloudTrails } = useSettings()
  const matRef = useRef()
  // Manual elapsed-time accumulator (avoids the deprecated THREE.Clock).
  const elapsed = useRef(0)

  // Rebuild the shader when the step count changes (bakes CLOUD_STEPS).
  const shader = useMemo(() => skyShader(cloudSteps), [cloudSteps])

  // Update uniforms every frame for time, sun and palette.
  useFrame((state) => {
    const mat = matRef.current
    if (!mat) return
    elapsed.current += state.delta
    mat.uniforms.uTime.value = elapsed.current
    const colors = skyColors(timeOfDay)
    mat.uniforms.uSunColor.value.copy(colors.sun)
    mat.uniforms.uZenith.value.copy(colors.zenith)
    mat.uniforms.uHorizon.value.copy(colors.horizon)
    mat.uniforms.uSunDir.value.copy(sunDirection(timeOfDay))
    mat.uniforms.uCloudScale.value = cloudNoiseScale
    mat.uniforms.uCloudTrail.value = cloudTrails
  })

  return (
    <mesh scale={1} frustumCulled={false} renderOrder={-1000}>
      <sphereGeometry args={[5000, 32, 16]} />
      <shaderMaterial
        ref={matRef}
        uniforms={shader.uniforms}
        vertexShader={shader.vertexShader}
        fragmentShader={shader.fragmentShader}
        side={THREE.BackSide}
        depthWrite={false}
        toneMapped={false}
      />
    </mesh>
  )
}

// --- Ground cloud shadows -------------------------------------------------

// Generate a low-resolution cloud-density texture on a canvas (procedural
// fbm). Grayscale; whiter = thicker cloud. Tiled across the ground.
function makeCloudTexture(size = 256) {
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = size
  const ctx = canvas.getContext('2d')
  const img = ctx.createImageData(size, size)
  const data = img.data

  // Cheap value-noise fbm sampled on a grid.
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
      // Two layers of noise for cloud-like structure.
      const v = (fbm(x * 0.04, y * 0.04) * 0.7 +
        fbm(x * 0.09 + 100, y * 0.09) * 0.3)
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
  // Manual elapsed-time accumulator (avoids the deprecated THREE.Clock).
  const elapsed = useRef(0)
  const texture = useMemo(() => makeCloudTexture(256), [])
  const sunRef = useRef(sunDirection(timeOfDay))

  useFrame((state) => {
    const mat = matRef.current
    if (!mat) return
    elapsed.current += state.delta
    const t = elapsed.current
    mat.uniforms.uTime.value = t
    sunRef.current.copy(sunDirection(timeOfDay))
    mat.uniforms.uSunDir.value.copy(sunRef.current)
    // Slowly drift the cloud texture so shadows drift too.
    mat.uniforms.uOffset.value.set(t * 0.01, t * 0.006)
  })

  return (
    <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.35, 0]} receiveShadow>
      <planeGeometry args={[7000, 7000]} />
      <shaderMaterial
        ref={matRef}
        uniforms={{
          uCloudTex: { value: texture },
          uSunDir: { value: sunDirection(timeOfDay) },
          uTime: { value: 0 },
          uOffset: { value: new THREE.Vector2(0, 0) },
          uCloudSize: { value: 4000 },
          uCloudHeight: { value: 2600 },
          uShadowStrength: { value: 0.45 },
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
            // Cast a ray from the ground fragment toward the sun to a cloud
            // plane at uCloudHeight and sample the cloud density there.
            float t = (uCloudHeight - vWorld.y) / max(uSunDir.y, 0.02);
            vec2 hitXZ = vWorld.xz + uSunDir.xz * t;
            vec2 uv = hitXZ / uCloudSize + 0.5 + uOffset;
            float density = texture2D(uCloudTex, uv).r;
            density = smoothstep(0.45, 0.85, density);
            // Fade shadows slightly with distance from center for a soft edge.
            float dist = length(vWorld.xz);
            float fade = 1.0 - smoothstep(2500.0, 3300.0, dist);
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
