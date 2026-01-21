// Format seconds to readable time string
function formatTime(seconds) {
  if (seconds <= 0) return '0:00';
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  const secs = seconds % 60;

  if (hours > 0) {
    return `${hours}:${minutes.toString().padStart(2, '0')}:${secs.toString().padStart(2, '0')}`;
  }
  return `${minutes}:${secs.toString().padStart(2, '0')}`;
}

// Format end time to readable string (e.g., "3:45 PM")
function formatEndTime(isoString) {
  if (!isoString) return null;
  const date = new Date(isoString);
  return date.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
}

// Get speed display info
function getSpeedDisplay(speed) {
  const speedMap = {
    'fast': { label: 'Fast', class: 'speed-fast' },
    'normal': { label: 'Normal', class: 'speed-normal' },
    'slow': { label: 'Slow', class: 'speed-slow' },
    'crawling': { label: 'Crawling', class: 'speed-crawling' },
    'unknown': { label: 'Calculating...', class: 'speed-unknown' }
  };
  return speedMap[speed] || speedMap['unknown'];
}

// Calculate progress percentage from history
function calculateProgress(history, currentTtw) {
  if (!history || history.length < 2) return null;

  const initialTtw = history[0].ttw;
  if (initialTtw <= 0) return null;

  const progress = ((initialTtw - currentTtw) / initialTtw) * 100;
  return Math.min(100, Math.max(0, progress));
}

function getTimeAgo(date) {
  const seconds = Math.floor((new Date() - date) / 1000);

  if (seconds < 10) return 'just now';
  if (seconds < 60) return seconds + 's ago';

  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return minutes + 'm ago';

  const hours = Math.floor(minutes / 60);
  return hours + 'h ago';
}

// Update restock section
function updateRestockSection(restockInfo) {
  const restockSection = document.getElementById('restock-section');
  if (!restockSection || !restockInfo) return;

  const { peakInfo, nextWindow } = restockInfo;

  let indicatorClass = 'restock-none';
  let indicatorIcon = '📅';
  if (peakInfo.level === 'high') {
    indicatorClass = 'restock-high';
    indicatorIcon = '🔥';
  } else if (peakInfo.level === 'medium') {
    indicatorClass = 'restock-medium';
    indicatorIcon = '⚡';
  } else if (peakInfo.level === 'low') {
    indicatorClass = 'restock-low';
    indicatorIcon = '📊';
  }

  let nextWindowText = '';
  if (peakInfo.level === 'none' && nextWindow) {
    if (nextWindow.daysUntil === 0) {
      nextWindowText = `Next window: Today ${nextWindow.timeWindow}`;
    } else if (nextWindow.daysUntil === 1) {
      nextWindowText = `Next window: Tomorrow ${nextWindow.timeWindow}`;
    } else {
      nextWindowText = `Next window: ${nextWindow.dayName} ${nextWindow.timeWindow}`;
    }
  }

  restockSection.innerHTML = `
    <div class="restock-section">
      <div class="restock-header">📦 Restock Status</div>
      <div class="restock-indicator ${indicatorClass}">
        ${indicatorIcon} ${peakInfo.message}
      </div>
      ${nextWindowText ? `<div class="next-window">${nextWindowText}</div>` : ''}
    </div>
  `;
}

// Update action buttons
function updateActionButtons(inQueue) {
  const actionButtons = document.getElementById('action-buttons');
  if (!actionButtons) return;

  actionButtons.innerHTML = `
    <div class="action-buttons">
      <button id="open-pc-btn" class="action-btn btn-primary">
        🏪 Open Pokemon Center
      </button>
      <button id="check-now-btn" class="action-btn btn-secondary">
        🔍 Check Now
      </button>
    </div>
  `;

  // Add event listeners
  document.getElementById('open-pc-btn')?.addEventListener('click', () => {
    chrome.runtime.sendMessage({ type: 'OPEN_POKEMON_CENTER' });
  });

  document.getElementById('check-now-btn')?.addEventListener('click', () => {
    chrome.runtime.sendMessage({ type: 'MANUAL_CHECK_NOW' });
    const btn = document.getElementById('check-now-btn');
    if (btn) {
      btn.textContent = '⏳ Checking...';
      setTimeout(() => {
        btn.innerHTML = '🔍 Check Now';
      }, 3000);
    }
  });
}

// Update auto-check section
function updateAutoCheckSection(autoCheckEnabled) {
  const autoCheckSection = document.getElementById('auto-check-section');
  if (!autoCheckSection) return;

  autoCheckSection.innerHTML = `
    <div class="auto-check-row">
      <div class="auto-check-label">
        <strong>Auto-Queue</strong>
        Checks every 5 min during peak times
      </div>
      <label class="toggle-switch">
        <input type="checkbox" id="auto-check-toggle" ${autoCheckEnabled ? 'checked' : ''}>
        <span class="toggle-slider"></span>
      </label>
    </div>
  `;

  document.getElementById('auto-check-toggle')?.addEventListener('change', (e) => {
    chrome.runtime.sendMessage({ type: 'TOGGLE_AUTO_CHECK', enabled: e.target.checked });
  });
}

