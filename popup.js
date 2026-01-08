// DOM Elements
const apiKeyInput = document.getElementById('apiKey');
const saveKeyBtn = document.getElementById('saveKey');
const readArticleBtn = document.getElementById('readArticle');
const stopReadingBtn = document.getElementById('stopReading');
const statusDiv = document.getElementById('status');

// Load saved API key on popup open
document.addEventListener('DOMContentLoaded', () => {
  chrome.storage.local.get(['deepgramApiKey'], (result) => {
    if (result.deepgramApiKey) {
      apiKeyInput.value = result.deepgramApiKey;
      updateStatus('API key loaded', 'success');
    }
  });
  
  // Check if currently playing
  chrome.runtime.sendMessage({ action: 'getPlaybackStatus' }, (response) => {
    if (response && response.isPlaying) {
      setPlayingState(true);
      updateStatus('Playing audio...', 'playing');
    }
  });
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
    setTimeout(() => updateStatus('Ready to read', ''), 2000);
  });
});

// Read Article button click
readArticleBtn.addEventListener('click', async () => {
  // Check for API key
  const result = await chrome.storage.local.get(['deepgramApiKey']);
  
  if (!result.deepgramApiKey) {
    updateStatus('Please enter and save your API key first', 'error');
    return;
  }
  
  updateStatus('Extracting text from page...', '');
  readArticleBtn.disabled = true;
  
  try {
    // Get the active tab
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    
    if (!tab) {
      updateStatus('No active tab found', 'error');
      readArticleBtn.disabled = false;
      return;
    }
    
    // Inject content script if needed and send message
    try {
      await chrome.scripting.executeScript({
        target: { tabId: tab.id },
        files: ['content.js']
      });
    } catch (e) {
      // Content script might already be injected, continue
      console.log('Content script may already be injected:', e.message);
    }
    
    // Small delay to ensure content script is ready
    setTimeout(() => {
      chrome.tabs.sendMessage(tab.id, { action: 'extractText' }, (response) => {
        if (chrome.runtime.lastError) {
          updateStatus('Error: Cannot access this page', 'error');
          readArticleBtn.disabled = false;
          return;
        }
        
        if (response && response.text) {
          updateStatus('Sending to DeepGram...', '');
          
          // Send text to background script for TTS
          chrome.runtime.sendMessage({
            action: 'playAudio',
            text: response.text,
            apiKey: result.deepgramApiKey
          }, (audioResponse) => {
            if (audioResponse && audioResponse.success) {
              setPlayingState(true);
              updateStatus('Playing audio...', 'playing');
            } else {
              updateStatus(audioResponse?.error || 'Failed to play audio', 'error');
              readArticleBtn.disabled = false;
            }
          });
        } else {
          updateStatus('No text found on this page', 'error');
          readArticleBtn.disabled = false;
        }
      });
    }, 100);
    
  } catch (error) {
    console.error('Error:', error);
    updateStatus('Error: ' + error.message, 'error');
    readArticleBtn.disabled = false;
  }
});

// Stop button click
stopReadingBtn.addEventListener('click', () => {
  chrome.runtime.sendMessage({ action: 'stopAudio' }, (response) => {
    setPlayingState(false);
    updateStatus('Playback stopped', '');
  });
});

// Listen for playback ended message
chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message.action === 'playbackEnded') {
    setPlayingState(false);
    updateStatus('Playback finished', 'success');
  } else if (message.action === 'playbackError') {
    setPlayingState(false);
    updateStatus(message.error || 'Playback error', 'error');
  }
});

// Helper function to update status
function updateStatus(text, type) {
  statusDiv.textContent = text;
  statusDiv.className = 'status';
  if (type) {
    statusDiv.classList.add(type);
  }
}

// Helper function to set playing state
function setPlayingState(isPlaying) {
  readArticleBtn.disabled = isPlaying;
  stopReadingBtn.disabled = !isPlaying;
}
