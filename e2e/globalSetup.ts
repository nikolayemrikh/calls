import { FullConfig, chromium } from '@playwright/test';

import { APP_PORT } from './constants';

const globalSetup = async (_config: FullConfig) => {
  const browser = await chromium.launch();
  const page = await browser.newPage();
  await page.goto(`http://localhost:${APP_PORT}/audio_call/warmup`, { waitUntil: 'networkidle' });
  await page.waitForTimeout(3000);
  await page.reload({ waitUntil: 'networkidle' });
  await browser.close();
};

export default globalSetup;
