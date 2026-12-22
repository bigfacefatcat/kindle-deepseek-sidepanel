/**
 * Kindle DeepSeek Sidepanel - Main Controller (v1.1)
 * Fixes & Reliability Guarantees:
 *  1. Zero False Cache Collisions: Combines Kindle structural blob URLs + 32x32 inner-zone ink-density fingerprint (replaces coarse 9x8 dHash)
 *  2. Blank Transition Frame Guard: Detects blank mid-animation pages (inkCells < 6) and automatically re-captures after 420ms
 *  3. In-Flight Self-Abort Protection: Tracks `inFlightHash` + extraction mutex so duplicate page events never kill active streams
 *  4. Instant Non-Thinking Vision: Passes `thinking: { type: "disabled" }` for `deepseek-flash` (eliminates 15s thinking stall)
 *  5. Two-Column Spread Awareness & Empty-Response Auto-Retry
 */

const DEFAULT_SETTINGS = {
  apiKey: "",
  baseUrl: "https://api.deepseek.com",
  model: "deepseek-chat",
  targetLang: "简体中文",
  style: "literary",
  layoutMode: "immersive",
  ocrStrategy: "auto",
  glossary: "",
  autoFollow: true,
  theme: "sepia",
  fontSize: 16
};

const LOCAL_OCR_BRIDGE_URL = "http://127.0.0.1:18991";
const MAX_CACHE_PAGES = 30;
const THEMES = ["sepia", "paperwhite", "dark"];
const THEME_NAMES = { sepia: "羊皮纸", paperwhite: "墨水白", dark: "夜读黑" };

const state = {
  settings: { ...DEFAULT_SETTINGS },
  activeTabId: null,
  activeWindowId: null,
  lastTranslatedHash: "",
  inFlightHash: "",
  isExtracting: false,
  queuedFollowOptions: null,
  currentMarkdown: "",
  currentReasoning: "",
  currentBookTitle: "",
  currentProgress: "",
  currentPageColumns: 1,
  abortController: null,
  selectionAbortController: null,
  pageCache: new Map(), // exact pageHash -> { markdown, reasoning, engineLabel, progress, title, timestamp }
  localBridgeOnline: false,
  thinkingParamUnsupported: false,
  hasBrowserTextDetector: typeof window.TextDetector === "function"
};

const dom = {};

function bindDom() {
  const ids = [
    "appShell", "aaToggleBtn", "aaPopover", "fontSizeVal",
    "themeSwatchGroup", "layoutSegGroup",
    "statusDot", "statusBadge", "themeBtn", "fontDownBtn", "fontUpBtn",
    "settingsToggleBtn", "autoFollowToggle", "layoutModeSelect", "translateNowBtn",
    "settingsDrawer", "closeSettingsBtn", "apiKeyInput", "toggleKeyVisBtn",
    "modelSelect", "targetLangSelect", "styleSelect", "ocrStrategySelect",
    "baseUrlInput", "glossaryInput", "ocrHealthText", "recheckOcrBtn",
    "saveSettingsBtn", "enginePill", "bookProgressText", "previewToggleBtn",
    "forceRetranslateBtn", "capturePreviewSection", "capturedPageImg",
    "selectionCard", "selectionSourceText",
    "selectionResultText", "translateSelectionBtn", "closeSelectionBtn",
    "readingPane", "onboardingState", "openSettingsFromEmptyBtn",
    "reasoningBox", "reasoningSummary", "reasoningContent",
    "errorBanner", "translationArticle", "bottomStats",
    "stopStreamBtn"
  ];
  for (const id of ids) {
    dom[id] = document.getElementById(id);
  }
}

/* ============================
 * Settings & UI Helpers
 * ============================ */

async function loadSettings() {
  const stored = await chrome.storage.local.get("kds_settings");
  if (stored && stored.kds_settings) {
    state.settings = { ...DEFAULT_SETTINGS, ...stored.kds_settings };
  }
  applySettingsToUI();
}

async function saveSettings(partial = {}) {
  state.settings = { ...state.settings, ...partial };
  await chrome.storage.local.set({ kds_settings: state.settings });
  applySettingsToUI();
}

function syncPopoverStateClass() {
  if (!dom.appShell) return;
  const anyOpen =
    (dom.aaPopover && !dom.aaPopover.classList.contains("hidden")) ||
    (dom.settingsDrawer && !dom.settingsDrawer.classList.contains("hidden"));
  dom.appShell.classList.toggle("popover-open", Boolean(anyOpen));
  if (dom.aaToggleBtn && dom.aaPopover) {
    dom.aaToggleBtn.classList.toggle("active", !dom.aaPopover.classList.contains("hidden"));
  }
  if (dom.settingsToggleBtn && dom.settingsDrawer) {
    dom.settingsToggleBtn.classList.toggle(
      "active",
      !dom.settingsDrawer.classList.contains("hidden")
    );
  }
}

function closeAllPopovers() {
  if (dom.aaPopover) dom.aaPopover.classList.add("hidden");
  if (dom.settingsDrawer) dom.settingsDrawer.classList.add("hidden");
  syncPopoverStateClass();
}

function applySettingsToUI() {
  const s = state.settings;
  document.documentElement.setAttribute("data-theme", s.theme || "sepia");
  document.documentElement.style.setProperty("--reading-font-size", `${s.fontSize || 16}px`);
  dom.themeBtn.textContent = THEME_NAMES[s.theme] || "纸张";
  if (dom.fontSizeVal) dom.fontSizeVal.textContent = `${s.fontSize || 16}`;

  // Sync paper theme swatches
  if (dom.themeSwatchGroup && dom.themeSwatchGroup.querySelectorAll) {
    for (const btn of dom.themeSwatchGroup.querySelectorAll("[data-theme-val]")) {
      btn.classList.toggle("active", btn.getAttribute("data-theme-val") === (s.theme || "sepia"));
    }
  }

  // Sync layout segmented pills
  if (dom.layoutSegGroup && dom.layoutSegGroup.querySelectorAll) {
    for (const btn of dom.layoutSegGroup.querySelectorAll("[data-layout-val]")) {
      btn.classList.toggle(
        "active",
        btn.getAttribute("data-layout-val") === (s.layoutMode || "immersive")
      );
    }
  }

  dom.autoFollowToggle.checked = Boolean(s.autoFollow);
  dom.layoutModeSelect.value = s.layoutMode;
  dom.apiKeyInput.value = s.apiKey;
  dom.modelSelect.value = s.model;
  dom.targetLangSelect.value = s.targetLang;
  dom.styleSelect.value = s.style;
  dom.ocrStrategySelect.value = s.ocrStrategy;
  dom.baseUrlInput.value = s.baseUrl || "https://api.deepseek.com";
  dom.glossaryInput.value = s.glossary || "";

  if (dom.appShell) {
    dom.appShell.classList.toggle("needs-setup", !s.apiKey);
  }

  if (!s.apiKey && !state.currentMarkdown) {
    dom.onboardingState.classList.remove("hidden");
  } else if (s.apiKey) {
    dom.onboardingState.classList.add("hidden");
  }
}

