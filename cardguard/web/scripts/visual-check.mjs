/**
 * Render the built dashboard at phone size and assert the things a linter
 * cannot see: no console errors, no horizontal page scroll, and that the two
 * interactive paths (CSV import, cancel drawer) actually work end to end.
 *
 *   npm run build:artifact && node scripts/visual-check.mjs
 *
 * Screenshots land in ./shots for eyeballing.
 */

import { chromium } from 'playwright';
import { mkdirSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const shots = resolve(here, '../shots');
mkdirSync(shots, { recursive: true });

const file = `file://${resolve(here, '../dist-single/index.html')}`;

// Use the browser already on the box rather than downloading one. CHROME_PATH
// lets CI override; the fallback is the standard preinstalled location.
const executablePath = process.env.CHROME_PATH || '/opt/pw-browsers/chromium-1194/chrome-linux/chrome';
const browser = await chromium.launch({ executablePath });
const problems = [];

for (const theme of ['light', 'dark']) {
  const ctx = await browser.newContext({
    viewport: { width: 390, height: 844 },   // iPhone 14/15 logical size
    deviceScaleFactor: 2,
    colorScheme: theme,
  });
  const page = await ctx.newPage();
  page.on('console', (m) => m.type() === 'error' && problems.push(`[${theme}] console: ${m.text()}`));
  page.on('pageerror', (e) => problems.push(`[${theme}] pageerror: ${e.message}`));

  await page.goto(file, { waitUntil: 'networkidle' });
  await page.waitForTimeout(400);

  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth
  );
  if (overflow > 0) problems.push(`[${theme}] page scrolls horizontally by ${overflow}px`);
  console.log(`${theme}: horizontal overflow ${overflow}px`);

  await page.screenshot({ path: `${shots}/dashboard-${theme}.png`, fullPage: true });

  if (theme === 'light') {
    await page.getByText('or try the sample export').click();
    await page.waitForTimeout(700);
    const summary = await page.locator('text=/recurring found/').first().textContent();
    console.log('CSV import →', summary?.trim());
    if (!/[1-9]\d* recurring found/.test(summary ?? '')) {
      problems.push('CSV import found no recurring charges');
    }
    await page.screenshot({ path: `${shots}/csv-import.png`, fullPage: true });

    // The timeline dot and the ledger row both mention Adobe; target the row.
    await page.getByRole('button', { name: /Adobe Creative Cloud/ }).click();
    await page.waitForTimeout(400);
    const drawerVisible = await page.getByRole('dialog').isVisible();
    if (!drawerVisible) problems.push('cancel drawer did not open');
    await page.screenshot({ path: `${shots}/cancel-drawer.png` });
  }

  await ctx.close();
}

await browser.close();
console.log(problems.length ? `\nPROBLEMS:\n - ${problems.join('\n - ')}` : '\nno problems found');
process.exit(problems.length ? 1 : 0);
