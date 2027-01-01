// InstancedMesh.jsx — a small reusable wrapper that applies a precomputed
// array of matrices to an InstancedMesh. Used for rooftop details and grass
// tufts so we never create thousands of separate meshes.

import { useLayoutEffect, useRef } from 'react'

export default function InstancedMeshFromMatrices({
  geometry,
  material,
  matrices,
  castShadow = true,
  receiveShadow = false,
}) {
  const ref = useRef()

  useLayoutEffect(() => {
    const mesh = ref.current
    if (!mesh || !matrices) return
    for (let i = 0; i < matrices.length; i++) {
      mesh.setMatrixAt(i, matrices[i])
    }
    mesh.count = matrices.length
    mesh.instanceMatrix.needsUpdate = true
  }, [matrices])

  return (
    <instancedMesh
      ref={ref}
      args={[geometry, material, matrices.length]}
      castShadow={castShadow}
      receiveShadow={receiveShadow}
      frustumCulled={false}
    />
  )
}
