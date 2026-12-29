from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
import webbrowser

class NotebookHandler(SimpleHTTPRequestHandler):
    extensions_map = {**SimpleHTTPRequestHandler.extensions_map, ".mjs": "text/javascript", ".wasm": "application/wasm"}

if __name__ == "__main__":
    handler = partial(NotebookHandler, directory=str(Path(__file__).resolve().parent / "dist"))
    with ThreadingHTTPServer(("127.0.0.1", 8765), handler) as server:
        print("墨序笔记  http://127.0.0.1:8765  (Ctrl+C 退出)", flush=True)
        webbrowser.open("http://127.0.0.1:8765")
        server.serve_forever()
