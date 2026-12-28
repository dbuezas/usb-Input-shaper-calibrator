import { expect, test, type Page } from '@playwright/test';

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

// A host with an accelerometer that rings at 55 Hz, sent like OctoPrint does it.
const openWithAccelerometer = async (page: Page, error?: string) => {
  await page.route('http://host.test/', (route) =>
    route.fulfill({ contentType: 'text/html', body: '<title>host</title>' })
  );
  await page.goto('http://host.test/');
  const popup = page.waitForEvent('popup');
  await page.evaluate(
    ({ url, error }) => {
      const w = window as unknown as { stopped: boolean; hang: () => void };
      const app = window.open(url)!;
      let timer: number | undefined;
      let n = 0;
      const send = (message: object) => app.postMessage(message, new URL(url).origin);
      // Like a host that went down: no more data and no message about it.
      w.hang = () => window.clearInterval(timer);
      const chunk = () => {
        const bytes = new Uint8Array(6 * 160);
        for (let i = 0; i < 160; i++, n++) {
          const x = Math.round(1000 * Math.sin((2 * Math.PI * 55 * n) / 3200)) & 0x1fff;
          bytes.set([0xff, x & 0xff, x >> 8, 0, 0, 0], i * 6);
        }
        send({ type: 'resonance-tester:accel-data', data: bytes });
      };
      window.addEventListener('message', (e: MessageEvent<{ type: string }>) => {
        if (e.source !== app) return;
        if (e.data.type === 'resonance-tester:ready')
          send({ type: 'resonance-tester:host', name: 'OctoPrint', accelerometer: true });
        if (e.data.type === 'resonance-tester:accel-start') {
          send({ type: 'resonance-tester:accel-state', running: !error, error });
          if (!error) timer = window.setInterval(chunk, 50);
        }
        if (e.data.type === 'resonance-tester:accel-stop') {
          window.clearInterval(timer);
          w.stopped = true;
        }
      });
    },
    { url: 'http://localhost:4173/', error }
  );
  const app = await popup;
  await app.getByRole('tab', { name: 'Measure axis' }).click();
  await app.getByRole('button', { name: 'Connect through OctoPrint' }).click();
  return app;
};

test('measures with the accelerometer of the host', async ({ page }) => {
  const app = await openWithAccelerometer(page);
  const errors: string[] = [];
  app.on('pageerror', (e) => errors.push(e.message));
  await expect
    .poll(async () => Number(await app.getByTestId('historic-peak').textContent()), {
      timeout: 30_000,
    })
    .toBeCloseTo(55, 0);
  await app.getByRole('button', { name: 'Disconnect' }).click();

  // Connecting again must not be stopped by the cleanup of the first connection.
  await app.getByRole('button', { name: 'Connect through OctoPrint' }).click();
  await expect(app.getByRole('button', { name: 'Disconnect' })).toBeVisible();
  await page.evaluate(() => ((window as unknown as { stopped: boolean }).stopped = false));
  await app.waitForTimeout(1000);
  expect(await page.evaluate(() => (window as unknown as { stopped: boolean }).stopped)).toBe(
    false
  );
  await app.getByRole('button', { name: 'Disconnect' }).click();
  await expect(app.getByRole('button', { name: 'Connect through OctoPrint' })).toBeVisible();
  await expect
    .poll(() => page.evaluate(() => (window as unknown as { stopped: boolean }).stopped))
    .toBe(true);
  expect(errors).toEqual([]);
});

test('shows why the accelerometer of the host failed', async ({ page }) => {
  const app = await openWithAccelerometer(page, 'The accelerometer sends no data');
  await expect(app.getByText('The accelerometer sends no data')).toBeVisible();
  await expect(app.getByRole('button', { name: 'Connect through OctoPrint' })).toBeVisible();
});

test('disconnects when the host stops sending data', async ({ page }) => {
  const app = await openWithAccelerometer(page);
  await expect(app.getByRole('button', { name: 'Disconnect' })).toBeVisible();
  await page.evaluate(() => (window as unknown as { hang: () => void }).hang());
  await expect(app.getByText('No data from the accelerometer')).toBeVisible({ timeout: 10_000 });
  await expect(app.getByRole('button', { name: 'Connect through OctoPrint' })).toBeVisible();
  await expect
    .poll(() => page.evaluate(() => (window as unknown as { stopped: boolean }).stopped))
    .toBe(true);
});
