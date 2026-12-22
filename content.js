/**
 * Kindle DeepSeek Sidepanel - Content Script (v1.1)
 * - Supports Kindle Cloud Reader (read.amazon.*) 1-column & 2-column spreads (union crop of all visible page images/canvases)
 * - Recognizes Chinese & international Kindle progress markers ("位于 36/4523", "Page 12 of 310", "Location 124")
 * - Filters out Kindle hover chrome (< > arrows, top/bottom toolbars) so mouse movement never aborts active translations
 * - Active post-turn settlement poller: waits until new blob image(s) / location text actually finish loading & painting
 */
(() => {
  const CONTENT_VERSION = "1.1.7";
  const SUPERSEDE_EVENT = "kds:supersede-isolated-instance";
  if (window.__KDS_CONTENT_VERSION__ === CONTENT_VERSION) return;

  // Broadcast across ALL isolated worlds sharing this DOM so any older reloaded extension script self-destructs immediately!
  try {
    document.dispatchEvent(new CustomEvent(SUPERSEDE_EVENT));
  } catch (_) {}
  window.__KDS_CONTENT_VERSION__ = CONTENT_VERSION;

  const KINDLE_HOST_RE =
    /(^|\.)read\.amazon\.(com|co\.jp|co\.uk|de|fr|es|it|ca|com\.au|in|com\.mx|com\.br|cn)$/i;

  const UI_CHROME_SELECTOR = [
    "nav",
    "header",
    "footer",
    "aside",
    "[role='navigation']",
    "[role='banner']",
    "[role='menubar']",
    "[role='toolbar']",
    "[role='dialog']",
    "[aria-hidden='true']",
    "script",
    "style",
    "noscript",
    "button",
    "[role='button']",
    ".kp-notebook-header",
    "#kindleReader_header",
    "#kindleReader_footer",
    "#kr-top-chrome",
    "#kr-bottom-chrome",
    "[class*='top-chrome']",
    "[class*='bottom-chrome']",
    "[class*='chevron']",
    "[class*='page-turn']",
    "[class*='turn-zone']",
    "[class*='toolbar']",
    "[class*='navbar']"
  ].join(",");

  const PROGRESS_RE =
    /(位于\s*\d+\s*[/／]\s*\d+|位置\s*#?\d+|第\s*\d+\s*页|\b(?:Page|Location|Loc)\s+\d+(?:\s+of\s+\d+)?|\d+\s*%)/i;

  let lastEmittedSignature = "";
  let passiveMutationTimer = null;
  let settlePollerTimer = null;
  let reflowPollerTimer = null;
  let lastViewportResizeAt = 0;

  function isKindleSite() {
    return (
      KINDLE_HOST_RE.test(location.hostname) ||
      Boolean(
        document.querySelector(
          "#kr-renderer, .kg-full-page-img, #KindleReaderIFrame, #kindleReader_content"
        )
      )
    );
  }

  function isKindleLibraryOrNonBookPage() {
    const path = (location.pathname || "").toLowerCase();
    if (path.includes("/kindle-library") || path.includes("/notebook")) {
      return !document.querySelector("#kr-renderer, .kg-full-page-img");
    }
    return false;
  }

  function isKindleBookReaderPage() {
    if (!isKindleSite() || isKindleLibraryOrNonBookPage()) return false;
    return (
      /[?&]asin=/i.test(location.search) ||
      /\/manga\//i.test(location.pathname) ||
      Boolean(
        document.querySelector(
          "#kr-renderer, .kg-full-page-img, #KindleReaderIFrame, #kindleReader_content"
        )
      )
    );
  }

  function isElementVisible(el) {
    if (!el || !(el instanceof Element)) return false;
    const style = window.getComputedStyle(el);
    if (
      style.display === "none" ||
      style.visibility === "hidden" ||
      parseFloat(style.opacity || "1") < 0.05
    ) {
      return false;
    }
    const rect = el.getBoundingClientRect();
    return rect.width > 8 && rect.height > 8;
  }

  function clampRectToViewport(rect, pad = 2) {
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const x = Math.max(0, Math.floor(rect.left - pad));
    const y = Math.max(0, Math.floor(rect.top - pad));
    const right = Math.min(vw, Math.ceil(rect.right + pad));
    const bottom = Math.min(vh, Math.ceil(rect.bottom + pad));
    return {
      x,
      y,
      width: Math.max(1, right - x),
      height: Math.max(1, bottom - y),
      viewportWidth: vw,
      viewportHeight: vh,
      dpr: window.devicePixelRatio || 1
    };
  }

  /**
   * Extract Kindle footer reading progress (e.g. "位于 36/4523 ● 0%" or "Page 24 of 312")
   */
  function extractReadingProgress() {
    const candidates = document.querySelectorAll(
      "#kindleReader_footer_message, #kr-bottom-chrome, [id*='footer'], [class*='footer'], [class*='location'], [class*='progress'], [class*='bottom-chrome']"
    );
    for (const el of candidates) {
      if (!isElementVisible(el)) continue;
      const txt = (el.innerText || el.textContent || "").replace(/\s+/g, " ").trim();
      if (txt && txt.length >= 2 && txt.length <= 96 && PROGRESS_RE.test(txt)) {
        return txt;
      }
    }

    // Fallback scan for leaf elements containing "位于 36/4523" / "Page X"
    const leaves = document.querySelectorAll("span, div, p");
    for (let i = 0; i < Math.min(leaves.length, 500); i++) {
      const el = leaves[i];
      if (el.children.length > 2) continue;
      const t = (el.textContent || "").replace(/\s+/g, " ").trim();
      if (t.length >= 3 && t.length <= 80 && PROGRESS_RE.test(t) && isElementVisible(el)) {
        return t;
      }
    }
    // Fallback: even when Kindle auto-hides #kr-bottom-chrome (opacity 0), read its text so progress doesn't flicker!
    const hiddenFooter = document.querySelectorAll(
      "#kindleReader_footer_message, #kr-bottom-chrome span, #kr-bottom-chrome div, [class*='bottom-chrome'] span"
    );
    for (const el of hiddenFooter) {
      if (el.children.length > 2) continue;
      const txt = (el.textContent || "").replace(/\s+/g, " ").trim();
      if (txt && txt.length >= 3 && txt.length <= 80 && PROGRESS_RE.test(txt)) {
        return txt;
      }
    }
    return "";
  }

  /**
   * Locate ALL visible rendered Kindle page images/canvases (supports 1-column AND 2-column spreads!)
   * and compute their union bounding box + combined blob src key.
   */
  function findKindleCanvasOrImagePage() {
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const viewportArea = Math.max(1, vw * vh);

    const mediaNodes = Array.from(
      document.querySelectorAll(
        ".kg-full-page-img img, #kr-renderer img, #kr-renderer canvas, .kg-full-page-img canvas, #kindleReader_page img, #kindleReader_page canvas, img[src^='blob:'], canvas"
      )
    );

    const validPages = [];
    const seenNodes = new Set();

    for (const node of mediaNodes) {
      if (seenNodes.has(node)) continue;
      seenNodes.add(node);
      if (!isElementVisible(node)) continue;
      if (
        node.closest(
          "header, nav, footer, button, [role='button'], [role='toolbar'], [role='dialog'], #kr-top-chrome, #kr-bottom-chrome"
        )
      ) {
        continue;
      }

      const rect = node.getBoundingClientRect();
      const isDedicatedReaderNode = node.matches(
        ".kg-full-page-img img, #kr-renderer img, #kr-renderer canvas, .kg-full-page-img canvas, #kindleReader_page img, #kindleReader_page canvas"
      );
      const minW = isDedicatedReaderNode ? 80 : 140;
      const minH = isDedicatedReaderNode ? 60 : 160;
      if (rect.width < minW || rect.height < minH) continue;

      const visibleW = Math.max(0, Math.min(rect.right, vw) - Math.max(rect.left, 0));
      const visibleH = Math.max(0, Math.min(rect.bottom, vh) - Math.max(rect.top, 0));
      const area = visibleW * visibleH;
      const minAreaRatio = isDedicatedReaderNode ? 0.02 : 0.07;

      if (area >= viewportArea * minAreaRatio) {
        validPages.push({ node, rect });
      }
    }

    if (validPages.length > 0) {
      // Sort left-to-right, top-to-bottom so 2-column blob URLs have deterministic order
      validPages.sort((a, b) => a.rect.left - b.rect.left || a.rect.top - b.rect.top);

      let minLeft = Infinity;
      let minTop = Infinity;
      let maxRight = -Infinity;
      let maxBottom = -Infinity;
      const srcList = [];
      let allComplete = true;

      for (const { node, rect } of validPages) {
        minLeft = Math.min(minLeft, rect.left);
        minTop = Math.min(minTop, rect.top);
        maxRight = Math.max(maxRight, rect.right);
        maxBottom = Math.max(maxBottom, rect.bottom);

        if (node.tagName === "IMG") {
          const src = node.getAttribute("src") || node.currentSrc || "";
          if (src) srcList.push(src);
          if (!node.complete || node.naturalWidth === 0) {
            allComplete = false;
          }
        }
      }

      return {
        hasRealBitmap: true,
        pageCount: validPages.length,
        cropRect: clampRectToViewport(
          { left: minLeft, top: minTop, right: maxRight, bottom: maxBottom },
          4
        ),
        imgSrcKey: srcList.join("||"),
        isComplete: allComplete
      };
    }

    return null;
  }

  /**
   * Extract accessible DOM text from general web ebooks or HTML-based readers.
   */
  function extractVisibleDomParagraphs() {
    const vh = window.innerHeight;
    const vw = window.innerWidth;
    const topBound = 16;
    const bottomBound = vh - 16;

    const docsToScan = [document];
    const iframes = document.querySelectorAll("iframe");
    for (const frame of iframes) {
      try {
        if (frame.contentDocument && frame.contentDocument.body) {
          docsToScan.push(frame.contentDocument);
        }
      } catch (_) {
        // Cross-origin iframe
      }
    }

    const paragraphs = [];
    const seenTexts = new Set();

    for (const doc of docsToScan) {
      const root =
        doc.querySelector(
          "#kindleReader_book_inner, [data-testid='reader-content'], article, [role='document'], main, .epub-view, .reader-content, .chapter-content"
        ) || doc.body;
      if (!root) continue;

      const blockSelector =
        "p, h1, h2, h3, h4, h5, li, blockquote, pre, dd, figcaption, text, .line, .sentence";
      const candidates = Array.from(root.querySelectorAll(blockSelector));

      if (candidates.length === 0) {
        const divs = root.querySelectorAll("div, span");
        for (const d of divs) {
          if (d.children.length === 0 && (d.textContent || "").trim().length > 20) {
            candidates.push(d);
          }
        }
      }

      for (const el of candidates) {
        if (el.closest(UI_CHROME_SELECTOR)) continue;
        if (el.matches("li, blockquote, div") && el.querySelector("p, h1, h2, h3, h4, pre")) {
          continue;
        }

        const style = (doc.defaultView || window).getComputedStyle(el);
        if (
          style.display === "none" ||
          style.visibility === "hidden" ||
          parseFloat(style.opacity || "1") < 0.05
        ) {
          continue;
        }

        const rect = el.getBoundingClientRect();
        if (rect.width < 10 || rect.height < 8) continue;
        if (rect.bottom <= topBound || rect.top >= bottomBound) continue;
        if (rect.right <= 0 || rect.left >= vw) continue;

        const rawText = (el.innerText || el.textContent || "")
          .replace(/\u00AD/g, "")
          .replace(/[ \t]+/g, " ")
          .replace(/\n{3,}/g, "\n\n")
          .trim();

        if (!rawText || rawText.length < 2) continue;
        if (seenTexts.has(rawText)) continue;
        seenTexts.add(rawText);

        paragraphs.push({
          top: rect.top,
          left: rect.left,
          text: rawText
        });
      }
    }

    paragraphs.sort((a, b) => {
      if (Math.abs(a.top - b.top) > 10) return a.top - b.top;
      return a.left - b.left;
    });

    const merged = [];
    for (const item of paragraphs) {
      const prev = merged[merged.length - 1];
      if (prev && prev.includes(item.text)) continue;
      merged.push(item.text);
    }

    return merged.join("\n\n").trim();
  }

  /**
   * Watch Kindle responsive white-screen re-pagination (triggered when opening/resizing Sidepanel!)
   * and emit KDS_PAGE_CHANGED the moment new book page bitmaps finish mounting & decoding.
   */
  function watchKindleReflowUntilReady(reason = "resize-reflow") {
    if (reflowPollerTimer) {
      clearTimeout(reflowPollerTimer);
      reflowPollerTimer = null;
    }
    const startAt = Date.now();
    const poll = () => {
      if (!isExtensionContextAlive()) {
        cleanupOrphanedListeners();
        return;
      }
      const sinceResize = Date.now() - lastViewportResizeAt;
      const target = findKindleCanvasOrImagePage();
      if (sinceResize >= 320 && target && target.hasRealBitmap && target.isComplete) {
        requestAnimationFrame(() => {
          setTimeout(() => {
            emitPageChanged(reason, computeStructuralSignature(), true);
          }, 90);
        });
        return;
      }
      if (Date.now() - startAt < 6500) {
        reflowPollerTimer = setTimeout(poll, 160);
      }
    };
    reflowPollerTimer = setTimeout(poll, 180);
  }

  function extractFullPagePayload() {
    const kindle = isKindleSite();
    const progress = extractReadingProgress();
    const title = (document.title || "").replace(/\s*[-–—]\s*Kindle.*$/i, "").trim();

    if (kindle && isKindleLibraryOrNonBookPage()) {
      return {
        ok: true,
        mode: "library",
        isKindle: true,
        title,
        progress: "Kindle 书架",
        url: location.href
      };
    }

    const canvasTarget = findKindleCanvasOrImagePage();
    const domText = extractVisibleDomParagraphs();
    const isResizingNow = Date.now() - lastViewportResizeAt < 420;

    // CRITICAL FIX: When opening the Sidepanel, Kindle Web resizes & turns solid white for ~0.5-2.5s
    // while re-paginating! Detect this reflow state cleanly instead of failing with "未能定位画布"!
    if (
      isKindleBookReaderPage() &&
      domText.length < 120 &&
      (isResizingNow || !canvasTarget || !canvasTarget.isComplete)
    ) {
      watchKindleReflowUntilReady("reflow-wait");
      return {
        ok: true,
        mode: "reflowing",
        isKindle: true,
        title,
        progress,
        url: location.href
      };
    }

    if (canvasTarget && (kindle ? domText.length < 120 : domText.length < 45)) {
      return {
        ok: true,
        mode: "image",
        isKindle: kindle,
        pageColumns: canvasTarget.pageCount || 1,
        title,
        progress,
        url: location.href,
        cropRect: canvasTarget.cropRect,
        imgSrcKey: canvasTarget.imgSrcKey,
        imgComplete: canvasTarget.isComplete,
        domFallbackText: domText
      };
    }

    if (domText.length >= 12) {
      return {
        ok: true,
        mode: "dom",
        isKindle: kindle,
        title,
        progress,
        url: location.href,
        text: domText
      };
    }

    if (kindle) {
      watchKindleReflowUntilReady("reflow-fallback");
      return {
        ok: true,
        mode: "reflowing",
        isKindle: true,
        title,
        progress,
        url: location.href
      };
    }

    return {
      ok: true,
      mode: "image",
      isKindle: kindle,
      pageColumns: 1,
      title,
      progress,
      url: location.href,
      cropRect: {
        x: 0,
        y: 0,
        width: window.innerWidth,
        height: window.innerHeight,
        viewportWidth: window.innerWidth,
        viewportHeight: window.innerHeight,
        dpr: window.devicePixelRatio || 1
      },
      imgSrcKey: "",
      imgComplete: true,
      domFallbackText: domText
    };
  }

  /**
   * Structural signature combining blob URLs + footer location ("位于 36/4523") + DOM preview.
   * Ignores transient hover controls (< > buttons, toolbar fade-in/out).
   */
  function computeStructuralSignature() {
    const canvasTarget = findKindleCanvasOrImagePage();
    const progress = extractReadingProgress();
    if (canvasTarget && (canvasTarget.imgSrcKey || isKindleSite())) {
      return `kcr:${location.href}|blobs:${canvasTarget.imgSrcKey}|loc:${progress}`;
    }
    const domPreview = extractVisibleDomParagraphs();
    if (domPreview.length >= 20) {
      return `dom:${location.href}|${domPreview.slice(0, 180)}|${domPreview.slice(-120)}|${domPreview.length}`;
    }
    return `fallback:${location.href}|${progress}|${Math.round(window.scrollY / 20)}`;
  }

  function isExtensionContextAlive() {
    try {
      return Boolean(typeof chrome !== "undefined" && chrome.runtime && chrome.runtime.id);
    } catch (_) {
      return false;
    }
  }

  function cleanupOrphanedListeners() {
    if (passiveMutationTimer) clearTimeout(passiveMutationTimer);
    if (settlePollerTimer) clearTimeout(settlePollerTimer);
    if (reflowPollerTimer) clearTimeout(reflowPollerTimer);
    passiveMutationTimer = null;
    settlePollerTimer = null;
    reflowPollerTimer = null;
    try {
      observer.disconnect();
    } catch (_) {}
    window.removeEventListener("keydown", onKeyDown, true);
    window.removeEventListener("mouseup", onMouseUp, true);
    window.removeEventListener("scroll", onScroll, false);
    window.removeEventListener("resize", onResize, false);
    document.removeEventListener(SUPERSEDE_EVENT, cleanupOrphanedListeners);
  }
  document.addEventListener(SUPERSEDE_EVENT, cleanupOrphanedListeners);

  function safeRuntimeSend(payload) {
    if (!isExtensionContextAlive()) {
      cleanupOrphanedListeners();
      return;
    }
    try {
      const p = chrome.runtime.sendMessage(payload);
      if (p && typeof p.catch === "function") {
        p.catch(() => {
          if (!isExtensionContextAlive()) cleanupOrphanedListeners();
        });
      }
    } catch (_) {
      cleanupOrphanedListeners();
    }
  }

  function emitPageChanged(reason, sig, forcePixelCheck = false) {
    lastEmittedSignature = sig;
    safeRuntimeSend({
      type: "KDS_PAGE_CHANGED",
      reason,
      signature: sig,
      forcePixelCheck,
      isKindle: isKindleSite(),
      progress: extractReadingProgress()
    });
  }

  /**
   * Passive check triggered by DOM mutations (only emits when structural signature ACTUALLY changed
   * and all page images finished decoding). Never fires on mouse-hover toolbar animations!
   */
  function schedulePassiveMutationCheck(delayMs = 260) {
    if (passiveMutationTimer) clearTimeout(passiveMutationTimer);
    passiveMutationTimer = setTimeout(() => {
      const target = findKindleCanvasOrImagePage();
      if (target && !target.isComplete) {
        schedulePassiveMutationCheck(140);
        return;
      }
      const sig = computeStructuralSignature();
      if (sig === lastEmittedSignature) {
        return;
      }
      // Wait one animation frame after blob decode so screen buffer actually painted the new bitmap!
      requestAnimationFrame(() => {
        setTimeout(() => {
          emitPageChanged("mutation", computeStructuralSignature(), false);
        }, 70);
      });
    }, delayMs);
  }

  /**
   * Active page-turn settlement watcher:
   * Invoked on explicit user page-turn gestures (Arrow keys, PageUp/Down, Space, clicking Kindle page / < > buttons).
   * Polls until blob src / location text changes AND images finish decoding, then waits for paint flush!
   */
  function watchUserPageTurn(reason) {
    if (settlePollerTimer) {
      clearTimeout(settlePollerTimer);
      settlePollerTimer = null;
    }

    const beforeSig = lastEmittedSignature || computeStructuralSignature();
    const startTime = Date.now();
    let emittedForPureCanvas = false;

    const poll = () => {
      const elapsed = Date.now() - startTime;
      const target = findKindleCanvasOrImagePage();
      const ready = !target || target.isComplete;
      const currentSig = computeStructuralSignature();

      // Case 1: Structural change detected (new blob URLs or new "位于 X/Y" location!) and images decoded
      if (ready && currentSig !== beforeSig) {
        requestAnimationFrame(() => {
          setTimeout(() => {
            emitPageChanged(reason, computeStructuralSignature(), true);
          }, 90);
        });
        return;
      }

      // Case 2: Pure <canvas> reader that redraws pixels in-place without changing blob URLs or visible footer
      if (
        ready &&
        !emittedForPureCanvas &&
        elapsed >= 520 &&
        (!target || !target.imgSrcKey)
      ) {
        emittedForPureCanvas = true;
        emitPageChanged(`${reason}-canvas-probe`, currentSig, true);
      }

      if (elapsed < 2300) {
        settlePollerTimer = setTimeout(poll, 115);
      }
    };

    settlePollerTimer = setTimeout(poll, 130);
  }

  // 1. Filtered MutationObserver: watches real content swaps & blob src updates, ignores hover chrome
  const observer = new MutationObserver((mutations) => {
    if (!isExtensionContextAlive()) {
      cleanupOrphanedListeners();
      return;
    }
    let relevant = false;
    for (const m of mutations) {
      const el =
        m.target instanceof Element
          ? m.target
          : m.target && m.target.parentElement
            ? m.target.parentElement
            : null;

      // Ignore top toolbar & side hover arrow animations completely
      if (
        el &&
        el.closest(
          "#kr-top-chrome, [class*='top-chrome'], [class*='chevron'], nav, header, [role='toolbar'], [role='dialog']"
        )
      ) {
        continue;
      }

      if (m.type === "attributes") {
        if (m.attributeName === "src" || m.attributeName === "aria-valuenow") {
          relevant = true;
          break;
        }
      } else if (m.type === "characterData") {
        relevant = true;
        break;
      } else if (m.type === "childList" && (m.addedNodes.length > 0 || m.removedNodes.length > 0)) {
        relevant = true;
        break;
      }
    }
    if (relevant) {
      schedulePassiveMutationCheck(240);
    }
  });

  if (document.documentElement) {
    observer.observe(document.documentElement, {
      subtree: true,
      childList: true,
      characterData: true,
      attributes: true,
      attributeFilter: ["src", "aria-valuenow"]
    });
  }

  // 2. Keyboard page-turn gestures
  function onKeyDown(e) {
    if (!isExtensionContextAlive()) {
      cleanupOrphanedListeners();
      return;
    }
    const tag = (e.target && e.target.tagName) || "";
    if (tag === "INPUT" || tag === "TEXTAREA" || (e.target && e.target.isContentEditable)) {
      return;
    }
    if (["ArrowRight", "ArrowLeft", "PageDown", "PageUp", " "].includes(e.key)) {
      watchUserPageTurn(`key:${e.key}`);
    }
  }
  window.addEventListener("keydown", onKeyDown, { passive: true, capture: true });

  // 3. Mouse / Touch page-turn gestures (including Kindle's < > circular buttons & progress slider)
  function onMouseUp(e) {
    if (!isExtensionContextAlive()) {
      cleanupOrphanedListeners();
      return;
    }
    const sel = (window.getSelection() || "").toString().trim();
    if (sel.length >= 4 && sel.length <= 2500) {
      safeRuntimeSend({
        type: "KDS_SELECTION_SNIPPET",
        text: sel
      });
      return;
    }

    if (isKindleSite()) {
      const targetEl = e.target instanceof Element ? e.target : null;
      if (
        !targetEl ||
        !targetEl.closest("#kr-top-chrome, [class*='top-chrome'], header, nav, [role='dialog'], [role='menubar']")
      ) {
        watchUserPageTurn("kindle-click");
      }
    }
  }
  window.addEventListener("mouseup", onMouseUp, { passive: true, capture: true });

  // 4. Scroll-based page turn for vertical web ebooks
  let lastScrollReportY = window.scrollY;
  function onScroll() {
    if (!isExtensionContextAlive()) {
      cleanupOrphanedListeners();
      return;
    }
    if (Math.abs(window.scrollY - lastScrollReportY) >= window.innerHeight * 0.45) {
      lastScrollReportY = window.scrollY;
      schedulePassiveMutationCheck(380);
    }
  }
  window.addEventListener("scroll", onScroll, { passive: true });

  // 4b. Viewport resize listener (fires immediately when Chrome Sidepanel opens/closes/resizes!)
  function onResize() {
    if (!isExtensionContextAlive()) {
      cleanupOrphanedListeners();
      return;
    }
    lastViewportResizeAt = Date.now();
    if (isKindleBookReaderPage()) {
      watchKindleReflowUntilReady("viewport-resize");
    }
  }
  window.addEventListener("resize", onResize, { passive: true });

  // 5. Message handler for sidepanel.js
  chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    if (!msg || typeof msg !== "object") return false;

    if (msg.type === "KDS_PING") {
      sendResponse({ ok: true, version: CONTENT_VERSION, isKindle: isKindleSite() });
      return false;
    }

    if (msg.type === "KDS_EXTRACT_FULL_PAGE") {
      try {
        const payload = extractFullPagePayload();
        lastEmittedSignature = computeStructuralSignature();
        sendResponse(payload);
      } catch (err) {
        sendResponse({
          ok: false,
          error: err?.message || String(err)
        });
      }
      return false;
    }

    return false;
  });
})();
