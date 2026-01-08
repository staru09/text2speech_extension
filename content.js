// Content script for extracting text from web pages

// Listen for messages from popup
chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    if (message.action === 'extractText') {
        const text = extractPageText();
        sendResponse({ text: text });
    }
    return true; // Keep message channel open for async response
});

/**
 * Extract readable text content from the current page
 * Focuses on article content while filtering out navigation, ads, etc.
 */
function extractPageText() {
    // First, try to find the main article content
    let mainContent = null;

    // Common article container selectors
    const articleSelectors = [
        'article',
        '[role="main"]',
        '.article-content',
        '.post-content',
        '.entry-content',
        '.content-body',
        '.story-body',
        'main',
        '#content',
        '.content'
    ];

    for (const selector of articleSelectors) {
        const element = document.querySelector(selector);
        if (element && element.textContent.trim().length > 200) {
            mainContent = element;
            break;
        }
    }

    // If no main content found, use body
    if (!mainContent) {
        mainContent = document.body;
    }

    // Get all text-containing elements (expanded list for better coverage)
    const textElements = mainContent.querySelectorAll(
        'p, h1, h2, h3, h4, h5, h6, li, blockquote, figcaption, ' +
        'div > text, span, td, th, pre, dd, dt, caption, label'
    );

    // Also get direct text nodes from divs that don't have nested p tags
    const divElements = mainContent.querySelectorAll('div, section');
    const divTexts = [];

    for (const div of divElements) {
        // Check if this div has paragraph children - if so, skip (we'll get the p tags)
        if (div.querySelector('p')) continue;

        // Check if div has meaningful direct text
        const directText = Array.from(div.childNodes)
            .filter(node => node.nodeType === Node.TEXT_NODE)
            .map(node => node.textContent.trim())
            .join(' ')
            .trim();

        if (directText.length > 20) {
            divTexts.push({ element: div, text: directText });
        }
    }

    // Filter and collect text
    const textParts = [];
    const seenText = new Set(); // Avoid duplicates

    for (const element of textElements) {
        // Skip hidden elements
        const style = window.getComputedStyle(element);
        if (style.display === 'none' || style.visibility === 'hidden') {
            continue;
        }

        // Skip elements in navigation, footer, sidebar, etc.
        if (isInExcludedSection(element)) {
            continue;
        }

        // Get text content
        let text = element.textContent.trim();

        // Clean up the text
        text = text
            .replace(/\s+/g, ' ')  // Normalize whitespace
            .replace(/\n+/g, ' ')  // Remove newlines
            .trim();

        // Skip empty or very short text (reduced threshold)
        if (text.length < 5) {
            continue;
        }

        // Skip duplicates
        if (seenText.has(text)) {
            continue;
        }
        seenText.add(text);

        // Add appropriate pauses based on element type
        const tagName = element.tagName.toLowerCase();
        if (tagName.startsWith('h')) {
            textParts.push(text + '.');
        } else {
            textParts.push(text);
        }
    }

    // Add direct div texts that weren't covered
    for (const { text } of divTexts) {
        if (!seenText.has(text) && text.length >= 5) {
            seenText.add(text);
            textParts.push(text);
        }
    }

    // Join all text parts
    let fullText = textParts.join(' ');

    // Clean up final text
    fullText = fullText
        .replace(/\s+/g, ' ')
        .replace(/\.+/g, '.')
        .replace(/\s+\./g, '.')
        .trim();

    // Limit text length to avoid very long processing (increased limit)
    const maxLength = 50000;
    if (fullText.length > maxLength) {
        fullText = fullText.substring(0, maxLength);
        // Trim to last complete sentence
        const lastPeriod = fullText.lastIndexOf('.');
        if (lastPeriod > maxLength * 0.8) {
            fullText = fullText.substring(0, lastPeriod + 1);
        }
    }

    console.log('[Article Reader] Extracted text length:', fullText.length);

    return fullText;
}

/**
 * Check if an element is inside a section we should skip
 */
function isInExcludedSection(element) {
    const excludedSelectors = [
        'nav',
        'header',
        'footer',
        'aside',
        '.sidebar',
        '.navigation',
        '.nav',
        '.menu',
        '.comments',
        '.comment',
        '.advertisement',
        '.ad',
        '.ads',
        '.social-share',
        '.share-buttons',
        '.related-posts',
        '.recommended',
        '[role="navigation"]',
        '[role="banner"]',
        '[role="contentinfo"]',
        '[role="complementary"]'
    ];

    let current = element;
    while (current && current !== document.body) {
        for (const selector of excludedSelectors) {
            try {
                if (current.matches && current.matches(selector)) {
                    return true;
                }
            } catch (e) {
                // Invalid selector, skip
            }
        }
        current = current.parentElement;
    }

    return false;
}

console.log('[Article Reader] Content script loaded');
