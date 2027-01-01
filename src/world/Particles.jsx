// Particles.jsx — atmospheric particle systems for the Surat world.
//
// Three systems, all using GPU points or instancing (never thousands of
// separate meshes):
//   - DustField  : dust / pollen drifting near the ground (THREE.Points).
//   - Birds      : instanced birds flying in circles over the Tapi river.
//   - SmokePlumes: light steam rising from a few rooftop points (THREE.Points).
//
// Each point system animates entirely on the GPU via a small ShaderMaterial
// (per-point phase/speed attributes + a time uniform), so adding more points
// costs almost nothing.

import { useMemo, useRef } from 'react'
import * as THREE from 'three'
import { useFrame } from '@react-three/fiber'
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js'

// Soft round sprite texture for the point systems.
function makeSoftCircleTexture() {
  const size = 64
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = size
  const ctx = canvas.getContext('2d')
  const g = ctx.createRadialGradient(
    size / 2, size / 2, 0,
    size / 2, size / 2, size / 2
  )
  g.addColorStop(0, 'rgba(255,255,255,1)')
  g.addColorStop(0.4, 'rgba(255,255,255,0.7)')
  g.addColorStop(1, 'rgba(255,255,255,0)')
  ctx.fillStyle = g
  ctx.fillRect(0, 0, size, size)
  const tex = new THREE.CanvasTexture(canvas)
  return tex
}

// A generic GPU-points field. `count` points are placed in a box of the given
// half-size; each gets a random phase/speed/size so they drift independently.
function PointsField({
  count,
  halfSize,
  yMin,
  yMax,
  color,
  size,
  opacity,
  speed,
  drift,
  texture,
}) {
  const matRef = useRef()
  const pointsRef = useRef()
  // Manual elapsed-time accumulator (avoids the deprecated THREE.Clock).
  const elapsed = useRef(0)

  const { positions, phases, sizes, speeds } = useMemo(() => {
    const positions = new Float32Array(count * 3)
    const phases = new Float32Array(count)
    const sizes = new Float32Array(count)
    const speeds = new Float32Array(count)
    for (let i = 0; i < count; i++) {
      positions[i * 3] = (Math.random() * 2 - 1) * halfSize
      positions[i * 3 + 1] = yMin + Math.random() * (yMax - yMin)
      positions[i * 3 + 2] = (Math.random() * 2 - 1) * halfSize
      phases[i] = Math.random() * Math.PI * 2
      sizes[i] = size * (0.5 + Math.random() * 0.8)
      speeds[i] = 0.3 + Math.random() * 0.7
    }
    return { positions, phases, sizes, speeds }
  }, [count, halfSize, yMin, yMax, size])

  useFrame((state) => {
    const mat = matRef.current
    if (!mat) return
    elapsed.current = performance.now() * 0.001
    mat.uniforms.uTime.value = elapsed.current
  })

  return (
    <points ref={pointsRef} frustumCulled={false}>
      <bufferGeometry>
        <bufferAttribute
          attach="attributes-position"
          count={count}
          array={positions}
          itemSize={3}
        />
        <bufferAttribute
          attach="attributes-aPhase"
          count={count}
          array={phases}
          itemSize={1}
        />
        <bufferAttribute
          attach="attributes-aSize"
          count={count}
          array={sizes}
          itemSize={1}
        />
        <bufferAttribute
          attach="attributes-aSpeed"
          count={count}
          array={speeds}
          itemSize={1}
        />
      </bufferGeometry>
      <shaderMaterial
        ref={matRef}
        transparent
        depthWrite={false}
        uniforms={{
          uTime: { value: 0 },
          uColor: { value: new THREE.Color(color) },
          uOpacity: { value: opacity },
          uDrift: { value: drift },
          uSpeed: { value: speed },
          uTex: { value: texture },
        }}
        vertexShader={/* glsl */ `
          attribute float aPhase;
          attribute float aSize;
          attribute float aSpeed;
          uniform float uTime;
          uniform float uDrift;
          uniform float uSpeed;
          varying float vAlpha;
          void main() {
            vec3 pos = position;
            float t = uTime * uSpeed * aSpeed;
            // Slow horizontal sway + vertical bob, driven by per-point phase.
            pos.x += sin(t + aPhase) * uDrift;
            pos.z += cos(t * 0.8 + aPhase * 1.3) * uDrift;
            pos.y += sin(t * 0.6 + aPhase) * (uDrift * 0.6);
            vec4 mv = modelViewMatrix * vec4(pos, 1.0);
            gl_PointSize = aSize * (300.0 / -mv.z);
            gl_Position = projectionMatrix * mv;
            vAlpha = 0.6 + 0.4 * sin(t + aPhase);
          }
        `}
        fragmentShader={/* glsl */ `
          uniform vec3 uColor;
          uniform float uOpacity;
          uniform sampler2D uTex;
          varying float vAlpha;
          void main() {
            vec4 tex = texture2D(uTex, gl_PointCoord);
            if (tex.a < 0.02) discard;
            gl_FragColor = vec4(uColor, tex.a * uOpacity * vAlpha);
          }
        `}
      />
    </points>
  )
}

