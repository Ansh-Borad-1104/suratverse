// Water.jsx — animated, reflective water for the Tapi River.
//
// A custom ShaderMaterial applied to the merged water-polygon geometry from
// SuratMap. It combines:
//   - Large-scale vertex waves (Gerstner-like sines) for the moving surface.
//   - A procedurally generated wave normal map (canvas) for fine detail.
//   - Fresnel-based reflection of the sky gradient.
//   - A sun specular glint (Blinn-Phong) for sun sparkles.
//   - Simple distance fog so the river blends into the distance.
//
// No external texture assets are needed — the normal map is generated on a
// canvas at runtime.

import { useMemo, useRef } from 'react'
import * as THREE from 'three'
import { useFrame } from '@react-three/fiber'
import { useSettings } from '../store/settings.js'
import { sunDirection, skyColors } from './Clouds.jsx'

// Generate a tiling wave normal map on a canvas. We build a height field
// from a few sine waves, then derive normals by finite differences and store
// them as an RGB texture.
function makeNormalMap(size = 256) {
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = size
  const ctx = canvas.getContext('2d')
  const img = ctx.createImageData(size, size)
  const data = img.data

  const heightAt = (x, y) => {
    // A few overlapping sines for wavy detail.
    return (
      Math.sin(x * 0.08 + y * 0.05) * 0.6 +
      Math.sin(x * 0.15 - y * 0.11) * 0.3 +
      Math.sin(x * 0.04 + y * 0.13) * 0.8
    )
  }

  const strength = 0.5
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const hl = heightAt((x - 1 + size) % size, y)
      const hr = heightAt((x + 1) % size, y)
      const hd = heightAt(x, (y - 1 + size) % size)
      const hu = heightAt(x, (y + 1) % size)
      // Normal from height gradient.
      let nx = (hl - hr) * strength
      let nz = (hd - hu) * strength
      const len = Math.sqrt(nx * nx + 1 + nz * nz)
      nx /= len
      nz /= len
      const idx = (y * size + x) * 4
      // Encode normal in [0,1].
      data[idx] = Math.floor((nx * 0.5 + 0.5) * 255)
      data[idx + 1] = Math.floor((1.0 * 0.5 + 0.5) * 255)
      data[idx + 2] = Math.floor((nz * 0.5 + 0.5) * 255)
      data[idx + 3] = 255
    }
  }
  ctx.putImageData(img, 0, 0)
  const tex = new THREE.CanvasTexture(canvas)
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping
  return tex
}

