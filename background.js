// Constants
const QUEUE_ACTIVITY_TIMEOUT = 10000; // 10 seconds
const CLOSE_TO_FRONT_THRESHOLD = 120; // 2 minutes in seconds
const HISTORY_MAX_ENTRIES = 60; // Keep last 60 data points for progress tracking
const AUTO_CHECK_INTERVAL = 5 * 60 * 1000; // Check every 5 minutes during peak times
const POKEMON_CENTER_URL = 'https://www.pokemoncenter.com/';

// Track state
let monitoringTabId = null;
let lastQueueCheck = 0;
let lastTtw = null;
let notifiedCloseToFront = false;
let notifiedQueueComplete = false;
let queueHistory = []; // Array of {timestamp, ttw} for tracking progress
let soundEnabled = true; // Sound alert toggle
let autoCheckEnabled = false; // Auto-check during peak restock times
let autoCheckAlarmSet = false;
let lastAutoCheckTime = 0;

// Format seconds to badge text (e.g., "8:40" or "45s")
function formatBadgeTime(seconds) {
  if (seconds <= 0) return '✓';

  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  const secs = seconds % 60;

  if (hours > 0) {
    return `${hours}:${minutes.toString().padStart(2, '0')}`;
  } else if (minutes > 0) {
    return `${minutes}:${secs.toString().padStart(2, '0')}`;
  } else {
    return `${secs}s`;
  }
}

// Update badge with wait time
function updateBadge(ttw) {
  if (typeof ttw !== 'number' || isNaN(ttw) || ttw < 0) {
    chrome.action.setBadgeText({ text: '' });
    return;
  }

  if (ttw === 0) {
    chrome.action.setBadgeText({ text: '✓' });
    chrome.action.setBadgeBackgroundColor({ color: '#00C851' });
  } else {
    const badgeText = formatBadgeTime(ttw);
    chrome.action.setBadgeText({ text: badgeText });
    chrome.action.setBadgeBackgroundColor({ color: '#FF6B6B' });
  }
}

// Show notification
function showNotification(title, message, notificationId) {
  chrome.notifications.create(notificationId, {
    type: 'basic',
    iconUrl: 'icon128.png',
    title: title,
    message: message,
    priority: 2,
    requireInteraction: true
  });
}

// Play sound alert
function playAlertSound() {
  if (!soundEnabled) return;

  // Create an offscreen document to play audio (MV3 requirement)
  // For simplicity, we'll send a message to the content script to play the sound
  if (monitoringTabId) {
    chrome.tabs.sendMessage(monitoringTabId, { type: 'PLAY_SOUND' }).catch(() => {});
  }
}

// Calculate queue speed based on history
function calculateQueueSpeed() {
  if (queueHistory.length < 2) return { speed: 'unknown', burnRate: 0 };

  // Look at last 5 minutes of data (or all data if less)
  const fiveMinutesAgo = Date.now() - 5 * 60 * 1000;
  const recentHistory = queueHistory.filter(h => h.timestamp > fiveMinutesAgo);

  if (recentHistory.length < 2) return { speed: 'unknown', burnRate: 0 };

  const oldest = recentHistory[0];
  const newest = recentHistory[recentHistory.length - 1];
  const timeDiffSeconds = (newest.timestamp - oldest.timestamp) / 1000;
  const ttwDiff = oldest.ttw - newest.ttw;

  if (timeDiffSeconds <= 0) return { speed: 'unknown', burnRate: 0 };

  // Burn rate: how many seconds of queue time pass per real second
  // > 1 means queue is moving faster than real time (good!)
  // = 1 means queue moves at real time pace
  // < 1 means queue is slow
  const burnRate = ttwDiff / timeDiffSeconds;

  let speed;
  if (burnRate >= 1.5) {
    speed = 'fast';
  } else if (burnRate >= 0.8) {
    speed = 'normal';
  } else if (burnRate >= 0.3) {
    speed = 'slow';
  } else {
    speed = 'crawling';
  }

  return { speed, burnRate: Math.round(burnRate * 100) / 100 };
}

// Calculate estimated end time
function calculateEstimatedEndTime(ttw) {
  if (ttw <= 0) return null;
  const endTime = new Date(Date.now() + ttw * 1000);
  return endTime.toISOString();
}

