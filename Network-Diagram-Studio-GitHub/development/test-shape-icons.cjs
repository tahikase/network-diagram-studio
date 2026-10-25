const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { chromium } = require('playwright');
const { clickHeaderAction } = require('./test-header-menu-helper.cjs');
const { SHAPE_TILES, IMAGE_SHAPES } = require('./test-networking-palette.cjs');

const entry = process.argv[2] || path.join(__dirname, '..', 'index.html');
const preview = /^https?:/.test(entry);
const evidence = process.env.NDS_SHAPE_ICON_EVIDENCE;
const assets = [
  { variant: 'icon-users', label: 'Users', file: 'users.png',
    whitePoints: [[7.7, 5.6], [24.3, 5.6], [16, 9.1], [16, 19]], clearPoint: [16, 1] },
  { variant: 'icon-office-building', label: 'Office building', file: 'office-building.png',
    whitePoints: [[5, 11], [12, 4], [22, 9]], clearPoint: [16, 1] },
].map(asset => ({
  ...asset,
  png: 'data:image/png;base64,' + fs.readFileSync(path.join(__dirname, 'src', 'demo', 'shape-images', asset.file)).toString('base64'),
}));
const readShapes = page => page.evaluate(() => structuredClone(window.__nds_tabsStore.getState().activeTab().shapes));
const body = (page, id) => page.locator(`[data-nds-shape="${id}"]`);
const tile = (page, asset, section = 'shapes') =>
  page.locator(`[data-nds-accordion-section="${section}"] [data-nds-shape-variant="${asset.variant}"]`);
const settle = page => page.waitForTimeout(180);
const fixture = (shapes = [], edges = []) => ({
  version: 1,
  meta: { title: 'People and office', createdUtc: '2026-01-01T00:00:00Z', updatedUtc: '2026-01-01T00:00:00Z' },
  nodes: [], edges, annotations: [], shapes, strokes: [], notes: '', comments: [], images: [],
});

async function load(page, shapes = [], edges = []) {
  const result = await page.evaluate(raw => window.__nds_tabsStore.getState().loadStudioFile(raw),
    JSON.stringify(fixture(shapes, edges)));
  assert(result.ok && !result.dropped, JSON.stringify(result));
  await settle(page);
}

async function screen(page, x, y) {
  return page.evaluate(({ x, y }) => {
    const matrix = document.querySelector('[data-nds-shape-overlay] > g').getScreenCTM();
    const point = new DOMPoint(x, y).matrixTransform(matrix);
    return { x: point.x, y: point.y };
  }, { x, y });
}

async function drag(page, from, to) {
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(to.x, to.y, { steps: 12 });
  await page.mouse.up();
  await settle(page);
}

async function undoRedo(page, before, after) {
  await page.locator('[data-nds-tool="move"]').focus();
  await page.keyboard.press('Control+z');
  await settle(page);
  assert.deepEqual(await readShapes(page), before);
  await page.keyboard.press('Control+y');
  await settle(page);
  assert.deepEqual(await readShapes(page), after);
}

async function artwork(page, shape, asset) {
  assert.equal(shape.kind, 'rect');
  assert.equal(shape.canvasImage, asset.png, 'The monochrome PNG travels with the native shape');
  assert.equal(await body(page, shape.id).locator('image').getAttribute('href'), asset.png);
  assert.equal(await body(page, shape.id).locator('image').getAttribute('preserveAspectRatio'), 'xMidYMid meet');
}

