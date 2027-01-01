// River.jsx — the Tapi River: a curved water strip that splits the
// city into north (Athwa) and south (Adajan).
//
// The river runs roughly east-west along the X axis. Its centre line
// meanders north-south as a gentle sine curve, so it feels natural
// instead of a perfectly straight canal.

import { useMemo } from 'react'
import * as THREE from 'three'

// How far the river centre shifts north/south at a given X position.
// Shared with Bridges.jsx so the bridges line up with the water.
export function riverCurveAt(x) {
  return Math.sin(x * 0.04) * 6 + Math.sin(x * 0.012) * 4
}

// Build a flat ribbon (plane) and bend it along the curve.
function useRiverGeometry(width, depth) {
  return useMemo(() => {
    const geo = new THREE.PlaneGeometry(width, depth, 120, 4)
    geo.rotateX(-Math.PI / 2) // lay flat in the XZ plane
    const pos = geo.attributes.position
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i)
      const z = pos.getZ(i)
      pos.setZ(i, z + riverCurveAt(x))
    }
    geo.computeVertexNormals()
    return geo
  }, [width, depth])
}

export default function River() {
  const waterGeo = useRiverGeometry(200, 18)
  const bedGeo = useRiverGeometry(200, 23)

  return (
    <group>
      {/* Dark river bed, slightly wider than the water so it reads as banks. */}
      <mesh geometry={bedGeo} position={[0, 0.03, 0]} receiveShadow>
        <meshStandardMaterial color="#2e5a3a" />
      </mesh>

      {/* Water surface, just above the bed. */}
      <mesh geometry={waterGeo} position={[0, 0.08, 0]} receiveShadow>
        <meshStandardMaterial color="#3a7bd5" roughness={0.15} metalness={0.1} />
      </mesh>
    </group>
  )
}
