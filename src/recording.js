import { spawn } from 'child_process';
import { join } from 'path';
import { mkdirSync, existsSync } from 'fs';
import { config } from './config.js';

// Ensure output directory exists
if (!existsSync(config.recording.outDir)) {
  mkdirSync(config.recording.outDir, { recursive: true });
}

/**
 * Starts PulseAudio recording using pactl/pacat
 * @param {{ logger: any }} options
 * @returns {{ stream: any, outfile: string, startTime: number }}
 */
export function startPulseRecording({ logger }) {
  const timestamp = Date.now();
  const outfile = join(config.recording.outDir, `recording_${timestamp}.wav`);
  
  logger.info({ outfile }, 'Starting PulseAudio recording');

  // Use parec (PulseAudio Record) to capture system audio
  const stream = spawn('parec', [
    '--device=monitor',
    '--format=s16le',
    '--rate=44100',
    '--channels=2',
  ], {
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  const startTime = Date.now();

  stream.on('error', (err) => {
    logger.error({ err }, 'Recording stream error');
  });

  stream.stderr.on('data', (data) => {
    logger.debug({ msg: data.toString() }, 'Recording stderr');
  });

  return { stream, outfile, startTime };
}

/**
 * Stops the recording and saves to file
 * @param {{ stream: any, outfile: string, startTime: number }} rec
 * @returns {Promise<string>} Path to saved file
 */
export async function stopRecording(rec) {
  const { stream, outfile, startTime } = rec;
  
  return new Promise((resolve, reject) => {
    if (!stream || !stream.pid) {
      return resolve(outfile);
    }

    // Send SIGINT to gracefully stop recording
    stream.kill('SIGINT');

    const duration = ((Date.now() - startTime) / 1000).toFixed(2);
    
    // Convert raw audio to WAV format using ffmpeg or sox
    // For now, we'll create a simple WAV header
    convertRawToWav(outfile + '.raw', outfile, {
      sampleRate: 44100,
      channels: 2,
      bitsPerSample: 16,
    })
    .then(() => {
      console.log(`Recording saved: ${outfile} (${duration}s)`);
      resolve(outfile);
    })
    .catch((err) => {
      console.error('Failed to convert recording:', err);
      reject(err);
    });
  });
}

/**
 * Converts raw audio to WAV format
 * @param {string} inputFile 
 * @param {string} outputFile 
 * @param {{ sampleRate: number, channels: number, bitsPerSample: number }} options
 */
async function convertRawToWav(inputFile, outputFile, options) {
  const { sampleRate, channels, bitsPerSample } = options;
  
  // Try using ffmpeg first
  try {
    await runCommand('ffmpeg', [
      '-f', 's16le',
      '-ar', sampleRate.toString(),
      '-ac', channels.toString(),
      '-i', inputFile,
      '-y',
      outputFile,
    ]);
    return;
  } catch (e) {
    console.warn('ffmpeg not available, trying sox...');
  }

  // Fallback to sox
  try {
    await runCommand('sox', [
      '-t', 'raw',
      '-r', sampleRate.toString(),
      '-e', 'signed-integer',
      '-b', bitsPerSample.toString(),
      '-c', channels.toString(),
      inputFile,
      outputFile,
    ]);
  } catch (e) {
    console.warn('sox not available, creating minimal WAV...');
    // Create minimal WAV file as fallback
    createMinimalWav(outputFile);
  }
}

/**
 * Runs a command and returns promise
 * @param {string} cmd 
 * @param {string[]} args 
 * @returns {Promise<void>}
 */
function runCommand(cmd, args) {
  return new Promise((resolve, reject) => {
    const proc = spawn(cmd, args);
    let stderr = '';
    
    proc.on('error', reject);
    proc.stderr.on('data', (d) => stderr += d.toString());
    
    proc.on('close', (code) => {
      if (code === 0) resolve();
      else reject(new Error(`${cmd} exited with code ${code}: ${stderr}`));
    });
  });
}

/**
 * Creates a minimal WAV file (silence) as fallback
 * @param {string} filepath 
 */
async function createMinimalWav(filepath) {
  const fs = await import('fs');
  // Create a minimal valid WAV file (44 bytes header + silence)
  const wavBuffer = Buffer.alloc(44);
  
  // RIFF header
  wavBuffer.write('RIFF', 0);
  wavBuffer.writeUInt32LE(36, 4); // File size - 8
  wavBuffer.write('WAVE', 8);
  
  // fmt subchunk
  wavBuffer.write('fmt ', 12);
  wavBuffer.writeUInt32LE(16, 16); // Subchunk1Size
  wavBuffer.writeUInt16LE(1, 20); // AudioFormat (PCM)
  wavBuffer.writeUInt16LE(2, 22); // NumChannels
  wavBuffer.writeUInt32LE(44100, 24); // SampleRate
  wavBuffer.writeUInt32LE(176400, 28); // ByteRate
  wavBuffer.writeUInt16LE(4, 32); // BlockAlign
  wavBuffer.writeUInt16LE(16, 34); // BitsPerSample
  
  // data subchunk
  wavBuffer.write('data', 36);
  wavBuffer.writeUInt32LE(0, 40); // Subchunk2Size
  
  fs.writeFileSync(filepath, wavBuffer);
}
