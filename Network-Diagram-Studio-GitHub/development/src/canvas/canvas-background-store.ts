import { create } from 'zustand';

export type BackgroundStyle = 'blank' | 'dots' | 'grid';
export const DEFAULT_BACKGROUND_STYLE: BackgroundStyle = 'grid';
const key = 'nds.canvas.background';
const storageMessage = 'This browser could not remember the canvas background. Your diagram is unchanged.';

function readPreference(): { style: BackgroundStyle; storageError: string } {
  if (typeof window === 'undefined') return { style: DEFAULT_BACKGROUND_STYLE, storageError: '' };
  try {
    const value = localStorage.getItem(key);
    if (value === null) return { style: DEFAULT_BACKGROUND_STYLE, storageError: '' };
    if (value !== 'blank' && value !== 'dots' && value !== 'grid') throw new Error('Invalid canvas background.');
    return { style: value, storageError: '' };
  } catch (error) {
    console.warn('Network Diagram Studio could not read the canvas background.', error);
    return { style: DEFAULT_BACKGROUND_STYLE, storageError: storageMessage };
  }
}

export const useCanvasBackground = create<{
  style: BackgroundStyle;
  storageError: string;
  select: (style: BackgroundStyle) => void;
}>(set => ({
  ...readPreference(),
  select: style => {
    let storageError = '';
    try {
      localStorage.setItem(key, style);
    } catch (error) {
      console.warn('Network Diagram Studio could not save the canvas background.', error);
      storageError = storageMessage;
    }
    set({ style, storageError });
  },
}));