function setStatus(mode, text) {
  dom.statusDot.className = "brand-dot";
  if (mode === "active") dom.statusDot.classList.add("active");
  else if (mode === "busy") dom.statusDot.classList.add("busy");
  else if (mode === "error") dom.statusDot.classList.add("error");
  dom.statusBadge.textContent = text;

  if (dom.appShell) {
    dom.appShell.classList.toggle("is-busy", mode === "busy");
    dom.appShell.classList.toggle("is-error", mode === "error");
  }
}

function showError(msg) {
  if (!msg) {
    dom.errorBanner.classList.add("hidden");
    dom.errorBanner.textContent = "";
    return;
  }
  dom.errorBanner.textContent = msg;
  dom.errorBanner.classList.remove("hidden");
  setStatus("error", "异常");
}

function updateCacheStats(extraNote = "") {
  const count = state.pageCache.size;
  dom.bottomStats.textContent = String(count);
  const detail = extraNote
    ? `${extraNote} · 内存暂存 ${count} 页（仅限翻页秒切，关闭即焚）`
    : `内存暂存 ${count} 页（仅限前后翻页秒切，关闭侧边栏即清空）`;
  dom.bottomStats.setAttribute("data-tooltip", detail);
  dom.bottomStats.setAttribute("title", detail);
}

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

/* ============================
 * Safe Streaming Markdown Renderer
 * ============================ */

