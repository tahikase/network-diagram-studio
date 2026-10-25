import { create } from 'zustand';

export const useLayoutLock = create<{
  locked: boolean;
  blocked: boolean;
  setLocked: (locked: boolean) => void;
}>(set => ({
  locked: false,
  blocked: false,
  setLocked: locked => set({ locked, blocked: false }),
}));

export function layoutMovementBlocked(): boolean {
  if (!useLayoutLock.getState().locked) return false;
  useLayoutLock.setState({ blocked: true });
  return true;
}