// Add to queue history
function addToHistory(ttw) {
  const now = Date.now();

  // Only add if different from last entry or enough time has passed
  if (queueHistory.length > 0) {
    const last = queueHistory[queueHistory.length - 1];
    if (now - last.timestamp < 5000 && last.ttw === ttw) {
      return; // Skip duplicate entries within 5 seconds
    }
  }

  queueHistory.push({ timestamp: now, ttw });

  // Trim old entries
  if (queueHistory.length > HISTORY_MAX_ENTRIES) {
    queueHistory = queueHistory.slice(-HISTORY_MAX_ENTRIES);
  }
}

// Check if current time is during peak restock hours
// Peak times: Tuesday-Wednesday, 11 AM - 4 PM Eastern Time
function isRestockPeakTime() {
  const now = new Date();

  // Convert to Eastern Time
  const etOptions = { timeZone: 'America/New_York', hour: 'numeric', minute: 'numeric', weekday: 'long', hour12: false };
  const etFormatter = new Intl.DateTimeFormat('en-US', etOptions);
  const parts = etFormatter.formatToParts(now);

  let hour = 0;
  let weekday = '';

  for (const part of parts) {
    if (part.type === 'hour') hour = parseInt(part.value);
    if (part.type === 'weekday') weekday = part.value;
  }

  // Peak days: Tuesday, Wednesday (Monday is secondary)
  const peakDays = ['Tuesday', 'Wednesday'];
  const secondaryDays = ['Monday', 'Thursday', 'Friday'];

  // Peak hours: 11 AM - 4 PM ET (11-16 in 24h)
  const isPeakHour = hour >= 11 && hour < 16;
  const isExtendedHour = hour >= 10 && hour < 17; // Extended window

  if (peakDays.includes(weekday) && isPeakHour) {
    return { isPeak: true, level: 'high', message: 'High restock probability' };
  } else if (peakDays.includes(weekday) && isExtendedHour) {
    return { isPeak: true, level: 'medium', message: 'Moderate restock probability' };
  } else if (secondaryDays.includes(weekday) && isPeakHour) {
    return { isPeak: true, level: 'low', message: 'Low restock probability' };
  }

  return { isPeak: false, level: 'none', message: 'Outside typical restock hours' };
}

// Get next restock window info
function getNextRestockWindow() {
  const now = new Date();

  // Find next Tuesday or Wednesday at 11 AM ET
  const daysOfWeek = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
  const currentDay = now.getDay();

  let daysUntilNext = 0;
  if (currentDay === 0) daysUntilNext = 2; // Sunday -> Tuesday
  else if (currentDay === 1) daysUntilNext = 1; // Monday -> Tuesday
  else if (currentDay === 2) daysUntilNext = 0; // Tuesday
  else if (currentDay === 3) daysUntilNext = 0; // Wednesday
  else if (currentDay === 4) daysUntilNext = 5; // Thursday -> Tuesday
  else if (currentDay === 5) daysUntilNext = 4; // Friday -> Tuesday
  else if (currentDay === 6) daysUntilNext = 3; // Saturday -> Tuesday

  // Check if we're past 4 PM on a peak day, move to next
  const etHour = parseInt(new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', hour: 'numeric', hour12: false }).format(now));
  if ((currentDay === 2 || currentDay === 3) && etHour >= 16) {
    if (currentDay === 2) daysUntilNext = 1; // Tuesday after 4PM -> Wednesday
    else daysUntilNext = 6; // Wednesday after 4PM -> next Tuesday
  }

  const nextDate = new Date(now);
  nextDate.setDate(nextDate.getDate() + daysUntilNext);

  return {
    daysUntil: daysUntilNext,
    dayName: daysOfWeek[nextDate.getDay()],
    timeWindow: '11 AM - 4 PM ET'
  };
}

// Auto-check for queue by fetching Pokemon Center
async function autoCheckForQueue() {
  if (!autoCheckEnabled) return;

  const peakInfo = isRestockPeakTime();
  if (!peakInfo.isPeak) {
    console.log('[Pokemon Queue] Not peak time, skipping auto-check');
    return;
  }

  console.log('[Pokemon Queue] Auto-checking for queue...');
  lastAutoCheckTime = Date.now();

  try {
    // Fetch the Pokemon Center page to check for queue
    const response = await fetch(POKEMON_CENTER_URL, {
      method: 'GET',
      credentials: 'include',
      redirect: 'follow'
    });

    const html = await response.text();
    const htmlLower = html.toLowerCase();

    // Check if there's a queue
    const hasQueue = htmlLower.includes('virtual queue') ||
                     htmlLower.includes('estimated wait time') ||
                     htmlLower.includes('keep this window open');

    if (hasQueue) {
      console.log('[Pokemon Queue] Queue detected! Opening tab...');

      // Show notification
      showNotification(
        'Queue Detected!',
        'Pokemon Center has a queue. Opening site to join...',
        'queue-detected'
      );

      // Play sound
      playAlertSound();

      // Open Pokemon Center in a new tab
      chrome.tabs.create({ url: POKEMON_CENTER_URL, active: true });

      // Update storage
      chrome.storage.local.set({
        lastAutoCheck: new Date().toISOString(),
        queueDetectedByAutoCheck: true
      });
    } else {
      console.log('[Pokemon Queue] No queue detected');
      chrome.storage.local.set({
        lastAutoCheck: new Date().toISOString(),
        queueDetectedByAutoCheck: false
      });
    }
  } catch (error) {
    console.error('[Pokemon Queue] Auto-check error:', error);
  }
}

// Set up auto-check alarm
function setupAutoCheckAlarm() {
  if (autoCheckEnabled && !autoCheckAlarmSet) {
    chrome.alarms.create('autoQueueCheck', { periodInMinutes: 5 });
    autoCheckAlarmSet = true;
    console.log('[Pokemon Queue] Auto-check alarm set');
  } else if (!autoCheckEnabled && autoCheckAlarmSet) {
    chrome.alarms.clear('autoQueueCheck');
    autoCheckAlarmSet = false;
    console.log('[Pokemon Queue] Auto-check alarm cleared');
  }
}

// Handle alarm
chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === 'autoQueueCheck') {
    autoCheckForQueue();
  }
});

