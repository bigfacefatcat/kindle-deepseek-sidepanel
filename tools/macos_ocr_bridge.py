#!/usr/bin/env python3
"""
macOS Apple Vision Local OCR Micro-Bridge for Kindle DeepSeek Sidepanel.
Zero third-party pip dependencies. Uses macOS native Vision.framework to OCR
Kindle Cloud Reader (read.amazon.*) DRM canvas screenshots in ~60ms offline,
so `deepseek-chat` / `deepseek-reasoner` can translate pure text directly.

Usage:
    python3 tools/macos_ocr_bridge.py
"""

import base64
import json
import os
import subprocess
import tempfile
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

HOST = "127.0.0.1"
PORT = 18991
TOOLS_DIR = Path(__file__).resolve().parent
SWIFT_SRC = TOOLS_DIR / "vision_ocr.swift"
BIN_PATH = TOOLS_DIR / ".vision_ocr_bin"


def ensure_compiled() -> Path:
    if not BIN_PATH.exists() or SWIFT_SRC.stat().st_mtime > BIN_PATH.stat().st_mtime:
        print("[OCR Bridge] 首次编译 macOS Apple Vision 原生识字引擎 (-O)...")
        subprocess.run(
            ["swiftc", "-O", str(SWIFT_SRC), "-o", str(BIN_PATH)],
            check=True,
        )
    return BIN_PATH


class OcrHandler(BaseHTTPRequestHandler):
    def log_message(self, fmt, *args):
        # Quiet clean logging
        pass

    def _send_cors_headers(self, status=200):
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
        self.send_header("Access-Control-Allow-Headers", "Content-Type")
        self.end_headers()

    def do_OPTIONS(self):
        self._send_cors_headers(204)

    def do_GET(self):
        if self.path.startswith("/health"):
            self._send_cors_headers(200)
            self.wfile.write(
                json.dumps({"ok": True, "engine": "macOS Apple Vision"}).encode("utf-8")
            )
            return
        self._send_cors_headers(404)
        self.wfile.write(json.dumps({"ok": False, "error": "Not found"}).encode("utf-8"))

    def do_POST(self):
        if not self.path.startswith("/ocr"):
            self._send_cors_headers(404)
            self.wfile.write(json.dumps({"ok": False, "error": "Not found"}).encode("utf-8"))
            return

        length = int(self.headers.get("Content-Length", "0"))
        raw = self.rfile.read(length)
        try:
            body = json.loads(raw.decode("utf-8"))
            data_url = body.get("image", "")
            if "," in data_url:
                data_url = data_url.split(",", 1)[1]
            img_bytes = base64.b64decode(data_url)
        except Exception as exc:
            self._send_cors_headers(400)
            self.wfile.write(
                json.dumps({"ok": False, "error": f"Invalid image payload: {exc}"}).encode("utf-8")
            )
            return

        tmp_path = None
        try:
            with tempfile.NamedTemporaryFile(dir="/tmp", suffix=".jpg", delete=False) as tmp:
                tmp.write(img_bytes)
                tmp_path = tmp.name

            proc = subprocess.run(
                [str(BIN_PATH), tmp_path],
                capture_output=True,
                text=True,
                timeout=12,
            )
            if proc.returncode != 0:
                raise RuntimeError(proc.stderr.strip() or f"exit {proc.returncode}")

            text = proc.stdout.strip()
            self._send_cors_headers(200)
            self.wfile.write(
                json.dumps({"ok": True, "text": text}, ensure_ascii=False).encode("utf-8")
            )
        except Exception as exc:
            self._send_cors_headers(500)
            self.wfile.write(
                json.dumps({"ok": False, "error": str(exc)}, ensure_ascii=False).encode("utf-8")
            )
        finally:
            if tmp_path and os.path.exists(tmp_path):
                try:
                    os.remove(tmp_path)
                except OSError:
                    pass


def main():
    ensure_compiled()
    server = ThreadingHTTPServer((HOST, PORT), OcrHandler)
    print(f"[OCR Bridge] Apple Vision 本地识字服务已启动: http://{HOST}:{PORT}")
    print("[OCR Bridge] 仅监听本机回环地址 (127.0.0.1)，零外网暴露，按 Ctrl+C 退出。")
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\n[OCR Bridge] 已停止。")


if __name__ == "__main__":
    main()