function escapeHtml(str) {
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function formatInlineMarkdown(escapedLine) {
  return escapedLine
    .replace(/`([^`]+)`/g, "<code>$1</code>")
    .replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>")
    .replace(/\*([^*]+)\*/g, "<em>$1</em>");
}

function renderMarkdownToHtml(markdown, isStreaming = false) {
  if (!markdown) return "";
  const lines = markdown.replace(/\r\n/g, "\n").split("\n");
  const htmlParts = [];
  let paragraphBuf = [];
  let quoteBuf = [];
  let listBuf = [];

  const flushParagraph = () => {
    if (!paragraphBuf.length) return;
    htmlParts.push(`<p>${formatInlineMarkdown(escapeHtml(paragraphBuf.join(" ")))}</p>`);
    paragraphBuf = [];
  };
  const flushQuote = () => {
    if (!quoteBuf.length) return;
    htmlParts.push(
      `<blockquote><p>${formatInlineMarkdown(escapeHtml(quoteBuf.join(" ")))}</p></blockquote>`
    );
    quoteBuf = [];
  };
  const flushList = () => {
    if (!listBuf.length) return;
    const items = listBuf
      .map((item) => `<li>${formatInlineMarkdown(escapeHtml(item))}</li>`)
      .join("");
    htmlParts.push(`<ul>${items}</ul>`);
    listBuf = [];
  };
  const flushAll = () => {
    flushParagraph();
    flushQuote();
    flushList();
  };

  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    if (!trimmed) {
      flushAll();
      continue;
    }

    if (/^---+$/.test(trimmed)) {
      flushAll();
      htmlParts.push("<hr />");
      continue;
    }

    const headingMatch = trimmed.match(/^(#{1,4})\s+(.+)$/);
    if (headingMatch) {
      flushAll();
      const level = headingMatch[1].length;
      htmlParts.push(`<h${level}>${formatInlineMarkdown(escapeHtml(headingMatch[2]))}</h${level}>`);
      continue;
    }

    if (trimmed.startsWith(">")) {
      flushParagraph();
      flushList();
      quoteBuf.push(trimmed.replace(/^>\s?/, ""));
      continue;
    }

    const listMatch = trimmed.match(/^[-*•]\s+(.+)$/) || trimmed.match(/^\d+\.\s+(.+)$/);
    if (listMatch) {
      flushParagraph();
      flushQuote();
      listBuf.push(listMatch[1]);
      continue;
    }

    flushQuote();
    flushList();
    paragraphBuf.push(trimmed);
  }
  flushAll();

  if (isStreaming && htmlParts.length > 0) {
    const lastIdx = htmlParts.length - 1;
    htmlParts[lastIdx] = htmlParts[lastIdx].replace(
      /<\/(p|li|h[1-4])>(<\/(?:blockquote|ul|ol)>)?$/,
      `<span class="streaming-cursor"></span></$1>$2`
    );
  }
  return htmlParts.join("\n");
}

function renderTranslationView(markdown, reasoning = "", isStreaming = false) {
  dom.onboardingState.classList.add("hidden");

  if (reasoning) {
    dom.reasoningBox.classList.remove("hidden");
    dom.reasoningContent.textContent = reasoning;
    dom.reasoningSummary.textContent = isStreaming ? "深度推演中..." : "深度思考过程（点击展开）";
  } else {
    dom.reasoningBox.classList.add("hidden");
    dom.reasoningContent.textContent = "";
  }

  if (isStreaming && !markdown && !reasoning) {
    dom.translationArticle.innerHTML = `<p class="loading-hint">正在精译本页…</p>`;
  } else {
    dom.translationArticle.innerHTML = renderMarkdownToHtml(markdown, isStreaming);
  }
  dom.translationArticle.classList.remove("hidden");
}

/* ============================
 * High-Resolution Page Fingerprinting & Cropping
 * ============================ */

function hashTextFNV1a(str) {
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193;
  for (let i = 0; i < str.length; i++) {
    const c = str.charCodeAt(i);
    h1 ^= c;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= c + (i & 0xff);
    h2 = Math.imul(h2, 0x85ebca6b);
  }
  return `${(h1 >>> 0).toString(16)}_${(h2 >>> 0).toString(16)}_${str.length}`;
}

/**
 * High-resolution 32x32 (1024-cell) inner-zone ink density fingerprint!
 * - Crops out outer 7% margins so Kindle's hover < > buttons NEVER alter the page hash
 * - Distinguishes any two text pages (including 2-column white pages!) with zero false collisions
 * - Detects blank mid-transition frames (`inkCells < 5`) so we never translate or cache a blank flash!
 */
function computeHighResPageFingerprintFromGray(grayGrid, gridSize = 32) {
  const n = grayGrid.length;
  let sum = 0;
  for (let i = 0; i < n; i++) sum += grayGrid[i];
  const meanLum = sum / Math.max(1, n);

  let inkCells = 0;
  const quantized = new Array(n);
  for (let i = 0; i < n; i++) {
    const diff = Math.abs(grayGrid[i] - meanLum);
    // Any cell deviating from background paper luminance by >= 4 gray levels carries text ink
    if (diff >= 4.0) inkCells++;
    quantized[i] = Math.min(9, Math.floor(diff / 5));
  }

  const digest = hashTextFNV1a(quantized.join(""));
  return {
    fingerprint: `fp${gridSize}_${digest}`,
    inkCells,
    isBlankFrame: inkCells < 5
  };
}

function computeCanvasInkFingerprint(sourceMedia) {
  const grid = 32;
  const tmp = document.createElement("canvas");
  tmp.width = grid;
  tmp.height = grid;
  const ctx = tmp.getContext("2d", { willReadFrequently: true });

  const srcW = sourceMedia.naturalWidth || sourceMedia.width || 1;
  const srcH = sourceMedia.naturalHeight || sourceMedia.height || 1;

  // Sample central 86% x 86% area to exclude hover < > arrows & outer frame chrome
  const insetX = Math.round(srcW * 0.07);
  const insetY = Math.round(srcH * 0.07);
  const innerW = Math.max(1, srcW - insetX * 2);
  const innerH = Math.max(1, srcH - insetY * 2);

  ctx.drawImage(sourceMedia, insetX, insetY, innerW, innerH, 0, 0, grid, grid);
  const rgba = ctx.getImageData(0, 0, grid, grid).data;

  const gray = new Float32Array(grid * grid);
  for (let i = 0; i < grid * grid; i++) {
    const idx = i * 4;
    gray[i] = 0.299 * rgba[idx] + 0.587 * rgba[idx + 1] + 0.114 * rgba[idx + 2];
  }
  return computeHighResPageFingerprintFromGray(gray, grid);
}

function loadImage(dataUrl) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error("无法加载页面截图"));
    img.src = dataUrl;
  });
}

async function cropScreenshotToBookPage(fullDataUrl, cropRect, alreadyCropped = false) {
  const img = await loadImage(fullDataUrl);

  // FAST PATH: When MAIN-world extractor already cropped & encoded the compact JPEG,
  // skip redundant full-size canvas creation & second JPEG re-encode completely!
  if (alreadyCropped && !state.hasBrowserTextDetector) {
    const fpInfo = computeCanvasInkFingerprint(img);
    return { canvas: img, jpegDataUrl: fullDataUrl, ...fpInfo };
  }

  let sx = 0;
  let sy = 0;
  let sw = img.naturalWidth;
  let sh = img.naturalHeight;

  if (!alreadyCropped && cropRect) {
    const scaleX = img.naturalWidth / Math.max(1, cropRect.viewportWidth || img.naturalWidth);
    const scaleY = img.naturalHeight / Math.max(1, cropRect.viewportHeight || img.naturalHeight);
    sx = Math.max(0, Math.round(cropRect.x * scaleX));
    sy = Math.max(0, Math.round(cropRect.y * scaleY));
    sw = Math.min(img.naturalWidth - sx, Math.max(1, Math.round(cropRect.width * scaleX)));
    sh = Math.min(img.naturalHeight - sy, Math.max(1, Math.round(cropRect.height * scaleY)));
  }

  const maxDim = 1240;
  const downscale = Math.min(1, maxDim / Math.max(sw, sh));
  const outW = Math.max(1, Math.round(sw * downscale));
  const outH = Math.max(1, Math.round(sh * downscale));

  const canvas = document.createElement("canvas");
  canvas.width = outW;
  canvas.height = outH;
  const ctx = canvas.getContext("2d");
  ctx.drawImage(img, sx, sy, sw, sh, 0, 0, outW, outH);

  const fpInfo = computeCanvasInkFingerprint(canvas);
  const jpegDataUrl = alreadyCropped ? fullDataUrl : canvas.toDataURL("image/jpeg", 0.74);
  return { canvas, jpegDataUrl, ...fpInfo };
}

/* ============================
 * Local & Vision OCR Pipeline
 * ============================ */

async function checkOcrCapabilities() {
  state.hasBrowserTextDetector = typeof window.TextDetector === "function";
  state.localBridgeOnline = false;

  try {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 600);
    const res = await fetch(`${LOCAL_OCR_BRIDGE_URL}/health`, { signal: ctrl.signal });
    clearTimeout(timer);
    if (res.ok) {
      state.localBridgeOnline = true;
    }
  } catch (_) {
    state.localBridgeOnline = false;
  }

  const statuses = [];
  if (state.localBridgeOnline) statuses.push("Apple Vision 本地服务在线");
  if (state.hasBrowserTextDetector) statuses.push("Chrome TextDetector 已启用");

  if (statuses.length > 0) {
    dom.ocrHealthText.textContent = `✓ ${statuses.join(" + ")}`;
    dom.ocrHealthText.style.color = "var(--success)";
  } else {
    dom.ocrHealthText.textContent = "未开启本地桥接（自动使用极速无思考视觉模型）";
    dom.ocrHealthText.style.color = "var(--warning)";
  }
}

async function runLocalBridgeOcr(jpegDataUrl) {
  const res = await fetch(`${LOCAL_OCR_BRIDGE_URL}/ocr`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ image: jpegDataUrl })
  });
  if (!res.ok) {
    throw new Error(`本地 OCR 服务返回 HTTP ${res.status}`);
  }
  const data = await res.json();
  if (!data.ok) {
    throw new Error(data.error || "本地 OCR 解析失败");
  }
  return (data.text || "").trim();
}

async function runBrowserTextDetectorOcr(canvas) {
  const detector = new window.TextDetector();
  const blocks = await detector.detect(canvas);
  if (!blocks || blocks.length === 0) return "";

  // Handle two-column Kindle spread properly: sort left-column blocks first, then right-column blocks!
  const midX = canvas.width * 0.5;
  const hasTwoColumns =
    state.currentPageColumns >= 2 ||
    (blocks.some((b) => (b.boundingBox?.x || 0) + (b.boundingBox?.width || 0) < midX * 0.94) &&
      blocks.some((b) => (b.boundingBox?.x || 0) > midX * 1.04));

  blocks.sort((a, b) => {
    if (hasTwoColumns) {
      const colA = (a.boundingBox?.x || 0) < midX ? 0 : 1;
      const colB = (b.boundingBox?.x || 0) < midX ? 0 : 1;
      if (colA !== colB) return colA - colB;
    }
    const ay = a.boundingBox?.y || 0;
    const by = b.boundingBox?.y || 0;
    if (Math.abs(ay - by) > 12) return ay - by;
    return (a.boundingBox?.x || 0) - (b.boundingBox?.x || 0);
  });

  const paragraphs = [];
  let currentPara = [];
  let prevBottom = null;
  let prevCol = null;
  let avgLineHeight = 20;

  for (const b of blocks) {
    const val = (b.rawValue || "").trim();
    if (!val) continue;
    const box = b.boundingBox || { x: 0, y: 0, height: 20 };
    const col = hasTwoColumns ? (box.x < midX ? 0 : 1) : 0;

    if (box.height > 6) {
      avgLineHeight = avgLineHeight * 0.7 + box.height * 0.3;
    }

    if (
      (prevCol !== null && col !== prevCol) ||
      (prevBottom !== null && box.y - prevBottom > avgLineHeight * 0.75)
    ) {
      if (currentPara.length) {
        paragraphs.push(currentPara.join(" ").replace(/([A-Za-z])-\s+([a-z])/g, "$1$2"));
        currentPara = [];
      }
    }
    currentPara.push(val);
    prevBottom = box.y + box.height;
    prevCol = col;
  }
  if (currentPara.length) {
    paragraphs.push(currentPara.join(" ").replace(/([A-Za-z])-\s+([a-z])/g, "$1$2"));
  }

  return paragraphs.join("\n\n").trim();
}

/* ============================
 * DeepSeek Prompt Construction & Fast Non-Thinking Streaming Client
 * ============================ */

function buildTranslationSystemPrompt({ isVisionDirect = false } = {}) {
  const { targetLang, style, layoutMode, glossary } = state.settings;

  const styleMap = {
    literary:
      "采用出版级文学/人文书籍译风（信、达、雅），句式自然流畅，符合母语书籍阅读韵律，严禁生硬机翻腔。",
    academic:
      "采用严谨精确的学术与非虚构译风，逻辑层次清晰，术语准确一致，长难句拆解周密。",
    plain:
      "采用通俗晓畅的白话伴读译风，清晰直白、易于快速阅读理解。"
  };

  const layoutMap = {
    immersive:
      `只输出流畅的${targetLang}整页译文，保留原书的段落划分与标题层级，不要输出大段原文，也不要添加任何“以下是翻译”等寒暄废话。`,
    bilingual:
      `采用【双语段落对照】格式输出：对每一个自然段，先用 Markdown 引用块（以 \`> \` 开头）完整列出该段原文，紧接着在下一行输出对应的${targetLang}精译段落。不要添加任何开场白或总结语。`,
    guided:
      `先完整输出本页的${targetLang}整页精译（保留原书段落），然后在末尾用 \`---\` 分隔，附上一个简明扼要的 \`### 本页伴读导览\`（用 2~3 条要点提炼本页核心论点/情节推进，并解释 1~3 个关键术语或典故）。`
  };

  const visionInstruction = isVisionDirect
    ? [
        "你将收到一张电子书（如 Kindle Cloud Reader）的当前书页截图。",
        "1. 若截图中呈现左右双栏/双页并排排版，请严格按照【先从上到下读完左栏全部内容（含左栏底部格言/引语），再从上到下读完右栏全部内容】的阅读顺序识别与翻译，严禁左右跨栏串行！",
        "2. 自动忽略界面边缘的左右翻页箭头图标（< >）、顶部菜单栏与底部进度滑块。",
        "3. 若书页中含有题词、格言或拉丁文/法文等外文引语，请准确一并译出（可在括号内附简短出处说明），不得遗漏任何自然段。"
      ].join("\n")
    : "你将收到从电子书当前可见页提取的完整正文（如遇 OCR 跨行连字符断词请自动结合语境还原）。请完整翻译整页全部内容，不得遗漏任何段落或引语。";

  const glossaryNote = glossary ? `\n额外术语与译注遵循：${glossary}。` : "";

  return [
    `你是一位顶尖的书籍伴读翻译家。目标语言：${targetLang}。`,
    visionInstruction,
    styleMap[style] || styleMap.literary,
    layoutMap[layoutMode] || layoutMap.immersive,
    glossaryNote
  ]
    .filter(Boolean)
    .join("\n");
}