// Load and display queue status
function updateDisplay() {
  chrome.storage.local.get([
    'queuePosition', 'pending', 'ttw', 'lastUpdate', 'inQueue',
    'queueSpeed', 'burnRate', 'estimatedEndTime', 'queueHistory', 'soundEnabled',
    'autoCheckEnabled'
  ], function(data) {
    const statusDiv = document.getElementById('queue-status');
    const soundToggle = document.getElementById('sound-toggle');

    // Update sound toggle button
    if (soundToggle) {
      const isMuted = data.soundEnabled === false;
      soundToggle.textContent = isMuted ? '🔕' : '🔔';
      soundToggle.classList.toggle('muted', isMuted);
      soundToggle.title = isMuted ? 'Sound alerts off' : 'Sound alerts on';
    }

    // Get restock info from background
    chrome.runtime.sendMessage({ type: 'GET_RESTOCK_INFO' }, (restockInfo) => {
      if (restockInfo) {
        updateRestockSection(restockInfo);
        updateAutoCheckSection(restockInfo.autoCheckEnabled);
      }
    });

    // Update action buttons
    updateActionButtons(data.inQueue);

    // Check if we have queue data
    if (data.inQueue === true && data.ttw > 0) {
      // IN QUEUE - show queue info
      const lastUpdate = data.lastUpdate ? new Date(data.lastUpdate) : null;
      const timeAgo = lastUpdate ? getTimeAgo(lastUpdate) : 'Unknown';
      const endTimeStr = formatEndTime(data.estimatedEndTime);
      const speedInfo = getSpeedDisplay(data.queueSpeed);
      const progress = calculateProgress(data.queueHistory, data.ttw);

      let progressHtml = '';
      if (progress !== null && data.queueHistory && data.queueHistory.length >= 2) {
        const initialTtw = data.queueHistory[0].ttw;
        progressHtml = `
          <div class="progress-section">
            <div style="font-size: 11px; color: #6c757d; margin-bottom: 4px;">Session Progress</div>
            <div class="progress-bar-container">
              <div class="progress-bar" style="width: ${progress.toFixed(1)}%"></div>
            </div>
            <div class="progress-stats">
              <span>Started: ${formatTime(initialTtw)}</span>
              <span>${progress.toFixed(0)}% done</span>
            </div>
          </div>
        `;
      }

      statusDiv.innerHTML = `
        <div class="queue-info">
          <div style="text-align: center; color: #6c757d; font-size: 13px;">Wait Time</div>
          <div class="time-display">${formatTime(data.ttw)}</div>

          ${endTimeStr ? `
          <div class="end-time">
            <div class="end-time-label">Estimated entry at</div>
            <div class="end-time-value">~${endTimeStr}</div>
          </div>
          ` : ''}

          <div class="status-row">
            <span class="status-label">Queue Speed:</span>
            <span class="speed-indicator">
              <span class="speed-dot ${speedInfo.class}"></span>
              ${speedInfo.label}
              ${data.burnRate ? `<span style="color: #adb5bd; font-size: 11px;">(${data.burnRate}x)</span>` : ''}
            </span>
          </div>

          <div class="status-row">
            <span class="status-label">Est. Position:</span>
            <span>#${data.queuePosition?.toLocaleString() || '?'}</span>
          </div>

          ${progressHtml}

          <div class="last-update">Updated: ${timeAgo}</div>
        </div>
      `;

    } else if (data.inQueue === false && data.lastUpdate) {
      // QUEUE COMPLETED - show success with re-entry reminder
      statusDiv.innerHTML = `
        <div class="in-store">
          <div class="checkmark">✓</div>
          <div>You're In!</div>
          <div style="font-size: 14px; margin-top: 8px; opacity: 0.9;">Happy shopping!</div>
        </div>
        <div class="reentry-reminder">
          <span>💡</span>
          <div>
            <strong>Pro tip:</strong> Rejoin the queue after checkout to catch secondary inventory waves!
          </div>
        </div>
      `;

    } else {
      // NO QUEUE DATA - show waiting state
      statusDiv.innerHTML = `
        <div class="queue-info">
          <div class="no-queue">
            <div class="no-queue-icon">🎮</div>
            <div style="font-weight: 600; margin-bottom: 4px;">No Active Queue</div>
            <div style="font-size: 12px;">
              Open Pokemon Center or enable Auto-Queue to monitor for restocks
            </div>
          </div>
        </div>
      `;
    }
  });
}

// Toggle sound
function toggleSound() {
  chrome.storage.local.get(['soundEnabled'], function(data) {
    const newState = data.soundEnabled === false ? true : false;
    chrome.runtime.sendMessage({ type: 'TOGGLE_SOUND', enabled: newState }, function() {
      updateDisplay();
    });
  });
}

// Test sound
function testSound() {
  chrome.tabs.query({active: true, currentWindow: true}, function(tabs) {
    if (tabs[0]) {
      chrome.tabs.sendMessage(tabs[0].id, { type: 'PLAY_SOUND' }, function() {
        if (chrome.runtime.lastError) {
          playLocalSound();
        }
      });
    } else {
      playLocalSound();
    }
  });
}

// Play sound directly in popup as fallback
function playLocalSound() {
  try {
    const AudioContextClass = window.AudioContext || window.webkitAudioContext;
    const audioContext = new AudioContextClass();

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

    const now = audioContext.currentTime;
    playChime(now, 523.25);
    playChime(now + 0.35, 659.25);
    playChime(now + 0.7, 783.99);
  } catch (e) {
    console.log('Could not play sound:', e);
  }
}

// Set up buttons
document.addEventListener('DOMContentLoaded', function() {
  const soundToggle = document.getElementById('sound-toggle');
  if (soundToggle) {
    soundToggle.addEventListener('click', toggleSound);
  }

  const testSoundBtn = document.getElementById('test-sound');
  if (testSoundBtn) {
    testSoundBtn.addEventListener('click', testSound);
  }
});

// Initial load
updateDisplay();

// Auto-refresh every 2 seconds
const refreshInterval = setInterval(updateDisplay, 2000);

// Clean up interval when popup is closed
window.addEventListener('unload', () => {
  clearInterval(refreshInterval);
});
