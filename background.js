// Background service worker for handling TTS API calls and audio playback

let isPlaying = false;
let isPaused = false;
let currentChunkIndex = 0;
let totalChunks = 0;
let stopRequested = false;
let resolveAudioPlayback = null;

// Store chunks and API key for resume functionality
let savedChunks = [];
let savedApiKey = '';

// DeepGram TTS has a 2000 character limit per request - use 1800 for safety
const MAX_CHUNK_SIZE = 1800;

// Listen for messages from popup
chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    if (message.action === 'playAudio') {
        handlePlayAudio(message.text, message.apiKey)
            .then(result => sendResponse(result))
            .catch(error => sendResponse({ success: false, error: error.message }));
        return true;
    }

    if (message.action === 'resumeAudio') {
        handleResumeAudio()
            .then(result => sendResponse(result))
            .catch(error => sendResponse({ success: false, error: error.message }));
        return true;
    }

    if (message.action === 'pauseAudio') {
        console.log('[Article Reader] Pause requested from popup');
        pauseAudio();
        sendResponse({ success: true });
        return true;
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
            isPaused: isPaused,
            currentChunk: currentChunkIndex,
            totalChunks: totalChunks,
            canResume: isPaused && savedChunks.length > 0
        });
        return true;
    }
});

/**
 * Split text into individual sentences for natural pauses
 */