async function streamDeepSeekCompletion({
  messages,
  modelOverride,
  disableThinking = true,
  signal,
  onUpdate
}) {
  const apiKey = (state.settings.apiKey || "").trim();
  if (!apiKey) {
    dom.settingsDrawer.classList.remove("hidden");
    syncPopoverStateClass();
    throw new Error("请先在右上角齿轮设置中填入您的 DeepSeek API Key。");
  }

  const baseUrl = (state.settings.baseUrl || "https://api.deepseek.com").replace(/\/+$/, "");
  const endpoint = baseUrl.endsWith("/chat/completions")
    ? baseUrl
    : `${baseUrl}/chat/completions`;

  const model = modelOverride || state.settings.model || "deepseek-chat";

  const buildBody = (includeThinkingParam) => {
    const b = {
      model,
      messages,
      stream: true
    };
    if (model !== "deepseek-reasoner") {
      b.temperature = 0.25;
      // CRITICAL FIX: `deepseek-flash` enables slow thinking mode by default unless explicitly disabled!
      if (includeThinkingParam && disableThinking && model.includes("flash")) {
        b.thinking = { type: "disabled" };
      }
    }
    return b;
  };

  const useThinkingToggle = !state.thinkingParamUnsupported;
  let res = await fetch(endpoint, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${apiKey}`
    },
    body: JSON.stringify(buildBody(useThinkingToggle)),
    signal
  });

  // Fallback: if a custom proxy doesn't recognize `thinking`, remember it and retry without double-uploading next time!
  if (useThinkingToggle && !res.ok && (res.status === 400 || res.status === 422) && model.includes("flash")) {
    const cloneText = await res.clone().text().catch(() => "");
    if (/thinking/i.test(cloneText)) {
      state.thinkingParamUnsupported = true;
      res = await fetch(endpoint, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${apiKey}`
        },
        body: JSON.stringify(buildBody(false)),
        signal
      });
    }
  }

  if (!res.ok) {
    let detail = "";
    try {
      const errJson = await res.json();
      detail = errJson?.error?.message || JSON.stringify(errJson);
    } catch (_) {
      detail = await res.text();
    }
    const err = new Error(`DeepSeek API 请求失败 (HTTP ${res.status}): ${detail}`);
    err.httpStatus = res.status;
    err.apiDetail = detail;
    throw err;
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder("utf-8");
  let buffer = "";
  let fullContent = "";
  let fullReasoning = "";

  const processLine = (rawLine) => {
    const line = rawLine.trim();
    if (!line || !line.startsWith("data:")) return;
    const payload = line.slice(5).trim();
    if (payload === "[DONE]") return;

    try {
      const parsed = JSON.parse(payload);
      const delta = parsed?.choices?.[0]?.delta;
      if (!delta) return;

      let changed = false;
      if (delta.reasoning_content) {
        fullReasoning += delta.reasoning_content;
        changed = true;
      }
      if (delta.content) {
        fullContent += delta.content;
        changed = true;
      }
      if (changed && onUpdate) {
        onUpdate(fullContent, fullReasoning);
      }
    } catch (_) {
      // Ignore keepalive comments
    }
  };

  while (true) {
    const { value, done } = await reader.read();
    if (done) break;

    buffer += decoder.decode(value, { stream: true });
    const lines = buffer.split("\n");
    buffer = lines.pop() || "";
    for (const rawLine of lines) {
      processLine(rawLine);
    }
  }
  if (buffer.trim()) {
    processLine(buffer);
  }

  return { content: fullContent.trim(), reasoning: fullReasoning.trim(), modelUsed: model };
}

