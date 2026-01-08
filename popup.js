// DOM Elements
const apiKeyInput = document.getElementById('apiKey');
const saveKeyBtn = document.getElementById('saveKey');
const playPauseBtn = document.getElementById('playPauseBtn');
const prevChunkBtn = document.getElementById('prevChunk');
const nextChunkBtn = document.getElementById('nextChunk');
const settingsBtn = document.getElementById('settingsBtn');
const closeSettingsBtn = document.getElementById('closeSettings');
const settingsPanel = document.getElementById('settingsPanel');
const statusDiv = document.getElementById('status');
const progressFill = document.getElementById('progressFill');
const currentTimeSpan = document.getElementById('currentTime');
const totalTimeSpan = document.getElementById('totalTime');
const playIcon = document.getElementById('playIcon');
const pauseIcon = document.getElementById('pauseIcon');

// State
let isPlaying = false;
let isPaused = false;
let totalChunks = 0;
let currentChunk = 0;

// Load saved API key on popup open
document.addEventListener('DOMContentLoaded', () => {
  chrome.storage.local.get(['deepgramApiKey'], (result) => {
    if (result.deepgramApiKey) {
      apiKeyInput.value = result.deepgramApiKey;
      updateStatus('API key loaded', 'success');
      setTimeout(() => updateStatus('Ready to read article', ''), 2000);
    } else {
      // Show settings if no API key
      settingsPanel.classList.remove('hidden');
      updateStatus('Please add your API key', '');
    }
  });

  // Check current playback status
  chrome.runtime.sendMessage({ action: 'getPlaybackStatus' }, (response) => {
    if (response) {
      if (response.isPlaying) {
        setPlayingState(true, false);
        currentChunk = response.currentChunk || 0;
        totalChunks = response.totalChunks || 0;
        updateProgress();
        updateStatus('Playing...', 'playing');
      } else if (response.isPaused && response.canResume) {
        setPlayingState(false, true);
        currentChunk = response.currentChunk || 0;
        totalChunks = response.totalChunks || 0;
        updateProgress();
        updateStatus('Paused - tap to resume', '');
      }
    }
  });
});

// Settings toggle
settingsBtn.addEventListener('click', () => {
  settingsPanel.classList.toggle('hidden');
});

closeSettingsBtn.addEventListener('click', () => {
  settingsPanel.classList.add('hidden');
});

// Save API key
saveKeyBtn.addEventListener('click', () => {
  const apiKey = apiKeyInput.value.trim();

  if (!apiKey) {
    updateStatus('Please enter an API key', 'error');
    return;
  }

  chrome.storage.local.set({ deepgramApiKey: apiKey }, () => {
    updateStatus('API key saved!', 'success');
    setTimeout(() => {
      updateStatus('Ready to read article', '');
      settingsPanel.classList.add('hidden');
    }, 1500);
  });
});

