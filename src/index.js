import express from 'express';
import pino from 'pino';
import { openMeeting, isValidMeetingUrl } from './browser.js';
import { startPulseRecording, stopRecording } from './recording.js';
import { transcribeAudio, validateAudioFile } from './transcribe.js';
import { runChecklist } from './gemini.js';
import { updateLead, validateConfig as validateBitrixConfig } from './bitrix.js';
import { config } from './config.js';
import './telegram.js';
import { 
  validateRequest, 
  rateLimit, 
  errorHandler, 
  notFoundHandler,
  timeout 
} from './middleware.js';

const logger = pino({
  level: process.env.LOG_LEVEL || 'info',
  transport: process.env.NODE_ENV === 'development'
    ? { target: 'pino-pretty', options: { colorize: true } }
    : undefined
});

const app = express();

// Trust proxy for correct IP in rate limiting
app.set('trust proxy', 1);

// Request parsing with size limits
app.use(express.json({ limit: '10mb' }));
app.use(express.urlencoded({ extended: true, limit: '10mb' }));

// Security headers
app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('X-XSS-Protection', '1; mode=block');
  next();
});

// Healthcheck (no rate limiting)
app.get('/health', (_, res) => {
  res.status(200).send('ok');
});

// API routes with rate limiting and validation
app.post('/analyze', 
  rateLimit({ windowMs: 60000, max: 20 }),
  validateRequest,
  timeout(120000),
  async (req, res) => {
    const { transcript } = req.body || {};
    
    if (!transcript || typeof transcript !== 'string') {
      return res.status(400).json({ 
        success: false, 
        error: 'Transcript is required and must be a string' 
      });
    }

    if (transcript.length < 50) {
      return res.status(400).json({ 
        success: false, 
        error: 'Transcript too short (minimum 50 characters)' 
      });
    }

    logger.info({ length: transcript.length }, 'Analysis request received');

    try {
      const analysisResult = await runChecklist(transcript, logger);
      
      if (analysisResult.error) {
        return res.status(500).json({ 
          success: false, 
          error: analysisResult.error 
        });
      }

      res.json({
        success: true,
        report: analysisResult
      });
    } catch (e) {
      logger.error({ err: e }, 'Analysis failed');
      res.status(500).json({ 
        success: false, 
        error: 'Analysis failed. Please try again.' 
      });
    }
  }
);

// Full meeting flow endpoint
app.post('/join', 
  rateLimit({ windowMs: 120000, max: 5 }),
  validateRequest,
  timeout(300000), // 5 minute timeout for full flow
  async (req, res) => {
    const { meetingUrl, leadId } = req.body || {};
    
    // Validate inputs
    if (!meetingUrl) {
      return res.status(400).json({ error: 'meetingUrl is required' });
    }
    
    if (!leadId) {
      return res.status(400).json({ error: 'leadId is required' });
    }

    if (!isValidMeetingUrl(meetingUrl)) {
      return res.status(400).json({ error: 'Invalid meeting URL format' });
    }

    logger.info({ meetingUrl, leadId }, 'Join request received');

    let browser, page, rec;
    try {
      ({ browser, page } = await openMeeting({ url: meetingUrl, logger }));
      rec = startPulseRecording({ logger });

      // Wait for meeting duration
      if (config.recording.maxSeconds > 0) {
        await page.waitForTimeout(config.recording.maxSeconds * 1000);
      } else {
        try {
          await page.waitForSelector('text/Meeting ended', { timeout: 60 * 60 * 1000 });
        } catch (_) {
          logger.warn('No end marker found, timing out at 60 minutes');
        }
      }

      const outfile = await stopRecording(rec);
      logger.info({ outfile }, 'Recording saved');

      // Validate audio file before transcription
      const validation = await validateAudioFile(outfile);
      if (!validation.valid) {
        throw new Error(`Invalid audio file: ${validation.error}`);
      }

      const transcript = await transcribeAudio(outfile, logger);
      logger.info({ length: transcript.length }, 'Transcript received');

      const analysisResult = await runChecklist(transcript, logger);
      logger.info({ analysisResult }, 'Meeting analysis done');

      // Update Bitrix if configured
      const bitrixConfig = validateBitrixConfig();
      if (bitrixConfig.valid) {
        const fieldsToUpdate = {
          COMMENTS: `Анализ встречи от ${new Date().toLocaleString()}\n\n` +
                    `Общая оценка: ${analysisResult.overallScore}/100\n` +
                    `Категория клиента: ${analysisResult.category}\n\n` +
                    `Детальный отчет сохранен в приложении`
        };

        await updateLead({ leadId, fields: fieldsToUpdate });
        logger.info({ leadId }, 'Bitrix lead updated');
      } else {
        logger.warn('Bitrix not configured, skipping lead update');
      }

      res.json({
        ok: true,
        leadId,
        transcriptChars: transcript.length,
        analysis: analysisResult
      });
    } catch (e) {
      logger.error({ err: e }, 'Join flow failed');
      res.status(500).json({ 
        error: e.message || 'Internal error during meeting processing' 
      });
    } finally {
      // Cleanup resources
      try { if (rec && rec.stream) rec.stream.kill('SIGKILL'); } catch (_) {}
      try { if (page) await page.close(); } catch (_) {}
      try { if (browser) await browser.close(); } catch (_) {}
    }
  }
);

// 404 handler
app.use(notFoundHandler);

// Global error handler
app.use(errorHandler);

const server = app.listen(config.port, () => {
  logger.info({ port: config.port, env: process.env.NODE_ENV }, 'Server started');
});

// Graceful shutdown
process.on('SIGTERM', () => {
  logger.info('SIGTERM received, shutting down gracefully');
  server.close(() => {
    logger.info('Server closed');
    process.exit(0);
  });
  
  // Force close after 10 seconds
  setTimeout(() => {
    logger.error('Forced shutdown');
    process.exit(1);
  }, 10000);
});

process.on('SIGINT', () => {
  logger.info('SIGINT received, shutting down gracefully');
  server.close(() => {
    logger.info('Server closed');
    process.exit(0);
  });
});
