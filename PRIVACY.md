# Privacy Policy for DeepRead Sidepanel (Kindle DeepSeek Sidepanel)

**Last Updated:** December 22, 2026

## 1. Overview
**DeepRead Sidepanel** ("the Extension") is an open-source, client-side browser side panel companion designed to translate currently visible book pages on Kindle Cloud Reader and web e-books using the user's own DeepSeek API key (BYOK — Bring Your Own Key).

We do **not** operate any backend servers, analytics trackers, telemetry collectors, or user databases.

## 2. Data Storage
- **API Credentials & Reading Preferences:** Your DeepSeek API Key, API Base URL, selected translation model, paper theme, and font size preferences are stored **exclusively locally** on your device via Chrome's `chrome.storage.local` API.
- **Session Cache:** Translated pages from your active reading session are cached temporarily in local browser memory (up to 30 pages) to allow instant back/forward page flipping without redundant API calls, and are cleared when the side panel is closed.

## 3. Data Transmission
- When you trigger a page translation (manually or via Auto-Follow Page Turn), the extracted text or cropped visible book-page image from your active tab is sent **directly from your browser over HTTPS** to your configured API endpoint (by default, `https://api.deepseek.com/chat/completions`).
- Your API Key and reading content are **never** transmitted to the extension developer or any third party other than the AI API provider you explicitly configure.

## 4. Permissions Usage
- `sidePanel`: Displays the reading companion translation view alongside your Amazon Kindle Cloud Reader tab.
- `storage`: Saves your API key and reading UI preferences locally on your browser.
- `activeTab`: Interacts with your active Kindle reading tab and captures visible canvas-rendered book pages when direct DOM text is unavailable.
- `scripting`: Injects the page-turn observer into already-open `read.amazon.*` tabs without requiring a page reload.
- `contextMenus`: Enables right-click quick translation exclusively on `read.amazon.*` pages.
- `host_permissions`: Strictly restricted to official Amazon Kindle Cloud Reader domains (`https://read.amazon.*/*`) and `https://api.deepseek.com/*`. The extension never runs on or reads any other websites.

## 5. Contact
For questions, issues, or source-code audits, please open an issue on the project's official GitHub repository.
