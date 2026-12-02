chrome.runtime.onInstalled.addListener(() => {
  chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: false });
  chrome.storage.local.setAccessLevel({ accessLevel: "TRUSTED_CONTEXTS" });
});

chrome.runtime.onStartup.addListener(() => {
  chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: false });
  chrome.storage.local.setAccessLevel({ accessLevel: "TRUSTED_CONTEXTS" });
});

// Opening the panel through this user-invoked action grants activeTab access
// to the sheet tab for the panel's on-demand screenshot capture.
chrome.action.onClicked.addListener(tab => {
  if (tab.id != null) chrome.sidePanel.open({ tabId: tab.id });
});

// Clear the legacy auto-open behavior when the worker starts after a reload.
chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: false });

// Also apply when the worker is restarted after an extension reload.
chrome.storage.local.setAccessLevel({ accessLevel: "TRUSTED_CONTEXTS" });

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (message?.type === "GV_NOTE_GET_REVIEWER") {
    chrome.storage.local.get("reviewerName", result => {
      sendResponse({ reviewerName: result.reviewerName || "" });
    });
    return true;
  }
});
