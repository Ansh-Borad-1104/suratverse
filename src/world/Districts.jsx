// Districts.jsx — the flat city ground with two districts:
//
//   Athwa  — north side of the river (negative Z)
//   Adajan — south side of the river (positive Z)
//
// Each district is a big flat plane in a slightly different green so
// the two sides read as separate areas. A darker base plane underneath
// fills any gaps near the river banks.

export default function Districts() {
  return (
    <group>
      {/* Base ground: fills everything, including the river banks. */}
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, -0.01, 0]} receiveShadow>
        <planeGeometry args={[200, 200]} />
        <meshStandardMaterial color="#6b8a5a" />
      </mesh>

      {/* Athwa (north): spans Z from -100 to -15. */}
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0, -57.5]} receiveShadow>
        <planeGeometry args={[200, 85]} />
        <meshStandardMaterial color="#7a9a6d" />
      </mesh>

      {/* Adajan (south): spans Z from +15 to +100. */}
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0, 57.5]} receiveShadow>
        <planeGeometry args={[200, 85]} />
        <meshStandardMaterial color="#8fae7a" />
      </mesh>
    </group>
  )
}
