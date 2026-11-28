const OFFSCREEN_PATH = 'offscreen.html';

let offscreenPort: chrome.runtime.Port | null = null;
const sidePanelPorts = new Set<chrome.runtime.Port>();
const contentPorts = new Map<number, chrome.runtime.Port>();
const pendingOffscreenMessages: Array<Record<string, unknown>> = [];
let activeTabId: number | null = null;

function forwardToOffscreen(envelope: Record<string, unknown>): void {
  if (offscreenPort) {
    offscreenPort.postMessage(envelope);
    return;
  }
  if (pendingOffscreenMessages.length >= 50) {
    pendingOffscreenMessages.shift();
  }
  pendingOffscreenMessages.push(envelope);
}

async function ensureOffscreenDocument(): Promise<void> {
  if (typeof chrome.offscreen === 'undefined') return;
  const existing = await chrome.offscreen.hasDocument();
  if (existing) return;

  try {
    await chrome.offscreen.createDocument({
      url: OFFSCREEN_PATH,
      reasons: [chrome.offscreen.Reason.WORKERS],
      justification: 'Maintain persistent WebSocket connection and NTP clock sync for StudySync.',
    });
  } catch (err) {
    // Race condition safe: ignore if already created concurrently
    const hasDoc = await chrome.offscreen.hasDocument();
    if (!hasDoc) {
      console.error('[StudySync BG] Failed to create offscreen document', err);
    }
  }
}

async function getActiveTabId(): Promise<number | null> {
  const tabs = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
  return tabs[0]?.id ?? activeTabId;
}

async function attachContentScriptToActiveTab(): Promise<{ ok: boolean; error?: string }> {
  const tabId = await getActiveTabId();
  if (!tabId) {
    return { ok: false, error: 'No active browser tab found.' };
  }
  try {
    await chrome.scripting.executeScript({
      target: { tabId },
      files: ['content.js'],
    });
    activeTabId = tabId;
    const port = contentPorts.get(tabId);
    if (port) {
      port.postMessage({ type: 'request_video_info' });
    }
    return { ok: true };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Unable to attach to this tab.',
    };
  }
}

chrome.runtime.onInstalled.addListener(() => {
  if (chrome.sidePanel?.setPanelBehavior) {
    chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true }).catch(() => {});
  }
});

chrome.tabs.onActivated.addListener(({ tabId }) => {
  activeTabId = tabId;
  const port = contentPorts.get(tabId);
  if (port) {
    port.postMessage({ type: 'request_video_info' });
  }
});

chrome.runtime.onConnect.addListener((port) => {
  if (port.name === 'studysync-offscreen') {
    offscreenPort = port;
    while (pendingOffscreenMessages.length > 0) {
      const queued = pendingOffscreenMessages.shift();
      if (queued) port.postMessage(queued);
    }
    if (sidePanelPorts.size > 0) {
      port.postMessage({ source: 'sidepanel', payload: { type: 'get_status' } });
    }
    port.onMessage.addListener((msg) => {
      if (msg?.target === 'sidepanel') {
        for (const sp of sidePanelPorts) {
          sp.postMessage(msg.payload);
        }
      } else if (msg?.target === 'content') {
        if (activeTabId !== null && contentPorts.has(activeTabId)) {
          contentPorts.get(activeTabId)?.postMessage(msg.payload);
        } else {
          for (const cp of contentPorts.values()) {
            cp.postMessage(msg.payload);
          }
        }
      }
    });
    port.onDisconnect.addListener(() => {
      if (offscreenPort === port) offscreenPort = null;
    });
    return;
  }

  if (port.name === 'studysync-sidepanel') {
    sidePanelPorts.add(port);
    void ensureOffscreenDocument();

    port.onMessage.addListener(async (msg) => {
      if (msg?.type === 'attach_active_tab') {
        const res = await attachContentScriptToActiveTab();
        port.postMessage({ type: 'attach_result', ...res });
        return;
      }
      if (msg?.type === 'refresh_video_info' || msg?.type === 'capture_frame') {
        const tabId = await getActiveTabId();
        const targetType = msg.type === 'capture_frame' ? 'capture_frame' : 'request_video_info';
        if (tabId && contentPorts.has(tabId)) {
          contentPorts.get(tabId)?.postMessage({ type: targetType });
        } else if (msg?.type === 'capture_frame') {
          port.postMessage({
            type: 'frame_captured',
            timestampSec: 0,
            error: 'No active video attached in this tab.',
          });
        }
        return;
      }
      await ensureOffscreenDocument();
      forwardToOffscreen({ source: 'sidepanel', payload: msg });
    });

    port.onDisconnect.addListener(() => {
      sidePanelPorts.delete(port);
    });
    return;
  }

  if (port.name === 'studysync-content') {
    const tabId = port.sender?.tab?.id;
    if (typeof tabId === 'number') {
      contentPorts.set(tabId, port);
      if (port.sender?.tab?.active) {
        activeTabId = tabId;
      }
    }
    void ensureOffscreenDocument();

    port.onMessage.addListener(async (msg) => {
      if (msg?.type === 'frame_captured') {
        for (const sp of sidePanelPorts) {
          sp.postMessage(msg);
        }
        return;
      }
      await ensureOffscreenDocument();
      forwardToOffscreen({ source: 'content', tabId, payload: msg });
    });

    port.onDisconnect.addListener(() => {
      if (typeof tabId === 'number' && contentPorts.get(tabId) === port) {
        contentPorts.delete(tabId);
      }
    });
  }
});
