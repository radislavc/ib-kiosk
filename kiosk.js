const mqtt = require('mqtt');
const { spawn } = require('child_process');
const fs = require('fs');
const axios = require('axios');
const path = require('path');

// --- Configuration ---
// Using environment variables for flexibility as discussed previously
const BROKER_URL = process.env.MQTT_URL || 'mqtt://videon.click:1883';
const TOPIC = 'commands/video';
const SAVE_PATH = path.join(__dirname, 'video_cache.mp4');
const AUTH = {
    username: process.env.MQTT_USER || 'devuser',
    password: process.env.MQTT_PASSWORD || 'devpass'
};

let mpvProcess = null;

/**
 * Launches MPV to play the downloaded file.
 * Optimized for hardware acceleration on Ubuntu/RPi.
 */
function playVideo(filePath) {
    if (mpvProcess) {
        console.log('🛑 Stopping current video...');
        mpvProcess.kill();
    }

    console.log('🎬 Starting playback:', filePath);

    // --vo=gpu and --hwdec=mmal are used for Raspberry Pi hardware acceleration
    mpvProcess = spawn('mpv', [
        '--fs',
        '--no-osc',
        '--no-osd-bar',
        '--loop',
        '--vo=gpu',
        '--hwdec=auto-safe', // 'auto-safe' is more stable than 'auto' or 'mmal' on Debian
        '--vd-lavc-dr=yes',  // Direct rendering to save CPU
        '--cache=yes',       // Enable caching
        '--demuxer-max-bytes=100M', // Buffer up to 100MB of the video
        '--video-sync=display-resample', // Keeps video in sync with display clock
        filePath
    ], {
        env: { ...process.env, DISPLAY: ':0' }
    });

    mpvProcess.on('error', (err) => console.error('❌ MPV Error:', err));
}

/**
 * Downloads the video from the S3 URL.
 * Handles the long pre-signed query strings correctly.
 */
async function downloadVideo(url) {
    console.log('📥 Downloading new video from S3...');
    const writer = fs.createWriteStream(SAVE_PATH);

    try {
        const response = await axios({
            url,
            method: 'GET',
            responseType: 'stream',
            timeout: 30000 // 30 second timeout for large files
        });

        response.data.pipe(writer);

        return new Promise((resolve, reject) => {
            writer.on('finish', resolve);
            writer.on('error', reject);
        });
    } catch (error) {
        throw new Error(`Download failed: ${error.message}`);
    }
}

// --- MQTT Connection ---
const client = mqtt.connect(BROKER_URL, AUTH);

client.on('connect', () => {
    console.log(`✅ Connected to ${BROKER_URL}`);
    client.subscribe(TOPIC);
    console.log(`📡 Waiting for JSON commands on: ${TOPIC}`);
});

client.on('message', async (topic, message) => {
    try {
        const payload = JSON.parse(message.toString());

        // Expected JSON structure:
        // { "command": "CHANGE_VIDEO", "url": "https://s3..." }
        if (payload.command === "CHANGE_VIDEO" && payload.url) {
            console.log('🔗 CHANGE_VIDEO command received.');

            await downloadVideo(payload.url);
            console.log('✅ Download finished successfully.');

            playVideo(SAVE_PATH);
        } else {
            console.warn('⚠️ Received unknown command or missing URL:', payload);
        }
    } catch (err) {
        console.error('❌ Failed to process MQTT message:', err.message);
    }
});