// Check and send notifications based on queue status
function checkNotifications(ttw, previousTtw) {
  // Notification: Close to front (< 2 minutes)
  if (ttw > 0 && ttw <= CLOSE_TO_FRONT_THRESHOLD && !notifiedCloseToFront) {
    const minutes = Math.floor(ttw / 60);
    const seconds = ttw % 60;
    const timeStr = minutes > 0 ? `${minutes}m ${seconds}s` : `${seconds}s`;

    showNotification(
      'Almost Your Turn!',
      `Only ${timeStr} left in the Pokemon Center queue!`,
      'close-to-front'
    );
    playAlertSound();
    notifiedCloseToFront = true;
  }

  // Notification: Queue complete (ttw went to 0 or we exited queue)
  if (previousTtw !== null && previousTtw > 0 && ttw === 0 && !notifiedQueueComplete) {
    showNotification(
      "You're In!",
      'The queue is complete. Happy shopping at Pokemon Center!',
      'queue-complete'
    );
    playAlertSound();
    notifiedQueueComplete = true;
  }
}

// Update queue storage
function updateQueueStorage(position, pending, ttw) {
  const speedInfo = calculateQueueSpeed();
  const estimatedEndTime = calculateEstimatedEndTime(ttw);

  chrome.storage.local.set({
    queuePosition: position,
    pending: pending || 0,
    ttw: ttw || 0,
    lastUpdate: new Date().toISOString(),
    inQueue: ttw > 0,
    queueSpeed: speedInfo.speed,
    burnRate: speedInfo.burnRate,
    estimatedEndTime: estimatedEndTime,
    queueHistory: queueHistory.slice(-20), // Store last 20 for popup display
    soundEnabled: soundEnabled
  });
}

// Clear queue status
function clearQueueStatus() {
  const previousTtw = lastTtw;

  chrome.action.setBadgeText({ text: '✓' });
  chrome.action.setBadgeBackgroundColor({ color: '#00C851' });
  chrome.storage.local.set({
    queuePosition: 0,
    pending: 0,
    ttw: 0,
    lastUpdate: new Date().toISOString(),
    inQueue: false,
    queueSpeed: null,
    burnRate: 0,
    estimatedEndTime: null,
    queueHistory: []
  });

  // Check if we should notify about queue completion
  if (previousTtw !== null && previousTtw > 0) {
    checkNotifications(0, previousTtw);
  }

  lastTtw = 0;
  queueHistory = [];
}

