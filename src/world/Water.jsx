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
    elapsed.current += state.delta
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
          uNormalScale: { value: 0.85 },
          uNormalOffset: { value: new THREE.Vector2(0, 0) },
          uDeepColor: { value: new THREE.Color('#155f66') },
          uFogColor: { value: new THREE.Color('#bcd6f2') },
          uFogNear: { value: 6000 },
          uFogFar: { value: 24000 },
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
            vec2 uv = vWorld.xz * 0.012 + uNormalOffset;
            vec3 nMap = texture2D(uNormalMap, uv).xyz * 2.0 - 1.0;
            // A second, larger ripple layer keeps the surface from looking like
            // flat paint at a distance.
            vec3 nMap2 = texture2D(uNormalMap, vWorld.xz * 0.0028 - uNormalOffset * 0.35).xyz * 2.0 - 1.0;
            vec2 slope = nMap.xz * uNormalScale + nMap2.xz * uNormalScale * 2.4;
            vec3 n = normalize(vec3(slope.x, 1.0, slope.y));

            vec3 viewDir = normalize(cameraPosition - vWorld);
            // Fresnel: near-grazing angles mirror the sky, steep angles show
            // the deep river colour.
            float fres = pow(1.0 - clamp(dot(viewDir, n), 0.0, 1.0), 3.0);
            // Cap the Fresnel term: without a ceiling the surface becomes a flat
            // sheet of sky at grazing angles and the river loses its colour.
            fres = clamp(0.06 + fres * 0.66, 0.06, 0.55);

            vec3 refl = reflect(-viewDir, n);
            float reflElev = clamp(refl.y * 0.5 + 0.5, 0.0, 1.0);
            vec3 skyRefl = mix(uHorizon * 0.95, uZenith, pow(reflElev, 0.6));

            vec3 deep = mix(uDeepColor, vec3(0.07, 0.28, 0.31), 0.45);
            vec3 water = mix(deep, skyRefl, fres);
            // Ripple shading: the same noise tilts the surface, so brighten the
            // faces tilted toward the sun and darken the rest. This is what
            // makes the river read as moving water instead of paint.
            float ripple = dot(n, normalize(vec3(uSunDir.x, max(uSunDir.y, 0.35), uSunDir.z)));
            water *= 0.82 + 0.34 * clamp(ripple, 0.0, 1.0);

            // Sun glint on the ripples.
            vec3 h = normalize(uSunDir + viewDir);
            float spec = pow(max(dot(n, h), 0.0), 140.0);
            water += uSunColor * spec * 2.5;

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
