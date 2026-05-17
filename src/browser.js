import puppeteer from 'puppeteer-core';
import { config } from './config.js';

/**
 * Opens a meeting in a headless browser
 * @param {{ url: string, logger: any }} options
 * @returns {Promise<{ browser: any, page: any }>}
 */
export async function openMeeting({ url, logger }) {
  logger.info({ url }, 'Launching browser for meeting');

  let browser;
  try {
    browser = await puppeteer.launch({
      executablePath: config.chromiumPath,
      headless: 'new',
      args: [
        '--no-sandbox',
        '--disable-setuid-sandbox',
        '--disable-dev-shm-usage',
        '--disable-accelerated-2d-canvas',
        '--disable-gpu',
        '--window-size=1920,1080',
        '--disable-web-security',
        '--disable-features=IsolateOrigins,site-per-process',
        '--mute-audio', // Mute audio to avoid feedback
      ],
      ignoreDefaultArgs: ['--enable-automation'],
    });

    const page = await browser.newPage();
    
    // Set viewport
    await page.setViewport({ width: 1920, height: 1080 });
    
    // Enable CDP sessions for recording
    const client = await page.target().createCDPSession();
    await client.send('Page.enable');
    await client.send('Network.enable');
    
    // Basic authentication headers if needed
    await page.setExtraHTTPHeaders({
      'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
    });

    logger.info({ url }, 'Navigating to meeting');
    
    // Navigate with timeout
    await page.goto(url, {
      waitUntil: 'networkidle2',
      timeout: 30000,
    });

    // Wait for meeting to load (adjust selector based on meeting platform)
    try {
      // Generic wait for video/meeting element
      await page.waitForSelector('video, [class*="video"], [id*="video"], .meeting-container, .call-container', {
        timeout: 15000,
      }).catch(() => {
        logger.warn('No specific video element found, continuing anyway');
      });
    } catch (e) {
      logger.warn({ err: e }, 'Timeout waiting for video element');
    }

    // Auto-join if possible (platform-specific selectors)
    try {
      const joinSelectors = [
        'button[class*="join"]',
        'button[id*="join"]',
        '[data-testid*="join"]',
        '.join-button',
        '#joinBtn',
      ];
      
      for (const selector of joinSelectors) {
        const btn = await page.$(selector);
        if (btn) {
          await btn.click();
          logger.info('Auto-joined meeting');
          break;
        }
      }
    } catch (e) {
      logger.debug({ err: e }, 'No auto-join button found or already joined');
    }

    logger.info('Meeting opened successfully');
    return { browser, page };
  } catch (error) {
    logger.error({ err: error }, 'Failed to open meeting');
    if (browser) {
      await browser.close().catch(() => {});
    }
    throw new Error(`Failed to open meeting: ${error.message}`);
  }
}

/**
 * Validates if a URL is a valid meeting URL
 * @param {string} url
 * @returns {boolean}
 */
export function isValidMeetingUrl(url) {
  if (!url || typeof url !== 'string') return false;
  
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}