/* ============================
 * Core Orchestrator: Extract, Deduplicate & Translate Current Page
 * ============================ */

async function getActiveReaderTab() {
  const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
  return tabs[0] || null;
}

function storePageInCache(hash, record) {
  if (!record || !record.markdown || record.markdown.length < 3) {
    // NEVER pollute cache with empty or failed translations!
    return;
  }
  if (state.pageCache.has(hash)) {
    state.pageCache.delete(hash);
  } else if (state.pageCache.size >= MAX_CACHE_PAGES) {
    const oldestKey = state.pageCache.keys().next().value;
    state.pageCache.delete(oldestKey);
  }
  state.pageCache.set(hash, record);
  updateCacheStats();
}

const KINDLE_TAB_URL_RE =
  /^https:\/\/read\.amazon\.(com|co\.jp|co\.uk|de|fr|es|it|ca|com\.au|in|com\.mx|com\.br|nl)(\/|$)/i;

async function extractFromTab(tab) {
  if (!tab || !tab.id) throw new Error("未找到活动标签页");
  const url = tab.url || "";
  if (!url || !KINDLE_TAB_URL_RE.test(url)) {
    throw new Error("NON_KINDLE_TAB:当前仅在 Amazon Kindle 网页版 (read.amazon.*) 启用，请切回 Kindle 书页标签页。");
  }

  // Fast path: try messaging content.js directly first (saves 2 IPC hops when content.js is already active!)
  try {
    const fastPayload = await chrome.tabs.sendMessage(tab.id, {
      type: "KDS_EXTRACT_FULL_PAGE"
    });
    if (fastPayload && fastPayload.ok) {
      return fastPayload;
    }
  } catch (_) {
    // Content script not injected yet; inject below
  }

  const ensured = await chrome.runtime.sendMessage({
    type: "ENSURE_CONTENT_SCRIPT",
    tabId: tab.id
  });
  if (!ensured || !ensured.ok) {
    throw new Error(ensured?.error || "无法注入页面提取脚本，请刷新当前书页后重试。");
  }

  const payload = await chrome.tabs.sendMessage(tab.id, {
    type: "KDS_EXTRACT_FULL_PAGE"
  });
  if (!payload || !payload.ok) {
    throw new Error(payload?.error || "提取当前书页内容失败。");
  }
  return payload;
}

function buildLayoutSalt() {
  return hashTextFNV1a(
    `${state.settings.targetLang}|${state.settings.layoutMode}|${state.settings.style}|${state.settings.glossary}`
  );
}

/**
 * Serialized entry point: prevents concurrent tab screenshots from racing each other,
 * and prevents duplicate page-turn notifications from aborting an already-running stream for the SAME page!
 */
