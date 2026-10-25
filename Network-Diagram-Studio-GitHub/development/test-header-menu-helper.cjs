async function openHeaderMenu(page, id, programmatic = false) {
  const trigger = page.locator(`[data-nds-menu-trigger="${id}"]`);
  if (await trigger.getAttribute('aria-expanded') !== 'true') {
    if (programmatic) await trigger.evaluate(element => element.click());
    else await trigger.click();
  }
  await page.locator(`#nds-menu-${id}`).waitFor();
}

async function clickHeaderAction(page, action) {
  if (action === 'Save JSON') {
    await page.getByRole('button', { name: action, exact: true }).click();
    return;
  }
  const menu = ['PNG', 'SVG', 'Screenshot'].includes(action) ? 'export'
    : ['Fullscreen', 'Exit fullscreen', 'Fit diagram'].includes(action) ? 'canvas-view' : 'file';
  await openHeaderMenu(page, menu);
  const item = action === 'Import ARM' ? page.locator('#nds-arm-open')
    : page.getByRole('menuitem', { name: action, exact: true });
  await item.click();
}

module.exports = { openHeaderMenu, clickHeaderAction };
