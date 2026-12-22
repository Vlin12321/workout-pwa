"""本機開發用的靜態伺服器（stdlib）。

為什麼不直接用 `python -m http.server`：它不送任何 cache header，瀏覽器就會對 ES
module 做啟發式快取——改完 `js/engine/*.js` 後重新載入，跑的可能還是舊模組，而且
連 hard reload 都不一定破得掉（實測 module 快取比文件快取更黏）。驗證改動時這會讓人
以為程式沒生效而去改錯地方。

這支只多做一件事：對所有回應送 `Cache-Control: no-store`。

    python tools/dev_server.py          # 預設 8782
    python tools/dev_server.py 9000
"""

from __future__ import annotations

import sys
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent


class NoCacheHandler(SimpleHTTPRequestHandler):
    def end_headers(self):
        self.send_header("Cache-Control", "no-store, must-revalidate")
        self.send_header("Pragma", "no-cache")
        super().end_headers()

    def log_message(self, fmt, *args):
        # 預設每個請求印一行，載入時就是一堆雜訊
        if "404" in (fmt % args):
            super().log_message(fmt, *args)


def main(argv: list[str]) -> int:
    port = int(argv[0]) if argv else 8782
    handler = partial(NoCacheHandler, directory=str(ROOT))
    with ThreadingHTTPServer(("127.0.0.1", port), handler) as httpd:
        print(f"workout-pwa dev server → http://127.0.0.1:{port}/  (no-store)")
        try:
            httpd.serve_forever()
        except KeyboardInterrupt:
            print("\nbye")
    return 0


if __name__ == "__main__":
    raise SystemExit(main(sys.argv[1:]))
