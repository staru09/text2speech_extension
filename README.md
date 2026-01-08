# Article Reader - DeepGram TTS Chrome Extension

A minimalist Chrome extension that reads web articles aloud using DeepGram's Text-to-Speech API.

## Features

- 🎯 **Smart Text Extraction**: Automatically extracts article content while filtering out navigation, ads, and sidebars
- 🔊 **High-Quality TTS**: Uses DeepGram's Aura Asteria voice model for natural-sounding speech
- 🎨 **Modern UI**: Clean, dark-themed popup with gradient accents
- 🔐 **Secure API Key Storage**: Your API key is stored locally in Chrome storage

## Installation

1. **Get a DeepGram API Key**
   - Go to [DeepGram Console](https://console.deepgram.com/)
   - Create an account or log in
   - Navigate to API Keys and create a new key
   - Copy the API key

2. **Load the Extension in Chrome**
   - Open Chrome and go to `chrome://extensions/`
   - Enable "Developer mode" (toggle in top-right corner)
   - Click "Load unpacked"
   - Select the `extension` folder from this project

3. **Configure the Extension**
   - Click the extension icon in Chrome toolbar
   - Paste your DeepGram API key in the input field
   - Click "Save Key"

## Usage

1. Navigate to any web article or page
2. Click the Article Reader extension icon
3. Click "Read Article" button
4. Listen to the article being read aloud
5. Click "Stop" to halt playback at any time

## File Structure

```
extension/
├── manifest.json      # Chrome extension manifest (v3)
├── popup.html         # Extension popup UI
├── popup.js           # Popup logic and messaging
├── content.js         # Text extraction from web pages
├── background.js      # API calls and audio coordination
├── offscreen.html     # Offscreen document for audio playback
├── offscreen.js       # Audio playback handler
├── styles.css         # Modern dark theme styling
└── icons/
    ├── icon16.png
    ├── icon48.png
    └── icon128.png
```

## How It Works

1. **Text Extraction** (`content.js`)
   - Identifies main article content using common selectors
   - Filters out navigation, headers, footers, and ads
   - Limits text to ~30,000 characters for API compatibility

2. **TTS Processing** (`background.js`)
   - Sends extracted text to DeepGram TTS API
   - Uses `aura-asteria-en` voice model
   - Handles API errors gracefully

3. **Audio Playback** (`offscreen.js`)
   - Manifest V3 service workers cannot use Audio API directly
   - Offscreen document handles actual audio playback
   - Supports play/stop controls

## Troubleshooting

| Issue | Solution |
|-------|----------|
| "Invalid API key" | Verify your DeepGram API key is correct |
| "Cannot access this page" | Extension cannot run on Chrome internal pages |
| "No text found" | Page may not have standard article structure |
| Audio doesn't play | Check browser audio permissions |

## Limitations

- Maximum text length: ~30,000 characters per request
- Cannot run on Chrome internal pages (`chrome://`, `chrome-extension://`)
- Single audio stream (no queuing or text chunking)
- No offline support (requires internet connection)

## API Usage

This extension uses DeepGram's Text-to-Speech API:
- Endpoint: `https://api.deepgram.com/v1/speak?model=aura-asteria-en`
- Check [DeepGram Pricing](https://deepgram.com/pricing) for API costs

## License

MIT License - Feel free to modify and distribute.