export function WaterSurface({ geometry, y = 0.06 }) {
  const { timeOfDay } = useSettings()
  const matRef = useRef()
  const meshRef = useRef()
  // Manual elapsed-time accumulator (avoids the deprecated THREE.Clock).
  const elapsed = useRef(0)
  const normalMap = useMemo(() => makeNormalMap(256), [])
  const sunRef = useRef(sunDirection(timeOfDay))

  useFrame((state) => {
    const mat = matRef.current
    if (!mat) return
    elapsed.current = performance.now() * 0.001
    const t = elapsed.current
    mat.uniforms.uTime.value = t
    sunRef.current.copy(sunDirection(timeOfDay))
    mat.uniforms.uSunDir.value.copy(sunRef.current)
    // Keep the reflected sky, sun glint and haze in sync with the time of day.
    const sky = skyColors(timeOfDay)
    mat.uniforms.uSunColor.value.copy(sky.sun)
    mat.uniforms.uZenith.value.copy(sky.zenith)
    mat.uniforms.uHorizon.value.copy(sky.horizon)
    mat.uniforms.uFogColor.value.copy(sky.horizon)
    mat.uniforms.uTimeOfDay.value = timeOfDay
    // Slowly scroll the normal map for drifting detail.
    mat.uniforms.uNormalOffset.value.set(t * 0.02, t * 0.012)
  })

  // Initial palette (updated each frame too).
  const colors = useMemo(() => skyColors(0.5), [])

  return (
    <mesh ref={meshRef} geometry={geometry} position={[0, y, 0]}>
      <shaderMaterial
        ref={matRef}
        uniforms={{
          uTime: { value: 0 },
          uSunDir: { value: sunDirection(timeOfDay) },
          uSunColor: { value: colors.sun.clone() },
          uZenith: { value: colors.zenith.clone() },
          uHorizon: { value: colors.horizon.clone() },
          uNormalMap: { value: normalMap },
          uNormalScale: { value: 1.15 },
          uNormalOffset: { value: new THREE.Vector2(0, 0) },
          uDeepColor: { value: new THREE.Color('#1d3a30') },
          uFogColor: { value: new THREE.Color('#bcd6f2') },
          uFogNear: { value: 1200 },
          uFogFar: { value: 14000 },
          uTimeOfDay: { value: timeOfDay },
        }}
        vertexShader={/* glsl */ `
          varying vec3 vWorld;
          void main() {
            vec4 wp = modelMatrix * vec4(position, 1.0);
            vWorld = wp.xyz;
            gl_Position = projectionMatrix * viewMatrix * wp;
          }
        `}
        fragmentShader={/* glsl */ `
          varying vec3 vWorld;
          uniform float uTime;
          uniform vec3 uSunDir;
          uniform vec3 uSunColor;
          uniform vec3 uZenith;
          uniform vec3 uHorizon;
          uniform sampler2D uNormalMap;
          uniform float uNormalScale;
          uniform vec2 uNormalOffset;
          uniform vec3 uDeepColor;
          uniform vec3 uFogColor;
          uniform float uFogNear;
          uniform float uFogFar;

          void main() {
            // Water is a flat plane, so the geometric normal is straight up and
            // only the animated normal map tilts it. (Deriving the normal from
            // the displaced vertices normalised to zero once the plane grew,
            // which made the whole surface disappear.)
            // Three ripple octaves: chop (~3 m), swell (~30 m) and a long
            // drift (~250 m) so the surface keeps detail at any distance.
            vec3 nMap = texture2D(uNormalMap, vWorld.xz * 0.09 + uNormalOffset).xyz * 2.0 - 1.0;
            vec3 nMap2 = texture2D(uNormalMap, vWorld.xz * 0.014 - uNormalOffset * 0.35).xyz * 2.0 - 1.0;
            vec3 nMap3 = texture2D(uNormalMap, vWorld.xz * 0.0026 + uNormalOffset * 0.12).xyz * 2.0 - 1.0;
            vec2 slope = nMap.xz * uNormalScale * 0.55
              + nMap2.xz * uNormalScale
              + nMap3.xz * uNormalScale * 1.7;
            vec3 n = normalize(vec3(slope.x, 1.0, slope.y));

            vec3 viewDir = normalize(cameraPosition - vWorld);
            // Schlick Fresnel with water's F0 of 0.02: steep angles show the
            // silty river bed water colour, grazing angles become a mirror.
            float ndv = clamp(dot(viewDir, n), 0.0, 1.0);
            float fres = 0.02 + 0.98 * pow(1.0 - ndv, 5.0);
            fres = clamp(fres, 0.02, 0.74);

            vec3 refl = reflect(-viewDir, n);
            // Elevation of the reflected ray above the horizon (0 = horizon,
            // 1 = straight up). Getting this wrong turns grazing reflections
            // into zenith blue and makes the whole river read as dark teal.
            float reflElev = clamp(refl.y, 0.0, 1.0);
            vec3 skyRefl = mix(uHorizon * 0.96, uZenith, pow(reflElev, 0.45));
            // Warm glow around the sun's reflection, the way the sky brightens
            // toward the sun even when you cannot see the disc.
            float towardSun = max(dot(normalize(vec3(refl.x, 0.12, refl.z)), normalize(vec3(uSunDir.x, 0.12, uSunDir.z))), 0.0);
            skyRefl += uSunColor * pow(towardSun, 6.0) * 0.16;

            // Silty river water: dark green-brown body, never a cyan paint.
            vec3 deep = mix(uDeepColor, vec3(0.035, 0.105, 0.09), 0.5);
            // Real rivers read darker than a mirror: the reflected sky is
            // scattered by chop and silt, so only ~40% of it survives.
            vec3 water = mix(deep, skyRefl * 0.4, fres);
            // Ripple shading: the same noise tilts the surface, so brighten the
            // faces tilted toward the sun and darken the rest. This is what
            // makes the river read as moving water instead of paint.
            float ripple = dot(n, normalize(vec3(uSunDir.x, max(uSunDir.y, 0.35), uSunDir.z)));
            water *= 0.66 + 0.5 * clamp(ripple, 0.0, 1.0);

            // Two-lobed sun glint: a tight sparkle riding a broad glitter path.
            vec3 h = normalize(uSunDir + viewDir);
            float nh = max(dot(n, h), 0.0);
            float spec = pow(nh, 420.0) * 3.4 + pow(nh, 42.0) * 0.28;
            water += uSunColor * spec;

            // Keep the river from blowing out to a white mirror: real water is
            // never brighter than the sky it reflects, and ACES will crush a
            // pure-white reflection into flat silver.
            water = min(water, vec3(0.34));

            float fog = smoothstep(uFogNear, uFogFar, length(cameraPosition - vWorld));
            water = mix(water, uFogColor, fog);

            gl_FragColor = vec4(water, 1.0);
          }
        `}
        side={THREE.DoubleSide}
        toneMapped={false}
      />
    </mesh>
  )
}
