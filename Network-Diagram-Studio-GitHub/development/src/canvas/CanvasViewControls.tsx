import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { getViewportForBounds, Panel, useReactFlow, type Viewport } from '@xyflow/react';
import { useDiagramStore } from '../store/diagram-store';
import { useAnnotationStore } from '../demo/annotation-store';
import { useTabsStore } from '../demo/tabs-store';
import { getResourceType } from '../model/resource-types';
import { CommandMenu, CommandMenuItem } from '../panel/CommandMenu';
import { useT } from '../i18n/useT';
import { CanvasBackgroundOptions } from './CanvasBackground';
import { rotatedShapeBounds } from './shape-hit-test';
import { useLayoutLock } from './layout-lock-store';

function ViewIcon({ kind }: { kind: 'fullscreen' | 'exit' | 'find' | 'focus' | 'view' | 'back' | 'lock' }) {
  const paths = {
    fullscreen: 'M3 8V5a2 2 0 0 1 2-2h3 M21 8V5a2 2 0 0 0-2-2h-3 M3 16v3a2 2 0 0 0 2 2h3 M21 16v3a2 2 0 0 1-2 2h-3',
    exit: 'M8 3v3a2 2 0 0 1-2 2H3 M21 8h-3a2 2 0 0 1-2-2V3 M3 16h3a2 2 0 0 1 2 2v3 M16 21v-3a2 2 0 0 1 2-2h3',
    find: 'M21 21l-5-5 M18 10a8 8 0 1 1-16 0 8 8 0 0 1 16 0',
    focus: 'M8 3H3v5 M16 3h5v5 M21 16v5h-5 M8 21H3v-5 M8 8h8v8H8Z',
    view: 'M3 5h18v14H3Z M3 9h18 M8 9v10',
    back: 'M10 6l-6 6 6 6 M4 12h11a5 5 0 0 1 5 5',
    lock: 'M6 11h12v10H6Z M8 11V7a4 4 0 0 1 8 0v4',
  };
  return <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor"
    strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={paths[kind]} /></svg>;
}

interface FindMatch {
  kind: 'node' | 'shape';
  id: string;
  title: string;
  detail: string;
}

const searchableText = (value: string) => value.trim().replace(/\s+/g, ' ').toLowerCase();