// --- Birds over the river (instanced meshes) ------------------------------

function makeBirdGeometry() {
  // A simple low-poly bird: a cone body + two wing triangles, merged.
  // All parts must carry the same attributes (position/normal/uv) for
  // mergeGeometries to succeed, so the wings get a uv attribute too.
  const body = new THREE.ConeGeometry(0.6, 2.2, 6).toNonIndexed()
  body.rotateZ(-Math.PI / 2) // point the body along +X
  const wingGeo = (side) => {
    const g = new THREE.BufferGeometry()
    const v = new Float32Array([
      0.0, 0.0, 0.0,
      1.4, 0.0, side * 1.8,
      2.0, 0.0, 0.0,
    ])
    g.setAttribute('position', new THREE.Float32BufferAttribute(v, 3))
    const uv = new Float32Array([0, 0, 1, 0, 0, 1])
    g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2))
    g.computeVertexNormals()
    return g
  }
  return mergeGeometries([body, wingGeo(1), wingGeo(-1)], false)
}

function Birds({ count = 12 }) {
  const meshRef = useRef()
  // Manual elapsed-time accumulator (avoids the deprecated THREE.Clock).
  const elapsed = useRef(0)
  const geo = useMemo(makeBirdGeometry, [])

  // Precompute per-bird flight params.
  const birds = useMemo(() => {
    return Array.from({ length: count }, () => ({
      radius: 350 + Math.random() * 700,
      angle: Math.random() * Math.PI * 2,
      speed: 0.08 + Math.random() * 0.12,
      height: 50 + Math.random() * 70,
      phase: Math.random() * Math.PI * 2,
    }))
  }, [count])

  // A dummy matrix for instancing.
  const dummy = new THREE.Object3D()

  useFrame((state) => {
    const mesh = meshRef.current
    if (!mesh) return
    elapsed.current = performance.now() * 0.001
    const t = elapsed.current
    for (let i = 0; i < birds.length; i++) {
      const b = birds[i]
      b.angle += b.speed * 0.01
      const x = Math.cos(b.angle) * b.radius
      const z = Math.sin(b.angle) * b.radius
      const y = b.height + Math.sin(t * 2 + b.phase) * 4
      dummy.position.set(x, y, z)
      // Face the direction of travel (tangent to the circle).
      dummy.rotation.set(0, -b.angle + Math.PI / 2, Math.sin(t * 8 + b.phase) * 0.12)
      dummy.scale.setScalar(2.2)
      dummy.updateMatrix()
      mesh.setMatrixAt(i, dummy.matrix)
    }
    mesh.instanceMatrix.needsUpdate = true
  })

  return (
    <instancedMesh ref={meshRef} args={[geo, undefined, count]} frustumCulled={false}>
      <meshStandardMaterial color="#2b2b33" roughness={0.8} flatShading />
    </instancedMesh>
  )
}

// --- Rooftop smoke plumes (GPU points) ------------------------------------

