import { expect, test } from '@playwright/test';

test('a page that opened the app sets the shapers and gets the results', async ({ page }) => {
  // The "host": another origin, like OctoPrint, that opens the app in a new window.
  await page.route('http://host.test/', (route) =>
    route.fulfill({ contentType: 'text/html', body: '<title>host</title>' })
  );
  await page.goto('http://host.test/');
  const popup = page.waitForEvent('popup');
  await page.evaluate((url) => {
    const w = window as unknown as { received: unknown[] };
    w.received = [];
    const app = window.open(url)!;
    window.addEventListener('message', (e: MessageEvent<{ type: string }>) => {
      if (e.source !== app) return;
      w.received.push(e.data);
      if (e.data.type === 'resonance-tester:ready')
        app.postMessage(
          { type: 'resonance-tester:host', name: 'OctoPrint', shapers: [0, 1, 8], ftmFs: 2000 },
          e.origin
        );
    });
  }, 'http://localhost:4173/');
  const app = await popup;

  await app.getByRole('tab', { name: 'Measure axis' }).click();
  await app.getByRole('button', { name: 'Simulate' }).click();
  await expect
    .poll(async () => Number(await app.getByTestId('historic-peak').textContent()), {
      timeout: 30_000,
    })
    .toBeGreaterThan(10);
  await app.getByRole('tab', { name: 'Optimize shaper' }).click();

  // Only the shapers and the sample rate of the host's firmware.
  await expect(app.locator('[data-testid^="shaper-row-"]')).toHaveCount(2);
  await expect(app.getByText('FTM_FS 2000 Hz')).toBeVisible();

  await app.getByRole('button', { name: 'Save as X' }).click();
  await app.getByRole('button', { name: 'Send to OctoPrint' }).click();
  await expect(app.getByText('Sent. Go back to OctoPrint')).toBeVisible();
  await expect
    .poll(() => page.evaluate(() => (window as unknown as { received: object[] }).received.at(-1)))
    .toMatchObject({
      type: 'resonance-tester:results',
      results: {
        x: {
          type: expect.stringMatching(/^m?zv$/) as unknown,
          code: expect.any(Number) as unknown,
        },
      },
    });
});

test('there is no send button when the app was opened normally', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('tab', { name: 'Optimize shaper' }).click();
  await page.getByRole('button', { name: 'Save as X' }).click();
  await expect(page.locator('textarea')).toContainText('M493 X');
  await expect(page.getByRole('button', { name: /^Send to/ })).toHaveCount(0);
});
