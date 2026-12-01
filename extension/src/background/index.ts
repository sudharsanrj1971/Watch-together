import { BackgroundSyncEngine } from './engine.ts';

const engine = new BackgroundSyncEngine();

function configureSidePanelBehavior(): void {
  if (chrome.sidePanel?.setPanelBehavior) {
    chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true }).catch(() => {});
  }
}

chrome.runtime.onInstalled.addListener(() => {
  configureSidePanelBehavior();
});

chrome.runtime.onStartup?.addListener(() => {
  configureSidePanelBehavior();
});

configureSidePanelBehavior();

// Fallback for Chromium/Edge configurations where openPanelOnActionClick is not automatically triggered
chrome.action?.onClicked?.addListener(async (tab) => {
  if (chrome.sidePanel?.open && tab.windowId) {
    try {
      await chrome.sidePanel.open({ windowId: tab.windowId });
      return;
    } catch {
      // Fall through to tab fallback if side panel open is unsupported or restricted
    }
  }

  if (tab.id && chrome.tabs?.create) {
    chrome.tabs.create({ url: chrome.runtime.getURL('sidepanel.html') });
  }
});

chrome.tabs.onActivated.addListener(({ tabId }) => {
  engine.setActiveTabId(tabId);
});

chrome.windows?.onFocusChanged?.addListener((windowId) => {
  if (windowId === chrome.windows.WINDOW_ID_NONE) return;
  chrome.tabs.query({ active: true, windowId }, (tabs) => {
    if (tabs[0]?.id) {
      engine.setActiveTabId(tabs[0].id);
    }
  });
});

chrome.tabs.onRemoved?.addListener((tabId) => {
  engine.handleTabRemoved(tabId);
});

chrome.runtime.onConnect.addListener((port) => {
  // Validate that connection originates strictly from this extension
  if (port.sender?.id !== chrome.runtime.id) {
    try {
      port.disconnect();
    } catch {
      // ignore
    }
    return;
  }

  if (port.name === 'studysync-sidepanel') {
    engine.registerSidePanelPort(port);
    return;
  }

  if (port.name === 'studysync-content') {
    const tabId = port.sender?.tab?.id;
    if (typeof tabId === 'number') {
      engine.registerContentPort(tabId, port);
    }
  }
});
