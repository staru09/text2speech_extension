// Background service worker for handling TTS API calls and audio playback

let currentAudio = null;
let isPlaying = false;
let audioQueue = [];
let currentChunkIndex = 0;
let stopRequested = false;

// DeepGram TTS has a 2000 character limit per request - use 1500 for safety
const MAX_CHUNK_SIZE = 1500;

// Listen for messages from popup
chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    if (message.action === 'playAudio') {
        handlePlayAudio(message.text, message.apiKey)
            .then(result => sendResponse(result))
            .catch(error => sendResponse({ success: false, error: error.message }));
        return true; // Keep message channel open for async response
    }

    if (message.action === 'stopAudio') {
        stopAudio();
        sendResponse({ success: true });
        return true;
    }

    if (message.action === 'getPlaybackStatus') {
        sendResponse({ isPlaying: isPlaying });
        return true;
    }
});

/**
 * Split text into chunks at sentence boundaries
 */
function splitTextIntoChunks(text, maxSize = MAX_CHUNK_SIZE) {
    const chunks = [];
    let remaining = text.trim();

    while (remaining.length > 0) {
        if (remaining.length <= maxSize) {
            chunks.push(remaining);
            break;
        }

        // Find a good breaking point (end of sentence)
        let breakPoint = maxSize;

        // Look for sentence endings within the chunk
        const sentenceEnders = ['. ', '! ', '? ', '.\n', '!\n', '?\n'];
        let bestBreak = -1;

        for (const ender of sentenceEnders) {
            const lastIndex = remaining.lastIndexOf(ender, maxSize);
            if (lastIndex > bestBreak && lastIndex > maxSize * 0.3) {
                bestBreak = lastIndex + ender.length;
            }
        }

        if (bestBreak > 0) {
            breakPoint = bestBreak;
        } else {
            // Fall back to breaking at space
            const lastSpace = remaining.lastIndexOf(' ', maxSize);
            if (lastSpace > maxSize * 0.3) {
                breakPoint = lastSpace;
            }
        }

        const chunk = remaining.substring(0, breakPoint).trim();
        chunks.push(chunk);
        remaining = remaining.substring(breakPoint).trim();

        // Safety check - if chunk is still too long, force split
        if (chunk.length > 1900) {
            console.warn('[Article Reader] Chunk exceeded safe size:', chunk.length);
        }
    }

    // Final validation - ensure no chunk exceeds limit
    return chunks.map(chunk => {
        if (chunk.length > 1900) {
            // Force truncate at last space before limit
            const truncated = chunk.substring(0, 1900);
            const lastSpace = truncated.lastIndexOf(' ');
            return lastSpace > 0 ? truncated.substring(0, lastSpace) : truncated;
        }
        return chunk;
    });
}

/**
 * Handle the TTS request and audio playback
 */
