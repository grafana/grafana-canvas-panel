import { test, expect } from '@grafana/plugin-e2e';

test.use({
  featureToggles: { dashboardNewLayouts: false },
  openFeature: {
    flags: { 'canvas.svgElement': true, canvasPanelPanZoom: true, dashboardNewLayouts: false },
  },
});

const DASHBOARD_UID = 'canvas-svg-badge-zoom';

const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 100">
<rect id="pump" x="20" y="20" width="160" height="60" fill="#ccc"/>
</svg>`;

const dashboard = {
  uid: DASHBOARD_UID,
  title: 'Canvas SVG badge zoom',
  panels: [
    {
      type: 'canvas',
      id: 1,
      title: 'Badges under zoom',
      gridPos: { h: 12, w: 12, x: 0, y: 0 },
      options: {
        inlineEditing: true,
        panZoom: true,
        root: {
          type: 'frame',
          name: 'Canvas Root',
          elements: [
            {
              type: 'svg',
              name: 'diagram',
              placement: { top: 20, left: 20, width: 300, height: 150 },
              config: {
                content: { mode: 'fixed', fixed: svg },
                fit: 'contain',
                bindings: [{ target: 'pump', fill: { fixed: 'red' } }],
              },
            },
          ],
        },
      },
    },
  ],
};

test.describe('Canvas SVG element - badges under zoom', () => {
  test('keeps badges the same size on screen when the canvas is zoomed', async ({ gotoPanelEditPage, page }) => {
    const created = await page.request.post('/api/dashboards/db', { data: { dashboard, overwrite: true } });
    expect(created.ok()).toBe(true);

    await gotoPanelEditPage({ dashboard: { uid: DASHBOARD_UID }, id: '1' });
    const viewer = page.getByTestId('canvas-scene-pan-zoom');
    const diagram = page.locator('[data-svg-scope] svg');
    await expect(diagram).toBeVisible();

    await page.locator('[data-svg-scope]').click({ position: { x: 10, y: 10 } });
    await page.getByRole('button', { name: 'Show badges for all bindings on the canvas' }).click();
    const badge = page.getByTestId('svg-binding-badges').locator(':scope > div').first();
    await expect(badge).toBeVisible();

    const badgeBefore = (await badge.boundingBox())!;
    const diagramBefore = (await diagram.boundingBox())!;

    const viewerBox = (await viewer.boundingBox())!;
    await page.mouse.move(viewerBox.x + 20, viewerBox.y + 20);
    await page.keyboard.down('Control');
    await page.mouse.wheel(0, -400);
    await page.keyboard.up('Control');

    await expect.poll(async () => (await diagram.boundingBox())!.width).toBeGreaterThan(diagramBefore.width * 1.3);
    await expect(badge).toBeVisible();
    await expect.poll(async () => (await badge.boundingBox())!.height).toBeCloseTo(badgeBefore.height, 0);
    const badgeAfter = (await badge.boundingBox())!;
    expect(Math.abs(badgeAfter.width - badgeBefore.width)).toBeLessThan(badgeBefore.width * 0.05);
  });

  test.afterAll(async ({ request }) => {
    await request.delete(`/api/dashboards/uid/${DASHBOARD_UID}`);
  });
});
