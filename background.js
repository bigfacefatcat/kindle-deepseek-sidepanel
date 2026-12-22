/**
 * DeepRead Sidepanel - Background Service Worker (MV3 · v1.1.2)
 * Scoped exclusively to official Amazon Kindle Cloud Reader (read.amazon.*) domains.
 * Extracts visible 1-column / 2-column Kindle book bitmaps directly in the page's MAIN world
 * (eliminating `chrome.tabs.captureVisibleTab` `<all_urls>` / `activeTab` gesture errors!).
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
      .catch((err) => console.warn("[DeepRead] setPanelBehavior error:", err));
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

  // Proactively upgrade already-open Kindle tabs on extension install/reload
  chrome.tabs.query({ url: KINDLE_URL_PATTERNS }, (tabs) => {
    if (chrome.runtime.lastError || !tabs) return;
    for (const tab of tabs) {
      if (tab.id) {
        chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ["content.js"] }).catch(() => {});
      }
    }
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
      chrome.runtime
        .sendMessage({
          type: "CONTEXT_SELECTION_TRANSLATE",
          text: info.selectionText.trim(),
          tabId: tab.id
        })
        .catch(() => {});
    } else if (info.menuItemId === "kds-translate-page") {
      chrome.runtime
        .sendMessage({
          type: "COMMAND_TRIGGER",
          command: "translate-current-page",
          tabId: tab.id
        })
        .catch(() => {});
    }
  }, 220);
});

chrome.commands.onCommand.addListener((command) => {
  chrome.runtime
    .sendMessage({
      type: "COMMAND_TRIGGER",
      command
    })
    .catch(() => {});
});

async function ensureContentScript(tabId) {
  try {
    const ping = await chrome.tabs.sendMessage(tabId, { type: "KDS_PING" });
    if (ping && ping.ok && ping.version === "1.1.8") return true;
  } catch (_) {
    // Not injected or outdated isolated context
  }

  await chrome.scripting.executeScript({
    target: { tabId },
    files: ["content.js"]
  });
  return true;
}

/**
 * Executed directly inside read.amazon.* MAIN world via chrome.scripting.executeScript.
 * Reads Kindle's same-origin `blob:` <img> and <canvas> elements directly onto a clean canvas
 * (supports single-page and dual-column spreads, preserves light/sepia/dark reader theme background,
 * excludes floating < > buttons and toolbars, and requires ZERO `<all_urls>` or `captureVisibleTab`!).
 */