function splitTextIntoChunks(text, maxSize = MAX_CHUNK_SIZE) {
    const trimmedText = text.trim();

    const sentenceRegex = /[^.!?]*[.!?]+(?:\s+|$)/g;
    const rawSentences = trimmedText.match(sentenceRegex) || [];

    const sentences = rawSentences
        .map(s => s.trim())
        .filter(s => s.length > 0);

    if (sentences.length === 0 && trimmedText.length > 0) {
        sentences.push(trimmedText);
    }

    const chunks = [];

    for (const sentence of sentences) {
        if (sentence.length <= maxSize) {
            chunks.push(sentence);
        } else {
            let remaining = sentence;
            while (remaining.length > 0) {
                if (remaining.length <= maxSize) {
                    chunks.push(remaining);
                    break;
                }

                let breakPoint = -1;
                const clauseBreaks = [', ', '; ', ': ', ' - '];

                for (const breaker of clauseBreaks) {
                    const idx = remaining.lastIndexOf(breaker, maxSize);
                    if (idx > breakPoint && idx > maxSize * 0.3) {
                        breakPoint = idx + breaker.length;
                    }
                }

                if (breakPoint <= 0) {
                    breakPoint = remaining.lastIndexOf(' ', maxSize);
                    if (breakPoint <= 0) {
                        breakPoint = maxSize;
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
 * Handle new TTS request - starts fresh
 */
async function handlePlayAudio(text, apiKey) {
    // Stop any currently playing audio first
    stopAudio();
    await new Promise(resolve => setTimeout(resolve, 100));

    // Reset all state
    stopRequested = false;
    isPaused = false;
    currentChunkIndex = 0;

    if (!text || text.trim().length === 0) {
        return { success: false, error: 'No text provided' };
    }

    if (!apiKey) {
        return { success: false, error: 'No API key provided' };
    }

    // Split text into chunks and save for potential resume
    savedChunks = splitTextIntoChunks(text);
    savedApiKey = apiKey;
    totalChunks = savedChunks.length;

    console.log('[Article Reader] Starting playback of', savedChunks.length, 'chunks');

    // Start async playback from beginning
    processChunksAsync(0);

    return { success: true, totalChunks: savedChunks.length };
}

/**
 * Handle resume - continues from paused position
 */
async function handleResumeAudio() {
    if (!isPaused || savedChunks.length === 0) {
        return { success: false, error: 'Nothing to resume' };
    }

    console.log('[Article Reader] Resuming from chunk', currentChunkIndex + 1, 'of', savedChunks.length);

    // Reset flags for resume
    stopRequested = false;
    isPaused = false;

    // Resume from current position
    processChunksAsync(currentChunkIndex);

    return {
        success: true,
        totalChunks: savedChunks.length,
        currentChunk: currentChunkIndex
    };
}

/**
 * Process chunks asynchronously starting from a specific index
 */
async function processChunksAsync(startIndex) {
    try {
        for (let i = startIndex; i < savedChunks.length; i++) {
            // Check if pause or stop was requested
            if (stopRequested) {
                console.log('[Article Reader] Stop requested, aborting playback');
                if (isPaused) {
                    notifyPopup('playbackPaused');
                } else {
                    notifyPopup('playbackStopped');
                }
                return;
            }

            currentChunkIndex = i;
            const chunk = savedChunks[i];
            console.log(`[Article Reader] Processing chunk ${i + 1}/${savedChunks.length}`);

            // Notify popup of progress
            notifyPopup('chunkProgress', null, i, savedChunks.length);

            // Make request to DeepGram TTS API
            const response = await fetch('https://api.deepgram.com/v1/speak?model=aura-asteria-en', {
                method: 'POST',
                headers: {
                    'Authorization': `Token ${savedApiKey}`,
                    'Content-Type': 'application/json'
                },
                body: JSON.stringify({ text: chunk })
            });

            // Check stop again after fetch
            if (stopRequested) {
                console.log('[Article Reader] Stop requested after fetch');
                if (isPaused) {
                    notifyPopup('playbackPaused');
                } else {
                    notifyPopup('playbackStopped');
                }
                return;
            }

            if (!response.ok) {
                const errorText = await response.text();
                console.error('[Article Reader] API Error:', response.status, errorText);

                let errorMsg = `API Error: ${response.status}`;
                if (response.status === 401) errorMsg = 'Invalid API key';
                else if (response.status === 402) errorMsg = 'API quota exceeded';
                else if (response.status === 400) errorMsg = 'Bad request';
                else if (response.status === 413) errorMsg = 'Text too long';

                notifyPopup('playbackError', errorMsg);
                return;
            }

            // Get audio blob and convert to base64
            const audioBlob = await response.blob();
            const arrayBuffer = await audioBlob.arrayBuffer();
            const base64Audio = btoa(
                new Uint8Array(arrayBuffer).reduce((data, byte) => data + String.fromCharCode(byte), '')
            );

            // Play this chunk and wait for it to finish
            await playAudioInOffscreenAndWait(base64Audio, audioBlob.type);

            // Check stop again after playback
            if (stopRequested) {
                console.log('[Article Reader] Stop requested after playback');
                if (isPaused) {
                    notifyPopup('playbackPaused');
                } else {
                    notifyPopup('playbackStopped');
                }
                return;
            }
        }

        // All chunks played successfully
        isPlaying = false;
        isPaused = false;
        savedChunks = [];
        savedApiKey = '';
        console.log('[Article Reader] Playback completed');
        notifyPopup('playbackEnded');

    } catch (error) {
        console.error('[Article Reader] Error during playback:', error);
        isPlaying = false;
        notifyPopup('playbackError', error.message);
    }
}

/**
 * Create offscreen document for audio playback
 */
async function playAudioInOffscreenAndWait(base64Audio, mimeType) {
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
 * Pause audio - saves position for resume
 */
function pauseAudio() {
    console.log('[Article Reader] Pausing audio playback at chunk', currentChunkIndex + 1);
    isPlaying = false;
    isPaused = true;
    stopRequested = true;

    // Resolve any pending audio promise
    if (resolveAudioPlayback) {
        resolveAudioPlayback();
        resolveAudioPlayback = null;
    }

    // Pause current audio (not stop - so it stops immediately)
    chrome.runtime.sendMessage({ action: 'pauseInOffscreen' }).catch(() => { });
}

/**
 * Stop audio - clears everything
 */
function stopAudio() {
    console.log('[Article Reader] Stopping audio playback');
    isPlaying = false;
    isPaused = false;
    stopRequested = true;

    // Clear saved state
    savedChunks = [];
    savedApiKey = '';
    currentChunkIndex = 0;
    totalChunks = 0;

    // Resolve any pending audio promise
    if (resolveAudioPlayback) {
        resolveAudioPlayback();
        resolveAudioPlayback = null;
    }

    // Stop current audio
    chrome.runtime.sendMessage({ action: 'stopInOffscreen' }).catch(() => { });
}

// Listen for playback events from offscreen document
chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    if (message.action === 'audioEnded') {
        console.log('[Article Reader] Chunk audio ended');
        if (resolveAudioPlayback) {
            resolveAudioPlayback();
            resolveAudioPlayback = null;
        }
    } else if (message.action === 'audioPaused') {
        console.log('[Article Reader] Audio paused');
        // Audio was paused - the loop will handle notifying the popup
    } else if (message.action === 'audioError') {
        console.log('[Article Reader] Audio error:', message.error);
        isPlaying = false;
        if (resolveAudioPlayback) {
            resolveAudioPlayback();
            resolveAudioPlayback = null;
        }
        notifyPopup('playbackError', message.error);
    }
});

/**
 * Send message to popup
 */
function notifyPopup(action, error = null, currentChunk = null, totalChunksVal = null) {
    const message = {
        action: action,
        error: error,
        isPaused: isPaused
    };

    if (currentChunk !== null) message.currentChunk = currentChunk;
    if (totalChunksVal !== null) message.totalChunks = totalChunksVal;

    chrome.runtime.sendMessage(message).catch(() => { });
}

console.log('[Article Reader] Background service worker loaded');
