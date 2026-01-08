// Background service worker for handling TTS API calls and audio playback

let isPlaying = false;
let currentChunkIndex = 0;
let totalChunks = 0;
let stopRequested = false;
let resolveAudioPlayback = null;

// DeepGram TTS has a 2000 character limit per request - use 1800 for safety
const MAX_CHUNK_SIZE = 1800;

// Listen for messages from popup
chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    if (message.action === 'playAudio') {
        handlePlayAudio(message.text, message.apiKey)
            .then(result => sendResponse(result))
            .catch(error => sendResponse({ success: false, error: error.message }));
        return true; // Keep message channel open for async response
    }

    if (message.action === 'stopAudio') {
        console.log('[Article Reader] Stop requested from popup');
        stopAudio();
        sendResponse({ success: true });
        return true;
    }

    if (message.action === 'getPlaybackStatus') {
        sendResponse({
            isPlaying: isPlaying,
            currentChunk: currentChunkIndex,
            totalChunks: totalChunks
        });
        return true;
    }
});

/**
 * Split text into individual sentences for natural pauses
 * Each sentence becomes its own chunk to create proper reading rhythm
 */
function splitTextIntoChunks(text, maxSize = MAX_CHUNK_SIZE) {
    const trimmedText = text.trim();

    // Split by sentence boundaries: period, exclamation, or question mark 
    // followed by space or end of string. Preserves the punctuation.
    const sentenceRegex = /[^.!?]*[.!?]+(?:\s+|$)/g;
    const rawSentences = trimmedText.match(sentenceRegex) || [];

    // Clean up sentences and filter empty ones
    const sentences = rawSentences
        .map(s => s.trim())
        .filter(s => s.length > 0);

    // If regex didn't match anything (no proper punctuation), fall back to the whole text
    if (sentences.length === 0 && trimmedText.length > 0) {
        sentences.push(trimmedText);
    }

    const chunks = [];

    for (const sentence of sentences) {
        // If sentence is within limit, add it as its own chunk
        if (sentence.length <= maxSize) {
            chunks.push(sentence);
        } else {
            // Rare case: very long sentence - split at clause boundaries or spaces
            let remaining = sentence;
            while (remaining.length > 0) {
                if (remaining.length <= maxSize) {
                    chunks.push(remaining);
                    break;
                }

                // Try to break at clause boundary (comma, semicolon, colon)
                let breakPoint = -1;
                const clauseBreaks = [', ', '; ', ': ', ' - '];

                for (const breaker of clauseBreaks) {
                    const idx = remaining.lastIndexOf(breaker, maxSize);
                    if (idx > breakPoint && idx > maxSize * 0.3) {
                        breakPoint = idx + breaker.length;
                    }
                }

                // Fall back to space if no clause boundary found
                if (breakPoint <= 0) {
                    breakPoint = remaining.lastIndexOf(' ', maxSize);
                    if (breakPoint <= 0) {
                        breakPoint = maxSize; // Force break if no space
                    }
                }

                chunks.push(remaining.substring(0, breakPoint).trim());
                remaining = remaining.substring(breakPoint).trim();
            }
        }
    }

    console.log('[Article Reader] Split into', chunks.length, 'sentence chunks');
    return chunks;
}

/**
 * Handle the TTS request and audio playback
 */
async function handlePlayAudio(text, apiKey) {
    // Stop any currently playing audio first
    stopAudio();

    // Wait a bit for stop to complete
    await new Promise(resolve => setTimeout(resolve, 100));

    // Reset state
    stopRequested = false;
    currentChunkIndex = 0;

    if (!text || text.trim().length === 0) {
        return { success: false, error: 'No text provided' };
    }

    if (!apiKey) {
        return { success: false, error: 'No API key provided' };
    }

    // Split text into chunks
    const chunks = splitTextIntoChunks(text);
    totalChunks = chunks.length;

    console.log('[Article Reader] Starting playback of', chunks.length, 'chunks');
    console.log('[Article Reader] Total text length:', text.length);

    // Start async playback
    processChunksAsync(chunks, apiKey);

    // Return immediately with success and chunk info
    return { success: true, totalChunks: chunks.length };
}