async function monochromeArtwork(page, asset) {
  const pixels = await page.evaluate(async ({ png, whitePoints, clearPoint }) => {
    const image = new Image();
    image.src = png;
    await image.decode();
    const canvas = document.createElement('canvas');
    canvas.width = image.naturalWidth;
    canvas.height = image.naturalHeight;
    const context = canvas.getContext('2d');
    context.drawImage(image, 0, 0);
    const data = context.getImageData(0, 0, canvas.width, canvas.height).data;
    let colored = 0, black = 0, white = 0, transparent = 0;
    for (let i = 0; i < data.length; i += 4) {
      if (data[i + 3] < 16) { transparent++; continue; }
      if (data[i] !== data[i + 1] || data[i] !== data[i + 2]) colored++;
      if (data[i] < 70) black++;
      if (data[i] > 235) white++;
    }
    const sample = ([x, y]) => {
      const i = (Math.floor(y / 24 * canvas.height) * canvas.width + Math.floor(x / 32 * canvas.width)) * 4;
      return Array.from(data.subarray(i, i + 4));
    };
    return { colored, black, white, transparent, total: canvas.width * canvas.height,
      interiors: whitePoints.map(sample), above: sample(clearPoint) };
  }, asset);
  assert.equal(pixels.colored, 0, asset.label + ': the actual PNG contains no colored pixels');
  assert(pixels.black > 5000 && pixels.white > 1500,
    asset.label + ': dark outlines and white interiors remain legible in both themes: ' + JSON.stringify(pixels));
  assert((pixels.white + pixels.transparent) / pixels.total > 0.6 && pixels.black / pixels.total < 0.35,
    asset.label + ': the artwork is mostly white rather than a filled silhouette: ' + JSON.stringify(pixels));
  assert(pixels.interiors.every(([r, g, b, a]) => r > 235 && g > 235 && b > 235 && a === 255),
    asset.label + ': all people/buildings have opaque white interiors: ' + JSON.stringify(pixels.interiors));
  assert.equal(pixels.above[3], 0, asset.label + ': no filled backdrop or circular badge above the glyph');
}

async function inkBands(page, bytes, mime) {
  return page.evaluate(async ({ data, mime }) => {
    const image = new Image();
    image.src = `data:${mime};base64,${data}`;
    await image.decode();
    const canvas = document.createElement('canvas');
    canvas.width = image.naturalWidth;
    canvas.height = image.naturalHeight;
    const context = canvas.getContext('2d');
    context.drawImage(image, 0, 0);
    const pixels = context.getImageData(0, 0, canvas.width, canvas.height).data;
    const bands = [];
    for (let x = 0; x < canvas.width; x++) {
      let count = 0;
      for (let y = 0; y < canvas.height; y++) {
        const i = (y * canvas.width + x) * 4;
        if (pixels[i + 3] > 200 && pixels[i] < 70 && pixels[i + 1] < 70 && pixels[i + 2] < 70 &&
            Math.max(pixels[i], pixels[i + 1], pixels[i + 2]) -
            Math.min(pixels[i], pixels[i + 1], pixels[i + 2]) < 3) count++;
      }
      if (count < 5) continue;
      const previous = bands.at(-1);
      if (!previous || x - previous.end > 4) bands.push({ start: x, end: x, pixels: count });
      else { previous.end = x; previous.pixels += count; }
    }
    return bands;
  }, { data: bytes.toString('base64'), mime });
}

