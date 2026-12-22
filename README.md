# DeepRead 伴读侧边栏 (`kindle-deepseek-sidepanel`)

> **专为 Kindle Cloud Reader 与网页电子书打造的零构建 Chrome / Edge 自动跟页整页精译侧边栏。**  
> Lightweight Manifest V3 Side Panel extension for automatic, full-page AI book translation on **Kindle Cloud Reader** (`read.amazon.*`) and web e-books, powered by DeepSeek.

[![Manifest V3](https://img.shields.io/badge/Chrome_Extension-Manifest_V3-2b59c3)](manifest.json)
[![Zero Build](https://img.shields.io/badge/Build-Zero_Dependencies-2a7e4f)](#快速安装--quick-start)
[![License: MIT](https://img.shields.io/badge/License-MIT-b56c19)](LICENSE)

---

## 为什么做这个工具？ / Why DeepRead?

在外文原版书阅读中，绝大多数网页划词/沉浸式翻译插件在 **Kindle Cloud Reader (`read.amazon.com` / `read.amazon.co.jp`)** 上都会直接失效——因为 Kindle 网页版采用加密图片画布（`.kg-full-page-img` / `#kr-renderer` Blob Canvas）渲染书页，DOM 中并不存在可选中的正文节点。

**DeepRead 伴读侧边栏** 专为“边翻原书、右侧常驻伴读”设计：

- **自动翻页跟译**：开启「自动跟页」后，按方向键（`←` / `→`）或点击翻页，右侧自动捕捉落稳后的新书页并流式输出出版级译文。
- **攻克 Kindle 单栏与宽屏双栏画布**：自动识别单页或左右双栏并排视图（联合包围盒裁剪，严格遵循“先左栏、后右栏”阅读顺序，保留页底格言与外文引语）。
- **三级智能识别链路**：
  1. **网页电子书 DOM 直提**：普通在线电子书、文档直接提取视口内可见段落，自动剥离导航栏与页眉杂讯。
  2. **macOS 原生 Apple Vision 离线识字（可选增强）**：附带零第三方依赖脚本 [`tools/macos_ocr_bridge.py`](tools/macos_ocr_bridge.py)，毫秒级离线提取画布文字并直连 `deepseek-chat` / `deepseek-reasoner`，零视觉 Token 消耗。
  3. **DeepSeek 极速无思考多模态视觉直译**：开箱即用，自动关闭视觉模型的冗余思考等待，1 秒级流式出字。
- **精确防抖与 30 页秒切缓存**：结合 Blob 标识与内区 `32×32` 墨迹密度指纹（自动屏蔽边缘 `<` `>` 悬停按钮干扰），杜绝白底书页哈希碰撞；前后翻页回看 **0 延迟、0 Token 消耗**。
- **极简墨水屏伴读美学**：无边框整张书纸设计，阅读时操作按钮自动隐匿；内置 **羊皮纸 / 墨水白 / 夜读黑** 三套主题与 `Aa` 悬浮排版面板（**沉浸纯译文 / 双语段落对照 / 译文 + 本页导读**）。
- **尊重正版版权保护**：纯只读即时伴读视窗，不提供整页复制与译稿导出落盘，限制大面积文本复制，会话内存暂存关闭即焚。

---

## 工作原理 / Architecture

```mermaid
flowchart LR
    A["翻页动作 / DOM 变更"] --> B{"书页渲染形态"}
    B -->|"普通网页电子书"| C["视口段落拓扑提取"]
    B -->|"Kindle 画布 (单栏/双栏)"| D["双栏联合包围盒截图 + 空白帧过滤"]
    D --> E{"三级识字策略"}
    E -->|"本机桥接在线"| F["Apple Vision 离线 OCR"]
    E -->|"实验特性开启"| G["Chrome TextDetector"]
    E -->|"默认开箱即用"| H["DeepSeek 极速视觉直译"]
    C & F & G --> I["DeepSeek 流式精译 + 30 页秒切缓存"]
    H --> I
```

---

## 快速安装 / Quick Start

### 方式一：Chrome / Edge 应用商店（即将上架）
直接从 Chrome Web Store 或 Microsoft Edge Add-ons 一键安装。

### 方式二：GitHub 源码或 Release 直接加载（零构建，30 秒即用）
1. 下载本项目 [Releases](../../releases) 中的 `kindle-deepseek-sidepanel-v1.1.0-store.zip` 并解压，或直接克隆仓库：
   ```bash
   git clone https://github.com/bigfacefatcat/kindle-deepseek-sidepanel.git
   ```
2. 在 Chrome 地址栏输入 `chrome://extensions/`（Edge 输入 `edge://extensions/`），开启右上角 **开发者模式（Developer mode）**。
3. 点击左上角 **加载已解压的扩展程序（Load unpacked）**，选择项目根目录。
4. 点击浏览器工具栏上的 **DeepRead** 图标打开右侧伴读栏，点击右上角 **设置** 填入您的 [DeepSeek API Key](https://platform.deepseek.com/)。
5. 打开 `read.amazon.com` 或任意外文网页电子书，翻页即可自动伴读。

---

## macOS 进阶：开启 Apple Vision 零成本离线 OCR（可选）

如果您在 Mac 上阅读 Kindle Cloud Reader，且希望使用主力文本模型 `deepseek-chat` 或 `deepseek-reasoner`（享受更佳文学译风并节省视觉 Token），可在终端运行内置桥接服务（无需 `pip install` 任何第三方包）：

```bash
python3 tools/macos_ocr_bridge.py
```

- 首次运行会自动调用 macOS 自带 `swiftc` 编译 [`tools/vision_ocr.swift`](tools/vision_ocr.swift)（自动修复英文跨行连字符断词）。
- 服务仅绑定本机回环地址 `127.0.0.1:18991`，绝不暴露外网；在侧边栏「设置 → 刷新检测」看到 **Apple Vision 本地服务在线** 即可生效。

---

## 快捷键 / Keyboard Shortcuts

| 动作 | macOS | Windows / Linux |
| :--- | :--- | :--- |
| **立即翻译当前整页** | `Option + Shift + T` | `Alt + Shift + T` |
| **开启 / 暂停自动翻页跟译** | `Option + Shift + A` | `Alt + Shift + A` |

---

## 隐私与安全承诺 / Privacy

- **BYOK（自带密钥）纯前端直连**：您的 API Key 仅保存在本机浏览器的 `chrome.storage.local` 中，插件无任何中转服务器、无统计埋点、无遥测收集。详见 [PRIVACY.md](PRIVACY.md)。

## 免责声明 / Disclaimer

本项目为独立开源个人作品，与 Amazon、Kindle 或 DeepSeek 官方无任何隶属、赞助或背书关系。Kindle 为 Amazon.com, Inc. 或其关联公司的商标。请仅在个人合法拥有阅读权限的书籍上使用伴读翻译功能。

## License

[MIT License](LICENSE) © 2026 bigfacefatcat
