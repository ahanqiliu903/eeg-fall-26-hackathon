import { useEffect, useMemo } from 'react'
import { noteLabel } from '../render/textures'
import { useViewStore, type Mark } from '../render/view'
import { useStage } from './context'

const HEIGHT = .026, LIFT_M = 16 // sign height as a share of the view, and pole length

function Note({ mark }: { mark: Mark }) {
  const size = useStage().world.street ? .4 : 1 // a highway sign would fill a city street
  const label = useMemo(() => noteLabel(mark.text, mark.past), [mark.text, mark.past])
  useEffect(() => () => label.texture.dispose(), [label])
  const [x, y, z] = mark.at, color = mark.past ? '#ffffff' : '#ffcf24'
  return <group position={[x, y, z]} scale={size}>
    <mesh position-y={LIFT_M / 2} renderOrder={11}>
      <cylinderGeometry args={[.45, .45, LIFT_M, 6]} /><meshBasicMaterial color={color} toneMapped={false} fog={false} />
    </mesh>
    <mesh rotation-x={-Math.PI / 2} position-y={1} renderOrder={11}>
      <ringGeometry args={[6, 8, 32]} /><meshBasicMaterial color={color} transparent opacity={.9} depthTest={false} toneMapped={false} fog={false} />
    </mesh>
    <sprite position-y={LIFT_M} center={[.5, 0]} scale={[HEIGHT * label.aspect / size, HEIGHT / size, 1]} renderOrder={12}>
      <spriteMaterial map={label.texture} sizeAttenuation={false} depthTest={false} transparent toneMapped={false} fog={false} />
    </sprite>
  </group>
}

/** Where traffic is struggling, said on the road itself. */
export function Marks() {
  const { twin } = useStage()
  const marks = useViewStore(s => twin ? s.twinMarks : s.marks)
  return <>{marks.map(m => <Note key={m.key} mark={m} />)}</>
}
