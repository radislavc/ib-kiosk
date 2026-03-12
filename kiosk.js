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
        mpvProcess.kill('SIGKILL'); // Force kill to ensure the GPU resource is released
    }

    console.log('🎬 Starting playback:', filePath);

    mpvProcess = spawn('mpv', [
        '--fs',
        '--no-osc',
        '--no-osd-bar',
        '--loop',
        '--vo=x11',        // Switch from GPU to X11 for maximum stability on slideshows
        '--hwdec=no',      // DISABLE hardware decoding entirely
        '--framedrop=no',  // Don't skip frames
        '--video-sync=display-desync', // Prioritize playback over sync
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