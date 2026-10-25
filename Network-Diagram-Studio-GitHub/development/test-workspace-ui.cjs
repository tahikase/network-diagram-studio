const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { chromium } = require('playwright');
const { openHeaderMenu, clickHeaderAction } = require('./test-header-menu-helper.cjs');

const entry = process.argv[2] || path.join(__dirname, '..', 'index.html');
const preview = /^https?:/.test(entry);
const url = preview ? entry : pathToFileURL(path.resolve(entry)).href;
const latest = require('./src/updates/release-history.json')[0].version;
const evidence = process.env.NDS_WORKSPACE_EVIDENCE;
const backgroundKey = 'nds.canvas.background';
const fixture = {
  version: 1,
  meta: { title: 'Workspace controls', createdUtc: '2026-01-01T00:00:00Z', updatedUtc: '2026-01-01T00:00:00Z' },
  nodes: [
    { id: 'app', type: 'vm', position: { x: 160, y: 220 }, size: { w: 260, h: 180 }, data: { name: 'App', fields: {} } },
    { id: 'storage', type: 'storage', position: { x: 660, y: 220 }, size: { w: 260, h: 180 }, data: { name: 'Storage', fields: {} } },
  ],
  edges: [{ id: 'https', source: 'app', target: 'storage', kind: 'link', label: 'HTTPS' }],
  annotations: [], shapes: [], strokes: [], notes: 'Keep this note.', comments: [], images: [],
};
const settle = page => page.waitForTimeout(140);
const trigger = (page, id) => page.locator(`[data-nds-menu-trigger="${id}"]`);
const state = page => page.evaluate(() => {
  const diagram = window.__nds_diagramStore.getState();
  const tabs = window.__nds_tabsStore.getState();
  return JSON.stringify({
    diagram: diagram.diagram, history: diagram.history, node: diagram.selectedNodeId,
    nodes: diagram.selectedNodeIds, edge: diagram.selectedEdgeId, tabs: tabs.tabs, active: tabs.activeTabId,
    tool: window.__nds_annotationStore.getState().tool,
    shapes: window.__nds_annotationStore.getState().selectedShapeIds,
    camera: document.querySelector('.react-flow__viewport').style.transform,
  });
});
async function downloaded(page, action) {
  const pending = page.waitForEvent('download');
  await clickHeaderAction(page, action);
  const chunks = [];
  for await (const chunk of await (await pending).createReadStream()) chunks.push(chunk);
  return Buffer.concat(chunks);
}
async function boot(browser, init) {
  const context = await browser.newContext({ viewport: { width: 1600, height: 960 }, locale: 'en-US', acceptDownloads: true });
  await context.addInitScript(version => {
    localStorage.setItem('nds.lang', 'en');
    localStorage.setItem('nds.updates.seen.v1', version);
  }, latest);
  if (init) await context.addInitScript(init);
  const page = await context.newPage(), errors = [], external = [], warnings = [];
  page.setDefaultTimeout(12000);
  page.on('pageerror', error => errors.push(error.message));
  page.on('console', message => { if (message.type() === 'warning') warnings.push(message.text()); });
  await context.route(/^https?:/, route => {
    if (preview && new URL(route.request().url()).origin === new URL(url).origin) return route.continue();
    external.push(route.request().url()); return route.abort();
  });
  await page.goto(url);
  await page.waitForFunction(() => window.__nds_tabsStore && window.__nds_diagramStore);
  await page.locator('#nds-arm-open').waitFor({ state: 'attached' });
  await settle(page);
  return { context, page, errors, external, warnings };
}
async function matchedControls(page, english = false) {
  const view = await trigger(page, 'canvas-view').boundingBox();
  const find = await page.locator('[data-nds-find]').boundingBox();
  assert(view && find);
  assert.equal(view.height, 32);
  assert.equal(find.height, 32);
  assert.equal(find.x - view.x - view.width, 8);
  if (english) assert.equal(await trigger(page, 'canvas-view').getAttribute('aria-label'), 'View');
  assert.equal(await trigger(page, 'canvas-background').count(), 0, 'Backgrounds live in View, without another dropdown');
  const toolbar = await page.locator('[data-nds-annotation-toolbar]').boundingBox();
  assert(toolbar.x + toolbar.width <= view.x || toolbar.x >= find.x + find.width ||
    toolbar.y + toolbar.height <= view.y || toolbar.y >= view.y + view.height,
  'Drawing tools do not overlap the compact View and Find controls');
}
async function selectedBackground(page) {
  await openHeaderMenu(page, 'canvas-view');
  const selected = await page.locator('[data-nds-background-option][aria-checked="true"]').getAttribute('data-nds-background-option');
  await page.keyboard.press('Escape');
  return selected;
}
async function boundedMenu(page, id) {
  await openHeaderMenu(page, id);
  const result = await page.locator(`#nds-menu-${id}`).evaluate(el => {
    const box = el.getBoundingClientRect();
    const canvas = el.closest('[data-nds-fullscreen-target]')?.getBoundingClientRect();
    const bounds = canvas || { left: 0, right: innerWidth, top: 0, bottom: innerHeight };
    return {
      inside: box.left >= bounds.left && box.right <= bounds.right && box.top >= bounds.top && box.bottom <= bounds.bottom,
      readable: el.scrollWidth <= el.clientWidth,
      labelsFit: [...el.querySelectorAll('.nds-menu-item-copy')].every(copy => copy.scrollWidth <= copy.clientWidth),
      reachable: [...el.querySelectorAll('[role="menuitem"], [role="menuitemradio"], [role="menuitemcheckbox"]')].every(item => {
        const box = item.getBoundingClientRect();
        return item.contains(document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2));
      }),
      opaque: getComputedStyle(el).backgroundColor,
    };
  });
  assert(result.inside, `${id}: dropdown stays inside its viewport`);
  assert(result.readable && result.labelsFit, `${id}: translations wrap without clipping`);
  assert(result.reachable, `${id}: every command is above other canvas controls and clickable`);
  assert(!result.opaque.startsWith('rgba('), `${id}: menu remains opaque`);
  await page.keyboard.press('Escape');
}
async function paletteDrops(browser) {
  for (const route of ['resource', 'icon']) {
    const { context, page, errors, external } = await boot(browser);
    const read = () => page.evaluate(() => {
      const pane = document.querySelector('.react-flow').getBoundingClientRect();
      const camera = new DOMMatrix(getComputedStyle(document.querySelector('.react-flow__viewport')).transform);
      const store = window.__nds_diagramStore.getState();
      return {
        pane: pane.toJSON(), camera: { x: camera.e, y: camera.f, zoom: camera.a },
        nodes: store.diagram.nodes, selected: store.selectedNodeId, undo: store.history.past.length,
      };
    });
    const near = (actual, expected, label) =>
      assert(Math.abs(actual - expected) < .01, `${label}: ${actual} versus ${expected}`);
    async function drag(source, point, label) {
      await source.scrollIntoViewIfNeeded();
      const before = await read(), tile = await source.boundingBox();
      assert(tile);
      await page.mouse.move(tile.x + tile.width / 2, tile.y + tile.height / 2);
      await page.mouse.down();
      await page.mouse.move(tile.x + tile.width / 2 + 14, tile.y + tile.height / 2, { steps: 4 });
      await page.mouse.move(point.x, point.y, { steps: 14 });
      await page.mouse.move(point.x + 1, point.y + 1);
      await page.mouse.move(point.x, point.y);
      await page.mouse.up();
      await page.waitForFunction(count => window.__nds_diagramStore.getState().diagram.nodes.length === count,
        before.nodes.length + 1);
      await page.waitForTimeout(350);
      const after = await read(), added = after.nodes.find(node => !before.nodes.some(old => old.id === node.id));
      assert(added, `${label}: exactly one native drop creates a resource`);
      const box = await page.locator(`.react-flow__node[data-id="${added.id}"]`).boundingBox();
      if (evidence) {
        fs.writeFileSync(path.join(evidence, `drop-${route}-${label}.json`), JSON.stringify({ point, before, after, box }, null, 2));
        await page.screenshot({ path: path.join(evidence, `drop-${route}-${label}.png`) });
      }
      assert.deepEqual(after.camera, before.camera, `${route}/${label}: a palette drop must not recenter or zoom the canvas`);
      assert(box && point.x >= box.x && point.x <= box.x + box.width &&
        point.y >= box.y && point.y <= box.y + box.height, `${route}/${label}: the visible resource stays under the drop point`);
      near(box.x, before.pane.x + before.camera.x + added.position.x * before.camera.zoom,
        `${route}/${label}: rendered X uses the unchanged viewport`);
      near(box.y, before.pane.y + before.camera.y + added.position.y * before.camera.zoom,
        `${route}/${label}: rendered Y uses the unchanged viewport`);
      assert.equal(after.selected, added.id);
      assert.equal(after.undo, before.undo + 1, 'One drop creates one undo step');
      assert.deepEqual(after.nodes.filter(node => node.id !== added.id), before.nodes, 'Existing resources do not move');
      return added;
    }
    async function framed(label) {
      const { pane, nodes } = await read();
      for (const node of nodes) {
        const box = await page.locator(`.react-flow__node[data-id="${node.id}"]`).boundingBox();
        assert(box && box.x >= pane.x - 1 && box.x + box.width <= pane.right + 1 &&
          box.y >= pane.y - 1 && box.y + box.height <= pane.bottom + 1, `${label}: resources are framed inside the canvas`);
      }
    }
    try {
      let source;
      if (route === 'resource') {
        source = page.locator('[data-nds-accordion-section="resources"] button[draggable="true"]')
          .filter({ hasText: /^Virtual Machine$/ }).first();
      } else {
        await page.locator('[data-nds-accordion-header="icons"]').click();
        source = page.locator('[data-nds-accordion-section="icons"] [data-nds-icon-tile]').first();
        await page.locator('.react-flow__controls-zoomout').click();
        await page.locator('.react-flow__controls-zoomout').click();
        const pane = await page.locator('.react-flow').boundingBox();
        await page.mouse.move(pane.x + pane.width * .7, pane.y + pane.height * .6);
        await page.mouse.down({ button: 'middle' });
        await page.mouse.move(pane.x + pane.width * .7 + 70, pane.y + pane.height * .6 - 40, { steps: 8 });
        await page.mouse.up({ button: 'middle' });
        await settle(page);
        assert((await read()).camera.zoom < .9, 'First-icon coverage uses real non-unit zoom and pan');
      }
      let { pane } = await read();
      const first = await drag(source, { x: pane.x + 180, y: pane.y + 235 }, 'first');
      await page.getByTitle('Undo (Ctrl+Z)', { exact: true }).click();
      assert.equal((await read()).nodes.length, 0, 'One undo removes the first drop');
      await page.getByTitle('Redo (Ctrl+Y)', { exact: true }).click();
      await settle(page);
      assert.deepEqual((await read()).nodes, [first], 'Redo restores the exact drop position and properties');
      ({ pane } = await read());
      await drag(source, { x: pane.x + 420, y: pane.y + 520 }, 'later');
      const placed = (await read()).nodes;
      const saved = JSON.parse((await downloaded(page, 'Save JSON')).toString());
      assert.deepEqual(saved.nodes, placed, 'Save JSON preserves native drop positions');

      // Keep recovery framing covered when the deferred first-node Fit is removed.
      for (const node of saved.nodes) {
        node.position.x += 6000;
        node.position.y -= 4000;
      }
      const choosing = page.waitForEvent('filechooser');
      await clickHeaderAction(page, 'Load JSON');
      await (await choosing).setFiles({ name: 'placed-resources.json', mimeType: 'application/json',
        buffer: Buffer.from(JSON.stringify(saved)) });
      await page.waitForFunction(position =>
        window.__nds_diagramStore.getState().diagram.nodes[0]?.position.x === position, saved.nodes[0].position.x);
      await page.waitForTimeout(350);
      assert.deepEqual((await read()).nodes, saved.nodes, 'Loading does not rewrite placement coordinates');
      await framed('Load JSON');
      await page.waitForTimeout(1100);
      await page.reload();
      await page.locator(`.react-flow__node[data-id="${first.id}"]`).waitFor();
      await page.waitForTimeout(350);
      assert.deepEqual((await read()).nodes, saved.nodes, 'Browser recovery preserves resource positions');
      await framed('Browser recovery');
      await page.locator('.react-flow__controls-zoomout').click();
      await page.locator('.react-flow__controls-fitview').click();
      await page.waitForTimeout(350);
      await framed('Manual Fit');
      assert.deepEqual((await read()).nodes, saved.nodes, 'Manual Fit changes only the viewport');
      assert.deepEqual(errors, []); assert.deepEqual(external, []);
      console.log(`PASS native ${route} drops: first/later pointer placement, unchanged camera, zoom/pan, one-step undo/redo, JSON, recovery and manual Fit`);
    } finally { await context.close(); }
  }
}
async function main(browser) {
  const { context, page, errors, external } = await boot(browser);
  try {
    await matchedControls(page, true);
    assert.equal(await page.locator('[data-nds-feedback-slot] [data-nds-feedback-header]').count(), 1);
    for (const title of ['Undo (Ctrl+Z)', 'Redo (Ctrl+Y)', 'Save current diagram as JSON'])
      assert(await page.getByTitle(title, { exact: true }).isVisible());

    await trigger(page, 'file').focus();
    await page.keyboard.press('ArrowDown');
    assert.equal(await page.locator(':focus').getAttribute('aria-label'), 'New');
    await page.keyboard.press('End');
    assert.equal(await page.locator(':focus').getAttribute('id'), 'nds-arm-open');
    await page.keyboard.press('ArrowUp');
    assert.equal(await page.locator(':focus').getAttribute('aria-label'), 'Load JSON');
    await page.keyboard.press('Escape');
    assert(await trigger(page, 'file').evaluate(el => el === document.activeElement));
    await openHeaderMenu(page, 'file');
    assert.deepEqual(await page.locator('#nds-menu-file [role="menuitem"]').allTextContents()
      .then(labels => labels.map(label => label.replace(/\s+/g, ' ').trim())),
    ['NewStart with an empty canvas', 'Load JSONOpen an editable diagram', 'Import ARMBuild from Azure resource exports']);
    await openHeaderMenu(page, 'export');
    assert.equal(await trigger(page, 'file').getAttribute('aria-expanded'), 'false');
    assert.equal(await page.getByRole('menu').count(), 1);
    assert.deepEqual(await page.locator('#nds-menu-export [role="menuitem"]').evaluateAll(items =>
      items.map(item => item.getAttribute('aria-label'))), ['PNG', 'SVG', 'Screenshot']);
    await page.mouse.click(4, 4);
    assert.equal(await trigger(page, 'export').getAttribute('aria-expanded'), 'false');
    await trigger(page, 'file').focus(); await page.keyboard.press('ArrowUp');
    assert.equal(await page.locator(':focus').getAttribute('id'), 'nds-arm-open');
    await page.keyboard.press('Tab');
    assert.equal(await trigger(page, 'file').getAttribute('aria-expanded'), 'false');
    assert(await page.getByRole('button', { name: 'Save JSON', exact: true }).evaluate(el => el === document.activeElement));

    const choosing = page.waitForEvent('filechooser');
    await clickHeaderAction(page, 'Load JSON');
    await (await choosing).setFiles({ name: 'workspace.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(fixture)) });
    await page.waitForFunction(() => window.__nds_diagramStore.getState().diagram.meta.title === 'Workspace controls');
    const title = page.getByRole('textbox', { name: 'Diagram title', exact: true });
    await title.fill('Edited workspace');
    await page.getByTitle('Undo (Ctrl+Z)', { exact: true }).click();
    assert.equal(await title.inputValue(), fixture.meta.title);
    await page.getByTitle('Redo (Ctrl+Y)', { exact: true }).click();
    assert.equal(await title.inputValue(), 'Edited workspace');
    await page.getByTitle('Undo (Ctrl+Z)', { exact: true }).click();
    await page.evaluate(() => window.__nds_diagramStore.getState().selectNode('app'));
    await settle(page);
    const original = await state(page), saved = JSON.parse((await downloaded(page, 'Save JSON')).toString());
    for (const style of ['blank', 'dots', 'grid']) {
      await openHeaderMenu(page, 'canvas-view');
      await page.locator(`[data-nds-background-option="${style}"]`).click();
      await settle(page);
      assert.equal(await trigger(page, 'canvas-view').getAttribute('aria-expanded'), 'false');
      assert.equal(await page.locator('.react-flow__background').count(), { blank: 0, dots: 1, grid: 2 }[style]);
      assert.equal(await page.evaluate(key => localStorage.getItem(key), backgroundKey), style);
      assert.equal(await state(page), original, `${style}: diagram, tabs, undo, selection, tool and camera are unchanged`);
      await matchedControls(page, true);
      await openHeaderMenu(page, 'canvas-view');
      assert.equal(await page.locator('[role="menuitemradio"][aria-checked="true"]').getAttribute('data-nds-background-option'), style);
      await page.keyboard.press('Delete');
      assert.equal(await state(page), original, 'Editing shortcuts do not leak through an open menu');
      await page.keyboard.press('Escape');
    }
    const patterns = await page.locator('.react-flow__background').evaluateAll(elements => {
      return elements.map(el => ({
        id: el.querySelector('pattern').id,
        gap: Number(el.querySelector('pattern').getAttribute('width')),
        lines: Boolean(el.querySelector('pattern path')),
        transparent: getComputedStyle(el).backgroundColor === 'rgba(0, 0, 0, 0)',
      }));
    });
    assert.equal(new Set(patterns.map(pattern => pattern.id)).size, 2);
    assert(patterns.every((pattern, index) => Math.abs(pattern.gap - [18, 90][index]) < .001));
    assert(patterns.every(pattern => pattern.lines) && patterns[1].transparent, 'Minor and major native grid lines are both visible');
    assert.deepEqual(JSON.parse((await downloaded(page, 'Save JSON')).toString()), saved);
    const png = await downloaded(page, 'PNG'), svg = (await downloaded(page, 'SVG')).toString();
    assert.equal(png.subarray(1, 4).toString(), 'PNG');
    assert(svg.includes('<svg') && svg.includes('Storage'));
    await clickHeaderAction(page, 'Screenshot');
    await page.locator('[data-nds-capture-layer]').waitFor();
    await page.keyboard.press('Escape');
    await page.locator('[data-nds-capture-layer]').waitFor({ state: 'detached' });
    await clickHeaderAction(page, 'Import ARM');
    assert(await page.locator('#nds-arm-dialog').evaluate(el => el.open));
    await page.keyboard.press('Escape');
    assert(await trigger(page, 'file').evaluate(el => el === document.activeElement));
    console.log('PASS workspace commands: keyboard/outside/Tab/focus, JSON load/save, PNG/SVG downloads, Screenshot, native ARM and unchanged background-only state');

    for (const theme of ['light', 'dark']) {
      await page.evaluate(value => window.__nds_themeStore.getState().setPref(value), theme);
      for (const width of [1600, 1024]) {
        await page.setViewportSize({ width, height: 960 });
        for (const language of ['en', 'ja', 'zh', 'es', 'pt', 'fr', 'de', 'ko']) {
          await page.evaluate(value => window.__nds_i18nStore.getState().setLang(value), language);
          await settle(page);
          await matchedControls(page, language === 'en');
          const header = await page.locator('header').evaluate(el => ({
            fits: el.scrollWidth <= el.clientWidth,
            labelsFit: [...el.querySelectorAll('button')].filter(button => button.getClientRects().length)
              .every(button => button.scrollWidth <= button.clientWidth),
          }));
          assert(header.fits && header.labelsFit, `${theme}/${width}/${language}: header fits with full labels`);
          for (const id of ['file', 'export', 'canvas-view']) await boundedMenu(page, id);
          if (evidence && width === 1024 && ['en', 'ja', 'de'].includes(language))
            await page.screenshot({ path: path.join(evidence, `${theme}-${language}-${width}.png`) });
        }
      }
    }
    const misses = await page.evaluate(() => window.__nds_i18nMissing?.() || {});
    const newKeys = new Set(['File', 'Export', 'Create or open', 'Open an editable diagram', 'Build from Azure resource exports',
      'Download full diagram', 'Image file', 'Scalable vector file', 'Capture to Notes', 'Select an area of the diagram',
      'Canvas: {style}', 'Canvas background', 'Blank', 'Dots', 'Grid', 'Current default', 'Appearance only; diagram unchanged',
      'Fullscreen', 'Enter fullscreen', 'Exit fullscreen', 'Exit fullscreen (Esc)',
      'View', 'Navigation', 'Layout', 'Fit diagram', 'Back to previous view', 'Restore previous zoom and canvas position']);
    for (const [language, missing] of Object.entries(misses))
      assert.deepEqual(missing.filter(key => newKeys.has(key)), [], `${language}: new controls are translated`);
    await page.evaluate(() => window.__nds_i18nStore.getState().setLang('en'));
    for (const direction of ['ArrowLeft', 'ArrowRight', 'ArrowDown', 'ArrowUp']) {
      await page.locator('[data-nds-dock-grip]').focus();
      await page.keyboard.press(direction);
      await settle(page);
      await matchedControls(page, true);
      await boundedMenu(page, 'canvas-view');
    }
    await page.setViewportSize({ width: 1600, height: 960 });
    await clickHeaderAction(page, 'Fullscreen');
    await page.waitForFunction(() => document.fullscreenElement);
    await matchedControls(page, true);
    await boundedMenu(page, 'canvas-view');
    await clickHeaderAction(page, 'Exit fullscreen');
    await page.waitForFunction(() => !document.fullscreenElement);
    await page.reload();
    await page.waitForFunction(() => window.__nds_tabsStore);
    assert.equal(await selectedBackground(page), 'grid');
    assert.equal(await page.locator('.react-flow__background').count(), 2);
    assert.equal(await page.locator('header input').inputValue(), fixture.meta.title);
    await clickHeaderAction(page, 'New');
    assert.equal(await page.locator('.react-flow__node').count(), 0);
    assert.equal(await page.locator('.react-flow__edge').count(), 0);
    assert.deepEqual(errors, []); assert.deepEqual(external, []);
    console.log('PASS workspace layouts: compact View/Find controls, grouped backgrounds, eight languages, both themes, 1024px, bounded menus, no tool overlap, fullscreen and browser persistence');
  } finally { await context.close(); }
}
async function storageFailures(browser) {
  const blocked = await boot(browser, () => {
    const get = Storage.prototype.getItem, set = Storage.prototype.setItem;
    Storage.prototype.getItem = function (key) {
      if (key === 'nds.canvas.background') throw new DOMException('Storage blocked', 'SecurityError');
      return get.call(this, key);
    };
    Storage.prototype.setItem = function (key, value) {
      if (key === 'nds.canvas.background') throw new DOMException('Storage blocked', 'SecurityError');
      return set.call(this, key, value);
    };
  });
  try {
    const before = await state(blocked.page);
    assert.equal(await selectedBackground(blocked.page), 'grid');
    assert.equal(await blocked.page.locator('.react-flow__background').count(), 2);
    await openHeaderMenu(blocked.page, 'canvas-view');
    assert(await blocked.page.locator('#nds-menu-canvas-view [role="status"]').isVisible());
    await blocked.page.locator('[data-nds-background-option="dots"]').click();
    await openHeaderMenu(blocked.page, 'canvas-view');
    assert(await blocked.page.locator('#nds-menu-canvas-view [role="status"]').isVisible());
    assert.equal(await blocked.page.locator('.react-flow__background circle').count(), 1);
    assert.equal(await state(blocked.page), before);
    assert(blocked.warnings.some(warning => warning.includes('could not read the canvas background')));
    assert(blocked.warnings.some(warning => warning.includes('could not save the canvas background')));
    assert.deepEqual(blocked.errors, []); assert.deepEqual(blocked.external, []);
  } finally { await blocked.context.close(); }
  const invalid = await boot(browser, () => localStorage.setItem('nds.canvas.background', 'unknown'));
  try {
    assert.equal(await selectedBackground(invalid.page), 'grid');
    await openHeaderMenu(invalid.page, 'canvas-view');
    assert(await invalid.page.locator('#nds-menu-canvas-view [role="status"]').isVisible());
    await invalid.page.locator('[data-nds-background-option="blank"]').click();
    await openHeaderMenu(invalid.page, 'canvas-view');
    assert.equal(await invalid.page.locator('#nds-menu-canvas-view [role="status"]').count(), 0);
    assert.equal(await invalid.page.evaluate(key => localStorage.getItem(key), backgroundKey), 'blank');
    assert.deepEqual(invalid.errors, []); assert.deepEqual(invalid.external, []);
  } finally { await invalid.context.close(); }
  console.log('PASS background storage: blocked reads/writes and invalid values are reported without changing diagrams; valid selections repair invalid preferences');
}
async function backgroundDefaults(browser) {
  const { context, page, errors, external } = await boot(browser);
  try {
    assert.equal(await selectedBackground(page), 'grid');
    assert.equal(await page.locator('.react-flow__background').count(), 2);
    assert.equal(await page.locator('.react-flow__background circle').count(), 0);
    assert.equal(await page.evaluate(key => localStorage.getItem(key), backgroundKey), null);
    await openHeaderMenu(page, 'canvas-view');
    assert.equal(await page.locator('[data-nds-background-option="grid"]').getAttribute('title'), 'Current default');
    assert.equal(await page.locator('[data-nds-background-option="dots"]').getAttribute('title'), null);
    await page.keyboard.press('Escape');
    for (const style of ['blank', 'dots']) {
      await openHeaderMenu(page, 'canvas-view');
      await page.locator(`[data-nds-background-option="${style}"]`).click();
      await page.reload();
      await page.waitForFunction(() => window.__nds_tabsStore);
      await settle(page);
      assert.equal(await selectedBackground(page), style);
      assert.equal(await page.locator('.react-flow__background').count(), style === 'blank' ? 0 : 1);
      assert.equal(await page.evaluate(key => localStorage.getItem(key), backgroundKey), style);
    }
    assert.deepEqual(errors, []); assert.deepEqual(external, []);
    console.log('PASS canvas default: Grid renders initially and is labeled as default; saved Blank and Dots choices survive reload');
  } finally { await context.close(); }
}
async function backgroundVisibility(browser) {
  const { context, page, errors, external } = await boot(browser);
  const reports = [];
  const choose = async style => {
    await openHeaderMenu(page, 'canvas-view');
    await page.locator(`[data-nds-background-option="${style}"]`).click();
    await page.mouse.move(4, 4);
    await settle(page);
  };
  const geometry = () => page.locator('.react-flow__background').evaluateAll(elements => {
    const camera = new DOMMatrix(getComputedStyle(document.querySelector('.react-flow__viewport')).transform);
    return {
      zoom: camera.a, x: camera.e, y: camera.f,
      patterns: elements.map(el => {
        const pattern = el.querySelector('pattern'), circle = pattern.querySelector('circle');
        return {
          spacing: Number(pattern.getAttribute('width')), height: Number(pattern.getAttribute('height')),
          x: Number(pattern.getAttribute('x')), y: Number(pattern.getAttribute('y')),
          diameter: circle ? Number(circle.getAttribute('r')) * 2 : null,
        };
      }),
    };
  });
  const checkGeometry = (value, style, label) => {
    const spacing = style === 'grid' ? [18, 90] : [30];
    assert.equal(value.patterns.length, spacing.length, `${label}: native pattern count`);
    value.patterns.forEach((pattern, index) => {
      assert(Math.abs(pattern.spacing - spacing[index]) < .001, `${label}: ${style} horizontal spacing stays ${spacing[index]}px`);
      assert(Math.abs(pattern.height - spacing[index]) < .001, `${label}: ${style} vertical spacing stays ${spacing[index]}px`);
      if (style === 'dots') assert(Math.abs(pattern.diameter - 2) < .001, `${label}: dots stay 2px across`);
    });
  };
  const pixels = async (background, blank, style) => page.evaluate(async ({ images, style }) => {
    const canvas = document.createElement('canvas');
    const context = canvas.getContext('2d', { willReadFrequently: true });
    const samples = [];
    for (const bytes of images) {
      const image = new Image(); image.src = 'data:image/png;base64,' + bytes; await image.decode();
      canvas.width = image.naturalWidth; canvas.height = image.naturalHeight;
      context.drawImage(image, 0, 0);
      samples.push(context.getImageData(0, 0, canvas.width, canvas.height).data);
    }
    const luminance = (data, offset) => [.2126, .7152, .0722].reduce((sum, weight, channel) => {
      const value = data[offset + channel] / 255;
      return sum + weight * (value <= .04045 ? value / 12.92 : ((value + .055) / 1.055) ** 2.4);
    }, 0);
    let maximumContrast = 1, visible = 0;
    for (let offset = 0; offset < samples[0].length; offset += 4) {
      const dot = luminance(samples[0], offset), background = luminance(samples[1], offset);
      const contrast = (Math.max(dot, background) + .05) / (Math.min(dot, background) + .05);
      maximumContrast = Math.max(maximumContrast, contrast);
      if (contrast >= (style === 'grid' ? 1.03 : 1.1)) visible++;
    }
    const period = style === 'grid' ? 90 : 30, width = canvas.width, height = canvas.height;
    let difference = 0, comparisons = 0;
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
      const offset = (y * width + x) * 4;
      for (const shifted of [x + period < width ? offset + period * 4 : -1,
        y + period < height ? offset + period * width * 4 : -1]) {
        if (shifted < 0) continue;
        for (let channel = 0; channel < 3; channel++) {
          difference += Math.abs(samples[0][offset + channel] - samples[0][shifted + channel]);
          comparisons++;
        }
      }
    }
    return { maximumContrast, visibleFraction: visible / (samples[0].length / 4), repeatError: difference / comparisons };
  }, { images: [background.toString('base64'), blank.toString('base64')], style });
  try {
    await clickHeaderAction(page, 'New');
    assert.equal(await page.locator('.react-flow__node').count(), 0);
    const canvas = await page.locator('.react-flow').boundingBox();
    const clip = { x: Math.ceil(canvas.x + 48), y: Math.ceil(canvas.y + 180), width: 240, height: 160 };
    for (const theme of ['light', 'dark']) {
      await page.evaluate(value => {
        window.__nds_themeStore.getState().setPref(value);
        window.__nds_tabsStore.getState().addTab();
      }, theme);
      await settle(page);
      for (const [level, direction, count, minimum, maximum] of [
        ['normal', 'out', 0, 1, 1], ['half', 'out', 4, .4, .6], ['quarter', 'out', 4, .2, .3],
        ['minimum', 'out', 20, .1, .1], ['maximum', 'in', 30, 2.5, 2.5],
      ]) {
        const button = page.locator(`.react-flow__controls-zoom${direction}`);
        for (let i = 0; i < count && await button.isEnabled(); i++) await button.click();
        for (const style of ['grid', 'dots']) {
          await choose(style);
          const initial = await geometry();
          assert(initial.zoom >= minimum && initial.zoom <= maximum, `${theme}/${level}: native zoom reaches the intended range`);
          checkGeometry(initial, style, `${theme}/${level}`);
          await page.mouse.move(canvas.x + canvas.width * .7, canvas.y + canvas.height * .6);
          await page.mouse.down({ button: 'middle' });
          await page.mouse.move(canvas.x + canvas.width * .7 + 37, canvas.y + canvas.height * .6 + 29, { steps: 5 });
          await page.mouse.up({ button: 'middle' });
          await settle(page);
          const panned = await geometry();
          checkGeometry(panned, style, `${theme}/${level}/pan`);
          assert(Math.abs(panned.x - initial.x - 37) < .01 && Math.abs(panned.y - initial.y - 29) < .01,
            `${theme}/${level}: native middle-drag moves the camera`);
          panned.patterns.forEach((pattern, index) => {
            for (const [axis, delta] of [['x', 37], ['y', 29]]) {
              const remainder = (pattern[axis] - initial.patterns[index][axis] - delta) % pattern.spacing;
              assert(Math.min(Math.abs(remainder), pattern.spacing - Math.abs(remainder)) < .01,
                `${theme}/${level}: ${style} follows the native pan origin`);
            }
          });
          const before = await state(page);
          const background = await page.screenshot({ clip, animations: 'disabled' });
          if (evidence) {
            fs.writeFileSync(path.join(evidence, `${theme}-${style}-${level}.png`), background);
            if (level === 'normal') await page.screenshot({
              path: path.join(evidence, `${theme}-${style}-controls.png`),
              clip: { x: canvas.x, y: canvas.y, width: 700, height: 300 }, animations: 'disabled',
            });
          }
          await choose('blank');
          const blank = await page.screenshot({ clip, animations: 'disabled' });
          assert.equal(await state(page), before, `${theme}/${level}: background does not change the document or camera`);
          const measured = await pixels(background, blank, style);
          reports.push({ theme, level, style, ...panned, ...measured });
        }
      }
    }
    const wideFixture = { ...fixture, nodes: fixture.nodes.map((node, index) => ({
      ...node, position: { x: index * 4000, y: index * 1200 },
    })) };
    const choosing = page.waitForEvent('filechooser');
    await clickHeaderAction(page, 'Load JSON');
    await (await choosing).setFiles({ name: 'wide-background.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(wideFixture)) });
    await page.waitForFunction(() => window.__nds_diagramStore.getState().diagram.meta.title === 'Workspace controls');
    await settle(page);
    const documentState = () => page.evaluate(() => {
      const store = window.__nds_diagramStore.getState();
      return JSON.stringify({ diagram: store.diagram, history: store.history, selection: store.selectedNodeIds });
    });
    const documentBefore = await documentState();
    for (const stage of ['load', 'fit', 'recovery']) {
      if (stage === 'fit') {
        await page.locator('.react-flow__controls-zoomin').click();
        await page.locator('.react-flow__controls-fitview').click();
      } else if (stage === 'recovery') {
        await page.waitForTimeout(1100);
        await page.reload();
        await page.locator('.react-flow__node[data-id="app"]').waitFor();
      }
      await settle(page);
      for (const style of ['grid', 'dots']) {
        await choose(style);
        const value = await geometry();
        assert(value.zoom < .5, `${stage}: wide content is fitted at reduced zoom`);
        checkGeometry(value, style, stage);
      }
      if (stage !== 'recovery') assert.equal(await documentState(), documentBefore, `${stage}: backgrounds and Fit preserve diagram, undo and selection`);
      else assert.deepEqual(JSON.parse(await documentState()).diagram, JSON.parse(documentBefore).diagram, 'Recovery preserves the loaded diagram');
    }
    assert.deepEqual(errors, []); assert.deepEqual(external, []);
    if (evidence) fs.writeFileSync(path.join(evidence, 'background-sizing.json'), JSON.stringify(reports, null, 2));
    console.log(JSON.stringify(reports, null, 2));
    for (const report of reports) {
      const grid = report.style === 'grid', label = `${report.theme}/${report.level}/${report.style}`;
      assert(report.maximumContrast >= (grid ? 1.1 : 1.2), `${label}: background must remain visibly distinct from Blank`);
      assert(report.maximumContrast <= (report.theme === 'light' ? (grid ? 1.35 : 1.7) : 2.5),
        `${label}: patterns remain quieter than diagram text and connectors`);
      assert(report.visibleFraction >= (grid ? .03 : .001) && report.visibleFraction <= (grid ? .35 : .015),
        `${label}: background must not disappear or merge into a solid field`);
      assert(report.repeatError < .5, `${label}: screenshot pixels repeat at the requested screen spacing in both directions`);
    }
    console.log('PASS canvas backgrounds: quiet fixed 18/90px Grid and 30px/2px Dots through native zoom, pan, Fit, load and recovery; actual screenshot spacing, theme visibility and unchanged diagram state');
  } finally { await context.close(); }
}
async function canvasReadability(browser) {
  const { context, page, errors, external } = await boot(browser);
  const sample = {
    ...fixture,
    nodes: fixture.nodes.map(node => node.id === 'app'
      ? { ...node, data: { ...node.data, fields: { ip: '10.20.0.4' } } } : node),
    edges: [
      { ...fixture.edges[0], sourceHandle: 's-r25', targetHandle: 't-l25' },
      { id: 'custom', source: 'app', target: 'storage', kind: 'link', color: '#c026d3',
        sourceHandle: 's-r75', targetHandle: 't-l75' },
      { id: 'dns', source: 'app', target: 'storage', kind: 'dns', sourceHandle: 's-b', targetHandle: 't-b' },
    ],
  };
  const choose = async style => {
    await openHeaderMenu(page, 'canvas-view');
    await page.locator(`[data-nds-background-option="${style}"]`).click();
    await page.mouse.move(4, 4); await settle(page);
  };
  const visual = () => page.evaluate(() => {
    const card = document.querySelector('[data-nds-node-id="app"]'), css = getComputedStyle(card);
    const field = card.querySelector('.items-baseline > span:first-child');
    const value = card.querySelector('.items-baseline > span:last-child');
    const edge = id => getComputedStyle(document.querySelector(`[data-id="${id}"] .react-flow__edge-path`)).stroke;
    const rgba = value => {
      const canvas = document.createElement('canvas'); canvas.width = canvas.height = 1;
      const ctx = canvas.getContext('2d'); ctx.fillStyle = value; ctx.fillRect(0, 0, 1, 1);
      return [...ctx.getImageData(0, 0, 1, 1).data];
    };
    const contrast = (a, b) => {
      const luminance = rgb => rgb.slice(0, 3).map(value => value / 255)
        .map(value => value <= .04045 ? value / 12.92 : ((value + .055) / 1.055) ** 2.4)
        .reduce((sum, value, index) => sum + value * [.2126, .7152, .0722][index], 0);
      const x = luminance(a), y = luminance(b);
      return (Math.max(x, y) + .05) / (Math.min(x, y) + .05);
    };
    const background = rgba(css.backgroundColor), label = rgba(getComputedStyle(field).color);
    return {
      readable: document.querySelector('.react-flow').classList.contains('nds-readable-canvas'),
      background, border: rgba(css.borderTopColor), label, value: rgba(getComputedStyle(value).color),
      caption: rgba(getComputedStyle(card.querySelector('.nds-type-caption')).color),
      edge: edge('https'), dns: edge('dns'), custom: edge('custom'),
      textContrast: contrast(label, background), borderContrast: contrast(rgba(css.borderTopColor), background),
      geometry: {
        card: card.getBoundingClientRect().toJSON(),
        text: [...card.querySelectorAll('[data-nds-resource-name], .nds-type-caption, .items-baseline span')]
          .map(element => [element.textContent, getComputedStyle(element).fontSize, getComputedStyle(element).fontWeight,
            element.getBoundingClientRect().toJSON()]),
      },
    };
  });
  async function solidPixels(png, clip, expected, label) {
    const result = await page.evaluate(async ({ png, clip, expected }) => {
      const image = new Image(); image.src = png; await image.decode();
      const canvas = document.createElement('canvas'); canvas.width = image.width; canvas.height = image.height;
      const ctx = canvas.getContext('2d', { willReadFrequently: true }); ctx.drawImage(image, 0, 0);
      const pixels = ctx.getImageData(clip.x, clip.y, clip.width, clip.height).data;
      let mismatch = 0;
      for (let offset = 0; offset < pixels.length; offset += 4)
        if ([0, 1, 2].some(channel => Math.abs(pixels[offset + channel] - expected[channel]) > 1)) mismatch++;
      return { mismatch, total: pixels.length / 4 };
    }, { png, clip, expected });
    assert.equal(result.mismatch, 0, `${label}: the pattern must not show through resource-card padding`);
    assert(result.total > 50, `${label}: sample a real card strip, not a single lucky pixel`);
  }
  const reports = [];
  try {
    await page.evaluate(sample => {
      const result = window.__nds_tabsStore.getState().loadStudioFile(JSON.stringify(sample));
      if (!result.ok) throw new Error(result.error);
      window.__nds_diagramStore.getState().selectNode(null);
    }, sample);
    await page.locator('.react-flow__controls-fitview').click();
    await page.waitForTimeout(350);
    const saved = JSON.parse((await downloaded(page, 'Save JSON')).toString());
    for (const theme of ['light', 'dark']) {
      await page.evaluate(theme => window.__nds_themeStore.getState().setPref(theme), theme);
      await choose('blank');
      const original = await state(page), baseline = await visual();
      const card = baseline.geometry.card;
      const strip = { x: Math.ceil(card.x + 4), y: Math.ceil(card.y + 20), width: 4, height: Math.floor(card.height - 40) };
      const blank = await page.screenshot({ clip: card, animations: 'disabled' });
      assert(!baseline.readable && baseline.background[3] === 0, 'Blank keeps its existing transparent resource cards');
      for (const mode of ['dots', 'grid', 'blank']) {
        await choose(mode);
        const current = await visual();
        assert.deepEqual(current.geometry, baseline.geometry, `${theme}/${mode}: appearance must not resize cards, text or the viewport`);
        assert.equal(await state(page), original, `${theme}/${mode}: no diagram, undo, selection, tab or camera changes`);
        assert.equal(current.custom, 'rgb(192, 38, 211)', `${theme}/${mode}: preserve explicit connector colors`);
        if (mode === 'blank') {
          assert.deepEqual(current, baseline, 'Switching back restores every original Blank style');
          assert.deepEqual(await page.screenshot({ clip: card, animations: 'disabled' }), blank, 'Blank card pixels are unchanged');
        } else {
          assert(current.readable);
          assert.deepEqual(current.background, theme === 'light' ? [255, 255, 255, 255] : [32, 45, 64, 255]);
          assert(current.textContrast >= 4.5 && current.borderContrast >= 3,
            `${theme}/${mode}: labels and outlines have readable contrast (${current.textContrast.toFixed(2)} text, ${current.borderContrast.toFixed(2)} border)`);
          assert.deepEqual(current.caption, current.label);
          assert.equal(current.edge, theme === 'light' ? 'rgb(71, 85, 105)' : 'rgb(180, 196, 214)');
          assert.equal(current.dns, current.edge, 'Default DNS and grey lines share the clearer neutral ink');
          const png = await page.screenshot({ clip: strip, animations: 'disabled' });
          await solidPixels('data:image/png;base64,' + png.toString('base64'),
            { x: 0, y: 0, width: strip.width, height: strip.height }, current.background, `${theme}/${mode}`);
        }
        reports.push({ theme, mode, ...current });
      }
    }
    assert.deepEqual(JSON.parse((await downloaded(page, 'Save JSON')).toString()), saved, 'Appearance is never serialized into diagram data');
    await choose('grid');
    const original = await state(page);
    const svg = await downloaded(page, 'SVG'), png = await downloaded(page, 'PNG');
    assert.equal(png.subarray(0, 8).toString('hex'), '89504e470d0a1a0a');
    const exported = await page.evaluate(async text => {
      const frame = document.createElement('iframe');
      Object.assign(frame.style, { position: 'fixed', left: '-10000px', width: '1600px', height: '960px' });
      document.body.append(frame);
      try {
        const doc = frame.contentDocument; doc.open(); doc.write(text); doc.close(); await doc.fonts.ready;
        const card = doc.querySelector('[data-nds-node-id="app"]');
        const style = element => frame.contentWindow.getComputedStyle(element);
        return {
          background: style(card).backgroundColor,
          label: style(card.querySelector('.items-baseline > span:first-child')).color,
          edge: style(doc.querySelector('[data-id="https"] .react-flow__edge-path')).stroke,
          custom: style(doc.querySelector('[data-id="custom"] .react-flow__edge-path')).stroke,
        };
      } finally { frame.remove(); }
    }, svg.toString());
    assert.deepEqual(exported, { background: 'rgb(255, 255, 255)', label: 'rgb(71, 85, 105)',
      edge: 'rgb(71, 85, 105)', custom: 'rgb(192, 38, 211)' }, 'Standalone SVG retains the light export presentation and custom colors');
    assert.equal(await page.evaluate(() => document.documentElement.dataset.theme), 'dark', 'Exports restore the live dark theme');
    assert.equal(await state(page), original);
    const shots = {};
    for (const theme of ['light', 'dark']) {
      await page.evaluate(theme => window.__nds_themeStore.getState().setPref(theme), theme);
      await settle(page);
      const source = await visual(), card = source.geometry.card;
      const crop = { x: Math.floor(card.x - 10), y: Math.floor(card.y - 10),
        width: Math.ceil(card.width + 20), height: Math.ceil(card.height + 20) };
      await clickHeaderAction(page, 'Screenshot');
      await page.locator('[data-nds-capture-layer]').waitFor();
      await page.mouse.move(crop.x, crop.y); await page.mouse.down();
      await page.mouse.move(crop.x + crop.width, crop.y + crop.height, { steps: 8 }); await page.mouse.up();
      await page.locator('[data-nds-shot-canvas]').waitFor();
      const shot = await page.evaluate(() => {
        const { png, w, h } = window.__nds_imagesUi.getState().editing; return { png, w, h };
      });
      const sx = shot.w / crop.width, sy = shot.h / crop.height;
      await solidPixels(shot.png, { x: Math.ceil((card.x - crop.x + 5) * sx), y: Math.ceil((card.y - crop.y + 20) * sy),
        width: Math.max(2, Math.floor(3 * sx)), height: Math.floor((card.height - 44) * sy) }, source.background, `${theme} native Screenshot`);
      await page.locator('.nds-shot-window').getByRole('button', { name: 'Cancel', exact: true }).click();
      assert.equal(await state(page), original, 'Screenshot retains the diagram and view');
      shots[theme] = shot;
    }
    assert.deepEqual(errors, []); assert.deepEqual(external, []);
    if (evidence) {
      fs.writeFileSync(path.join(evidence, 'canvas-readability.json'), JSON.stringify({ reports, exported }, null, 2));
      fs.writeFileSync(path.join(evidence, 'canvas-readability.svg'), svg);
      fs.writeFileSync(path.join(evidence, 'canvas-readability.png'), png);
      for (const [theme, shot] of Object.entries(shots))
        fs.writeFileSync(path.join(evidence, `canvas-readability-screenshot-${theme}.png`), Buffer.from(shot.png.split(',')[1], 'base64'));
    }
    console.log('PASS canvas readability: solid pattern-free cards, text/border contrast, default and custom connectors, unchanged Blank pixels/text/geometry/data/undo, standalone SVG, PNG and native Screenshot');
  } finally { await context.close(); }
}
async function connectorHeads(browser) {
  const { context, page, errors, external, warnings } = await boot(browser);
  const sample = {
    ...fixture,
    nodes: [...fixture.nodes, { ...fixture.nodes[0], id: 'spare', position: { x: 160, y: 620 }, data: { name: 'Spare', fields: {} } }],
    shapes: ['shape-a', 'shape-b'].map((id, index) => ({
      id, kind: 'rect', x: 680 + index * 380, y: 560 + index * 140, w: 220, h: 100,
      color: '#0078d4', width: 2, fillOpacity: .15,
    })),
    edges: [
      { ...fixture.edges[0], color: '#0078d4', sourceHandle: 's-r', targetHandle: 't-l',
        data: { retained: 'resource data', 'nds.connector.route': 'straight' } },
      { id: 'resource-shape', source: 'storage', target: 'shape-a', kind: 'link', sourceHandle: 's-b', targetHandle: 't-t',
        data: { retained: 'resource-shape data', 'nds.connector.head': 'none' } },
      { id: 'shape-shape', source: 'shape-a', target: 'shape-b', kind: 'link', sourceHandle: 's-r', targetHandle: 't-l',
        data: { retained: 'shape data', 'nds.connector.head': 'both' } },
    ],
  };
  const graph = () => page.evaluate(() => window.__nds_diagramStore.getState().diagram);
  const edgePath = id => page.locator(`.react-flow__edge[data-id="${id}"] .react-flow__edge-path`);
  async function select(id) {
    await page.evaluate(value => window.__nds_diagramStore.getState().selectEdge(value), id);
    await page.locator(`[data-nds-connector-controls="${id}"]`).waitFor();
  }
  async function choose(attribute, value) {
    const button = page.locator(`[data-nds-connector-${attribute}="${value}"]`);
    await button.click();
    assert.equal(await button.getAttribute('aria-pressed'), 'true');
    await settle(page);
  }
  async function markers(id, head) {
    const result = await edgePath(id).evaluate(element => {
      const reference = attribute => {
        const value = element.getAttribute(attribute);
        if (!value) return null;
        const match = /^url\((['"]?)#(.*?)\1\)$/.exec(value);
        const marker = match && document.getElementById(match[2]);
        return { id: match?.[2], defined: marker?.localName === 'marker' && marker.childElementCount > 0,
          orient: marker?.getAttribute('orient') };
      };
      return { start: reference('marker-start'), end: reference('marker-end'), path: element.getAttribute('d') };
    });
    assert.equal(Boolean(result.start), head === 'both', `${id}/${head}: source arrowhead`);
    assert.equal(Boolean(result.end), head !== 'none', `${id}/${head}: target arrowhead`);
    for (const marker of [result.start, result.end].filter(Boolean)) {
      assert(marker.defined, `${id}: arrowheads reference real native SVG definitions`);
      assert.equal(marker.orient, 'auto-start-reverse', 'Native orientation points the source head backwards');
    }
    if (head === 'both') assert.deepEqual(result.start, result.end, 'Both ends reuse the same native color and geometry');
    return result.path;
  }
  let loadCount = 0;
  async function load(file) {
    const title = 'Connector heads ' + (++loadCount);
    const choosing = page.waitForEvent('filechooser');
    await clickHeaderAction(page, 'Load JSON');
    await (await choosing).setFiles({ name: 'connector-heads.json', mimeType: 'application/json',
      buffer: Buffer.from(JSON.stringify({ ...file, meta: { ...file.meta, title } })) });
    await page.waitForFunction(value => window.__nds_diagramStore.getState().diagram.meta.title === value, title);
    await page.locator('.react-flow__node[data-id="app"]').waitFor();
    await page.locator('.react-flow__controls-fitview').click();
    await page.waitForTimeout(350);
  }
  async function pixelDifference(before, after) {
    return page.evaluate(async encoded => {
      const frames = await Promise.all(encoded.map(async data => {
        const image = new Image(); image.src = 'data:image/png;base64,' + data; await image.decode();
        const canvas = document.createElement('canvas'); canvas.width = image.width; canvas.height = image.height;
        const ctx = canvas.getContext('2d'); ctx.drawImage(image, 0, 0);
        return ctx.getImageData(0, 0, canvas.width, canvas.height).data;
      }));
      if (frames[0].length !== frames[1].length) throw new Error('Arrowhead changes must not resize the captured image');
      let changed = 0;
      for (let i = 0; i < frames[0].length; i += 4)
        if (Math.abs(frames[0][i] - frames[1][i]) + Math.abs(frames[0][i + 1] - frames[1][i + 1]) +
          Math.abs(frames[0][i + 2] - frames[1][i + 2]) > 30) changed++;
      return changed;
    }, [before.toString('base64'), after.toString('base64')]);
  }
  try {
    await load(sample);
    const original = JSON.parse((await downloaded(page, 'Save JSON')).toString('utf8'));
    assert.equal(original.shapes.length, 2, 'Both native shapes load without being dropped');
    await select('https');
    assert.equal(await page.locator('[data-nds-connector-head]').count(), 3, 'Connector offers Line, Arrow and Both');
    await markers('https', 'end');
    await markers('resource-shape', 'none');
    await markers('shape-shape', 'both');
    const startClip = await edgePath('https').evaluate(element => {
      const point = element.getPointAtLength(0), transformed = new DOMPoint(point.x, point.y).matrixTransform(element.getScreenCTM());
      return { x: Math.floor(transformed.x - 20), y: Math.floor(transformed.y - 20), width: 40, height: 40 };
    });
    const single = await page.screenshot({ clip: startClip, animations: 'disabled' });
    await choose('head', 'both');
    await markers('https', 'both');
    const both = await page.screenshot({ clip: startClip, animations: 'disabled' });
    const changedPixels = await pixelDifference(single, both);
    assert(changedPixels > 8, 'Both visibly paints a second arrowhead, not just a marker attribute');
    await page.locator('[data-nds-tool="move"]').focus();
    await page.keyboard.press('Control+z');
    await settle(page);
    await markers('https', 'end');
    await page.keyboard.press('Control+y');
    await settle(page);
    await markers('https', 'both');
    for (const head of ['none', 'end', 'both']) {
      await choose('head', head);
      await markers('https', head);
      assert.equal((await graph()).edges.find(edge => edge.id === 'https').data['nds.connector.head'], head === 'end' ? undefined : head);
    }
    for (const id of original.edges.map(edge => edge.id)) {
      await select(id);
      await choose('head', 'both');
      const paths = [];
      for (const routing of ['straight', 'bent']) {
        await choose('route', routing);
        paths.push(await markers(id, 'both'));
      }
      assert.notEqual(paths[0], paths[1], `${id}: Straight and Bent retain independent native routing`);
    }
    const saved = JSON.parse((await downloaded(page, 'Save JSON')).toString('utf8'));
    assert.equal(saved.edges.length, original.edges.length, 'Both adds arrowheads, not duplicate connections');
    assert.deepEqual(saved.nodes, original.nodes);
    assert.deepEqual(saved.shapes, original.shapes);
    assert.deepEqual(saved.notes, original.notes);
    for (const old of original.edges) {
      const edge = saved.edges.find(item => item.id === old.id);
      assert.equal(edge.data['nds.connector.head'], 'both');
      assert.equal(edge.data.retained, old.data.retained);
      for (const key of ['source', 'target', 'sourceHandle', 'targetHandle', 'kind', 'label', 'color'])
        assert.equal(edge[key], old[key], `${old.id}: changing heads preserves ${key}`);
    }
    await load(saved);
    for (const edge of saved.edges) await markers(edge.id, 'both');
    await page.waitForTimeout(1100);
    await page.reload();
    await page.locator('.react-flow__node[data-id="app"]').waitFor();
    for (const edge of saved.edges) await markers(edge.id, 'both');
    assert.deepEqual((await graph()).edges, saved.edges, 'Save/Load and browser recovery preserve both-headed edges');
    await select('https');
    await choose('head', 'both');
    await choose('route', 'straight');
    const source = await page.locator('.react-flow__node[data-id="app"] [data-handleid="s-b"]').boundingBox();
    const target = await page.locator('.react-flow__node[data-id="spare"] [data-handleid="t-t"]').boundingBox();
    assert(source && target);
    await page.mouse.move(source.x + source.width / 2, source.y + source.height / 2);
    await page.mouse.down();
    await page.mouse.move(target.x + target.width / 2, target.y + target.height / 2, { steps: 20 });
    await page.mouse.up();
    await page.waitForFunction(count => window.__nds_diagramStore.getState().diagram.edges.length === count, saved.edges.length + 1);
    await page.keyboard.press('Escape');
    const created = (await graph()).edges.find(edge => !saved.edges.some(old => old.id === edge.id));
    assert.equal(created.source, 'app'); assert.equal(created.target, 'spare');
    assert.equal(created.data['nds.connector.head'], 'both');
    assert.equal(created.data['nds.connector.route'], 'straight');
    await markers(created.id, 'both');
    await select('https');
    await choose('head', 'end');
    const singlePng = await downloaded(page, 'PNG');
    await choose('head', 'both');
    const svg = await downloaded(page, 'SVG'), png = await downloaded(page, 'PNG');
    assert.equal(png.subarray(0, 8).toString('hex'), '89504e470d0a1a0a');
    const changedExportPixels = await pixelDifference(singlePng, png);
    assert(changedExportPixels > 8, 'PNG export visibly includes the second arrowhead');
    const exported = await page.evaluate(text => {
      const doc = new DOMParser().parseFromString(text, 'image/svg+xml');
      const edge = doc.querySelector('[data-id="https"] .react-flow__edge-path');
      return { parseError: !!doc.querySelector('parsererror'), start: edge?.getAttribute('marker-start'),
        end: edge?.getAttribute('marker-end'), ids: [...doc.querySelectorAll('marker')].map(marker => marker.id) };
    }, svg.toString('utf8'));
    assert(!exported.parseError, 'Native SVG export is valid');
    for (const reference of [exported.start, exported.end]) {
      const match = reference && /^url\((['"]?)#(.*?)\1\)$/.exec(reference);
      assert(match && exported.ids.includes(match[2]), 'SVG export retains both arrowheads and their definitions');
    }
    const layouts = [];
    await select('https');
    for (const width of [1600, 1024]) {
      await page.setViewportSize({ width, height: 960 });
      if (width === 1024) {
        const handle = await page.getByRole('separator', { name: 'Resize panel', exact: true }).last().boundingBox();
        await page.mouse.move(handle.x + handle.width / 2, handle.y + handle.height / 2);
        await page.mouse.down(); await page.mouse.move(handle.x + 200, handle.y + handle.height / 2, { steps: 10 }); await page.mouse.up();
        assert.equal(await page.evaluate(() => localStorage.getItem('nds.propertyPanelWidth')), '220');
      }
      for (const theme of ['light', 'dark']) {
        await page.evaluate(value => window.__nds_themeStore.getState().setPref(value), theme);
        for (const language of ['en', 'ja', 'zh', 'es', 'pt', 'fr', 'de', 'ko']) {
          await page.evaluate(value => window.__nds_i18nStore.getState().setLang(value), language);
          await settle(page);
          const buttons = await page.locator('[data-nds-connector-head]').evaluateAll(elements => elements.map(element => {
            const box = element.getBoundingClientRect(), text = element.querySelector('span'), range = document.createRange();
            range.selectNodeContents(text);
            return { width: box.width, height: box.height, label: text.textContent, fits: element.scrollWidth <= element.clientWidth &&
              [...range.getClientRects()].every(rect => rect.left >= box.left && rect.right <= box.right && rect.top >= box.top && rect.bottom <= box.bottom) };
          }));
          assert.equal(buttons.length, 3);
          assert.equal(buttons[2].label === 'Both', language === 'en', 'Both follows the selected UI language');
          assert(buttons.every(button => button.fits && Math.abs(button.width - buttons[0].width) <= 1 &&
            button.height === buttons[0].height), `${width}/${theme}/${language}: all three buttons match and text stays inside`);
          layouts.push({ width, theme, language, buttons });
        }
      }
    }
    assert.deepEqual(errors, []); assert.deepEqual(external, []);
    const captureWarnings = warnings.filter(message => message.includes('unresolved SVG reference'));
    // React Flow's HTML accessibility descriptions are outside the captured SVG.
    assert.deepEqual(captureWarnings.filter(message =>
      !/^Production capture: unresolved SVG reference #react-flow__edge-desc-\d+$/.test(message)), [],
    'Arrowheads must not have unresolved SVG definitions');
    if (captureWarnings.length) console.log(`INFO native capture: ${captureWarnings.length} existing non-SVG accessibility-reference warnings; all marker definitions resolve`);
    if (evidence) {
      fs.writeFileSync(path.join(evidence, 'connector-heads.json'), JSON.stringify({ changedPixels, changedExportPixels, created, exported, layouts, captureWarnings }, null, 2));
      fs.writeFileSync(path.join(evidence, 'connector-heads.svg'), svg);
      fs.writeFileSync(path.join(evidence, 'connector-heads.png'), png);
      fs.writeFileSync(path.join(evidence, 'connector-heads-source-before.png'), single);
      fs.writeFileSync(path.join(evidence, 'connector-heads-source-after.png'), both);
    }
    console.log('PASS connector heads: Line/Arrow/Both, native marker pixels and orientation, Straight/Bent, resources and shapes, undo/redo, JSON/recovery, manual connection defaults, SVG/PNG and equal translated controls at 220px');
  } finally { await context.close(); }
}
async function diagramSearch(browser) {
 const { context, page, errors, external } = await boot(browser);
 const results = () => page.locator('[data-nds-find-result]');
 const input = page.locator('[data-nds-find-input]');
 const matches = () => results().evaluateAll(elements =>
   elements.map(element => `${element.dataset.ndsFindKind}:${element.dataset.ndsFindResult}`));
 const model = () => page.evaluate(() => {
   const diagram = window.__nds_diagramStore.getState(), tabs = window.__nds_tabsStore.getState();
   return structuredClone({ diagram: diagram.diagram, history: diagram.history, shapes: tabs.activeTab().shapes,
     undo: tabs.undoStack, router: window.__nds_undoRouter.snapshot() });
 });
 const zoom = () => page.locator('.react-flow__viewport').evaluate(element =>
   new DOMMatrix(getComputedStyle(element).transform).a);
 const saved = async () => {
   const value = JSON.parse((await downloaded(page, 'Save JSON')).toString());
   delete value.meta.updatedUtc;
   return value;
 };
 const find = async query => {
   await page.locator('[data-nds-find]').click();
   await input.fill(query);
 };
 try {
   const value = structuredClone(fixture);
   value.nodes[0].data.name = 'Failover app';
   value.shapes = [
     { id: 'rectangle', kind: 'rect', x: 1200, y: 200, w: 240, h: 160, rotation: 35,
       color: '#334155', width: 2, fillOpacity: .1, text: 'Failover app\nPrimary stage\nFailover\ngroup\n10.50.1.4' },
     { id: 'ellipse', kind: 'ellipse', cx: 1800, cy: 700, rx: 120, ry: 80, rotation: 25,
       color: '#334155', width: 2, fillOpacity: .1, text: 'Replica failover' },
     { id: 'arrow', kind: 'arrow', from: { x: 1400, y: 900 }, to: { x: 1900, y: 1000 }, rotation: -30,
       color: '#334155', width: 2, text: 'Failover flow' },
     { id: 'callout-search', kind: 'callout', x: 2200, y: 300, w: 260, h: 160, anchor: { x: 3100, y: 1000 },
       color: '#334155', width: 2, fillOpacity: .1, text: 'Check\nFailover callout' },
     { id: 'database-search', kind: 'rect', geom: 'database', x: 1600, y: 1300, w: 200, h: 220, rotation: 90,
       color: '#334155', width: 2, fillOpacity: .1, text: 'Database\nFailover SQL' },
     { id: 'text-search', kind: 'rect', x: 2400, y: 1300, w: 280, h: 160,
       color: '#334155', width: 0, fillOpacity: 0, text: 'Remote note\nFailover handover' },
     { id: 'metadata-only', kind: 'rect', x: 2600, y: 200, w: 120, h: 100,
       color: '#334155', width: 2, fillOpacity: 0 },
   ];
   await page.evaluate(value => {
     const loaded = window.__nds_tabsStore.getState().loadStudioFile(JSON.stringify(value));
     if (!loaded.ok) throw new Error(loaded.error);
   }, value);
   await page.locator('[data-nds-shape="rectangle"]').waitFor();
   await page.waitForTimeout(400);
   const original = await model(), originalJSON = await saved();
   await find('   ');
   assert.equal(await results().count(), 0, 'A blank query does not list every shape');
   await input.fill('FaIlOvEr');
   assert.deepEqual(await matches(), ['node:app', ...value.shapes.slice(0, 6).map(shape => `shape:${shape.id}`)],
     'Resources and every native shape text kind match together, including identical resource/shape labels');
   await input.fill('  failover   group  ');
   assert.deepEqual(await matches(), ['shape:rectangle'], 'Search spans multiline text and normalizes whitespace');
   await input.fill('10.50.1');
   assert.deepEqual(await matches(), ['shape:rectangle'], 'Partial matching includes later shape text lines');
   assert.match(await results().first().locator('small').textContent(), /10\.50\.1\.4/,
     'The result previews the matching line, not only the shape title');
   await input.fill('metadata-only');
   assert.equal(await results().count(), 0, 'Hidden IDs and shapes without editable text are not text matches');
   await page.keyboard.press('Escape');
   assert.deepEqual(await model(), original, 'Searching and dismissing Find preserve content and undo history');
   await page.locator('[data-nds-tool="pan"]').click();
   await openHeaderMenu(page, 'canvas-view');
   await page.getByRole('menuitemcheckbox', { name: 'Lock layout', exact: true }).click();
   const centers = [
     ['rectangle', 1320, 280], ['ellipse', 1800, 700], ['arrow', 1650, 950],
     ['callout-search', 2330, 380], ['database-search', 1700, 1410], ['text-search', 2540, 1380],
   ];
   for (const [id, x, y] of centers) {
     await page.evaluate(() => window.__nds_diagramStore.getState().selectNode('storage'));
     await page.waitForTimeout(400);
     await find('failover');
     const beforeZoom = await zoom();
     const result = page.locator(`[data-nds-find-kind="shape"][data-nds-find-result="${id}"]`);
     await result.focus(); await page.keyboard.press('Enter');
     await page.waitForTimeout(500);
     const selection = await page.evaluate(() => ({
       shapes: window.__nds_annotationStore.getState().selectedShapeIds,
       nodes: window.__nds_diagramStore.getState().selectedNodeIds,
       edges: window.__nds_diagramStore.getState().selectedEdgeIds,
       tool: window.__nds_annotationStore.getState().tool,
     }));
     assert.deepEqual(selection, { shapes: [id], nodes: [], edges: [], tool: 'pan' },
       `${id}: Find selects the shape exclusively, preserving Hand mode while locked`);
     assert.equal(await zoom(), beforeZoom, `${id}: Find does not change zoom`);
     const centered = await page.locator('.react-flow').evaluate((element, point) => {
       const matrix = new DOMMatrix(getComputedStyle(element.querySelector('.react-flow__viewport')).transform);
       return Math.abs(point.x * matrix.a + matrix.e - element.clientWidth / 2) < 2 &&
         Math.abs(point.y * matrix.d + matrix.f - element.clientHeight / 2) < 2;
     }, { x, y });
     assert(centered, `${id}: Find centers the shape body after selection and inspector layout`);
   }
   await find('failover');
   await page.locator('[data-nds-find-kind="node"][data-nds-find-result="app"]').click();
   await page.waitForTimeout(400);
   assert.deepEqual(await page.evaluate(() => window.__nds_annotationStore.getState().selectedShapeIds), [],
     'Returning to a resource result clears shape selection');
   assert.deepEqual(await model(), original, 'Find selection and centering never alter model or undo journals');
   assert.deepEqual(await saved(), originalJSON, 'Save JSON content is unchanged by shape searches');
   await page.locator('[data-nds-layout-locked]').click();
   await find('fresh searchable');
   await page.evaluate(() => {
     const tabs = window.__nds_tabsStore.getState(), shape = tabs.activeTab().shapes.find(shape => shape.id === 'rectangle');
     tabs.updateShape({ ...shape, text: 'Fresh searchable text' });
   });
   assert.deepEqual(await matches(), ['shape:rectangle'], 'Open results react to native shape-text updates');
   await page.keyboard.press('Escape');
   await page.locator('[data-nds-tool="move"]').focus();
   await page.keyboard.press('Control+z'); await settle(page);
   await find('fresh searchable');
   assert.equal(await results().count(), 0, 'Undo restores shape text and removes the newer match');
   await input.fill('failover');
   assert.equal(await results().count(), 7);
   await page.keyboard.press('Escape');
   const active = await page.evaluate(() => {
     const tabs = window.__nds_tabsStore.getState(), id = tabs.activeTabId;
     tabs.addTab(); return id;
   });
   await settle(page); await find('failover');
   assert.equal(await results().count(), 0, 'Shape search stays within the active diagram');
   await page.keyboard.press('Escape');
   await page.evaluate(id => window.__nds_tabsStore.getState().switchTab(id), active);
   await settle(page); await find('failover');
   assert.equal(await results().count(), 7, 'Returning to the original tab restores its shape search scope');
   if (evidence) await page.screenshot({ path: path.join(evidence, 'shape-search.png') });
   assert.deepEqual(errors, []); assert.deepEqual(external, []);
   console.log('PASS Find text: resources and all native shape kinds, multiline/partial/case matching, matching-line previews, native centering at unchanged zoom, locked Hand navigation, live edits/undo, tab isolation and unchanged JSON/history');
 } finally { await context.close(); }
}

async function canvasNavigation(browser) {
 const { context, page, errors, external } = await boot(browser);
 const model = () => page.evaluate(() => {
   const diagram = window.__nds_diagramStore.getState(), tabs = window.__nds_tabsStore.getState();
   return structuredClone({ diagram: diagram.diagram, history: diagram.history, gesture: diagram.gestureBase,
     shapes: tabs.activeTab().shapes, undo: tabs.undoStack, router: window.__nds_undoRouter.snapshot() });
 });
 const camera = () => page.locator('.react-flow__viewport').evaluate(element => {
   const matrix = new DOMMatrix(getComputedStyle(element).transform);
   return { x: matrix.e, y: matrix.f, zoom: matrix.a };
 });
 const sameCamera = async (expected, label) => {
   const actual = await camera();
   for (const key of ['x', 'y', 'zoom'])
     assert(Math.abs(actual[key] - expected[key]) < (key === 'zoom' ? .00001 : .01),
       `${label}: ${key} should restore ${expected[key]}, received ${actual[key]}`);
 };
 const restoreView = async () => {
   await page.locator('[data-nds-return-view]').click();
   await page.waitForTimeout(400);
 };
 const focus = async () => {
   if (await page.locator('[data-nds-return-view]').count()) await restoreView();
   await page.locator('[data-nds-focus-selection]').click();
   await page.waitForTimeout(400);
 };
 const framed = async selector => {
   const pane = await page.locator('.react-flow').boundingBox();
   for (const element of await page.locator(selector).all()) {
     // CDP boundingBox overestimates nested, rotated SVG groups.
     const box = await element.evaluate(element => element.getBoundingClientRect().toJSON());
     const inside = box && box.x >= pane.x - 1 && box.y >= pane.y - 1 &&
       box.x + box.width <= pane.x + pane.width + 1 && box.y + box.height <= pane.y + pane.height + 1;
     if (!inside && evidence) {
       await page.screenshot({ path: path.join(evidence, 'navigation-focus-failure.png') });
       fs.writeFileSync(path.join(evidence, 'navigation-focus-failure.json'),
         JSON.stringify({ selector, box, pane, camera: await camera() }, null, 2));
     }
     assert(inside,
     `${selector}: Focus frames the actual rendered selection ${JSON.stringify({ box, pane, camera: await camera() })}`);
   }
 };
 const drag = async locator => {
   const box = await locator.boundingBox();
   assert(box);
   const x = box.x + box.width / 2, y = box.y + box.height / 2;
   await page.mouse.move(x, y); await page.mouse.down();
   await page.mouse.move(x + 80, y + 45, { steps: 12 }); await page.mouse.up();
   await settle(page);
 };
 try {
   const value = structuredClone(fixture);
   value.nodes[0].data.fields = { 'custom:IP': '10.20.1.4', 'custom:Role': 'Shared' };
   value.nodes[0].data.subtitle = 'Frontend service';
   value.nodes[1].data.fields = { 'custom:Role': 'Shared' };
   value.shapes = [
     { id: 'rotated', kind: 'rect', x: 1100, y: 200, w: 240, h: 140, rotation: 35,
       color: '#334155', width: 2, fillOpacity: .1, text: 'Rotated selection' },
     { id: 'callout', kind: 'callout', x: 100, y: 1200, w: 220, h: 140, anchor: { x: 900, y: 1600 },
       color: '#334155', width: 2, fillOpacity: .1, text: 'Distant callout' },
   ];
   await page.evaluate(value => {
     const result = window.__nds_tabsStore.getState().loadStudioFile(JSON.stringify(value));
     if (!result.ok) throw new Error(result.error);
   }, value);
   await page.locator('.react-flow__node[data-id="app"]').waitFor();
   await page.waitForTimeout(500);
   assert.equal(await page.locator('[data-nds-focus-selection]').count(), 0, 'Focus is conditional on selection');
   const original = await model();
   await page.locator('[data-nds-find]').click();
   const input = page.locator('[data-nds-find-input]');
   assert(await input.evaluate(element => element === document.activeElement));
   assert.equal(await page.locator('[data-nds-find-result]').count(), 0);
   await input.fill('missing resource');
   assert(await page.getByText('No matching resources or shapes in this diagram.', { exact: true }).isVisible());
   for (const query of ['aPP', 'FRONTEND', '10.20.1.4']) {
     await input.fill(query);
     assert.deepEqual(await page.locator('[data-nds-find-result]').evaluateAll(elements =>
       elements.map(element => element.dataset.ndsFindResult)), ['app'], `${query}: names, subtitles and fields are local and case-insensitive`);
   }
   await input.fill('shared');
   await page.keyboard.press('ArrowUp');
   assert.equal(await page.locator(':focus').getAttribute('data-nds-find-result'), 'storage');
   await page.keyboard.press('ArrowDown');
   assert.equal(await page.locator(':focus').getAttribute('data-nds-find-result'), 'app');
   await page.keyboard.press('Escape');
   assert(await page.locator('[data-nds-find]').evaluate(element => element === document.activeElement));
   assert.deepEqual(await model(), original, 'Opening and dismissing Find has no model/history effect');
   await page.locator('[data-nds-find]').click();
   await input.fill('10.20.1.4');
   const zoom = (await camera()).zoom;
   await page.keyboard.press('ArrowDown'); await page.keyboard.press('Enter');
   await page.waitForTimeout(500);
   assert.equal(await page.evaluate(() => window.__nds_diagramStore.getState().selectedNodeId), 'app');
   assert.equal((await camera()).zoom, zoom, 'Find retains native zoom');
   const center = await page.locator('.react-flow__node[data-id="app"]').boundingBox();
   const pane = await page.locator('.react-flow').boundingBox();
   assert(Math.abs(center.x + center.width / 2 - pane.x - pane.width / 2) < 2 &&
     Math.abs(center.y + center.height / 2 - pane.y - pane.height / 2) < 2, 'Find centers the selected resource after inspector layout');
   assert.deepEqual(await model(), original, 'Find changes only selection and camera');
   const beforeFocus = await camera();
   await focus(); await framed('.react-flow__node[data-id="app"]');
   assert(await page.locator('[data-nds-return-view]').isVisible(), 'Focus offers an immediate return action');
   assert.equal(await page.locator('[data-nds-focus-selection]').count(), 0, 'Back uses the same toolbar slot as Focus');
   await page.locator('.react-flow__controls-zoomout').click(); await page.waitForTimeout(300);
   await page.evaluate(() => window.__nds_diagramStore.getState().selectNode(null));
   await page.locator('[data-nds-tool="pan"]').click();
   await settle(page);
   const returnPanPoint = await page.locator('.react-flow').evaluate(element => {
     const box = element.getBoundingClientRect();
     for (let y = box.y + 190; y < box.bottom - 80; y += 20)
       for (let x = box.x + 32; x < box.right - 80; x += 20)
         if (document.elementFromPoint(x, y)?.classList.contains('react-flow__pane')) return { x, y };
     throw new Error('No empty Hand target for return-view check');
   });
   const beforeReturnPan = await camera();
   await page.mouse.move(returnPanPoint.x, returnPanPoint.y); await page.mouse.down();
   await page.mouse.move(returnPanPoint.x + 70, returnPanPoint.y + 40, { steps: 12 });
   await page.mouse.up(); await settle(page);
   assert.notDeepEqual(await camera(), beforeReturnPan, 'Hand panning changes the camera after Focus');
   assert(await page.locator('[data-nds-return-view]').isVisible(), 'Panning, zooming and deselection retain Back');
   await clickHeaderAction(page, 'Fit diagram'); await page.waitForTimeout(350);
   assert(await page.locator('[data-nds-return-view]').isVisible(), 'Fit diagram does not overwrite the return point');
   await restoreView();
   await sameCamera(beforeFocus, 'Back restores the exact pre-Focus view, not Fit or 100%');
   assert(await trigger(page, 'canvas-view').evaluate(element => element === document.activeElement),
     'Back after deselection returns keyboard focus to View');
   assert.equal(await page.locator('[data-nds-return-view]').count(), 0);
   assert.equal(await page.locator('[data-nds-focus-selection]').count(), 0);
   assert.deepEqual(await model(), original, 'Focus, pan, zoom, Fit and Back leave diagram and history untouched');
   await page.locator('[data-nds-tool="move"]').click();
   await page.evaluate(() => window.__nds_diagramStore.getState().applyNodeSelection([
     { id: 'app', selected: true }, { id: 'storage', selected: true },
   ]));
   await page.waitForTimeout(350); await focus();
   await framed('.react-flow__node[data-id="app"], .react-flow__node[data-id="storage"]');
   for (const id of ['rotated', 'callout']) {
     await page.evaluate(id => {
       window.__nds_diagramStore.getState().selectNode(null);
       window.__nds_annotationStore.getState().setSelectedShapes([id]);
     }, id);
     await settle(page); await focus(); await framed(`[data-nds-shape="${id}"]`);
   }
   await page.evaluate(() => {
     window.__nds_annotationStore.getState().clearShapeSelection();
     window.__nds_diagramStore.getState().selectEdge('https');
   });
   await settle(page); await focus();
   await framed('.react-flow__edge[data-id="https"] .react-flow__edge-path');
   await framed('.react-flow__node[data-id="app"], .react-flow__node[data-id="storage"]');
   assert.deepEqual(await model(), original, 'Focus on resources, multiselections, rotated shapes, callouts and connectors never moves them');

   await page.evaluate(() => {
     const store = window.__nds_diagramStore.getState();
     store.updateNodeName('app', 'Edited App');
     store.selectEdge(null); store.selectNode('app');
   });
   await settle(page); await focus();
   const edited = await model(), savedBefore = JSON.parse((await downloaded(page, 'Save JSON')).toString());
   await trigger(page, 'canvas-view').focus(); await page.keyboard.press('ArrowDown');
   assert.equal(await page.locator(':focus').getAttribute('data-nds-fit-diagram'), 'true');
   await page.keyboard.press('End');
   assert.equal(await page.locator(':focus').getAttribute('role'), 'menuitemcheckbox');
   await page.keyboard.press('Enter');
   assert(await page.locator('[data-nds-layout-locked]').isVisible());
   assert.equal(await page.locator('[data-nds-annotation-undo]').getAttribute('title'), 'Unlock layout to undo or redo');
   assert(await page.getByText(/Layout locked\. Select objects, use Hand/).isVisible());
   assert.deepEqual(await model(), edited, 'Lock is session-only, with no undo entry');
   const appName = page.locator('.react-flow__node[data-id="app"]').getByText('Edited App', { exact: true });
   await drag(appName);
   assert.equal(await page.locator('.react-flow__resize-control.handle').count(), 0, 'Resource resize controls are hidden while locked');
   assert.deepEqual(await model(), edited, 'Real resource drag cannot move a locked node');
   await page.evaluate(() => {
     const diagram = window.__nds_diagramStore.getState(), tabs = window.__nds_tabsStore.getState();
     const shape = tabs.activeTab().shapes.find(shape => shape.id === 'rotated');
     diagram.moveNode('app', { x: 0, y: 0 });
     diagram.updateNode('app', { position: { x: 5, y: 5 } });
     diagram.updateNodeSize('app', { w: 900, h: 900 });
     diagram.matchNodeSize('app', 'storage');
     diagram.updateEdge('https', { source: 'storage', data: { 'nds.connector.route': 'bent' } });
     tabs.updateShape({ ...shape, rotation: 90 });
     tabs.updateShapes([{ ...shape, x: 500 }]);
     tabs.applyStylePatch('rect', ['rotated'], { rotation: 180 });
     diagram.beginGesture(); diagram.undo(); diagram.redo(); tabs.undo();
   });
   await settle(page);
   assert.deepEqual(await model(), edited, 'All native geometry/history actions reject locked mutations');
   assert(await page.getByText('Unlock layout to move, resize, rotate or adjust connections.', { exact: true }).first().isVisible());
   await page.locator('[data-nds-tool="move"]').focus();
   await page.keyboard.press('Control+z'); await page.keyboard.press('Control+y');
   assert.deepEqual(await model(), edited, 'Locked shortcuts do not consume the cross-store undo journal');
   await page.evaluate(() => window.__nds_diagramStore.getState().selectEdge('https'));
   await settle(page);
   assert(await page.locator('[data-nds-connector-route="bent"]').isDisabled(), 'Connector choices cannot alter session defaults while locked');
   await page.evaluate(() => {
     window.__nds_diagramStore.getState().selectEdge(null);
     window.__nds_diagramStore.getState().selectNode(null);
     window.__nds_annotationStore.getState().setSelectedShapes(['rotated']);
   });
   await settle(page); await focus();
   await drag(page.locator('[data-nds-shape="rotated"] [data-nds-shape-hit="fill"]').first());
   assert.deepEqual(await model(), edited, 'Real shape drag cannot move a locked shape');
   assert.equal(await page.locator('[data-nds-shape-handle]').count(), 0, 'Shape resize and rotation controls are hidden while locked');
   assert.equal(await page.locator('[data-nds-shape-connect-anchor], [data-nds-shape-connect-dot]').count(), 0,
     'Locked shapes never advertise editable connection anchors');
   assert.deepEqual(await page.evaluate(() => window.__nds_annotationStore.getState().selectedShapeIds), ['rotated'], 'Locked shapes remain selectable');

   await page.locator('[data-nds-tool="pan"]').click();
   const point = await page.locator('.react-flow').evaluate(element => {
     const box = element.getBoundingClientRect();
     for (let y = box.y + 190; y < box.bottom - 160; y += 20)
       for (let x = box.x + 32; x < box.right - 160; x += 20)
         if (document.elementFromPoint(x, y)?.classList.contains('react-flow__pane')) return { x, y };
     throw new Error('No empty native Hand target');
   });
   const beforePan = await camera();
   await page.mouse.move(point.x, point.y); await page.mouse.down();
   await page.mouse.move(point.x + 75, point.y + 45, { steps: 14 }); await page.mouse.up(); await settle(page);
   assert.notDeepEqual(await camera(), beforePan, 'Native Hand left-drag pans while locked');
   const beforeZoom = (await camera()).zoom;
   await page.locator('.react-flow__controls-zoomout').click(); await page.waitForTimeout(300);
   const buttonZoom = (await camera()).zoom;
   assert(buttonZoom < beforeZoom, 'Native zoom buttons work while locked');
   await page.mouse.move(point.x, point.y); await page.mouse.wheel(0, -140); await page.waitForTimeout(350);
   assert.notEqual((await camera()).zoom, buttonZoom, 'Native wheel zoom remains active');
   assert.deepEqual(await model(), edited, 'Locked pan and zoom change only the camera');
   const savedLocked = JSON.parse((await downloaded(page, 'Save JSON')).toString());
   assert.deepEqual(savedLocked, savedBefore, 'Lock, selection and camera changes never leak into saved JSON');
   await page.locator('[data-nds-layout-locked]').click();
   await page.locator('[data-nds-tool="move"]').click();
   await page.keyboard.press('Control+z'); await settle(page);
   assert.equal(await page.evaluate(() => window.__nds_diagramStore.getState().diagram.nodes[0].data.name), 'App',
     'Unlock resumes the exact undo that was blocked, without losing journal entries');
   await page.evaluate(() => {
     window.__nds_annotationStore.getState().clearShapeSelection();
     window.__nds_diagramStore.getState().selectNode('app');
   });
   await settle(page); await focus();
   const beforeDrag = await model();
   await drag(page.locator('.react-flow__node[data-id="app"]').getByText('App', { exact: true }));
   assert.notDeepEqual((await model()).diagram.nodes[0].position, beforeDrag.diagram.nodes[0].position, 'Unlock restores real node dragging');
   await page.locator('[data-nds-tool="move"]').focus(); await page.keyboard.press('Control+z'); await settle(page);
   assert.deepEqual((await model()).diagram, beforeDrag.diagram, 'Unlocked native drag still has one-step undo');
   const active = await page.evaluate(() => {
     const tabs = window.__nds_tabsStore.getState(), active = tabs.activeTabId;
     tabs.addTab(); return active;
   });
   await settle(page); await page.locator('[data-nds-find]').click();
   assert.equal(await page.locator('[data-nds-return-view]').count(), 0, 'Another tab cannot inherit a Focus return point');
   await input.fill('10.20.1.4');
   assert.equal(await page.locator('[data-nds-find-result]').count(), 0, 'Find cannot search another tab');
   await page.keyboard.press('Escape');
   await page.evaluate(id => window.__nds_tabsStore.getState().switchTab(id), active);
   await settle(page);
   assert.equal(await page.locator('[data-nds-return-view]').count(), 0, 'Tab changes clear stale return points');
   await page.evaluate(() => window.__nds_diagramStore.getState().selectNode('app'));
   await page.waitForTimeout(400);
   for (const reducedMotion of ['no-preference', 'reduce']) {
     await page.emulateMedia({ reducedMotion });
     const beforeRapidFocus = await camera();
     await page.locator('[data-nds-focus-selection]').click();
     await page.locator('[data-nds-return-view]').click();
     await page.waitForTimeout(400);
     await sameCamera(beforeRapidFocus, `${reducedMotion}: a quick Back cannot be overwritten by pending Focus`);
   }
   await focus();
   await page.evaluate(value => window.__nds_tabsStore.getState().loadStudioFile(JSON.stringify(value)), value);
   await page.waitForTimeout(400);
   assert.equal(await page.locator('[data-nds-return-view]').count(), 0, 'Loading content into the same tab clears the return point');
   await page.evaluate(() => window.__nds_diagramStore.getState().selectNode('app'));
   await settle(page); await focus();
   await clickHeaderAction(page, 'New');
   assert.equal(await page.locator('[data-nds-return-view]').count(), 0, 'New clears the return point');
   assert.deepEqual(errors, []); assert.deepEqual(external, []);
   console.log('PASS navigation: grouped View, exact Focus/Back after pan/zoom/Fit/deselection, rapid/reduced-motion return, tab/load/New reset, native selections, lock/undo protection and unchanged JSON');
 } finally { await context.close(); }
}

async function navigationLayouts(browser) {
 const { context, page, errors, external } = await boot(browser);
 const layouts = [];
 try {
   await page.evaluate(value => {
     window.__nds_tabsStore.getState().loadStudioFile(JSON.stringify(value));
     window.__nds_diagramStore.getState().selectNode('app');
   }, fixture);
   await page.waitForTimeout(400);
   await trigger(page, 'canvas-view').click();
   await page.getByRole('menuitemcheckbox', { name: 'Lock layout', exact: true }).click();
   await page.locator('[data-nds-focus-selection]').click();
   await page.waitForTimeout(400);
   for (const width of [1600, 1024]) {
     await page.setViewportSize({ width, height: 960 });
     for (const theme of ['light', 'dark']) {
       await page.evaluate(value => window.__nds_themeStore.getState().setPref(value), theme);
       for (const language of ['en', 'ja', 'zh', 'es', 'pt', 'fr', 'de', 'ko']) {
         await page.evaluate(value => window.__nds_i18nStore.getState().setLang(value), language);
         await settle(page); await matchedControls(page, language === 'en');
         const controls = await page.locator('[data-nds-canvas-view-controls]').evaluate(element => {
           const host = element.closest('[data-nds-fullscreen-target]').getBoundingClientRect();
           const toolbar = document.querySelector('[data-nds-annotation-toolbar]').getBoundingClientRect();
           const buttons = [...element.querySelectorAll('button')].filter(button => button.getClientRects().length &&
             !button.closest('[role="menu"]')).map(button => {
             const box = button.getBoundingClientRect();
             return { text: button.textContent, inside: box.left >= host.left && box.right <= host.right &&
               box.top >= host.top && box.bottom <= host.bottom, fits: button.scrollWidth <= button.clientWidth,
             clear: box.right <= toolbar.left || box.left >= toolbar.right || box.bottom <= toolbar.top || box.top >= toolbar.bottom };
           });
           return { buttons, help: element.querySelector('[role="status"]').textContent };
         });
         assert.equal(controls.buttons.length, 4, 'Only View, Find, Back and the active layout-lock indicator remain outside the menu');
         assert(controls.buttons.every(button => button.inside && button.fits && button.clear),
           `${width}/${theme}/${language}: every translated control is reachable and avoids the drawing toolbar: ${JSON.stringify(controls)}`);
         assert.equal(controls.buttons.find(button => button.text === 'Find') !== undefined, language === 'en', 'Find follows the UI language');
         await boundedMenu(page, 'canvas-view');
         await page.locator('[data-nds-find]').click();
         await page.locator('[data-nds-find-input]').fill('app');
         const find = await page.locator('#nds-find-resources').evaluate(element => {
           const box = element.getBoundingClientRect(), host = element.closest('[data-nds-fullscreen-target]').getBoundingClientRect();
           return { inside: box.left >= host.left && box.right <= host.right && box.bottom <= host.bottom,
             fits: element.scrollWidth <= element.clientWidth, title: element.querySelector('strong').textContent };
         });
         assert(find.inside && find.fits, `${width}/${theme}/${language}: native Find stays on the canvas`);
         assert.equal(find.title === 'Find in this diagram', language === 'en');
         await page.keyboard.press('Escape');
         await page.locator('[data-nds-microsoft-docs]').click();
         assert(await page.locator('[data-nds-docs-query]').evaluate(element => element === document.activeElement));
         const docs = await page.locator('#nds-microsoft-docs').evaluate(element => {
           const box = element.getBoundingClientRect();
           return { inside: box.left >= 0 && box.right <= innerWidth && box.top >= 0 && box.bottom <= innerHeight,
             fits: element.scrollWidth <= element.clientWidth, title: element.querySelector('h2').textContent };
         });
         assert(docs.inside && docs.fits, `${width}/${theme}/${language}: Docs is readable inside the viewport`);
         assert.equal(docs.title === 'Search Azure documentation', language === 'en');
         await page.keyboard.press('Escape');
         assert(await page.locator('[data-nds-microsoft-docs]').evaluate(element => element === document.activeElement));
         layouts.push({ width, theme, language, controls, find, docs });
       }
     }
   }
   const searchKeys = new Set([
     'Find resources and shape text',
     'Search resource names, IPs, field values and shape text. Choose a result to select and center it.',
     'Name, IP address or shape text', 'Enter a name, IP address or shape text.',
     'Azure-focused search across Microsoft Learn, including guides, CLI, SDKs and API references.',
     'For example: Azure Storage SDK',
   ]);
   const missing = await page.evaluate(() => window.__nds_i18nMissing?.() || {});
   for (const [language, keys] of Object.entries(missing))
     assert.deepEqual(keys.filter(key => searchKeys.has(key)), [], `${language}: search controls are translated`);
   await page.evaluate(() => window.__nds_i18nStore.getState().setLang('en'));
   await page.setViewportSize({ width: 1600, height: 960 });
   await page.locator('[data-nds-return-view]').click(); await page.waitForTimeout(350);
   await clickHeaderAction(page, 'Fullscreen');
   await page.waitForFunction(() => document.fullscreenElement);
   await settle(page); await matchedControls(page, true);
   await page.locator('[data-nds-find]').click(); await page.keyboard.press('Escape');
   await page.locator('[data-nds-focus-selection]').click();
   await clickHeaderAction(page, 'Exit fullscreen');
   await page.waitForFunction(() => !document.fullscreenElement);
   await page.locator('[data-nds-notes-open]').click();
   await page.locator('[data-nds-notes-width-resize]').focus(); await page.keyboard.press('Home');
   await settle(page); await matchedControls(page, true);
   await page.locator('[data-nds-microsoft-docs]').click();
   await page.keyboard.press('Escape');
   assert.deepEqual(errors, []); assert.deepEqual(external, []);
   if (evidence) fs.writeFileSync(path.join(evidence, 'navigation-layouts.json'), JSON.stringify(layouts, null, 2));
   console.log('PASS navigation layouts: compact View/Find/Back, both themes, eight languages, normal/narrow canvases with inspector, native dialogs/focus, fullscreen and open Notes');
 } finally { await context.close(); }
}

async function azureDocumentation(browser) {
 const { context, page, errors, external } = await boot(browser);
 const endpoint = 'https://learn.microsoft.com/api/mcp', requests = [];
 let mode = 'sse';
 const rows = [
   { title: 'Azure virtual machines', contentUrl: 'https://learn.microsoft.com/en-us/azure/virtual-machines/overview' },
   { title: 'Private Endpoint DNS', contentUrl: 'https://learn.microsoft.com/en-us/azure/private-link/private-endpoint-dns#integration' },
   { title: 'Duplicate chunk', contentUrl: 'https://learn.microsoft.com/en-us/azure/private-link/private-endpoint-dns#other' },
   { title: 'Microsoft 365 article', contentUrl: 'https://learn.microsoft.com/en-us/microsoft-365/admin/setup' },
   { title: 'Unofficial', contentUrl: 'https://learn.microsoft.com.example.invalid/azure/networking' },
   { title: 'Unsafe', contentUrl: 'javascript:alert(1)' },
   { title: 'Azure network troubleshooting', contentUrl: 'https://learn.microsoft.com/troubleshoot/azure/networking/overview' },
   { title: 'Network <img src=x onerror=alert(1)>', contentUrl: 'https://learn.microsoft.com/azure/networking/fundamentals/overview' },
   { title: 'Unsafe credentials', contentUrl: 'https://learn.microsoft.com@other.invalid/azure/networking' },
   { title: 'Plain HTTP', contentUrl: 'http://learn.microsoft.com/azure/networking/overview' },
   { title: 'Azure CLI storage', contentUrl: 'https://learn.microsoft.com/en-us/cli/azure/storage/account' },
   { title: 'Azure PowerShell', contentUrl: 'https://learn.microsoft.com/en-us/powershell/module/az.network/get-azvirtualnetwork' },
   { title: 'Azure .NET SDK', contentUrl: 'https://learn.microsoft.com/en-us/dotnet/api/azure.storage.blobs.blobclient' },
   { title: 'Azure .NET SDK stable', contentUrl: 'https://learn.microsoft.com/en-us/dotnet/api/azure.storage.blobs.blobclient?view=azure-dotnet#definition' },
   { title: 'Azure .NET SDK preview', contentUrl: 'https://learn.microsoft.com/en-us/dotnet/api/azure.storage.blobs.blobclient?view=azure-dotnet-preview#definition' },
   { title: 'Azure Python SDK', contentUrl: 'https://learn.microsoft.com/en-us/python/api/azure-storage-blob/azure.storage.blob.blobclient' },
   { title: 'Azure JavaScript SDK', contentUrl: 'https://learn.microsoft.com/en-us/javascript/api/@azure/storage-blob/blobclient' },
   { title: 'Azure Java SDK', contentUrl: 'https://learn.microsoft.com/en-us/java/api/com.azure.storage.blob.blobclient' },
   { title: 'Azure REST API', contentUrl: 'https://learn.microsoft.com/en-us/rest/api/compute/virtual-machines/get' },
   { title: 'Microsoft Entra', contentUrl: 'https://learn.microsoft.com/en-us/entra/identity/conditional-access/overview' },
   { title: 'Azure AI services', contentUrl: 'https://learn.microsoft.com/ja-jp/azure/ai-services/what-are-ai-services' },
   { title: 'URL credentials', contentUrl: 'https://user@learn.microsoft.com/azure/overview' },
   { title: 'Custom port', contentUrl: 'https://learn.microsoft.com:8443/azure/overview' },
 ];
 const headers = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*',
   'access-control-expose-headers': 'Mcp-Session-Id', 'Mcp-Session-Id': 'synthetic-docs-session' };
 const results = () => page.locator('#nds-microsoft-docs .nds-docs-results li a');
 const submit = async query => {
   await page.locator('[data-nds-docs-query]').fill(query);
   await page.locator('.nds-docs-submit').click();
 };
 try {
   await page.evaluate(value => window.__nds_tabsStore.getState().loadStudioFile(JSON.stringify(value)), fixture);
   await page.waitForTimeout(350);
   const original = await state(page);
   await page.route(endpoint, async route => {
     if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers });
     const body = route.request().postDataJSON(), scenario = mode;
     requests.push({ body, headers: route.request().headers() });
     if (scenario === 'delay' || scenario === 'timeout') await new Promise(resolve => setTimeout(resolve, 600));
     if (scenario === 'http') return route.fulfill({ status: 503, headers, body: 'Unavailable' });
     if (body.method === 'notifications/initialized') return route.fulfill({ status: 202, headers });
     let result;
     if (body.method === 'initialize') result = { protocolVersion: scenario === 'protocol' ? 'invalid' : '2025-03-26', capabilities: {} };
     else if (body.method === 'tools/list') result = scenario === 'no-tool' ? { tools: [] }
       : !body.params.cursor ? { tools: [], nextCursor: 'second-page' }
       : { tools: [{ name: 'microsoft_docs_search', inputSchema: { type: 'object', properties: { query: { type: 'string' } } } }] };
     else {
       const payload = { results: scenario === 'empty' ? [] : rows };
       result = scenario === 'json' ? { content: [{ type: 'text', text: JSON.stringify(payload) }] } : { structuredContent: payload };
       if (scenario === 'invalid') result = { structuredContent: { results: [{ title: null }] } };
       if (scenario === 'tool-error') result = { isError: true, content: [{ type: 'text', text: 'Synthetic search failure' }] };
       if (scenario === 'oversize') result = { structuredContent: { padding: 'x'.repeat(1_048_577), ...payload } };
     }
     const packet = { jsonrpc: '2.0', id: body.id, result };
     const text = scenario === 'malformed' ? 'not JSON' : JSON.stringify(packet);
     if (scenario === 'sse') {
       const data = JSON.stringify(packet, null, 2).split('\n').map(line => `data: ${line}`).join('\r\n');
       return route.fulfill({ headers, contentType: 'text/event-stream',
         body: ': keepalive\r\n\r\nevent: message\r\ndata: {"jsonrpc":"2.0","method":"notifications/progress"}\r\n\r\nevent: message\r\n' + data + '\r\n\r\n' });
     }
     return route.fulfill({ headers, contentType: 'application/json', body: text });
   });
   await page.locator('[data-nds-microsoft-docs]').click();
   assert.equal(requests.length, 0, 'Opening Docs never sends a request');
   await page.locator('[data-nds-docs-query]').fill('Private Link DNS');
   await settle(page); assert.equal(requests.length, 0, 'Typing keywords never sends a request');
   await page.locator('.nds-docs-submit').click();
   await results().first().waitFor();
   assert.deepEqual(await results().evaluateAll(elements => elements.map(element => element.href)), [
     'https://learn.microsoft.com/en-us/azure/virtual-machines/overview',
     'https://learn.microsoft.com/en-us/azure/private-link/private-endpoint-dns',
     'https://learn.microsoft.com/en-us/microsoft-365/admin/setup',
     'https://learn.microsoft.com/troubleshoot/azure/networking/overview',
     'https://learn.microsoft.com/azure/networking/fundamentals/overview',
     'https://learn.microsoft.com/en-us/cli/azure/storage/account',
     'https://learn.microsoft.com/en-us/powershell/module/az.network/get-azvirtualnetwork',
     'https://learn.microsoft.com/en-us/dotnet/api/azure.storage.blobs.blobclient',
     'https://learn.microsoft.com/en-us/dotnet/api/azure.storage.blobs.blobclient?view=azure-dotnet',
     'https://learn.microsoft.com/en-us/dotnet/api/azure.storage.blobs.blobclient?view=azure-dotnet-preview',
     'https://learn.microsoft.com/en-us/python/api/azure-storage-blob/azure.storage.blob.blobclient',
     'https://learn.microsoft.com/en-us/javascript/api/@azure/storage-blob/blobclient',
     'https://learn.microsoft.com/en-us/java/api/com.azure.storage.blob.blobclient',
     'https://learn.microsoft.com/en-us/rest/api/compute/virtual-machines/get',
     'https://learn.microsoft.com/en-us/entra/identity/conditional-access/overview',
     'https://learn.microsoft.com/ja-jp/azure/ai-services/what-are-ai-services',
   ], 'All official Learn results remain in service relevance order, including CLI/SDK/API/Entra, distinct stable/preview views, related topics and more than ten articles');
   assert.equal(await page.locator('#nds-microsoft-docs img').count(), 0, 'Untrusted titles render as text, never HTML');
   assert(await results().evaluateAll(elements => elements.every(element => element.target === '_blank' &&
     element.rel.includes('noopener') && element.rel.includes('noreferrer'))));
   assert.deepEqual(requests.map(request => request.body.method),
     ['initialize', 'notifications/initialized', 'tools/list', 'tools/list', 'tools/call']);
   assert.equal(requests[0].body.params.protocolVersion, '2025-03-26');
   assert.equal(requests[4].body.params.name, 'microsoft_docs_search');
   assert.deepEqual(requests[4].body.params.arguments, { query: 'Azure Private Link DNS' });
   assert(requests.slice(1).every(request => request.headers['mcp-session-id'] === 'synthetic-docs-session'));
   assert(!JSON.stringify(requests).includes('Keep this note.') && !JSON.stringify(requests).includes('Workspace controls'),
     'No diagram or Notes content is sent');
   await results().first().focus();
   for (const key of ['Delete', 'v', 'Control+z']) await page.keyboard.press(key);
   assert.equal(await state(page), original, 'Modal result navigation cannot trigger editing shortcuts');
   await page.keyboard.press('Escape');
   assert(await page.locator('[data-nds-microsoft-docs]').evaluate(element => element === document.activeElement));
   await page.locator('[data-nds-microsoft-docs]').click();
   assert.equal(await results().count(), 16, 'Reopening retains results without a request');
   mode = 'json'; await submit('Azure DNS'); await results().first().waitFor();
   await page.waitForFunction(() => document.querySelector('.nds-docs-results [role="status"]').textContent.includes('Azure DNS'));
   assert.equal(requests.at(-1).body.params.arguments.query, 'Azure DNS', 'An existing Azure keyword is not duplicated');
   mode = 'empty'; await submit('No matching topic');
   await page.getByText('No matching Microsoft Learn articles. Try different keywords.', { exact: true }).waitFor();
   for (const failure of ['http', 'malformed', 'invalid', 'protocol', 'no-tool', 'tool-error', 'oversize']) {
     mode = failure; await submit(`Synthetic ${failure}`);
     await page.locator('#nds-microsoft-docs [role="alert"]').waitFor();
     assert.equal(await page.locator('#nds-microsoft-docs [role="alert"]').textContent(),
       'Could not search Microsoft Learn. Check your connection and try again.', `${failure}: explicit, recoverable search error`);
     assert.equal(await results().count(), 0, 'Failures do not leave misleading stale results');
   }
   await page.evaluate(() => {
     const timeout = AbortSignal.timeout.bind(AbortSignal);
     window.__ndsDocDeadline = null;
     AbortSignal.timeout = milliseconds => {
       window.__ndsDocDeadline = milliseconds;
       return timeout(milliseconds === 25000 ? 100 : milliseconds);
     };
   });
   mode = 'timeout'; await submit('Synthetic timeout');
   await page.getByText('Microsoft Learn search timed out. Please try again.', { exact: true }).waitFor();
   assert.equal(await page.evaluate(() => window.__ndsDocDeadline), 25000, 'The production deadline is 25 seconds; this test advances it');
   await page.waitForTimeout(650);
   mode = 'delay'; await submit('Cancelled search');
   assert(await page.locator('.nds-docs-submit').isDisabled());
   await page.keyboard.press('Escape'); await page.waitForTimeout(650);
   await page.locator('[data-nds-microsoft-docs]').click();
   assert(await page.getByText('Enter keywords to see article titles and links.', { exact: true }).isVisible(),
     'Closing aborts a pending request and prevents stale completion');
   await page.evaluate(endpoint => {
     const originalFetch = window.fetch;
     window.__ndsStreamCancelled = 0;
     window.__ndsStreamFetch = originalFetch;
     window.fetch = async (url, options) => {
       if (url !== endpoint) return originalFetch(url, options);
       const body = JSON.parse(options.body);
       if (body.method === 'notifications/initialized') return new Response(null, { status: 202 });
       const result = body.method === 'initialize' ? { protocolVersion: '2025-03-26' }
         : body.method === 'tools/list' ? { tools: [{ name: 'microsoft_docs_search' }] }
         : { structuredContent: { results: [{ title: 'Azure network \u65e5\u672c\u8a9e',
           contentUrl: 'https://learn.microsoft.com/azure/networking/overview' }] } };
       const bytes = new TextEncoder().encode('event: message\r\ndata: ' + JSON.stringify({ jsonrpc: '2.0', id: body.id, result }) + '\r\n\r\n');
       return new Response(new ReadableStream({
         start(controller) {
           const unicode = bytes.indexOf(0xe6);
           const split = unicode >= 0 ? unicode + 1 : 17;
           controller.enqueue(bytes.subarray(0, 7));
           controller.enqueue(bytes.subarray(7, split));
           controller.enqueue(bytes.subarray(split, bytes.length - 3));
           controller.enqueue(bytes.subarray(bytes.length - 3));
         },
         cancel() { window.__ndsStreamCancelled++; },
       }), { headers: { 'Content-Type': 'text/event-stream' } });
     };
   }, endpoint);
   await submit('Streaming network');
   await results().first().waitFor();
   assert.equal(await results().first().locator('strong').textContent(), 'Azure network \u65e5\u672c\u8a9e');
   assert.equal(await page.evaluate(() => window.__ndsStreamCancelled), 3, 'Each complete SSE reply is consumed without waiting for its stream to close');
   await page.evaluate(() => { window.fetch = window.__ndsStreamFetch; });
   await page.keyboard.press('Escape');
   assert.equal(await state(page), original, 'All Docs searches, failures and cancellations preserve editing state');
   assert.deepEqual(errors, []); assert.deepEqual(external, []);
   if (evidence) fs.writeFileSync(path.join(evidence, 'docs-protocol.json'), JSON.stringify(requests, null, 2));
   console.log('PASS Azure Docs: submit-only MCP lifecycle/pagination/session, JSON and live SSE parsing, all official Learn paths, stable/preview version URLs, service ranking and no ten-result cutoff, safe deduplicated title/link results, privacy, all failure states, timeout, cancellation, focus and shortcut isolation');
 } finally { await context.close(); }
}

(async () => {
  if (evidence) fs.mkdirSync(evidence, { recursive: true });
  const browser = await chromium.launch();
  try {
    const backgroundsOnly = process.argv.includes('--backgrounds'), defaultsOnly = process.argv.includes('--defaults');
    const paletteOnly = process.argv.includes('--palette-drops'), connectorsOnly = process.argv.includes('--connector-heads');
    const readabilityOnly = process.argv.includes('--readability');
    const navigationOnly = process.argv.includes('--navigation'), searchOnly = process.argv.includes('--search');
    assert([backgroundsOnly, defaultsOnly, paletteOnly, connectorsOnly, readabilityOnly, navigationOnly, searchOnly].filter(Boolean).length <= 1, 'Choose only one focused workspace check');
    if (searchOnly) {
      await diagramSearch(browser);
      await azureDocumentation(browser);
      return;
    }
    if (navigationOnly) {
      await diagramSearch(browser);
      await canvasNavigation(browser);
      await navigationLayouts(browser);
      await azureDocumentation(browser);
      return;
    }
    if (readabilityOnly) {
      await canvasReadability(browser);
      return;
    }
    if (connectorsOnly) {
      await connectorHeads(browser);
      await diagramSearch(browser);
      return;
    }
    if (paletteOnly) {
      await paletteDrops(browser);
      return;
    }
    if (!backgroundsOnly) {
      await backgroundDefaults(browser);
      if (!defaultsOnly) {
        await main(browser);
        await canvasReadability(browser);
        await paletteDrops(browser);
        await connectorHeads(browser);
        await canvasNavigation(browser);
        await navigationLayouts(browser);
        await azureDocumentation(browser);
      }
      await storageFailures(browser);
    }
    if (!defaultsOnly) await backgroundVisibility(browser);
  }
  finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