async function extractKindleBitmapInMainWorld() {
  try {
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const viewportArea = Math.max(1, vw * vh);

    const isVisible = (el) => {
      if (!el) return false;
      const st = window.getComputedStyle(el);
      if (
        st.display === "none" ||
        st.visibility === "hidden" ||
        parseFloat(st.opacity || "1") < 0.05
      ) {
        return false;
      }
      const r = el.getBoundingClientRect();
      return r.width >= 140 && r.height >= 160;
    };

    const candidates = Array.from(
      document.querySelectorAll(
        ".kg-full-page-img img, #kr-renderer img, #kr-renderer canvas, .kg-full-page-img canvas, #kindleReader_page img, #kindleReader_page canvas, img[src^='blob:'], canvas"
      )
    );

    const pages = [];
    const seen = new Set();
    for (const node of candidates) {
      if (seen.has(node)) continue;
      seen.add(node);
      if (!isVisible(node)) continue;
      if (
        node.closest(
          "header, nav, footer, button, [role='button'], [role='toolbar'], [role='dialog'], #kr-top-chrome, #kr-bottom-chrome"
        )
      ) {
        continue;
      }
      const r = node.getBoundingClientRect();
      const visW = Math.max(0, Math.min(r.right, vw) - Math.max(r.left, 0));
      const visH = Math.max(0, Math.min(r.bottom, vh) - Math.max(r.top, 0));
      if (visW * visH >= viewportArea * 0.07 && visW >= r.width * 0.45) {
        pages.push({ node, rect: r });
      }
    }

    if (pages.length === 0) {
      return { ok: false, reason: "NO_KINDLE_BITMAP_NODES" };
    }

    // Sort strictly left-to-right for two-column spreads
    pages.sort((a, b) => a.rect.left - b.rect.left || a.rect.top - b.rect.top);

    let minL = Infinity;
    let minT = Infinity;
    let maxR = -Infinity;
    let maxB = -Infinity;
    for (const p of pages) {
      minL = Math.min(minL, p.rect.left);
      minT = Math.min(minT, p.rect.top);
      maxR = Math.max(maxR, p.rect.right);
      maxB = Math.max(maxB, p.rect.bottom);
    }

    const unionW = Math.max(1, maxR - minL);
    const unionH = Math.max(1, maxB - minT);
    // Grayscale book-text optimization: ~880px 1-col / ~1140px 2-col @ JPEG 0.68 (~38-55KB payload!)
    const dpr = Math.min(1.5, Math.max(1.2, window.devicePixelRatio || 1.5));
    const maxDim = pages.length >= 2 ? 1140 : 880;
    const scale = Math.min(dpr, maxDim / Math.max(unionW, unionH));

    const outW = Math.max(1, Math.round(unionW * scale));
    const outH = Math.max(1, Math.round(unionH * scale));

    const outCanvas = document.createElement("canvas");
    outCanvas.width = outW;
    outCanvas.height = outH;
    const ctx = outCanvas.getContext("2d", { willReadFrequently: true });
    if ("filter" in ctx) {
      ctx.filter = "grayscale(1) contrast(1.08)";
    }

    // Preserve reader paper color (white / sepia / green / dark mode) behind transparent glyph bitmaps
    let bgColor = "#FFFFFF";
    const bgCandidates = [
      pages[0].node.parentElement,
      document.querySelector("#kr-renderer"),
      document.querySelector(".kg-full-page-img"),
      document.body
    ];
    for (const el of bgCandidates) {
      if (!el) continue;
      const bg = window.getComputedStyle(el).backgroundColor;
      if (bg && bg !== "rgba(0, 0, 0, 0)" && bg !== "transparent") {
        bgColor = bg;
        break;
      }
    }
    ctx.fillStyle = bgColor;
    ctx.fillRect(0, 0, outW, outH);

    for (const { node, rect } of pages) {
      const dx = Math.round((rect.left - minL) * scale);
      const dy = Math.round((rect.top - minT) * scale);
      const dw = Math.max(1, Math.round(rect.width * scale));
      const dh = Math.max(1, Math.round(rect.height * scale));

      let drawn = false;
      try {
        ctx.drawImage(node, dx, dy, dw, dh);
        // 1-pixel taint probe (0.001ms) instead of full-canvas JPEG re-encode!
        ctx.getImageData(0, 0, 1, 1);
        drawn = true;
      } catch (_) {
        drawn = false;
      }

      if (!drawn && node.tagName === "IMG" && (node.currentSrc || node.src)) {
        const resp = await fetch(node.currentSrc || node.src);
        const blob = await resp.blob();
        const bmp = await createImageBitmap(blob);
        ctx.drawImage(bmp, dx, dy, dw, dh);
        bmp.close();
      }
    }

    return {
      ok: true,
      directCropped: true,
      pageColumns: pages.length,
      dataUrl: outCanvas.toDataURL("image/jpeg", 0.68)
    };
  } catch (err) {
    return {
      ok: false,
      error: err?.message || String(err)
    };
  }
}

async function captureKindleBookImage(tabId, windowId) {
  // Primary path: Direct MAIN-world Kindle Blob/Canvas extraction (works hands-free without <all_urls>!)
  if (tabId) {
    try {
      const results = await chrome.scripting.executeScript({
        target: { tabId },
        world: "MAIN",
        func: extractKindleBitmapInMainWorld
      });
      const mainRes = results && results[0] && results[0].result;
      if (mainRes && mainRes.ok && mainRes.dataUrl) {
        return mainRes;
      }
    } catch (err) {
      console.warn("[DeepRead] MAIN world bitmap extract fallback:", err);
    }
  }

  // Secondary fallback: captureVisibleTab (works if user just clicked the extension action icon)
  return new Promise((resolve) => {
    chrome.tabs.captureVisibleTab(
      windowId ?? chrome.windows.WINDOW_ID_CURRENT,
      { format: "png" },
      (dataUrl) => {
        if (chrome.runtime.lastError || !dataUrl) {
          resolve({
            ok: false,
            error:
              "未能直接定位当前 Kindle 书页画布。请确认已打开具体书籍阅读页（而非书架列表），或刷新一次 Kindle 页面。"
          });
          return;
        }
        resolve({ ok: true, directCropped: false, dataUrl });
      }
    );
  });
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

  if (msg.type === "CAPTURE_VISIBLE_TAB" || msg.type === "CAPTURE_KINDLE_PAGE") {
    captureKindleBookImage(msg.tabId, msg.windowId)
      .then((res) => sendResponse(res))
      .catch((err) => sendResponse({ ok: false, error: err?.message || String(err) }));
    return true;
  }

  if (msg.type === "KDS_PAGE_CHANGED" || msg.type === "KDS_SELECTION_SNIPPET") {
    if (sender && sender.tab) {
      chrome.runtime
        .sendMessage({
          ...msg,
          tabId: sender.tab.id,
          windowId: sender.tab.windowId,
          tabUrl: sender.tab.url
        })
        .catch(() => {});
    }
    sendResponse({ ok: true });
    return false;
  }

  return false;
});