// Reset notification flags when entering a new queue
function resetNotificationFlags() {
  notifiedCloseToFront = false;
  notifiedQueueComplete = false;
}

// Monitor navigation to detect when user is on the site
chrome.webNavigation.onCompleted.addListener(function(details) {
  if (details.url.includes('pokemoncenter.com') && details.frameId === 0) {
    // Only clear if we had a previous queue check (not on first load)
    // and enough time has passed without queue updates
    if (lastQueueCheck > 0) {
      const timeSinceQueue = Date.now() - lastQueueCheck;
      if (timeSinceQueue > QUEUE_ACTIVITY_TIMEOUT) {
        clearQueueStatus();
      }
    }
  }
}, { url: [{ hostSuffix: 'pokemoncenter.com' }] });

// Clear badge when tab is closed
chrome.tabs.onRemoved.addListener((tabId) => {
  if (tabId === monitoringTabId) {
    chrome.action.setBadgeText({ text: '' });
    monitoringTabId = null;
    lastQueueCheck = 0;
    lastTtw = null;
    resetNotificationFlags();
  }
});

// Handle notification clicks - focus the Pokemon Center tab
chrome.notifications.onClicked.addListener((notificationId) => {
  if (monitoringTabId) {
    chrome.tabs.update(monitoringTabId, { active: true });
    chrome.tabs.get(monitoringTabId, (tab) => {
      if (tab && tab.windowId) {
        chrome.windows.update(tab.windowId, { focused: true });
      }
    });
  }
  chrome.notifications.clear(notificationId);
});

// Message handler for content script
chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
  if (request.type === 'QUEUE_UPDATE') {
    const ttw = request.ttw || 0;
    const position = request.position || 0;
    const pending = request.pending || 0;

    // If this is a new queue session, reset notifications and history
    if (lastTtw === null || lastTtw === 0) {
      resetNotificationFlags();
      queueHistory = [];
    }

    // Add to history for progress tracking
    if (ttw > 0) {
      addToHistory(ttw);
    }

    // Check for notifications before updating state
    checkNotifications(ttw, lastTtw);

    // Update state
    lastQueueCheck = Date.now();
    monitoringTabId = sender.tab?.id;
    lastTtw = ttw;

    // Update badge with wait time
    updateBadge(ttw);
    updateQueueStorage(position, pending, ttw);

  } else if (request.type === 'PAGE_LOAD') {
    const timeSinceQueue = Date.now() - lastQueueCheck;
    if (timeSinceQueue > QUEUE_ACTIVITY_TIMEOUT) {
      clearQueueStatus();
    }
  } else if (request.type === 'TOGGLE_SOUND') {
    soundEnabled = request.enabled;
    chrome.storage.local.set({ soundEnabled: soundEnabled });
    sendResponse({ soundEnabled: soundEnabled });
  } else if (request.type === 'GET_SOUND_STATUS') {
    sendResponse({ soundEnabled: soundEnabled });
  } else if (request.type === 'TOGGLE_AUTO_CHECK') {
    autoCheckEnabled = request.enabled;
    chrome.storage.local.set({ autoCheckEnabled: autoCheckEnabled });
    setupAutoCheckAlarm();
    sendResponse({ autoCheckEnabled: autoCheckEnabled });
  } else if (request.type === 'GET_RESTOCK_INFO') {
    const peakInfo = isRestockPeakTime();
    const nextWindow = getNextRestockWindow();
    sendResponse({
      peakInfo: peakInfo,
      nextWindow: nextWindow,
      autoCheckEnabled: autoCheckEnabled,
      lastAutoCheck: lastAutoCheckTime
    });
  } else if (request.type === 'MANUAL_CHECK_NOW') {
    autoCheckForQueue();
    sendResponse({ checking: true });
  } else if (request.type === 'OPEN_POKEMON_CENTER') {
    chrome.tabs.create({ url: POKEMON_CENTER_URL, active: true });
    sendResponse({ opened: true });
  }
});

// Load saved settings on startup
chrome.storage.local.get(['soundEnabled', 'autoCheckEnabled'], (data) => {
  if (data.soundEnabled !== undefined) soundEnabled = data.soundEnabled;
  if (data.autoCheckEnabled !== undefined) {
    autoCheckEnabled = data.autoCheckEnabled;
    setupAutoCheckAlarm();
  }
});
