// Constants
const DOM_CHECK_INTERVAL = 1000; // Check DOM every 1 second
const QUEUE_DETECTION_DELAY = 3000; // Initial delay before first check

console.log('[Pokemon Queue Extension] Content script loaded!');

// Track queue state
let queueDetected = false;

// Parse time string like "08:40:00" to seconds
function parseTimeToSeconds(timeStr) {
  const parts = timeStr.split(':').map(Number);
  if (parts.length === 3) {
    return parts[0] * 3600 + parts[1] * 60 + parts[2];
  } else if (parts.length === 2) {
    return parts[0] * 60 + parts[1];
  }
  return 0;
}

// Check the DOM for queue information
function checkDOMForQueue() {
  // Try multiple methods to get page text
  let bodyText = document.body?.innerText || '';
  let bodyHtml = document.body?.innerHTML || '';

  // Debug: log first 200 chars to help diagnose
  if (bodyText.length < 50) {
    console.log('[Pokemon Queue Extension] Body text very short, HTML preview:', bodyHtml.substring(0, 300));
  }

  // Also check all iframes for queue content (queue might be in iframe)
  try {
    const iframes = document.querySelectorAll('iframe');
    for (const iframe of iframes) {
      try {
        const iframeDoc = iframe.contentDocument || iframe.contentWindow?.document;
        if (iframeDoc?.body) {
          bodyText += ' ' + (iframeDoc.body.innerText || '');
          bodyHtml += ' ' + (iframeDoc.body.innerHTML || '');
        }
      } catch (e) {
        // Cross-origin iframe, skip
      }
    }
  } catch (e) {
    // Ignore iframe errors
  }

  // Check if we're on a queue page - check both text and HTML for robustness
  const textLower = bodyText.toLowerCase();
  const htmlLower = bodyHtml.toLowerCase();

  const isQueuePage = textLower.includes('virtual queue') ||
                      textLower.includes('estimated wait time') ||
                      textLower.includes('keep this window open') ||
                      textLower.includes('you\'re in the virtual queue') ||
                      htmlLower.includes('estimated wait time') ||
                      htmlLower.includes('virtual queue');

  console.log('[Pokemon Queue Extension] Checking DOM - isQueuePage:', isQueuePage, 'bodyText length:', bodyText.length);

  if (isQueuePage) {
    // Extract wait time from page - try both text and HTML
    let waitTimeMatch = bodyText.match(/Estimated wait time\s*[:\s]*(\d{1,2}:\d{2}:\d{2})/i);
    if (!waitTimeMatch) {
      // Try matching just the time format if the label isn't found in text
      waitTimeMatch = bodyHtml.match(/Estimated wait time\s*[:\s]*(\d{1,2}:\d{2}:\d{2})/i);
    }
    if (!waitTimeMatch) {
      // Last resort - look for any HH:MM:SS pattern near queue-related content
      const timePattern = bodyText.match(/(\d{2}:\d{2}:\d{2})/);
      if (timePattern) {
        waitTimeMatch = timePattern;
      }
    }
    console.log('[Pokemon Queue Extension] Wait time match:', waitTimeMatch);

    if (waitTimeMatch) {
      const timeStr = waitTimeMatch[1];
      const ttw = parseTimeToSeconds(timeStr);

      if (ttw > 0) {
        queueDetected = true;
        const estimatedPosition = Math.max(1, Math.ceil(ttw / 30));

        console.log('[Pokemon Queue Extension] Sending update - TTW:', ttw, 'Position:', estimatedPosition);

        chrome.runtime.sendMessage({
          type: 'QUEUE_UPDATE',
          position: estimatedPosition,
          pending: 1,
          ttw: ttw
        }, (response) => {
          if (chrome.runtime.lastError) {
            console.error('[Pokemon Queue Extension] Error:', chrome.runtime.lastError.message);
          } else {
            console.log('[Pokemon Queue Extension] Message sent successfully');
          }
        });

        return true;
      }
    }

    // Queue page detected but couldn't parse time - still in queue
    if (!queueDetected) {
      queueDetected = true;
      chrome.runtime.sendMessage({
        type: 'QUEUE_UPDATE',
        position: 1,
        pending: 1,
        ttw: 0
      });
    }
    return true;
  }

  // Not on queue page
  if (queueDetected) {
    // Was in queue, now exited - notify completion
    queueDetected = false;
    chrome.runtime.sendMessage({ type: 'PAGE_LOAD' });
  }

  return false;
}

// Play alert sound when requested by background script
function playAlertSound() {
  console.log('[Pokemon Queue Extension] Playing alert sound');
  // Create audio context for alert sound
  try {
    const AudioContextClass = window.AudioContext || window.webkitAudioContext;
    const audioContext = new AudioContextClass();

    // Play a more noticeable 3-chime alert
    const playChime = (startTime, freq) => {
      const oscillator = audioContext.createOscillator();
      const gainNode = audioContext.createGain();

      oscillator.connect(gainNode);
      gainNode.connect(audioContext.destination);

      oscillator.frequency.setValueAtTime(freq, startTime);
      oscillator.type = 'sine';

      gainNode.gain.setValueAtTime(0.4, startTime);
      gainNode.gain.exponentialRampToValueAtTime(0.01, startTime + 0.3);

      oscillator.start(startTime);
      oscillator.stop(startTime + 0.3);
    };

    // Play 3 ascending chimes
    const now = audioContext.currentTime;
    playChime(now, 523.25);        // C5
    playChime(now + 0.35, 659.25); // E5
    playChime(now + 0.7, 783.99);  // G5

  } catch (e) {
    console.log('[Pokemon Queue Extension] Could not play sound:', e);
  }
}

// Listen for messages from background script
chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
  if (request.type === 'PLAY_SOUND') {
    playAlertSound();
  }
});

// Do an immediate check first, then notify page load only if not in queue
function initializeQueueCheck() {
  const isQueue = checkDOMForQueue();
  if (!isQueue) {
    // Only send PAGE_LOAD if we're not on a queue page
    chrome.runtime.sendMessage({ type: 'PAGE_LOAD' });
  }
}

// Periodically check DOM for queue info
setInterval(checkDOMForQueue, DOM_CHECK_INTERVAL);

// Initial check after short delay (to let page render)
setTimeout(initializeQueueCheck, QUEUE_DETECTION_DELAY);