function FindInDiagram() {
  const t = useT(), rf = useReactFlow();
  const nodes = useDiagramStore(state => state.diagram.nodes);
  const selected = useDiagramStore(state => state.selectedNodeId);
  const shapes = useTabsStore(state => state.tabs.find(tab => tab.id === state.activeTabId)?.shapes);
  const selectedShapes = useAnnotationStore(state => state.selectedShapeIds);
  const [open, setOpen] = useState(false), [query, setQuery] = useState('');
  const root = useRef<HTMLDivElement>(null), trigger = useRef<HTMLButtonElement>(null);
  const popup = useRef<HTMLDialogElement>(null), input = useRef<HTMLInputElement>(null);
  const restoreFocus = useRef(true);
  const matches = useMemo<FindMatch[]>(() => {
    const term = searchableText(query);
    if (!term) return [];
    const matches = nodes.filter(node => [node.data.name, node.data.subtitle, ...Object.values(node.data.fields)]
      .some(value => value && searchableText(value).includes(term))).map<FindMatch>(node => ({
      kind: 'node', id: node.id, title: node.data.name || t(getResourceType(node.type).label),
      detail: Object.values(node.data.fields).find(value => searchableText(value).includes(term))
        || t(getResourceType(node.type).label),
    }));
    for (const shape of shapes ?? []) {
      if (!shape.text || !searchableText(shape.text).includes(term)) continue;
      const lines = shape.text.split(/\r?\n/).map(line => line.trim()).filter(Boolean);
      const title = lines[0] || t('Shape');
      const line = lines.find(line => searchableText(line).includes(term));
      matches.push({ kind: 'shape', id: shape.id, title,
        detail: t('Shape') + (line && line !== title ? ` · ${line}` : '') });
    }
    return matches;
  }, [query, nodes, shapes, t]);

  useLayoutEffect(() => {
    if (!open) return;
    const dialog = popup.current!, anchor = root.current!, returnTo = trigger.current;
    const bounds = anchor.closest('[data-nds-fullscreen-target]')!.getBoundingClientRect();
    const origin = anchor.getBoundingClientRect(), width = Math.max(0, bounds.width - 24);
    dialog.show();
    dialog.style.minWidth = `${Math.min(320, width)}px`;
    dialog.style.maxWidth = `${Math.min(380, width)}px`;
    dialog.style.maxHeight = `${Math.max(80, bounds.bottom - origin.bottom - 24)}px`;
    dialog.style.left = `${Math.max(bounds.left + 12,
      Math.min(origin.left, bounds.right - 12 - dialog.getBoundingClientRect().width)) - origin.left}px`;
    input.current?.focus({ preventScroll: true });
    return () => {
      dialog.close();
      if (restoreFocus.current) returnTo?.focus({ preventScroll: true });
    };
  }, [open]);
  useEffect(() => {
    if (!open) return;
    const outside = (event: Event) => {
      if (event.target instanceof Node && !root.current?.contains(event.target)) {
        restoreFocus.current = false;
        setOpen(false);
      }
    };
    const resize = () => { restoreFocus.current = false; setOpen(false); };
    document.addEventListener('pointerdown', outside, true);
    document.addEventListener('focusin', outside);
    window.addEventListener('resize', resize);
    document.addEventListener('fullscreenchange', resize);
    return () => {
      document.removeEventListener('pointerdown', outside, true);
      document.removeEventListener('focusin', outside);
      window.removeEventListener('resize', resize);
      document.removeEventListener('fullscreenchange', resize);
    };
  }, [open]);

  const reveal = ({ kind, id }: FindMatch) => {
    const tabId = useTabsStore.getState().activeTabId;
    const fitNonce = useDiagramStore.getState().fitNonce;
    const zoom = rf.getZoom();
    restoreFocus.current = true;
    setOpen(false);
    const annotations = useAnnotationStore.getState();
    annotations.setPickedObject(null);
    annotations.clearShapeSelection();
    useDiagramStore.getState().selectNode(kind === 'node' ? id : null);
    if (kind === 'shape') annotations.setSelectedShapes([id]);
    // Let the inspector and the canvas's two-frame selection nudge settle first.
    requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(() => {
      if (useTabsStore.getState().activeTabId !== tabId || useDiagramStore.getState().fitNonce !== fitNonce) return;
      let box;
      if (kind === 'node') {
        if (useDiagramStore.getState().selectedNodeId !== id ||
          !useDiagramStore.getState().diagram.nodes.some(node => node.id === id)) return;
        box = rf.getNodesBounds([id]);
      } else {
        const shape = useTabsStore.getState().activeTab().shapes.find(shape => shape.id === id);
        if (!shape || !useAnnotationStore.getState().selectedShapeIds.includes(id)) return;
        const bounds = rotatedShapeBounds(shape);
        box = { x: bounds.x, y: bounds.y, width: bounds.w, height: bounds.h };
      }
      void rf.setCenter(box.x + box.width / 2, box.y + box.height / 2, {
        zoom, duration: matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 260,
      });
    })));
  };
  return <div ref={root} className="nds-find">
    <button ref={trigger} type="button" className="nds-canvas-chrome nds-navigation-button" data-nds-find
      aria-haspopup="dialog" aria-expanded={open} aria-controls="nds-find-resources"
      title={t('Find resources and shape text')}
      onClick={() => { restoreFocus.current = true; setOpen(value => !value); }}>
      <ViewIcon kind="find" />{t('Find')}
    </button>
    {open && <dialog ref={popup} id="nds-find-resources" className="nds-command-popup nds-find-popup"
      aria-labelledby="nds-find-title" aria-describedby="nds-find-help"
      onKeyDown={event => {
        event.stopPropagation();
        if (event.key === 'Escape') {
          event.preventDefault(); restoreFocus.current = true; setOpen(false);
        } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
          const results = [...event.currentTarget.querySelectorAll<HTMLButtonElement>('[data-nds-find-result]')];
          if (!results.length) return;
          event.preventDefault();
          const index = results.findIndex(result => result === document.activeElement);
          const next = index < 0 ? (event.key === 'ArrowDown' ? 0 : results.length - 1)
            : (index + (event.key === 'ArrowDown' ? 1 : -1) + results.length) % results.length;
          results[next]?.focus();
        }
      }}>
      <div className="nds-find-heading">
        <strong id="nds-find-title">{t('Find in this diagram')}</strong>
        <button type="button" className="nds-search-close" aria-label={t('Close')} onClick={() => setOpen(false)}>
          <span aria-hidden="true">&times;</span>
        </button>
      </div>
      <p id="nds-find-help">{t('Search resource names, IPs, field values and shape text. Choose a result to select and center it.')}</p>
      <input ref={input} type="search" value={query} onChange={event => setQuery(event.target.value)}
        aria-label={t('Find resources and shape text')} placeholder={t('Name, IP address or shape text')}
        autoComplete="off" spellCheck={false} maxLength={240} data-nds-find-input />
      <p role="status">{query.trim() ? t('Matches: {count}').replace('{count}', String(matches.length))
        : t('Enter a name, IP address or shape text.')}</p>
      {query.trim() && !matches.length && <p>{t('No matching resources or shapes in this diagram.')}</p>}
      <ul className="nds-find-results" aria-label={t('Search results')}>
        {matches.map(match => <li key={`${match.kind}:${match.id}`}>
          <button type="button" data-nds-find-result={match.id} data-nds-find-kind={match.kind}
            aria-current={(match.kind === 'node' ? selected === match.id : selectedShapes.includes(match.id)) ? 'true' : undefined}
            onClick={() => reveal(match)}>
            <strong>{match.title}</strong>
            <small>{match.detail}</small>
          </button>
        </li>)}
      </ul>
    </dialog>}
  </div>;
}

