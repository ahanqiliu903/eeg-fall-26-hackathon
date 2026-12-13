import { useEffect, useMemo } from 'react'
import { streetMaterial } from '../render/material'
import type { Street as StreetModel } from '../render/street'
import { roadWords } from '../render/textures'
import { useStage } from './context'

/** Ground, road markings, poles and shelters of a city street. */
export function Street({ street }: { street: StreetModel }) {
  const { env } = useStage()
  const own = useMemo(() => ({ ground: streetMaterial(env), words: roadWords() }), [env])
  useEffect(() => () => { own.ground.dispose(); own.words.dispose() }, [own])
  return <>
    <mesh geometry={street.ground} material={own.ground} receiveShadow />
    <mesh geometry={street.words} receiveShadow renderOrder={1}><meshLambertMaterial map={own.words} transparent depthWrite={false} /></mesh>
    <mesh geometry={street.solid} castShadow receiveShadow><meshLambertMaterial vertexColors side={2} /></mesh>
    <mesh geometry={street.glass} renderOrder={6}><meshLambertMaterial color="#b9d3da" transparent opacity={.28} depthWrite={false} side={2} /></mesh>
  </>
}
