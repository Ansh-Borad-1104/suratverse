// Bridges.jsx — three simple low-poly bridges across the Tapi River.
//
// Each bridge is a flat concrete deck with two side rails and three
// piers (support pillars) standing in the water. The deck sits a
// little above the water so boats (and later, agents) can pass under.

import { riverCurveAt } from './River.jsx'

// West, centre and east crossings.
const BRIDGE_X = [-45, 0, 45]

function Bridge({ x }) {
  const z = riverCurveAt(x) // centre of the river at this X

  return (
    <group position={[x, 0, z]}>
      {/* Deck: spans the river along Z. */}
      <mesh position={[0, 1.2, 0]} castShadow receiveShadow>
        <boxGeometry args={[7, 0.8, 34]} />
        <meshStandardMaterial color="#c8c8c8" />
      </mesh>

      {/* Side rails on top of the deck. */}
      <mesh position={[-3.2, 1.9, 0]} castShadow>
        <boxGeometry args={[0.4, 0.6, 34]} />
        <meshStandardMaterial color="#8a8a8a" />
      </mesh>
      <mesh position={[3.2, 1.9, 0]} castShadow>
        <boxGeometry args={[0.4, 0.6, 34]} />
        <meshStandardMaterial color="#8a8a8a" />
      </mesh>

      {/* Piers: pillars from the river bed up to the deck. */}
      {[-11, 0, 11].map((pz) => (
        <mesh key={pz} position={[0, 0.6, pz]} castShadow receiveShadow>
          <boxGeometry args={[5, 1.2, 2.5]} />
          <meshStandardMaterial color="#9a9a9a" />
        </mesh>
      ))}
    </group>
  )
}

export default function Bridges() {
  return (
    <group>
      {BRIDGE_X.map((x) => (
        <Bridge key={x} x={x} />
      ))}
    </group>
  )
}