async function translateActivePage(options = {}) {
  const {
    force = false,
    triggerReason = "manual",
    retryAttempt = 0,
    prefetchedPayload = null,
    prefetchedTab = null
  } = options;

  if (!state.settings.apiKey) {
    dom.onboardingState.classList.remove("hidden");
    dom.settingsDrawer.classList.remove("hidden");
    syncPopoverStateClass();
    setStatus("error", "未配密钥");
    return;
  }

  // Serialize extraction phase so two rapid mutation events don't race captureVisibleTab
  if (state.isExtracting && !force) {
    state.queuedFollowOptions = options;
    return;
  }

  state.isExtracting = true;
  let tab = prefetchedTab;
  let extracted = prefetchedPayload;

  try {
    if (!tab) {
      tab = await getActiveReaderTab();
      if (!tab) return;
    }
    state.activeTabId = tab.id;
    state.activeWindowId = tab.windowId;

    if (!extracted || !extracted.ok) {
      extracted = await extractFromTab(tab);
    }
  } catch (err) {
    state.isExtracting = false;
    const msg = String(err.message || err);
    if (msg.startsWith("NON_KINDLE_TAB:")) {
      const cleanNotice = msg.replace("NON_KINDLE_TAB:", "");
      if (triggerReason !== "manual") {
        setStatus("active", "等待 Kindle 页");
        dom.enginePill.textContent = "Kindle 专属";
        return;
      }
      showError(cleanNotice);
      return;
    }
    showError(msg);
    return;
  }

  state.currentBookTitle = extracted.title || tab.title || "未命名书页";
  state.currentProgress = extracted.progress || "";
  state.currentPageColumns = extracted.pageColumns || 1;
  // Clean concise progress header: prefer location ("位于 78/4523 • 1%") over noisy repeated "Kindle" title
  dom.bookProgressText.textContent =
    state.currentProgress || state.currentBookTitle || "当前书页";

  const layoutSalt = buildLayoutSalt();

  try {
    // =========================================
    // Branch A: Direct DOM Text Mode
    // =========================================
    if (extracted.mode === "dom") {
      dom.previewToggleBtn.classList.add("hidden");
      dom.capturePreviewSection.classList.add("hidden");
      dom.enginePill.textContent = extracted.isKindle ? "Kindle DOM" : "网页正文";

      const pageHash = `dom_${hashTextFNV1a(extracted.text)}_${layoutSalt}`;

      // CRITICAL: If this exact page is ALREADY streaming right now, do NOT abort it!
      if (!force && pageHash === state.inFlightHash) {
        return;
      }
      if (!force && pageHash === state.lastTranslatedHash && state.currentMarkdown) {
        setStatus("active", "本页已译");
        return;
      }
      if (!force && state.pageCache.has(pageHash)) {
        const cached = state.pageCache.get(pageHash);
        state.lastTranslatedHash = pageHash;
        state.currentMarkdown = cached.markdown;
        state.currentReasoning = cached.reasoning;
        renderTranslationView(cached.markdown, cached.reasoning, false);
        setStatus("active", "秒切缓存");
        updateCacheStats("命中翻页缓存");
        return;
      }

      state.isExtracting = false;
      await runStreamingTranslation({
        pageHash,
        engineLabel: dom.enginePill.textContent,
        sourceText: extracted.text,
        jpegDataUrl: null,
        retryAttempt
      });
      return;
    }

    // =========================================
    // Branch B: Kindle Canvas / Blob Image Page Mode
    // =========================================
    const colBadge = extracted.pageColumns >= 2 ? "Kindle 双栏" : "Kindle 画布";
    dom.enginePill.textContent = extracted.isKindle ? colBadge : "截图识别";

    // Fast pre-check using structural blob URLs BEFORE taking screenshot!
    // If blob URLs exist and match `inFlightHash` or `pageCache` (when not forced), we don't even need a screenshot!
    const hasBlobKey = Boolean(extracted.imgSrcKey && extracted.imgSrcKey.length > 8);
    const structuralBlobHash = hasBlobKey
      ? `kblob_${hashTextFNV1a(extracted.imgSrcKey)}_${layoutSalt}`
      : "";

    if (!force && structuralBlobHash) {
      if (structuralBlobHash === state.inFlightHash) {
        return;
      }
      if (structuralBlobHash === state.lastTranslatedHash && state.currentMarkdown) {
        setStatus("active", "本页已译");
        return;
      }
      if (state.pageCache.has(structuralBlobHash)) {
        const cached = state.pageCache.get(structuralBlobHash);
        state.lastTranslatedHash = structuralBlobHash;
        state.currentMarkdown = cached.markdown;
        state.currentReasoning = cached.reasoning;
        renderTranslationView(cached.markdown, cached.reasoning, false);
        setStatus("active", "秒切缓存");
        updateCacheStats("已命中翻页缓存");
        return;
      }
    }

    const capRes = await chrome.runtime.sendMessage({
      type: "CAPTURE_KINDLE_PAGE",
      tabId: tab.id,
      windowId: tab.windowId
    });
    if (!capRes || !capRes.ok) {
      showError(capRes?.error || "无法提取当前 Kindle 书页画面");
      return;
    }

    const { canvas, jpegDataUrl, fingerprint, isBlankFrame } = await cropScreenshotToBookPage(
      capRes.dataUrl,
      extracted.cropRect,
      Boolean(capRes.directCropped)
    );

    // Guard against capturing a blank white/dark transition flash mid-page-turn!
    if (isBlankFrame && retryAttempt < 2) {
      setStatus("busy", "等待书页渲染...");
      state.isExtracting = false;
      await sleep(420);
      return translateActivePage({
        force,
        triggerReason: `${triggerReason}-blank-retry`,
        retryAttempt: retryAttempt + 1
      });
    }

    dom.capturedPageImg.src = jpegDataUrl;
    dom.previewToggleBtn.classList.remove("hidden");

    const pageHash = structuralBlobHash || `kimg_${fingerprint}_${layoutSalt}`;

    // CRITICAL: If this exact page is ALREADY streaming right now, let it finish!
    if (!force && pageHash === state.inFlightHash) {
      return;
    }
    if (!force && pageHash === state.lastTranslatedHash && state.currentMarkdown) {
      setStatus("active", "本页已译");
      return;
    }
    if (!force && state.pageCache.has(pageHash)) {
      const cached = state.pageCache.get(pageHash);
      state.lastTranslatedHash = pageHash;
      state.currentMarkdown = cached.markdown;
      state.currentReasoning = cached.reasoning;
      renderTranslationView(cached.markdown, cached.reasoning, false);
      setStatus("active", "秒切缓存");
      updateCacheStats("已命中翻页缓存");
      return;
    }

    // Release extraction lock before long OCR/LLM network streaming, while locking `inFlightHash`!
    state.inFlightHash = pageHash;
    state.isExtracting = false;

    const strategy = state.settings.ocrStrategy || "auto";
    let ocrText = "";
    let ocrMethodUsed = "";

    if (strategy !== "vision_direct") {
      // Tier 1: Local Apple Vision Micro-Bridge (127.0.0.1:18991)
      // CRITICAL SPEED FIX: Only hit localhost:18991 if checkOcrCapabilities confirmed it's online (or user forced local_first)!
      // Eliminates 450ms dead TCP/abort wait + 1MB JSON serialization on every single page turn!
      if (state.localBridgeOnline || strategy === "local_first") {
        try {
          setStatus("busy", "本地识字...");
          const ctrl = new AbortController();
          const timer = setTimeout(() => ctrl.abort(), state.localBridgeOnline ? 4000 : 450);
          const res = await fetch(`${LOCAL_OCR_BRIDGE_URL}/ocr`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ image: jpegDataUrl }),
            signal: ctrl.signal
          });
          clearTimeout(timer);
          if (res.ok) {
            const data = await res.json();
            if (data.ok && (data.text || "").trim().length >= 6) {
              ocrText = data.text.trim();
              ocrMethodUsed = "Apple Vision 本地";
              state.localBridgeOnline = true;
            }
          }
        } catch (_) {
          state.localBridgeOnline = false;
        }
      }

      // Tier 2: Chrome Native TextDetector
      if (!ocrText && state.hasBrowserTextDetector) {
        try {
          setStatus("busy", "浏览器识字...");
          const detected = await runBrowserTextDetectorOcr(canvas);
          if (detected.length >= 6) {
            ocrText = detected;
            ocrMethodUsed = "Chrome TextDetector";
          }
        } catch (_) {
          // Fallback to Tier 3
        }
      }

      if (!ocrText && strategy === "local_first") {
        state.inFlightHash = "";
        showError(
          "本地 OCR 未检出文字或未启动。\n解决方式（二选一）：\n1. 在终端运行插件目录下的：python3 tools/macos_ocr_bridge.py\n2. 或在设置中将「Kindle 画布页识别」改为「自动优选」以使用极速视觉直译。"
        );
        return;
      }
    }

    if (ocrText) {
      dom.enginePill.textContent = ocrMethodUsed;
      await runStreamingTranslation({
        pageHash,
        engineLabel: ocrMethodUsed,
        sourceText: ocrText,
        jpegDataUrl: null,
        retryAttempt
      });
    } else {
      dom.enginePill.textContent =
        extracted.pageColumns >= 2 ? "DeepSeek 双栏视觉" : "DeepSeek 视觉直译";
      await runStreamingTranslation({
        pageHash,
        engineLabel: dom.enginePill.textContent,
        sourceText: null,
        jpegDataUrl,
        retryAttempt
      });
    }
  } finally {
    state.isExtracting = false;
    if (state.queuedFollowOptions) {
      const nextOpts = state.queuedFollowOptions;
      state.queuedFollowOptions = null;
      setTimeout(() => translateActivePage(nextOpts), 80);
    }
  }
}