// Play/Pause button click
playPauseBtn.addEventListener('click', async () => {
  // If currently playing, pause it
  if (isPlaying) {
    console.log('[Popup] Pausing playback');
    chrome.runtime.sendMessage({ action: 'pauseAudio' }, (response) => {
      console.log('[Popup] Pause response:', response);
      setPlayingState(false, true);
      updateStatus('Paused - tap to resume', '');
    });
    return;
  }

  // If paused, resume from where we left off
  if (isPaused) {
    console.log('[Popup] Resuming playback');
    updateStatus('Resuming...', '');

    chrome.runtime.sendMessage({ action: 'resumeAudio' }, (response) => {
      console.log('[Popup] Resume response:', response);
      if (response && response.success) {
        setPlayingState(true, false);
        updateStatus('Playing...', 'playing');
      } else {
        updateStatus(response?.error || 'Failed to resume', 'error');
        setPlayingState(false, false);
      }
    });
    return;
  }

  // Otherwise, start fresh playback
  const result = await chrome.storage.local.get(['deepgramApiKey']);

  if (!result.deepgramApiKey) {
    settingsPanel.classList.remove('hidden');
    updateStatus('Please add your API key first', 'error');
    return;
  }

  updateStatus('Extracting text...', '');
  playPauseBtn.disabled = true;

  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });

    if (!tab) {
      updateStatus('No active tab found', 'error');
      playPauseBtn.disabled = false;
      return;
    }

    // Inject content script if needed
    try {
      await chrome.scripting.executeScript({
        target: { tabId: tab.id },
        files: ['content.js']
      });
    } catch (e) {
      console.log('Content script may already be injected:', e.message);
    }

    // Small delay to ensure content script is ready
    setTimeout(() => {
      chrome.tabs.sendMessage(tab.id, { action: 'extractText' }, (response) => {
        if (chrome.runtime.lastError) {
          updateStatus('Cannot access this page', 'error');
          playPauseBtn.disabled = false;
          return;
        }

        if (response && response.text) {
          updateStatus('Starting playback...', '');

          chrome.runtime.sendMessage({
            action: 'playAudio',
            text: response.text,
            apiKey: result.deepgramApiKey
          }, (audioResponse) => {
            if (audioResponse && audioResponse.success) {
              totalChunks = audioResponse.totalChunks || 1;
              currentChunk = 0;
              setPlayingState(true, false);
              updateProgress();
              updateStatus('Playing...', 'playing');
            } else {
              updateStatus(audioResponse?.error || 'Failed to play', 'error');
              playPauseBtn.disabled = false;
            }
          });
        } else {
          updateStatus('No text found on page', 'error');
          playPauseBtn.disabled = false;
        }
      });
    }, 100);

  } catch (error) {
    console.error('Error:', error);
    updateStatus('Error: ' + error.message, 'error');
    playPauseBtn.disabled = false;
  }
});

// Previous/Next chunk buttons (for future implementation)
prevChunkBtn.addEventListener('click', () => {
  // TODO: Implement skip to previous chunk
});

nextChunkBtn.addEventListener('click', () => {
  // TODO: Implement skip to next chunk
});

// Listen for playback events from background
chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  console.log('[Popup] Received message:', message);

  if (message.action === 'playbackEnded') {
    setPlayingState(false, false);
    progressFill.style.width = '100%';
    updateStatus('Finished', 'success');
  } else if (message.action === 'playbackError') {
    setPlayingState(false, false);
    resetProgress();
    updateStatus(message.error || 'Playback error', 'error');
  } else if (message.action === 'chunkProgress') {
    currentChunk = message.currentChunk;
    totalChunks = message.totalChunks;
    updateProgress();
  } else if (message.action === 'playbackPaused') {
    setPlayingState(false, true);
    updateStatus('Paused - tap to resume', '');
  } else if (message.action === 'playbackStopped') {
    setPlayingState(false, false);
    resetProgress();
    updateStatus('Stopped', '');
  }
});

// Helper function to update status
function updateStatus(text, type) {
  statusDiv.textContent = text;
  statusDiv.className = 'status-bar';
  if (type) {
    statusDiv.classList.add(type);
  }
}

// Helper function to set playing state
function setPlayingState(playing, paused) {
  isPlaying = playing;
  isPaused = paused;
  playPauseBtn.disabled = false;
  prevChunkBtn.disabled = true; // Not implemented yet
  nextChunkBtn.disabled = true; // Not implemented yet

  if (playing) {
    // Playing - show pause icon
    playIcon.classList.add('hidden');
    pauseIcon.classList.remove('hidden');
    playPauseBtn.classList.add('playing');
  } else {
    // Not playing - show play icon
    playIcon.classList.remove('hidden');
    pauseIcon.classList.add('hidden');
    playPauseBtn.classList.remove('playing');
  }
}

// Helper function to update progress
function updateProgress() {
  if (totalChunks > 0) {
    const percent = ((currentChunk + 1) / totalChunks) * 100;
    progressFill.style.width = `${percent}%`;
    currentTimeSpan.textContent = `${currentChunk + 1}`;
    totalTimeSpan.textContent = `${totalChunks} chunks`;
  }
}

// Helper function to reset progress
function resetProgress() {
  progressFill.style.width = '0%';
  currentTimeSpan.textContent = '0:00';
  totalTimeSpan.textContent = '0:00';
  currentChunk = 0;
  totalChunks = 0;
}
