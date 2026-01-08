// Offscreen document script for audio playback
// Service workers cannot directly use the Audio API, so we use an offscreen document

let currentAudio = null;
let currentBlobUrl = null;

// Listen for messages from background script
chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    if (message.action === 'playInOffscreen') {
        playAudioFromBase64(message.base64Audio, message.mimeType);
        sendResponse({ success: true });
        return true;
    }

    if (message.action === 'pauseInOffscreen') {
        pauseAudio();
        sendResponse({ success: true });
        return true;
    }

    if (message.action === 'stopInOffscreen') {
        stopAudio();
        sendResponse({ success: true });
        return true;
    }
});

/**
 * Convert base64 to Blob and play audio
 */
function playAudioFromBase64(base64Audio, mimeType) {
    // Stop any currently playing audio
    stopAudio();

    try {
        // Convert base64 to binary
        const binaryString = atob(base64Audio);
        const bytes = new Uint8Array(binaryString.length);
        for (let i = 0; i < binaryString.length; i++) {
            bytes[i] = binaryString.charCodeAt(i);
        }

        // Create blob and URL
        const blob = new Blob([bytes], { type: mimeType || 'audio/mpeg' });
        currentBlobUrl = URL.createObjectURL(blob);

        // Create new audio element
        currentAudio = new Audio(currentBlobUrl);

        // Set up event listeners
        currentAudio.addEventListener('ended', () => {
            console.log('[Article Reader] Audio playback ended');
            chrome.runtime.sendMessage({ action: 'audioEnded' });
            cleanup();
        });

        currentAudio.addEventListener('error', (e) => {
            console.error('[Article Reader] Audio playback error:', e);
            chrome.runtime.sendMessage({
                action: 'audioError',
                error: 'Audio playback failed'
            });
            cleanup();
        });

        // Start playback
        currentAudio.play()
            .then(() => {
                console.log('[Article Reader] Audio playback started');
            })
            .catch((error) => {
                console.error('[Article Reader] Failed to start playback:', error);
                chrome.runtime.sendMessage({
                    action: 'audioError',
                    error: error.message
                });
                cleanup();
            });
    } catch (error) {
        console.error('[Article Reader] Error processing audio:', error);
        chrome.runtime.sendMessage({
            action: 'audioError',
            error: error.message
        });
    }
}

/**
 * Pause current audio playback (keeps audio loaded)
 */
function pauseAudio() {
    if (currentAudio) {
        console.log('[Article Reader] Pausing audio');
        currentAudio.pause();
        // Don't cleanup - we want to keep the audio for potential resume
        // But we need to notify that audio "ended" so the background can move on
        chrome.runtime.sendMessage({ action: 'audioPaused' });
    }
}

/**
 * Stop current audio playback (full cleanup)
 */
function stopAudio() {
    if (currentAudio) {
        console.log('[Article Reader] Stopping audio');
        currentAudio.pause();
        currentAudio.currentTime = 0;
        cleanup();
    }
}

/**
 * Clean up audio resources
 */
function cleanup() {
    currentAudio = null;

    // Revoke object URL to free memory
    if (currentBlobUrl) {
        URL.revokeObjectURL(currentBlobUrl);
        currentBlobUrl = null;
    }
}

console.log('[Article Reader] Offscreen audio script loaded');