async function handlePlayAudio(text, apiKey) {
    // Stop any currently playing audio
    stopAudio();
    stopRequested = false;

    if (!text || text.trim().length === 0) {
        return { success: false, error: 'No text provided' };
    }

    if (!apiKey) {
        return { success: false, error: 'No API key provided' };
    }

    // Split text into chunks to avoid 413 error
    const chunks = splitTextIntoChunks(text);
    console.log('[Article Reader] Split text into', chunks.length, 'chunks');
    console.log('[Article Reader] Total text length:', text.length);
    console.log('[Article Reader] Chunk sizes:', chunks.map(c => c.length));

    try {
        // Process chunks sequentially
        for (let i = 0; i < chunks.length; i++) {
            if (stopRequested) {
                console.log('[Article Reader] Stop requested, aborting playback');
                break;
            }

            currentChunkIndex = i;
            const chunk = chunks[i];
            console.log(`[Article Reader] Processing chunk ${i + 1}/${chunks.length}, length: ${chunk.length}`);

            // Make request to DeepGram TTS API
            const response = await fetch('https://api.deepgram.com/v1/speak?model=aura-asteria-en', {
                method: 'POST',
                headers: {
                    'Authorization': `Token ${apiKey}`,
                    'Content-Type': 'application/json'
                },
                body: JSON.stringify({ text: chunk })
            });

            if (!response.ok) {
                const errorText = await response.text();
                console.error('[Article Reader] API Error:', response.status, errorText);

                if (response.status === 401) {
                    return { success: false, error: 'Invalid API key. Please check your DeepGram API key.' };
                } else if (response.status === 402) {
                    return { success: false, error: 'API quota exceeded. Please check your DeepGram account.' };
                } else if (response.status === 400) {
                    return { success: false, error: 'Bad request. Text may contain invalid characters.' };
                } else if (response.status === 413) {
                    return { success: false, error: 'Text too long. Please try a shorter article.' };
                }

                return { success: false, error: `API Error: ${response.status}` };
            }

            // Get audio blob from response
            const audioBlob = await response.blob();
            console.log('[Article Reader] Received audio blob, size:', audioBlob.size);

            // Convert blob to base64 (service workers can't use URL.createObjectURL)
            const arrayBuffer = await audioBlob.arrayBuffer();
            const base64Audio = btoa(
                new Uint8Array(arrayBuffer).reduce((data, byte) => data + String.fromCharCode(byte), '')
            );

            // Play this chunk and wait for it to finish
            await playAudioInOffscreenAndWait(base64Audio, audioBlob.type);
        }

        return { success: true };

    } catch (error) {
        console.error('[Article Reader] Error:', error);
        return { success: false, error: error.message };
    }
}

// Resolve function for current audio playback promise
let resolveAudioPlayback = null;

/**
 * Create offscreen document for audio playback and wait for completion
 * (Service workers can't directly use Audio API)
 */
async function playAudioInOffscreenAndWait(base64Audio, mimeType) {
    // Check if offscreen document already exists
    const existingContexts = await chrome.runtime.getContexts({
        contextTypes: ['OFFSCREEN_DOCUMENT'],
        documentUrls: [chrome.runtime.getURL('offscreen.html')]
    });

    if (existingContexts.length === 0) {
        // Create offscreen document
        await chrome.offscreen.createDocument({
            url: 'offscreen.html',
            reasons: ['AUDIO_PLAYBACK'],
            justification: 'Play TTS audio response from DeepGram API'
        });
    }

    // Create a promise that resolves when audio finishes
    return new Promise((resolve) => {
        resolveAudioPlayback = resolve;
        isPlaying = true;

        chrome.runtime.sendMessage({
            action: 'playInOffscreen',
            base64Audio: base64Audio,
            mimeType: mimeType || 'audio/mpeg'
        });
    });
}

/**
 * Stop currently playing audio
 */
function stopAudio() {
    isPlaying = false;
    stopRequested = true;

    // Resolve any pending audio promise
    if (resolveAudioPlayback) {
        resolveAudioPlayback();
        resolveAudioPlayback = null;
    }

    // Send stop message to offscreen document
    chrome.runtime.sendMessage({ action: 'stopInOffscreen' }).catch(() => {
        // Offscreen document might not exist, that's okay
    });
}

// Listen for playback events from offscreen document
chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    if (message.action === 'audioEnded') {
        isPlaying = false;
        // Resolve the promise to allow next chunk to play
        if (resolveAudioPlayback) {
            resolveAudioPlayback();
            resolveAudioPlayback = null;
        }
        // Notify popup
        notifyPopup('playbackEnded');
    } else if (message.action === 'audioError') {
        isPlaying = false;
        // Resolve the promise even on error
        if (resolveAudioPlayback) {
            resolveAudioPlayback();
            resolveAudioPlayback = null;
        }
        notifyPopup('playbackError', message.error);
    }
});

/**
 * Send message to popup (if open)
 */
function notifyPopup(action, error = null) {
    chrome.runtime.sendMessage({
        action: action,
        error: error
    }).catch(() => {
        // Popup might be closed, that's okay
    });
}

console.log('[Article Reader] Background service worker loaded');
