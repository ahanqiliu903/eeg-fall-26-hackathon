import { useShallow } from 'zustand/react/shallow'
import { useBuildStore } from './store'

export { useBuildStore } from './store'

/** Phase F can use the draft recipe and selection without subscribing to cursor updates. */
export function useBuildDraft() {
  return useBuildStore(useShallow(state => ({
    active: state.active,
    draft: state.draft,
    revisionId: state.draft?.revisionId ?? null,
    selectedRoadId: state.selected?.roadId ?? null,
    mapLocation: state.selected?.point ?? null,
  })))
}