async function main() {
  const browser = await chromium.launch();
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'nds-shape-icons-'));
  const downloads = [];
  let stage = 'startup';
  try {
    const context = await browser.newContext({ viewport: { width: 1600, height: 1050 }, locale: 'en-US' });
    await context.addInitScript(version => {
      localStorage.setItem('nds.lang', 'en');
      localStorage.setItem('nds.updates.seen.v1', version);
    }, require('./src/updates/release-history.json')[0].version);
    const page = await context.newPage();
    page.setDefaultTimeout(15000);
    const errors = [], external = [];
    page.on('pageerror', error => errors.push(error.message));
    await context.route(/^https?:/, route => {
      if (preview && new URL(route.request().url()).origin === new URL(entry).origin) return route.continue();
      external.push(route.request().url());
      return route.abort();
    });
    await page.goto(preview ? entry : pathToFileURL(path.resolve(entry)).href);
    await page.waitForFunction(() => window.__nds_tabsStore && window.__nds_favoritesStore && window.__nds_imagesUi);
    await page.evaluate(() => {
      window.__nds_themeStore.getState().setPref('light');
      window.__nds_layoutStore.getState().expandSection('shapes');
    });
    const defaults = [];
    for (const asset of assets) {
      stage = asset.label + ': palette and native editing';
      await load(page);
      assert.equal(await tile(page, asset).getAttribute('aria-label'), asset.label);
      assert.equal(await tile(page, asset).locator('img').getAttribute('src'), asset.png);
      assert(await tile(page, asset).locator('img').evaluate(image => image.complete && image.naturalWidth > 0));
      await monochromeArtwork(page, asset);
      await tile(page, asset).click();
      const [clicked] = await readShapes(page);
      assert.equal(clicked.w, 180); assert.equal(clicked.h, 180);
      assert.equal(clicked.width, 0); assert.equal(clicked.fill, 'none');
      defaults.push(clicked);
      await artwork(page, clicked, asset);
      await undoRedo(page, [], [clicked]);
      const from = await screen(page, clicked.x + clicked.w / 2, clicked.y + clicked.h / 2);
      await drag(page, from, { x: from.x + 60, y: from.y + 35 });
      const [moved] = await readShapes(page);
      assert(moved.x > clicked.x + 10 && moved.y > clicked.y + 10);
      await artwork(page, moved, asset);
      await undoRedo(page, [clicked], [moved]);
      const resize = await page.locator('[data-nds-shape-handle="se"]').boundingBox();
      const corner = { x: resize.x + resize.width / 2, y: resize.y + resize.height / 2 };
      await drag(page, corner, { x: corner.x + 50, y: corner.y + 35 });
      const [resized] = await readShapes(page);
      assert(resized.w > moved.w + 15 && resized.h > moved.h + 10);
      await artwork(page, resized, asset);
      await undoRedo(page, [moved], [resized]);
      const rotation = await page.locator('[data-nds-shape-handle="rotate"] circle').boundingBox();
      const start = { x: rotation.x + rotation.width / 2, y: rotation.y + rotation.height / 2 };
      const pivot = await screen(page, resized.x + resized.w / 2, resized.y + resized.h / 2);
      await page.keyboard.down('Shift');
      await drag(page, start, { x: pivot.x - (start.y - pivot.y), y: pivot.y + (start.x - pivot.x) });
      await page.keyboard.up('Shift');
      const [rotated] = await readShapes(page);
      assert.equal(rotated.rotation, 90);
      await artwork(page, rotated, asset);
      await undoRedo(page, [resized], [rotated]);
      await page.mouse.dblclick(pivot.x, pivot.y, { delay: 65 });
      assert.equal(await page.locator('[data-nds-shape-text-input]').count(), 0, 'Image shapes are not mislabeled as text-capable geometry');

      stage = asset.label + ': drag, Favorites and search';
      await load(page);
      await tile(page, asset).dragTo(page.locator('.react-flow__pane'), { targetPosition: { x: 450, y: 320 } });
      await page.waitForFunction(() => window.__nds_tabsStore.getState().activeTab().shapes.length === 1);
      await artwork(page, (await readShapes(page))[0], asset);
      await load(page);
      await tile(page, asset).locator('button[aria-label*="Favorites"]').click();
      assert.deepEqual(await readShapes(page), []);
      await page.evaluate(() => window.__nds_layoutStore.getState().expandSection('favorites'));
      assert.equal(await tile(page, asset, 'favorites').locator('img').getAttribute('src'), asset.png);
      await tile(page, asset, 'favorites').click();
      await artwork(page, (await readShapes(page))[0], asset);
      await load(page);
      const search = page.locator('[data-nds-palette-search-all]');
      await search.fill(asset.variant);
      await page.locator(`[data-nds-search-hit-kind="shape"][data-nds-search-hit="${asset.variant}"]`).click();
      await artwork(page, (await readShapes(page))[0], asset);
      await search.fill('');
    }
    assert.deepEqual(await page.locator('[data-nds-accordion-section="shapes"] [data-nds-shape-tile]')
      .evaluateAll(elements => elements.map(element => element.dataset.ndsShapeVariant)), SHAPE_TILES);
    assert.deepEqual(SHAPE_TILES.slice(-2), IMAGE_SHAPES);
    console.log('PASS both image Shapes: mostly white outline PNG pixels, thumbnails, click/drag, move/resize/rotate, undo/redo, Favorites and search');

    stage = 'portable JSON, browser recovery and native connections';
    const pair = defaults.map((shape, index) => ({ ...shape, x: 180 + index * 300, y: 220 }));
    const edges = [{ id: 'people-office', source: pair[0].id, target: pair[1].id, kind: 'link',
      sourceHandle: 's-r', targetHandle: 't-l', color: '#dc2626' }];
    await load(page, pair, edges);
    const connector = page.locator('.react-flow__edge[data-id="people-office"] .react-flow__edge-path');
    await connector.waitFor({ state: 'attached' });
    const connectorPath = await connector.getAttribute('d');
    assert(connectorPath && !/NaN|Infinity|undefined/.test(connectorPath), 'Image shapes retain native connector geometry');
    const save = async (action, filename) => {
      const destination = path.join(temp, filename);
      downloads.push(destination);
      const pending = page.waitForEvent('download');
      await clickHeaderAction(page, action);
      await (await pending).saveAs(destination);
      const bytes = fs.readFileSync(destination);
      if (evidence) {
        fs.mkdirSync(evidence, { recursive: true });
        fs.copyFileSync(destination, path.join(evidence, filename));
      }
      return bytes;
    };
    const json = await save('Save JSON', 'people-office.json');
    assert.deepEqual(JSON.parse(json).shapes, pair);
    assert.deepEqual(JSON.parse(json).edges, edges);
    await load(page);
    const choosing = page.waitForEvent('filechooser');
    await clickHeaderAction(page, 'Load JSON');
    await (await choosing).setFiles(path.join(temp, 'people-office.json'));
    await body(page, pair[1].id).waitFor();
    assert.deepEqual(await readShapes(page), pair);
    await page.waitForTimeout(1600);
    await page.reload();
    await page.waitForFunction(() => window.__nds_tabsStore);
    assert.deepEqual(await readShapes(page), pair);
    for (const [index, asset] of assets.entries()) await artwork(page, pair[index], asset);
    for (const theme of ['light', 'dark']) {
      await page.evaluate(value => window.__nds_themeStore.getState().setPref(value), theme);
      await settle(page);
      for (const [index, asset] of assets.entries()) await artwork(page, pair[index], asset);
    }
    console.log('PASS self-contained JSON, native connections, file reload, browser recovery and unchanged artwork in both themes');

    stage = 'actual PNG and SVG downloads';
    await page.evaluate(() => {
      window.__nds_themeStore.getState().setPref('light');
      window.__nds_annotationStore.getState().clearShapeSelection();
    });
    await settle(page);
    const svg = await save('SVG', 'people-office.svg');
    for (const asset of assets) assert(svg.toString('utf8').includes(asset.png), 'SVG embeds monochrome PNG data, not an asset path');
    const exportedControls = await page.evaluate(text => new DOMParser().parseFromString(text, 'image/svg+xml')
      .querySelector('[data-nds-canvas-view-controls]')?.getAttribute('style') || '', svg.toString('utf8'));
    assert.match(exportedControls, /(?:^|;)\s*display:\s*none(?:;|$)/, 'Canvas controls do not cover the exported icons');
    const png = await save('PNG', 'people-office.png');
    for (const [bytes, mime] of [[png, 'image/png'], [svg, 'image/svg+xml']]) {
      const bands = await inkBands(page, bytes, mime);
      assert.equal(bands.length, 2, `${mime}: both separated icons appear in actual rendered pixels: ${JSON.stringify(bands)}`);
      assert(bands.every(band => band.pixels > 400));
    }
    await page.locator('[data-nds-menu-trigger="canvas-view"]').waitFor();
    assert(await page.locator('[data-nds-find]').isVisible(), 'Exports restore the normal canvas controls');
    assert.deepEqual(await readShapes(page), pair, 'Exports leave editable native shapes unchanged');
    assert.deepEqual(external, [], 'No external image or sign-in requests');
    assert.deepEqual(errors, []);
    console.log('PASS PNG and self-contained SVG pixel rendering; no external assets, sign-in or browser errors');
  } catch (error) {
    console.error('Image Shapes stage:', stage);
    throw error;
  } finally {
    await browser.close();
    for (const file of downloads) if (fs.existsSync(file)) fs.unlinkSync(file);
    fs.rmdirSync(temp);
  }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