/**
 * Process chunks asynchronously
 */
async function processChunksAsync(chunks, apiKey) {
    try {
        for (let i = 0; i < chunks.length; i++) {
            // Check if stop was requested
            if (stopRequested) {
                console.log('[Article Reader] Stop requested, aborting playback');
                notifyPopup('playbackStopped');
                return;
            }

            currentChunkIndex = i;
            const chunk = chunks[i];
            console.log(`[Article Reader] Processing chunk ${i + 1}/${chunks.length}, length: ${chunk.length}`);

            // Notify popup of progress
            notifyPopup('chunkProgress', null, i, chunks.length);

            // Make request to DeepGram TTS API
            const response = await fetch('https://api.deepgram.com/v1/speak?model=aura-asteria-en', {
                method: 'POST',
                headers: {
                    'Authorization': `Token ${apiKey}`,
                    'Content-Type': 'application/json'
                },
                body: JSON.stringify({ text: chunk })
            });

            // Check stop again after fetch
            if (stopRequested) {
                console.log('[Article Reader] Stop requested after fetch, aborting');
                notifyPopup('playbackStopped');
                return;
            }

            if (!response.ok) {
                const errorText = await response.text();
                console.error('[Article Reader] API Error:', response.status, errorText);

                let errorMsg = `API Error: ${response.status}`;
                if (response.status === 401) {
                    errorMsg = 'Invalid API key';
                } else if (response.status === 402) {
                    errorMsg = 'API quota exceeded';
                } else if (response.status === 400) {
                    errorMsg = 'Bad request';
                } else if (response.status === 413) {
                    errorMsg = 'Text too long';
                }

                notifyPopup('playbackError', errorMsg);
                return;
            }

            // Get audio blob from response
            const audioBlob = await response.blob();
            console.log('[Article Reader] Received audio blob, size:', audioBlob.size);

            // Convert blob to base64
            const arrayBuffer = await audioBlob.arrayBuffer();
            const base64Audio = btoa(
                new Uint8Array(arrayBuffer).reduce((data, byte) => data + String.fromCharCode(byte), '')
            );

            // Play this chunk and wait for it to finish
            await playAudioInOffscreenAndWait(base64Audio, audioBlob.type);

            // Check stop again after playback
            if (stopRequested) {
                console.log('[Article Reader] Stop requested after playback, aborting');
                notifyPopup('playbackStopped');
                return;
            }
        }

        // All chunks played successfully
        isPlaying = false;
        console.log('[Article Reader] Playback completed');
        notifyPopup('playbackEnded');

    } catch (error) {
        console.error('[Article Reader] Error during playback:', error);
        isPlaying = false;
        notifyPopup('playbackError', error.message);
    }
}

/**
 * Create offscreen document for audio playback and wait for completion
 */
async function playAudioInOffscreenAndWait(base64Audio, mimeType) {
    // Check if offscreen document already exists
    const existingContexts = await chrome.runtime.getContexts({
        contextTypes: ['OFFSCREEN_DOCUMENT'],
        documentUrls: [chrome.runtime.getURL('offscreen.html')]
    });

    if (existingContexts.length === 0) {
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
    console.log('[Article Reader] Stopping audio playback');
    isPlaying = false;
    stopRequested = true;

    // Resolve any pending audio promise to break the loop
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
        console.log('[Article Reader] Chunk audio ended');
        // Resolve the promise to allow next chunk to play
        if (resolveAudioPlayback) {
            resolveAudioPlayback();
            resolveAudioPlayback = null;
        }
    } else if (message.action === 'audioError') {
        console.log('[Article Reader] Audio error:', message.error);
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
function notifyPopup(action, error = null, currentChunk = null, totalChunksVal = null) {
    const message = {
        action: action,
        error: error
    };

    if (currentChunk !== null) {
        message.currentChunk = currentChunk;
    }
    if (totalChunksVal !== null) {
        message.totalChunks = totalChunksVal;
    }

    chrome.runtime.sendMessage(message).catch(() => {
        // Popup might be closed, that's okay
    });
}

console.log('[Article Reader] Background service worker loaded');
