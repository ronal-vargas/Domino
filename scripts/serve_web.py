r"""
Servidor local de previsualización para la versión Web de Dominó Óptimo.
Sirve `web/` en la raíz (`/`) y monta `/assets/` directamente desde `d:\domino\assets\`,
evitando duplicar imágenes en el repositorio.
"""

from __future__ import annotations

import argparse
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
import socket


ROOT_DIR = Path(__file__).resolve().parent.parent
WEB_DIR = ROOT_DIR / "web"
ASSETS_DIR = ROOT_DIR / "assets"


class DominoWebHandler(SimpleHTTPRequestHandler):
    def translate_path(self, path: str) -> str:
        clean = path.split("?", 1)[0].split("#", 1)[0]
        if clean.startswith("/assets/"):
            rel = clean[len("/assets/") :]
            return str((ASSETS_DIR / rel).resolve())
        rel = clean.lstrip("/")
        if not rel:
            return str((WEB_DIR / "index.html").resolve())
        return str((WEB_DIR / rel).resolve())

    def end_headers(self) -> None:
        self.send_header("Cache-Control", "no-cache")
        super().end_headers()


def get_lan_ip() -> str:
    try:
        with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as s:
            s.connect(("8.8.8.8", 80))
            return s.getsockname()[0]
    except Exception:
        return "127.0.0.1"


def main() -> None:
    parser = argparse.ArgumentParser(description="Servidor local para Dominó Óptimo Web")
    parser.add_argument("--port", type=int, default=8080, help="Puerto HTTP (defecto: 8080)")
    args = parser.parse_args()

    lan_ip = get_lan_ip()
    server = ThreadingHTTPServer(("0.0.0.0", args.port), DominoWebHandler)
    print("=" * 64, flush=True)
    print("Dominó Óptimo — Servidor Web Local Activo", flush=True)
    print(f"  Escritorio (PC) : http://localhost:{args.port}/", flush=True)
    print(f"  Móvil (Wi-Fi)   : http://{lan_ip}:{args.port}/", flush=True)
    print("=" * 64, flush=True)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()


if __name__ == "__main__":
    main()