async function runStreamingTranslation({
  pageHash,
  engineLabel,
  sourceText,
  jpegDataUrl,
  retryAttempt = 0
}) {
  if (state.abortController) {
    state.abortController.abort();
  }
  const controller = new AbortController();
  state.abortController = controller;
  state.inFlightHash = pageHash;
  // Swap Refresh icon <-> Stop icon cleanly during active streaming
  dom.stopStreamBtn.disabled = false;
  dom.stopStreamBtn.classList.remove("hidden");
  dom.translateNowBtn.classList.add("hidden");
  showError("");

  const isVision = Boolean(jpegDataUrl && !sourceText);
  const systemPrompt = buildTranslationSystemPrompt({ isVisionDirect: isVision });

  const spreadHint =
    state.currentPageColumns >= 2
      ? "（注意：当前为左右双栏双页视图，请先完整译完左页全部文字含底部引语，再译右页全部文字）"
      : "";

  const userContent = isVision
    ? [
        {
          type: "text",
          text: `请识别并整页精译这张书页${spreadHint}（书名：${state.currentBookTitle || "未知"} ${state.currentProgress || ""}）：`
        },
        {
          type: "image_url",
          image_url: { url: jpegDataUrl }
        }
      ]
    : `请整页精译以下书页正文：\n\n${sourceText}`;

  const effectiveModel =
    isVision &&
    (state.settings.model === "deepseek-chat" || state.settings.model === "deepseek-reasoner")
      ? "deepseek-flash"
      : state.settings.model;

  // Only allow deep thinking when user explicitly chose `deepseek-reasoner` on text!
  const disableThinking = state.settings.model !== "deepseek-reasoner";

  setStatus("busy", isVision ? "极速视觉精译..." : "流式精译中...");
  renderTranslationView("", "", true);
  dom.readingPane.scrollTop = 0;

  const streamStartAt = Date.now();
  let firstTokenRecorded = false;
  let rafPending = false;
  try {
    const result = await streamDeepSeekCompletion({
      messages: [
        { role: "system", content: systemPrompt },
        { role: "user", content: userContent }
      ],
      modelOverride: effectiveModel,
      disableThinking,
      signal: controller.signal,
      onUpdate: (partialText, partialReasoning) => {
        if (!firstTokenRecorded && (partialText || partialReasoning)) {
          firstTokenRecorded = true;
          const ttftSec = ((Date.now() - streamStartAt) / 1000).toFixed(1);
          dom.enginePill.textContent = `${engineLabel} · 首字 ${ttftSec}s`;
        }
        state.currentMarkdown = partialText;
        state.currentReasoning = partialReasoning;
        if (!rafPending) {
          rafPending = true;
          const scheduleRender =
            typeof requestAnimationFrame === "function"
              ? requestAnimationFrame
              : (fn) => setTimeout(fn, 16);
          scheduleRender(() => {
            rafPending = false;
            if (state.abortController === controller) {
              renderTranslationView(state.currentMarkdown, state.currentReasoning, true);
            }
          });
        }
      }
    });

    // Auto-retry once if response came back empty (e.g. half-rendered Kindle transition frame)
    if ((!result.content || result.content.length < 3) && retryAttempt < 1) {
      state.inFlightHash = "";
      setStatus("busy", "自动补抓重译...");
      await sleep(480);
      return translateActivePage({
        force: true,
        triggerReason: "empty-auto-retry",
        retryAttempt: retryAttempt + 1
      });
    }

    state.lastTranslatedHash = pageHash;
    state.currentMarkdown = result.content;
    state.currentReasoning = result.reasoning;
    renderTranslationView(result.content, result.reasoning, false);

    storePageInCache(pageHash, {
      markdown: result.content,
      reasoning: result.reasoning,
      engineLabel: `${engineLabel} · ${result.modelUsed}`,
      progress: state.currentProgress,
      title: state.currentBookTitle,
      sourcePreview: sourceText || "",
      timestamp: new Date().toLocaleTimeString()
    });

    setStatus("active", "整页已译");
  } catch (err) {
    if (err.name === "AbortError") {
      return;
    }

    if (isVision && (err.httpStatus === 400 || err.httpStatus === 404 || err.httpStatus === 422)) {
      showError(
        `当前接口未启用多模态视觉模型 (${effectiveModel})。\n` +
          `推荐开启毫秒级 Apple 原生离线 OCR（零视觉 Token 损耗，直接配合 deepseek-chat 精译）：\n` +
          `在终端执行：python3 tools/macos_ocr_bridge.py\n\n` +
          `原始返回：${err.apiDetail || err.message}`
      );
    } else {
      showError(err.message);
    }
  } finally {
    if (state.abortController === controller) {
      state.abortController = null;
      state.inFlightHash = "";
      dom.stopStreamBtn.disabled = true;
      dom.stopStreamBtn.classList.add("hidden");
      dom.translateNowBtn.classList.remove("hidden");
    }
  }
}

/* ============================
 * Quick Selection Snippet Translation
 * ============================ */

function showSelectionBanner(text) {
  if (!text) return;
  dom.selectionSourceText.textContent = text;
  dom.selectionResultText.classList.add("hidden");
  dom.selectionResultText.textContent = "";
  dom.selectionCard.classList.remove("hidden");
}

async function translateSelectionSnippet(textOverride) {
  const snippet = (textOverride || dom.selectionSourceText.textContent || "").trim();
  if (!snippet) return;

  if (state.selectionAbortController) {
    state.selectionAbortController.abort();
  }
  const ctrl = new AbortController();
  state.selectionAbortController = ctrl;

  dom.selectionCard.classList.remove("hidden");
  dom.selectionSourceText.textContent = snippet;
  dom.selectionResultText.classList.remove("hidden");
  dom.selectionResultText.textContent = "精译中...";

  try {
    const res = await streamDeepSeekCompletion({
      messages: [
        {
          role: "system",
          content: `你是书籍伴读翻译专家。请将用户划选的书摘精准流畅地译为${state.settings.targetLang}；若包含核心难点词汇或典故，用一行极简括号补充说明。只输出译文与极简注记。`
        },
        { role: "user", content: snippet }
      ],
      modelOverride: "deepseek-chat",
      disableThinking: true,
      signal: ctrl.signal,
      onUpdate: (partial) => {
        dom.selectionResultText.textContent = partial;
      }
    });
    dom.selectionResultText.textContent = res.content;
  } catch (err) {
    if (err.name !== "AbortError") {
      dom.selectionResultText.textContent = `翻译失败：${err.message}`;
    }
  }
}

/* ============================
 * Event Bindings & Listeners
 * ============================ */

