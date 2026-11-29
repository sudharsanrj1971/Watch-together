import { BackgroundSyncEngine } from './engine.ts';

const engine = new BackgroundSyncEngine();

chrome.runtime.onInstalled.addListener(() => {
  if (chrome.sidePanel?.setPanelBehavior) {
    chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true }).catch(() => {});
  }
});

chrome.tabs.onActivated.addListener(({ tabId }) => {
  engine.setActiveTabId(tabId);
});

chrome.runtime.onConnect.addListener((port) => {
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
