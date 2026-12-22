# DeepRead 伴读侧边栏 (`kindle-deepseek-sidepanel`)

> **专为 Amazon Kindle 网页版打造的零构建 Chrome / Edge 自动跟页整页精译侧边栏。**  
> Lightweight Manifest V3 Side Panel extension for automatic, full-page AI book translation on **Kindle Cloud Reader** (`read.amazon.*`), powered by DeepSeek.

[![Latest Release](https://img.shields.io/github/v/release/bigfacefatcat/kindle-deepseek-sidepanel?color=2b59c3&label=%E6%9C%80%E6%96%B0%E7%89%88%E6%9C%AC%E4%B8%8B%E8%BD%BD)](https://github.com/bigfacefatcat/kindle-deepseek-sidepanel/releases/latest)
[![Manifest V3](https://img.shields.io/badge/Chrome_%26_Edge-Manifest_V3-2a7e4f)](manifest.json)
[![License: MIT](https://img.shields.io/badge/License-MIT-b56c19)](LICENSE)

![DeepRead 伴读侧边栏实机效果预览](docs/images/hero-preview.png)

---

## 国内用户免商店「1 分钟傻瓜式」本地安装教程（图文版）

> **无需访问 Google Chrome 应用商店、无需安装任何编程环境！**  
> Windows 自带的 **微软 Edge 浏览器** 与 **Google Chrome 浏览器** 均原生支持，照着下面 4 张图点鼠标，1 分钟即可装好使用。（更详细的图文避坑问答可参阅 👉 [**《零基础保姆级安装与排障手册》**](docs/INSTALL_CN.md)）

### 第 1 步：下载压缩包，双击解压到固定文件夹

1. 点击打开本项目的 👉 [**Releases 最新版本下载页**](https://github.com/bigfacefatcat/kindle-deepseek-sidepanel/releases/latest)。
2. 在页面下方的 **Assets** 栏里，点击下载带 **`-store.zip`** 后缀的文件（如 `kindle-deepseek-sidepanel-v1.1.7-store.zip`，仅 39 KB，Windows / Mac 通用）。
3. 下载后**双击解压成一个普通文件夹**，并把这个文件夹挪到电脑的固定目录（例如 Mac 的「文稿 `Documents`」或 Windows 的 `D:\Tools\`）。
   > ⚠️ **新手必看**：安装完成后**请不要删除这个解压出来的文件夹**（很多人习惯清理「下载」目录把文件夹误删，删掉后下次开浏览器插件就会消失）。

![第1步：下载并解压压缩包](docs/images/guide-step1-unzip.png)

---

### 第 2 步：打开浏览器扩展页，开启「开发者模式」

在浏览器顶部的网址栏里复制粘贴下面对应的地址，按回车打开：

- **Chrome 浏览器** 输入：`chrome://extensions/`
- **微软 Edge 浏览器** 输入：`edge://extensions/`

打开后，把 **「开发者模式」**（Edge 叫 **「开发人员模式」**，在页面左侧栏中部）的开关点亮：

![第2步：开启开发者模式](docs/images/guide-step2-devmode.png)

---

### 第 3 步：点击「加载已解压的扩展程序」，选中刚才的文件夹

1. 点击页面左上角新出现的 **「加载已解压的扩展程序」**（Edge 为 **「加载解压缩的扩展」**）按钮。
2. 在弹出的文件选择框中，**选中第 1 步解压出来的文件夹**（注意：点进去能直接看到 `manifest.json` 的那一层目录，避免 Windows 解压软件套了两层同名文件夹选错外层）。
3. 看到页面上出现 **DeepRead 伴读侧边栏** 卡片且右下角开关为蓝色，就装好了！

![第3步：加载已解压的文件夹](docs/images/guide-step3-load.png)

---

### 第 4 步：把图标钉到右上角，填入 DeepSeek API Key 开始看书

1. 点击浏览器地址栏右侧的 **拼图图标 🧩**，找到 **DeepRead 伴读侧边栏**，点一下旁边的 **图钉图标 📌** 把它固定到工具栏上。
2. **获取 DeepSeek API Key（国内直连，免代理）**：
   - 打开 DeepSeek 官方开放平台 👉 https://platform.deepseek.com/api_keys （手机号直接注册登录，支持微信/支付宝充值，**充 10 元人民币足够精译几十本英文原版书**）。
   - 点击「创建 API key」，复制生成的那串以 `sk-` 开头的密钥。
3. 点击浏览器右上角刚钉好的 **DeepRead 图标** 呼出右侧伴读栏 → 鼠标移入伴读栏点击右上角 **小齿轮 `⚙`** → 粘贴 `sk-...` 密钥 → 点击 **「保存并生效」**。
4. 打开您的亚马逊 Kindle 网页版（如 `https://read.amazon.com`）点开任意外文书，按键盘左右方向键（`←` / `→`）或点击翻页，右侧就会自动同步整页精译！

![第4步：固定图标并填入密钥](docs/images/guide-step4-setup.png)

> 💡 **以后出新版本怎么升级？**  
> 下载新版 `-store.zip` 解压并覆盖原来的文件夹，然后去 `chrome://extensions/` 点一下插件卡片右下角的 **刷新图标 `↻`** 即可——您之前填好的 API Key 和纸张字号设置都会自动保留，无需重填。

---

## 为什么做这个工具？ / Core Highlights

在外文原版书阅读中，绝大多数网页划词/沉浸式翻译插件在 **Kindle Cloud Reader (`read.amazon.com` / `read.amazon.co.jp`)** 上都会直接失效——因为 Kindle 网页版采用加密图片画布（`.kg-full-page-img` / `#kr-renderer` Blob Canvas）渲染书页，DOM 中并不存在可选中的正文节点。

- **翻页自动跟译 & 自适应重排感知**：按方向键或点击翻页，自动等待新书页（含侧边栏唤出时的自适应重排白屏过渡期）渲染落稳后流式输出出版级译文。
- **单栏与宽屏双栏全兼容**：通过同源主执行域无遮挡直提底层书页原图，自动拼接宽屏左右双栏并排视图，严格遵循“先左栏、后右栏”阅读顺序，保留页底格言与拉丁/外文引语。
- **极简墨水屏无干扰美学**：整张无边框书纸设计，视线回到左侧看书时所有操作按钮自动隐匿；鼠标移入浮现 `↻` / `Aa` / `⚙`，点 `Aa` 即可切换 **羊皮纸 / 墨水白 / 夜读黑** 与 **纯译文 / 双语对照 / 译文+导读**。
- **30 页秒切缓存**：结合 Blob 标识与内区 `32×32` 墨迹密度精确指纹，前后翻页回看 **0 延迟、0 重复 Token 消耗**。
- **尊重正版版权与隐私安全（BYOK）**：
  - **纯只读伴读视窗**：不提供整书导出与整页复制，限制大面积文本复制，会话内存暂存关闭即焚；
  - **零中转服务器**：仅在亚马逊官方 `read.amazon.*` 站点运行，您的 API Key 仅保存在本机 `chrome.storage.local` 中直连 DeepSeek 官方接口。

---

## 工作原理 / Architecture

```mermaid
flowchart LR
    A["Kindle 翻页 / 窗口自适应落稳"] --> B["MAIN 域无遮挡直提单/双栏原图"]
    B --> C{"三级识字策略"}
    C -->|"macOS 本地桥接在线"| D["Apple Vision 离线 OCR"]
    C -->|"实验特性开启"| E["Chrome TextDetector"]
    C -->|"默认开箱即用"| F["DeepSeek 极速无思考视觉直译"]
    D & E --> G["DeepSeek 流式精译 + 30 页内存秒切缓存"]
    F --> G
```

---

## macOS 进阶可选：开启 Apple Vision 零成本离线 OCR

如果您使用的是 Mac 电脑，且希望配合主力文本模型 `deepseek-chat` 或 `deepseek-reasoner`（享受更佳文学译风并节省视觉 Token），可下载 Releases 中的 `-macos-full.zip` 并在终端运行内置脚本（无需 `pip install` 任何第三方包）：

```bash
python3 tools/macos_ocr_bridge.py
```

- 首次运行会自动调用 macOS 自带 `swiftc` 编译 [`tools/vision_ocr.swift`](tools/vision_ocr.swift)（约 60ms 离线识字，自动修复英文跨行连字符断词）。
- 服务仅监听本机回环地址 `127.0.0.1:18991`，在侧边栏「`⚙` 设置 → 刷新」看到 **Apple Vision 本地服务在线** 即可生效。

---

## 快捷键 / Keyboard Shortcuts

| 动作 | macOS | Windows / Linux |
| :--- | :--- | :--- |
| **立即重新翻译当前书页** | `Option + Shift + T` | `Alt + Shift + T` |
| **开启 / 暂停翻页自动跟译** | `Option + Shift + A` | `Alt + Shift + A` |

---

## 隐私与免责声明 / Privacy & Disclaimer

- 隐私权政策详见 [PRIVACY.md](PRIVACY.md)。
- 本项目为独立开源个人作品，与 Amazon、Kindle 或 DeepSeek 官方无任何隶属、赞助或背书关系。Kindle 为 Amazon.com, Inc. 或其关联公司的商标。请仅在个人合法拥有阅读权限的书籍上使用伴读辅助功能。

## License

[MIT License](LICENSE) © 2026 bigfacefatcat