export function CanvasViewControls({ isFullscreen, toggleFullscreen }: {
  isFullscreen: boolean;
  toggleFullscreen: () => Promise<void>;
}) {
  const t = useT(), rf = useReactFlow();
  const panel = useRef<HTMLDivElement>(null), primary = useRef<HTMLDivElement>(null);
  const focusRequest = useRef(0);
  const [layout, setLayout] = useState({ width: 280, top: 16 });
  const [savedView, setSavedView] = useState<{ tabId: string; fitNonce: number; viewport: Viewport } | null>(null);
  const diagram = useDiagramStore(state => state.diagram);
  const fitNonce = useDiagramStore(state => state.fitNonce);
  const nodeIds = useDiagramStore(state => state.selectedNodeIds);
  const edgeIds = useDiagramStore(state => state.selectedEdgeIds);
  const shapeIds = useAnnotationStore(state => state.selectedShapeIds);
  const tabs = useTabsStore(state => state.tabs), tabId = useTabsStore(state => state.activeTabId);
  const shapes = tabs.find(tab => tab.id === tabId)?.shapes;
  const locked = useLayoutLock(state => state.locked), blocked = useLayoutLock(state => state.blocked);
  const hasSelection = diagram.nodes.some(node => nodeIds.includes(node.id)) ||
    diagram.edges.some(edge => edgeIds.includes(edge.id)) || shapes?.some(shape => shapeIds.includes(shape.id));
  const returnViewport = savedView?.tabId === tabId && savedView.fitNonce === fitNonce ? savedView.viewport : null;

  useEffect(() => {
    focusRequest.current++;
    setSavedView(null);
  }, [tabId, fitNonce]);

  useLayoutEffect(() => {
    const host = panel.current?.closest('[data-nds-fullscreen-target]'), group = primary.current;
    const toolbar = host?.querySelector('[data-nds-annotation-toolbar]');
    if (!host || !group) return;
    const measure = () => {
      const box = host.getBoundingClientRect(), tools = toolbar?.getBoundingClientRect();
      const sharedRow = tools && tools.top < box.top + 64 && tools.bottom > box.top + 16;
      const available = sharedRow ? tools.left - box.left - 28 : box.width - 32;
      const controls = [...group.children];
      const required = controls.reduce((width, control) => width + control.getBoundingClientRect().width, 0)
        + Math.max(0, controls.length - 1) * 8;
      const stacked = Boolean(sharedRow && available < required);
      const next = { width: Math.max(0, stacked ? box.width - 32 : available),
        top: stacked && tools ? tools.bottom - box.top + 8 : 16 };
      setLayout(previous => previous.width === next.width && previous.top === next.top ? previous : next);
    };
    const observer = new ResizeObserver(measure), movement = new MutationObserver(measure);
    observer.observe(host); observer.observe(group);
    if (toolbar) {
      observer.observe(toolbar);
      movement.observe(toolbar, { attributes: true, attributeFilter: ['style'] });
    }
    measure();
    return () => { observer.disconnect(); movement.disconnect(); };
  }, []);

  const focus = () => {
    const host = panel.current!.closest('[data-nds-fullscreen-target]')!;
    const resources = new Set(nodeIds), selectedShapes = new Set(shapeIds);
    const boxes: { x: number; y: number; width: number; height: number }[] = [];
    const addRendered = (element: Element | null) => {
      if (!element) return;
      const box = element.getBoundingClientRect();
      const a = rf.screenToFlowPosition({ x: box.left, y: box.top });
      const b = rf.screenToFlowPosition({ x: box.right, y: box.bottom });
      boxes.push({ x: a.x, y: a.y, width: b.x - a.x, height: b.y - a.y });
    };
    for (const edge of diagram.edges.filter(edge => edgeIds.includes(edge.id))) {
      for (const id of [edge.source, edge.target]) {
        if (diagram.nodes.some(node => node.id === id)) resources.add(id);
        else selectedShapes.add(id);
      }
      addRendered(host.querySelector(`.react-flow__edge[data-id="${CSS.escape(edge.id)}"] .react-flow__edge-path`));
    }
    const realNodes = diagram.nodes.filter(node => resources.has(node.id));
    if (realNodes.length) boxes.push(rf.getNodesBounds(realNodes.map(node => node.id)));
    for (const shape of shapes?.filter(shape => selectedShapes.has(shape.id)) ?? []) {
      const element = host.querySelector(`[data-nds-shape="${CSS.escape(shape.id)}"]`);
      if (element) addRendered(element);
      else {
        const box = rotatedShapeBounds(shape);
        boxes.push({ x: box.x, y: box.y, width: box.w, height: box.h });
      }
      if (shape.kind === 'callout') boxes.push({ ...shape.anchor, width: 0, height: 0 });
    }
    if (!boxes.length) return;
    const x = Math.min(...boxes.map(box => box.x)), y = Math.min(...boxes.map(box => box.y));
    const bounds = { x, y, width: Math.max(1, Math.max(...boxes.map(box => box.x + box.width)) - x),
      height: Math.max(1, Math.max(...boxes.map(box => box.y + box.height)) - y) };
    const request = ++focusRequest.current;
    setSavedView({ tabId, fitNonce, viewport: rf.getViewport() });
    // Let the longer Back label and responsive toolbar settle before framing.
    requestAnimationFrame(() => requestAnimationFrame(() => {
      if (!panel.current || request !== focusRequest.current || useTabsStore.getState().activeTabId !== tabId ||
        useDiagramStore.getState().fitNonce !== fitNonce) return;
      const canvas = host.querySelector('.react-flow')!.getBoundingClientRect();
      const chromeBottom = Math.max(panel.current!.getBoundingClientRect().bottom,
        host.querySelector('[data-nds-annotation-toolbar]')?.getBoundingClientRect().bottom ?? canvas.top);
      const top = Math.min(canvas.height / 2, Math.max(0, chromeBottom - canvas.top + 16));
      const view = getViewportForBounds(bounds, canvas.width, Math.max(1, canvas.height - top), 0.1, 2, 0.18);
      void rf.setViewport({ ...view, y: view.y + top }, {
        duration: matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 260,
      });
    }));
  };
  const restoreView = () => {
    if (!returnViewport) return;
    focusRequest.current++;
    setSavedView(null);
    void rf.setViewport(returnViewport, {
      duration: matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 260,
    });
    if (!hasSelection) panel.current?.querySelector<HTMLButtonElement>('[data-nds-menu-trigger="canvas-view"]')
      ?.focus({ preventScroll: true });
  };
  return <Panel ref={panel} position="top-left" className="nds-canvas-view-controls" data-nds-canvas-view-controls="1"
    style={{ maxWidth: layout.width, top: layout.top }}>
    <div ref={primary} className="nds-primary-view-controls">
      <CommandMenu id="canvas-view" label={t('View')} icon={<ViewIcon kind="view" />}
        className="nds-view-menu" triggerClassName="nds-canvas-chrome nds-navigation-button">
        <div className="nds-menu-heading">{t('Navigation')}</div>
        <CommandMenuItem label={t('Fit diagram')} icon={<ViewIcon kind="focus" />} data-nds-fit-diagram
          onClick={() => { void rf.fitView({ duration: matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 260 }); }} />
        <CommandMenuItem onClick={() => { void toggleFullscreen(); }} data-nds-fullscreen
          label={t(isFullscreen ? 'Exit fullscreen' : 'Fullscreen')}
          icon={<ViewIcon kind={isFullscreen ? 'exit' : 'fullscreen'} />}
          title={t(isFullscreen ? 'Exit fullscreen (Esc)' : 'Enter fullscreen')} />
        <div className="nds-menu-separator" role="separator" />
        <CanvasBackgroundOptions />
        <div className="nds-menu-separator" role="separator" />
        <div className="nds-menu-heading">{t('Layout')}</div>
        <CommandMenuItem label={t('Lock layout')} icon={<ViewIcon kind="lock" />} checked={locked}
          checkRole="menuitemcheckbox"
          title={t('Prevent dragging, resizing, rotation and connector adjustments.')}
          onClick={() => useLayoutLock.getState().setLocked(!locked)} />
      </CommandMenu>
      <FindInDiagram />
      {(hasSelection || returnViewport) && <button type="button"
        className={`nds-canvas-chrome nds-navigation-button${returnViewport ? ' nds-return-view-button' : ''}`}
        data-nds-focus-selection={returnViewport ? undefined : true}
        data-nds-return-view={returnViewport ? true : undefined}
        title={t(returnViewport ? 'Restore previous zoom and canvas position' : 'Zoom to selected objects without moving them')}
        onClick={returnViewport ? restoreView : focus}>
        <ViewIcon kind={returnViewport ? 'back' : 'focus'} />
        {t(returnViewport ? 'Back to previous view' : 'Focus selection')}
      </button>}
      {locked && <button type="button" className="nds-canvas-chrome nds-navigation-button nds-layout-locked-button"
        data-nds-layout-locked aria-pressed="true" title={t('Unlock layout')}
        onClick={() => useLayoutLock.getState().setLocked(false)}>
        <ViewIcon kind="lock" />{t('Layout locked')}
      </button>}
    </div>
    {locked && <p className="nds-layout-lock-help" role="status">
      {blocked && <strong>{t('Unlock layout to move, resize, rotate or adjust connections.')} </strong>}
      {t('Layout locked. Select objects, use Hand (V) to pan, and scroll or use +/- to zoom. Click Layout locked to unlock.')}
    </p>}
  </Panel>;
}
