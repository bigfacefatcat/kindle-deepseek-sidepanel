# Chrome Web Store & Microsoft Edge Add-ons 上架提审清单

> 本文件为您提供直接复制粘贴即可完成商店上架的全套文案与权限说明。  
> **上传包路径**：请上传 `dist/kindle-deepseek-sidepanel-v1.1.7-store.zip`（Amazon Kindle Web 专属纯净版，含侧边栏唤出自适应白屏等待机制 + 极简 `Aa` 界面 + 只读版权保护）。

---

## 一、推荐双商店首发路线

1. **Microsoft Edge 加载项商店（免费 · $0 注册费 · 审核快）**
   - 开发者后台：https://partner.microsoft.com/dashboard/microsoftedge/overview
   - 优势：个人微软账号免费开通，原生支持同一份 `v1.1.0-store.zip`，国内 Windows/Mac 用户无需魔法即可直接安装。
2. **Google Chrome 应用商店（全球主流 · 一次性 $5 美元注册费）**
   - 开发者后台：https://chrome.google.com/webstore/devconsole

---

## 二、商店基础信息（直接复制）

- **扩展名称（已在 `manifest.json` 合规化，避免亚马逊商标前置被拒）**：  
  `DeepRead 伴读侧边栏 — AI Page Translator for Kindle`
- **简短描述（132 字符以内）**：  
  `专为 Kindle 网页版与在线电子书打造的 DeepSeek 自动跟页整页精译侧边栏（支持单双栏画布识别、双语对照与翻页秒切缓存）。`
- **分类（Category）**：  
  `Productivity`（生产力工具）或 `Education`（教育 / 语言学习）
- **官方主页 / 支持链接**：  
  `https://github.com/bigfacefatcat/kindle-deepseek-sidepanel`
- **隐私权政策网址（Privacy Policy URL）**：  
  `https://github.com/bigfacefatcat/kindle-deepseek-sidepanel/blob/main/PRIVACY.md`

---

## 三、商店详细说明文案（Full Description）

```text
DeepRead 伴读侧边栏是一款专为外文原版书读者打造的轻量级 AI 整页伴读插件。针对 Kindle Cloud Reader（read.amazon.*）采用图片画布渲染导致常规网页划词翻译失效的痛点，DeepRead 在浏览器右侧提供常驻墨水屏质感侧边栏，实现“左翻原书、右看精译”的无缝阅读体验。

【核心特性】
• 自动跟页整页精译：开启「自动跟页」后，按方向键或点击翻页即可自动捕捉新书页并流式输出译文。
• 单栏与宽屏双栏全兼容：精准识别普通电子书 DOM 视口段落及 Kindle 单栏/双栏画布，严格保持先左栏后右栏的自然阅读顺序。
• 30 页翻页秒切缓存：内置高分辨率墨迹密度指纹，前后翻页回看零延迟、零重复 Token 消耗。
• 三种伴读排版：支持「沉浸纯译文」「双语段落对照」「译文 + 本页导读」一键切换。
• 极简墨水屏无干扰美学：操作控件视线离开即自动隐匿，内置羊皮纸、墨水白、夜读黑三套护眼纸张与无级字号调节。
• 尊重版权与纯净隐私（BYOK）：纯只读即时伴读视窗（无整书导出、限制大段复制、缓存关闭即焚）；采用用户自有 DeepSeek API Key 本地直连官方接口，无任何第三方中转服务器。

免责声明：本扩展为独立开源工具，与 Amazon、Kindle 或 DeepSeek 官方无隶属关系。
```

---

## 四、Chrome / Edge 权限审核说明（Permission Justifications · 英文过审模板）

在商店后台的 **Privacy practices / 隐私权实务** 页面，按以下内容逐项粘贴即可：

- **单一用途说明（Single Purpose Description）**：
  > Provides an AI-powered reading side panel that automatically extracts and translates the currently visible e-book or Kindle Cloud Reader page using the user's configured DeepSeek API key.

- **`sidePanel` justification**：
  > Required to display the companion translation panel alongside the user's active e-book reading tab without obstructing the book layout.

- **`storage` justification**：
  > Required to store the user's own API key, API base URL, translation layout mode, font size, and reading paper theme locally on their device via `chrome.storage.local`.

- **`activeTab` justification**：
  > Required to interact with the active Amazon Kindle Cloud Reader tab and capture the visible book-page canvas (`captureVisibleTab`) when the user triggers page translation or turns pages.

- **`scripting` justification**：
  > Required to inject the page-turn observer into an already-open `read.amazon.*` Kindle Cloud Reader tab so users do not need to reload their open book after opening the side panel.

- **`contextMenus` justification**：
  > Required to provide right-click shortcuts ("Translate current Kindle book page" and "Translate selected passage") scoped exclusively to `read.amazon.*` pages.

- **`host_permissions` (`read.amazon.*` & `api.deepseek.com`) justification**：
  > Strictly scoped ONLY to official Amazon Kindle Cloud Reader regional domains (`https://read.amazon.com/*`, `https://read.amazon.co.jp/*`, `https://read.amazon.co.uk/*`, etc.) so the extension can detect keyboard/click page turns and capture the visible DRM canvas page on Kindle for Web, plus `https://api.deepseek.com/*` to stream translations directly using the user's configured API key. The extension does not access or run on any other websites.

- **远程代码（Are you using remote code?）**：选择 **No（否）**（所有 JS/HTML/CSS 均 100% 本地打包，无任何 CDN 或远程动态代码）。
- **用户数据收集勾选**：由于纯本地 `chrome.storage.local` 且直连用户自己配置的 API，勾选 **不收集也不出售任何用户数据**。
