/**
 * Kindle DeepSeek Sidepanel - Background Service Worker (MV3)
 * Handles Side Panel opening, visible tab capture for Kindle Canvas pages,
 * on-demand content script injection, context menu, and keyboard shortcuts.
 */

const KINDLE_URL_PATTERNS = [
  "https://read.amazon.com/*",
  "https://read.amazon.co.jp/*",
  "https://read.amazon.co.uk/*",
  "https://read.amazon.de/*",
  "https://read.amazon.fr/*",
  "https://read.amazon.es/*",
  "https://read.amazon.it/*",
  "https://read.amazon.ca/*",
  "https://read.amazon.com.au/*",
  "https://read.amazon.in/*",
  "https://read.amazon.com.mx/*",
  "https://read.amazon.com.br/*",
  "https://read.amazon.nl/*"
];

chrome.runtime.onInstalled.addListener(() => {
  if (chrome.sidePanel && chrome.sidePanel.setPanelBehavior) {
    chrome.sidePanel
      .setPanelBehavior({ openPanelOnActionClick: true })
      .catch((err) => console.warn("[KindleDeepSeek] setPanelBehavior error:", err));
  }

  chrome.contextMenus.removeAll(() => {
    chrome.contextMenus.create({
      id: "kds-translate-page",
      title: "DeepRead 整页精译当前 Kindle 书页",
      contexts: ["page", "image"],
      documentUrlPatterns: KINDLE_URL_PATTERNS
    });
    chrome.contextMenus.create({
      id: "kds-translate-selection",
      title: "DeepRead 精译选中段落",
      contexts: ["selection"],
      documentUrlPatterns: KINDLE_URL_PATTERNS
    });
  });
});

chrome.contextMenus.onClicked.addListener(async (info, tab) => {
  if (!tab || !tab.id) return;

  try {
    if (chrome.sidePanel && chrome.sidePanel.open) {
      await chrome.sidePanel.open({ windowId: tab.windowId });
    }
  } catch (_) {
    // Side panel may already be open
  }

  setTimeout(() => {
    if (info.menuItemId === "kds-translate-selection" && info.selectionText) {
      chrome.runtime.sendMessage({
        type: "CONTEXT_SELECTION_TRANSLATE",
        text: info.selectionText.trim(),
        tabId: tab.id
      }).catch(() => {});
    } else if (info.menuItemId === "kds-translate-page") {
      chrome.runtime.sendMessage({
        type: "COMMAND_TRIGGER",
        command: "translate-current-page",
        tabId: tab.id
      }).catch(() => {});
    }
  }, 220);
});

chrome.commands.onCommand.addListener((command) => {
  chrome.runtime.sendMessage({
    type: "COMMAND_TRIGGER",
    command
  }).catch(() => {});
});

/**
 * Ensure content.js is injected into pre-existing tabs opened before extension install/reload.
 */
async function ensureContentScript(tabId) {
  try {
    const ping = await chrome.tabs.sendMessage(tabId, { type: "KDS_PING" });
    if (ping && ping.ok && ping.version === "1.1.1") return true;
  } catch (_) {
    // Not injected or old invalidated context
  }

  await chrome.scripting.executeScript({
    target: { tabId },
    files: ["content.js"]
  });
  return true;
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (!msg || typeof msg !== "object") return false;

  if (msg.type === "ENSURE_CONTENT_SCRIPT") {
    const tabId = msg.tabId;
    if (!tabId) {
      sendResponse({ ok: false, error: "缺少 tabId" });
      return false;
    }
    ensureContentScript(tabId)
      .then(() => sendResponse({ ok: true }))
      .catch((err) => sendResponse({ ok: false, error: err?.message || String(err) }));
    return true;
  }

  if (msg.type === "CAPTURE_VISIBLE_TAB") {
    const windowId = msg.windowId ?? chrome.windows.WINDOW_ID_CURRENT;
    chrome.tabs.captureVisibleTab(
      windowId,
      { format: "png" },
      (dataUrl) => {
        if (chrome.runtime.lastError || !dataUrl) {
          sendResponse({
            ok: false,
            error: chrome.runtime.lastError?.message || "截图失败，请确认当前标签页不是浏览器内置系统页"
          });
          return;
        }
        sendResponse({ ok: true, dataUrl });
      }
    );
    return true;
  }

  // Forward content script page-turn / selection notifications with tab metadata
  if (msg.type === "KDS_PAGE_CHANGED" || msg.type === "KDS_SELECTION_SNIPPET") {
    if (sender && sender.tab) {
      chrome.runtime.sendMessage({
        ...msg,
        tabId: sender.tab.id,
        windowId: sender.tab.windowId,
        tabUrl: sender.tab.url
      }).catch(() => {
        // Side panel closed; ignore silently
      });
    }
    sendResponse({ ok: true });
    return false;
  }

  return false;
});
