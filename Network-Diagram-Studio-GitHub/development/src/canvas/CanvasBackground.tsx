import { Background, BackgroundVariant, useStore } from '@xyflow/react';
import { CommandMenuItem } from '../panel/CommandMenu';
import { useT } from '../i18n/useT';
import { DEFAULT_BACKGROUND_STYLE, useCanvasBackground, type BackgroundStyle } from './canvas-background-store';

const labels: Record<BackgroundStyle, string> = { blank: 'Blank', dots: 'Dots', grid: 'Grid' };

export function CanvasBackground() {
  const style = useCanvasBackground(state => state.style);
  const zoom = useStore(state => state.transform[2]);
  if (style === 'blank') return null;
  // Background scales its inputs with zoom; compensate to keep the reference sizes in screen pixels.
  if (style === 'dots') {
    const size = 2 / zoom;
    return <Background variant={BackgroundVariant.Dots} gap={30 / zoom} size={size} offset={size / 2} color="var(--nds-grid)" />;
  }
  return (
    <>
      <Background id="nds-grid-minor" variant={BackgroundVariant.Lines} gap={18 / zoom} lineWidth={1} color="var(--nds-grid-line)" />
      <Background id="nds-grid-major" variant={BackgroundVariant.Lines} gap={90 / zoom} lineWidth={1} color="var(--nds-grid-major)" style={{ backgroundColor: 'transparent' }} />
    </>
  );
}

export function CanvasBackgroundOptions() {
  const t = useT();
  const style = useCanvasBackground(state => state.style);
  const select = useCanvasBackground(state => state.select);
  const storageError = useCanvasBackground(state => state.storageError);
  return (
    <div role="group" aria-label={t('Canvas background')}>
      <div className="nds-menu-heading">{t('Canvas background')}</div>
      {(Object.keys(labels) as BackgroundStyle[]).map(value => (
        <CommandMenuItem
          key={value}
          value={value}
          label={t(labels[value])}
          title={value === DEFAULT_BACKGROUND_STYLE ? t('Current default') : undefined}
          checked={style === value}
          onClick={() => select(value)}
          icon={<span className={`nds-background-swatch nds-background-swatch-${value}`} aria-hidden="true" />}
        />
      ))}
      {storageError && <p className="nds-menu-storage-error" role="status">{t(storageError)}</p>}
    </div>
  );
}
