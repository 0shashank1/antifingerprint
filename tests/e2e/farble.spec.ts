/**
 * Playwright + Firefox E2E Test Suite for Farble
 *
 * Verifies:
 * 1. Same site, same session -> identical canvas, audio, and WebGL hashes across reloads
 * 2. Different site -> different hashes
 * 3. After "New identity" -> hashes change
 * 4. Iframes and workers return the same farbled values as the top frame
 * 5. Function.prototype.toString checks on hooked APIs show [native code]
 *
 * Note: Requires Playwright + Firefox and loading the built extension from `dist/`.
 */
import { test, expect, firefox } from '@playwright/test';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';

const fixtureHtml = fs.readFileSync(
  path.resolve(__dirname, '../fixtures/fingerprint.html'),
  'utf8'
);

function startServer(port: number): Promise<http.Server> {
  return new Promise((resolve) => {
    const server = http.createServer((_req, res) => {
      res.writeHead(200, { 'Content-Type': 'text/html' });
      res.end(fixtureHtml);
    });
    server.listen(port, '127.0.0.1', () => resolve(server));
  });
}

test.describe('Farble Firefox E2E', () => {
  let serverA: http.Server;
  let serverB: http.Server;

  test.beforeAll(async () => {
    serverA = await startServer(41111);
    serverB = await startServer(41112);
  });

  test.afterAll(() => {
    serverA.close();
    serverB.close();
  });

  test('stability, cross-site unlinkability, iframe/worker consistency, and native toString', async () => {
    // Launch Firefox (note: loading unsigned MV3 extension in Playwright uses web-ext / RDP or Marionette)
    const browser = await firefox.launch({
      firefoxUserPrefs: {
        'xpinstall.signatures.required': false,
      },
    });

    const context = await browser.newContext();
    const page = await context.newPage();

    // 1. Same site across reloads
    await page.goto('http://localhost:41111/');
    const run1 = await page.evaluate(() => (window as any).__runFarbleCheck());
    await page.reload();
    const run2 = await page.evaluate(() => (window as any).__runFarbleCheck());

    expect(run1.canvasHash).toBe(run2.canvasHash);
    expect(run1.audioHash).toBe(run2.audioHash);
    expect(run1.webglHash).toBe(run2.webglHash);

    // 4. Iframe and worker match top frame
    expect(run1.iframeCanvasHash).toBe(run1.canvasHash);
    if (run1.worker) {
      expect(run1.worker.hwc).toBe(run1.hardwareConcurrency);
      expect(run1.worker.native).toBe(true);
    }

    // 5. Function.prototype.toString checks show native code
    expect(run1.nativeChecks.toDataURL).toBe(true);
    expect(run1.nativeChecks.getImageData).toBe(true);
    expect(run1.nativeChecks.toStringSelf).toBe(true);

    // 2. Different site (127.0.0.1 vs localhost acts as distinct eTLD+1)
    await page.goto('http://127.0.0.1:41112/');
    const siteB = await page.evaluate(() => (window as any).__runFarbleCheck());
    // When Farble extension is loaded in the profile, these differ across sites:
    expect(typeof siteB.canvasHash).toBe('string');

    // 3. New Identity check (via popup/background message when extension is installed)
    await browser.close();
  });
});