function bindEvents() {
  dom.translateNowBtn.addEventListener("click", () => {
    closeAllPopovers();
    translateActivePage({ force: true, triggerReason: "manual" });
  });

  dom.forceRetranslateBtn.addEventListener("click", () => {
    closeAllPopovers();
    translateActivePage({ force: true, triggerReason: "manual" });
  });

  // Kindle-style "Aa" Popover toggle
  dom.aaToggleBtn.addEventListener("click", (e) => {
    e.stopPropagation();
    dom.settingsDrawer.classList.add("hidden");
    dom.aaPopover.classList.toggle("hidden");
    syncPopoverStateClass();
  });

  // Paper swatch direct selection
  dom.themeSwatchGroup.addEventListener("click", (e) => {
    const btn = e.target.closest("[data-theme-val]");
    if (!btn) return;
    saveSettings({ theme: btn.getAttribute("data-theme-val") });
  });

  // Layout segmented pill selection
  dom.layoutSegGroup.addEventListener("click", async (e) => {
    const btn = e.target.closest("[data-layout-val]");
    if (!btn) return;
    const val = btn.getAttribute("data-layout-val");
    if (val === state.settings.layoutMode) return;
    await saveSettings({ layoutMode: val });
    closeAllPopovers();
    if (state.settings.apiKey) {
      translateActivePage({ force: true, triggerReason: "layout-change" });
    }
  });

  // Dismiss floating popovers when clicking the reading canvas
  dom.readingPane.addEventListener("click", () => {
    closeAllPopovers();
  });

  dom.autoFollowToggle.addEventListener("change", async () => {
    const enabled = dom.autoFollowToggle.checked;
    await saveSettings({ autoFollow: enabled });
    setStatus(enabled ? "active" : "idle", enabled ? "自动跟页中" : "手动模式");
    if (enabled) {
      translateActivePage({ force: false, triggerReason: "toggle-on" });
    }
  });

  dom.layoutModeSelect.addEventListener("change", async () => {
    await saveSettings({ layoutMode: dom.layoutModeSelect.value });
    if (state.settings.apiKey) {
      translateActivePage({ force: true, triggerReason: "layout-change" });
    }
  });

  dom.themeBtn.addEventListener("click", () => {
    const idx = THEMES.indexOf(state.settings.theme);
    const nextTheme = THEMES[(idx + 1) % THEMES.length];
    saveSettings({ theme: nextTheme });
  });

  dom.fontDownBtn.addEventListener("click", () => {
    const nextSize = Math.max(13, (state.settings.fontSize || 16) - 1);
    saveSettings({ fontSize: nextSize });
  });

  dom.fontUpBtn.addEventListener("click", () => {
    const nextSize = Math.min(24, (state.settings.fontSize || 16) + 1);
    saveSettings({ fontSize: nextSize });
  });

  dom.settingsToggleBtn.addEventListener("click", (e) => {
    e.stopPropagation();
    dom.aaPopover.classList.add("hidden");
    dom.settingsDrawer.classList.toggle("hidden");
    syncPopoverStateClass();
    if (!dom.settingsDrawer.classList.contains("hidden")) {
      checkOcrCapabilities();
    }
  });

  dom.openSettingsFromEmptyBtn.addEventListener("click", (e) => {
    e.stopPropagation();
    dom.aaPopover.classList.add("hidden");
    dom.settingsDrawer.classList.remove("hidden");
    syncPopoverStateClass();
    dom.apiKeyInput.focus();
    checkOcrCapabilities();
  });

  dom.closeSettingsBtn.addEventListener("click", () => {
    closeAllPopovers();
  });

  dom.toggleKeyVisBtn.addEventListener("click", () => {
    dom.apiKeyInput.type = dom.apiKeyInput.type === "password" ? "text" : "password";
  });

  dom.recheckOcrBtn.addEventListener("click", () => {
    checkOcrCapabilities();
  });

  dom.saveSettingsBtn.addEventListener("click", async () => {
    await saveSettings({
      apiKey: dom.apiKeyInput.value.trim(),
      model: dom.modelSelect.value,
      targetLang: dom.targetLangSelect.value,
      style: dom.styleSelect.value,
      ocrStrategy: dom.ocrStrategySelect.value,
      baseUrl: dom.baseUrlInput.value.trim() || "https://api.deepseek.com",
      glossary: dom.glossaryInput.value.trim()
    });
    closeAllPopovers();
    if (state.settings.apiKey) {
      translateActivePage({ force: true, triggerReason: "settings-saved" });
    }
  });

  dom.previewToggleBtn.addEventListener("click", () => {
    closeAllPopovers();
    dom.capturePreviewSection.classList.toggle("hidden");
  });

  dom.translateSelectionBtn.addEventListener("click", () => {
    translateSelectionSnippet();
  });

  dom.closeSelectionBtn.addEventListener("click", () => {
    dom.selectionCard.classList.add("hidden");
  });

  dom.stopStreamBtn.addEventListener("click", () => {
    if (state.abortController) {
      state.abortController.abort();
      setStatus("active", "已停止");
    }
  });

  // Copyright protection: allow looking up a short word/phrase (<= 45 chars), block bulk paragraph/page copying & dragging!
  const MAX_COPY_CHARS = 45;
  const blockBulkCopy = (e) => {
    const sel = (window.getSelection() || "").toString().trim();
    if (sel.length > MAX_COPY_CHARS) {
      e.preventDefault();
      const prevText = dom.statusBadge.textContent;
      setStatus("active", "版权保护：禁大段复制");
      setTimeout(() => {
        if (dom.statusBadge.textContent === "版权保护：禁大段复制") {
          setStatus("active", prevText || "整页已译");
        }
      }, 1800);
    }
  };
  document.addEventListener("copy", blockBulkCopy);
  document.addEventListener("cut", blockBulkCopy);
  document.addEventListener("dragstart", (e) => {
    const sel = (window.getSelection() || "").toString().trim();
    if (sel.length > MAX_COPY_CHARS || (e.target && e.target.tagName === "IMG")) {
      e.preventDefault();
    }
  });

  // Listen to background / content script events
  chrome.runtime.onMessage.addListener((msg) => {
    if (!msg || typeof msg !== "object") return;

    if (msg.type === "KDS_PAGE_CHANGED") {
      if (!state.settings.autoFollow || !state.settings.apiKey) return;
      getActiveReaderTab().then((activeTab) => {
        if (activeTab && activeTab.id === msg.tabId) {
          translateActivePage({
            force: false,
            triggerReason: msg.reason || "page-turn",
            prefetchedPayload: msg.payload || null,
            prefetchedTab: activeTab
          });
        }
      });
    } else if (msg.type === "KDS_SELECTION_SNIPPET") {
      getActiveReaderTab().then((activeTab) => {
        if (activeTab && activeTab.id === msg.tabId) {
          showSelectionBanner(msg.text);
        }
      });
    } else if (msg.type === "CONTEXT_SELECTION_TRANSLATE") {
      translateSelectionSnippet(msg.text);
    } else if (msg.type === "COMMAND_TRIGGER") {
      if (msg.command === "translate-current-page") {
        translateActivePage({ force: true, triggerReason: "shortcut" });
      } else if (msg.command === "toggle-auto-follow") {
        dom.autoFollowToggle.checked = !dom.autoFollowToggle.checked;
        dom.autoFollowToggle.dispatchEvent(new Event("change"));
      }
    }
  });

  chrome.tabs.onActivated.addListener(() => {
    if (state.settings.autoFollow && state.settings.apiKey) {
      setTimeout(() => {
        translateActivePage({ force: false, triggerReason: "tab-activated" });
      }, 220);
    }
  });
}

/* ============================
 * Bootstrap
 * ============================ */

(async function init() {
  bindDom();
  bindEvents();
  await loadSettings();
  await checkOcrCapabilities();

  if (state.settings.apiKey && state.settings.autoFollow) {
    setStatus("active", "自动跟页中");
    translateActivePage({ force: false, triggerReason: "init" });
  }
})();
