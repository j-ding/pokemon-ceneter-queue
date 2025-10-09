// Constants
const QUEUE_ACTIVITY_TIMEOUT = 10000; // 10 seconds
const BADGE_NUMBER_THRESHOLD = 9999; // Show "Xk" format above this

// Track if we're monitoring a tab
let monitoringTabId = null;
let lastQueueCheck = 0;

// Helper function to validate queue data
function isValidQueueData(data) {
  return data &&
         typeof data.pos === 'number' &&
         data.pos >= 0 &&
         !isNaN(data.pos);
}

// Helper function to update queue storage
function updateQueueStorage(position, pending, ttw) {
  chrome.storage.local.set({
    queuePosition: position,
    pending: pending || 0,
    ttw: ttw || 0,
    lastUpdate: new Date().toISOString(),
    inQueue: true
  });
}

// Note: We don't fetch here anymore - content script handles queue data
// This listener is kept for potential future use or fallback
chrome.webRequest.onCompleted.addListener(
  function(details) {
    if (details.url.includes('Incapsula_Resource') && details.method === 'GET') {
      lastQueueCheck = Date.now();
      monitoringTabId = details.tabId;
    }
  },
  {urls: ["*://*.pokemoncenter.com/*Incapsula_Resource*"]},
  ["responseHeaders"]
);

// Monitor navigation to detect when user is on the site
chrome.webNavigation.onCompleted.addListener(function(details) {
  if (details.url.includes('pokemoncenter.com') && details.frameId === 0) {
    // Check if we've seen queue activity recently
    const timeSinceQueue = Date.now() - lastQueueCheck;

    if (timeSinceQueue > QUEUE_ACTIVITY_TIMEOUT) {
      // No recent queue activity, user is likely on the site
      clearQueueStatus();
    }
  }
}, {url: [{hostSuffix: 'pokemoncenter.com'}]});

function updateBadge(position) {
  // Validate position
  if (typeof position !== 'number' || isNaN(position) || position < 0) {
    chrome.action.setBadgeText({text: ''});
    return;
  }

  if (position === 0) {
    chrome.action.setBadgeText({text: '✓'});
    chrome.action.setBadgeBackgroundColor({color: '#00C851'});
  } else {
    // Format number for badge (shorten if needed)
    let badgeText = position.toString();
    if (position > BADGE_NUMBER_THRESHOLD) {
      badgeText = Math.floor(position / 1000) + 'k';
    }
    chrome.action.setBadgeText({text: badgeText});
    chrome.action.setBadgeBackgroundColor({color: '#FF6B6B'});
  }
}

function clearQueueStatus() {
  chrome.action.setBadgeText({text: '✓'});
  chrome.action.setBadgeBackgroundColor({color: '#00C851'});
  chrome.storage.local.set({
    queuePosition: 0,
    pending: 0,
    ttw: 0,
    lastUpdate: new Date().toISOString(),
    inQueue: false
  });
}

// Clear badge when tab is closed
chrome.tabs.onRemoved.addListener((tabId) => {
  if (tabId === monitoringTabId) {
    chrome.action.setBadgeText({text: ''});
    monitoringTabId = null;
    lastQueueCheck = 0;
  }
});

// Message handler for content script
chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
  if (request.type === 'QUEUE_UPDATE') {
    // Validate queue data
    if (!isValidQueueData(request)) {
      console.error('Invalid queue data received:', request);
      return;
    }

    lastQueueCheck = Date.now();
    monitoringTabId = sender.tab?.id;
    updateBadge(request.position);
    updateQueueStorage(request.position, request.pending, request.ttw);
  } else if (request.type === 'PAGE_LOAD') {
    // Check if there's been recent queue activity
    const timeSinceQueue = Date.now() - lastQueueCheck;
    if (timeSinceQueue > QUEUE_ACTIVITY_TIMEOUT) {
      clearQueueStatus();
    }
  }
});