import { GoogleGenerativeAI } from '@google/generative-ai';
import { config } from './config.js';
import { createReadStream } from 'fs';
import { readFile } from 'fs/promises';

const client = new GoogleGenerativeAI(config.geminiApiKey);

/**
 * Transcribes audio file using Gemini AI
 * @param {string} audioPath - Path to audio file
 * @param {any} logger - Logger instance
 * @returns {Promise<string>} Transcribed text
 */
export async function transcribeAudio(audioPath, logger) {
  logger.info({ audioPath }, 'Starting audio transcription');

  try {
    const model = client.getGenerativeModel({ model: 'gemini-1.5-flash' });
    
    // Read audio file
    const audioData = await readFile(audioPath);
    
    if (audioData.length === 0 || audioData.length < 44) {
      logger.warn({ audioPath, size: audioData.length }, 'Empty or invalid audio file');
      return '[No audio content detected]';
    }

    // Create GenerativeContentPart with audio data
    const response = await model.generateContent([
      {
        inlineData: {
          mimeType: 'audio/wav',
          data: audioData.toString('base64'),
        },
      },
      'Transcribe this audio recording verbatim. Return only the spoken text without any additional commentary, timestamps, or speaker labels.',
    ]);

    const transcript = response.response.text().trim();
    
    if (!transcript) {
      logger.warn('Gemini returned empty transcription');
      return '[Transcription failed - no content]';
    }

    logger.info({ length: transcript.length }, 'Transcription completed');
    return transcript;
  } catch (error) {
    logger.error({ err: error, audioPath }, 'Transcription failed');
    
    // Fallback: return placeholder if transcription fails
    return `[Transcription error: ${error.message}]`;
  }
}

/**
 * Validates audio file
 * @param {string} filepath 
 * @returns {Promise<{ valid: boolean, size: number, error?: string }>}
 */
export async function validateAudioFile(filepath) {
  try {
    const fs = await import('fs');
    const stats = fs.statSync(filepath);
    
    if (stats.size === 0) {
      return { valid: false, size: 0, error: 'File is empty' };
    }
    
    if (stats.size > 100 * 1024 * 1024) { // 100MB limit
      return { valid: false, size: stats.size, error: 'File too large (>100MB)' };
    }
    
    // Check WAV header
    const buffer = Buffer.alloc(12);
    const fd = fs.openSync(filepath, 'r');
    fs.readSync(fd, buffer, 0, 12, 0);
    fs.closeSync(fd);
    
    const riff = buffer.toString('utf8', 0, 4);
    const wave = buffer.toString('utf8', 8, 12);
    
    if (riff !== 'RIFF' || wave !== 'WAVE') {
      return { valid: false, size: stats.size, error: 'Invalid WAV format' };
    }
    
    return { valid: true, size: stats.size };
  } catch (error) {
    return { valid: false, size: 0, error: error.message };
  }
}
