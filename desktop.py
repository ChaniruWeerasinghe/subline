import ctypes
import threading
import time
import urllib.request
import uvicorn
import webview

from app import app


class WindowAPI:
    def __init__(self):
        self._window = None

    def set_window(self, window):
        self._window = window

    def minimize(self):
        if self._window:
            self._window.minimize()

    def toggle_maximize(self):
        if self._window:
            self._window.toggle_fullscreen()

    def close(self):
        if self._window:
            self._window.destroy()


def start_server():
    uvicorn.run(app, host="127.0.0.1", port=8000, log_level="warning")


def wait_for_server(url: str, timeout: float = 15.0) -> bool:
    deadline = time.time() + timeout
    while time.time() < deadline:
        try:
            with urllib.request.urlopen(url, timeout=1):
                return True
        except Exception:
            time.sleep(0.2)
    return False


if __name__ == "__main__":
    server_thread = threading.Thread(target=start_server, daemon=True)
    server_thread.start()

    wait_for_server("http://127.0.0.1:8000/api/health")

    width, height = 1240, 820
    user32 = ctypes.windll.user32
    screen_w = user32.GetSystemMetrics(0)
    screen_h = user32.GetSystemMetrics(1)
    pos_x = max(0, (screen_w - width) // 2)
    pos_y = max(0, (screen_h - height) // 2)

    api = WindowAPI()
    window = webview.create_window(
        title="Subline",
        url="http://127.0.0.1:8000",
        width=width,
        height=height,
        x=pos_x,
        y=pos_y,
        min_size=(900, 620),
        frameless=True,
        easy_drag=False,
        js_api=api,
    )
    api.set_window(window)
    webview.start()