function SmokePlumes({ count = 48 }) {
  // A handful of emission points (rooftops) with rising, fading smoke.
  const emitters = useMemo(
    () =>
      Array.from({ length: 5 }, () => [
        (Math.random() * 2 - 1) * 1200,
        40 + Math.random() * 60,
        (Math.random() * 2 - 1) * 1200,
      ]),
    []
  )

  const matRef = useRef()
  // Manual elapsed-time accumulator (avoids the deprecated THREE.Clock).
  const elapsed = useRef(0)
  // Soft sprite texture, created once (not on every render).
  const smokeTex = useMemo(makeSoftCircleTexture, [])
  const { positions, births, sizes } = useMemo(() => {
    const positions = new Float32Array(count * 3)
    const births = new Float32Array(count)
    const sizes = new Float32Array(count)
    for (let i = 0; i < count; i++) {
      const em = emitters[i % emitters.length]
      positions[i * 3] = em[0] + (Math.random() - 0.5) * 6
      positions[i * 3 + 1] = em[1]
      positions[i * 3 + 2] = em[2] + (Math.random() - 0.5) * 6
      // Spread birth times so plumes are continuously replenished.
      births[i] = -Math.random() * 12
      sizes[i] = 6 + Math.random() * 8
    }
    return { positions, births, sizes }
  }, [count, emitters])

  useFrame((state) => {
    const mat = matRef.current
    if (!mat) return
    elapsed.current = performance.now() * 0.001
    mat.uniforms.uTime.value = elapsed.current
  })

  return (
    <points frustumCulled={false}>
      <bufferGeometry>
        <bufferAttribute
          attach="attributes-position"
          count={count}
          array={positions}
          itemSize={3}
        />
        <bufferAttribute
          attach="attributes-aBirth"
          count={count}
          array={births}
          itemSize={1}
        />
        <bufferAttribute
          attach="attributes-aSize"
          count={count}
          array={sizes}
          itemSize={1}
        />
      </bufferGeometry>
      <shaderMaterial
        ref={matRef}
        transparent
        depthWrite={false}
        uniforms={{
          uTime: { value: 0 },
          uTex: { value: smokeTex },
          uColor: { value: new THREE.Color('#d8d8d8') },
        }}
        vertexShader={/* glsl */ `
          attribute float aBirth;
          attribute float aSize;
          uniform float uTime;
          varying float vAlpha;
          void main() {
            float age = uTime + aBirth;          // seconds since birth
            float life = 6.0;                    // seconds of smoke life
            float k = mod(age, life);
            vec3 pos = position;
            pos.y += k * 6.0;                    // rise
            pos.x += sin(k * 1.5 + position.x) * (k * 0.4);
            pos.z += cos(k * 1.3 + position.z) * (k * 0.4);
            vAlpha = smoothstep(0.0, 0.5, k) * (1.0 - smoothstep(life * 0.3, life, k));
            vec4 mv = modelViewMatrix * vec4(pos, 1.0);
            gl_PointSize = aSize * (1.0 + k * 0.5) * (300.0 / -mv.z);
            gl_Position = projectionMatrix * mv;
          }
        `}
        fragmentShader={/* glsl */ `
          uniform sampler2D uTex;
          uniform vec3 uColor;
          varying float vAlpha;
          void main() {
            vec4 tex = texture2D(uTex, gl_PointCoord);
            if (tex.a < 0.02) discard;
            gl_FragColor = vec4(uColor, tex.a * vAlpha * 0.5);
          }
        `}
      />
    </points>
  )
}

export default function Particles() {
  const dustTexture = useMemo(makeSoftCircleTexture, [])
  return (
    <>
      {/* Dust / pollen drifting near the ground across the city. */}
      <PointsField
        count={300}
        halfSize={1600}
        yMin={2}
        yMax={40}
        color="#e8d9a8"
        size={3.5}
        opacity={0.5}
        speed={0.5}
        drift={6}
        texture={dustTexture}
      />
      <Birds count={12} />
      <SmokePlumes count={48} />
    </>
  )
}
