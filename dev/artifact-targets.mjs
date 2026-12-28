import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const { expect } = createRequire(new URL('../apps/desktop/package.json', import.meta.url))('@playwright/test');

export async function checkArtifactTargets(page, ...ids) {
  for (const id of ids) {
    const target = page.getByTestId(id);
    await expect(target).toBeInViewport({ ratio: 1 });
    const box = await target.evaluate(element => {
      const { x, y, width, height } = element.getBoundingClientRect();
      const hit = element.contains(document.elementFromPoint(x + width / 2, y + height / 2));
      return { width, height, hit, fits: x >= 0 && x + width <= innerWidth };
    });
    assert.ok(box.width >= 44 && box.height >= 44 && box.hit && box.fits,
      `${id} must be reachable at ${page.viewportSize().width}px: ${JSON.stringify(box)}`);
  }
}
