import argparse
import mimetypes
import os
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import unquote, urlparse


class MediaHandler(BaseHTTPRequestHandler):
    server_version = "StudifyLocalMedia/1.0"

    def end_headers(self):
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Headers", "Range")
        self.send_header("Access-Control-Expose-Headers", "Content-Length, Content-Range, Accept-Ranges")
        super().end_headers()

    def do_OPTIONS(self):
        self.send_response(204)
        self.send_header("Access-Control-Allow-Methods", "GET, HEAD, OPTIONS")
        self.send_header("Content-Length", "0")
        self.end_headers()

    def do_HEAD(self):
        self._send_media(send_body=False)

    def do_GET(self):
        if self.path == "/health":
            body = b"ok"
            self.send_response(200)
            self.send_header("Content-Type", "text/plain; charset=utf-8")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)
            return
        self._send_media(send_body=True)

    def _send_media(self, send_body):
        parsed = urlparse(self.path)
        if not parsed.path.startswith("/media/"):
            self.send_error(404)
            return

        relative = unquote(parsed.path[len("/media/") :]).replace("/", os.sep)
        root = self.server.media_root
        candidate = os.path.abspath(os.path.join(root, relative))
        if not candidate.startswith(root + os.sep) and candidate != root:
            self.send_error(403)
            return
        if not os.path.isfile(candidate):
            self.send_error(404)
            return

        file_size = os.path.getsize(candidate)
        start = 0
        end = file_size - 1
        partial = False
        range_header = self.headers.get("Range", "")
        if range_header.startswith("bytes="):
            partial = True
            raw_start, _, raw_end = range_header[6:].partition("-")
            if raw_start:
                start = int(raw_start)
            if raw_end:
                end = int(raw_end)
            if not raw_start and raw_end:
                suffix = int(raw_end)
                start = max(0, file_size - suffix)
                end = file_size - 1
            start = max(0, min(start, file_size - 1))
            end = max(start, min(end, file_size - 1))

        content_length = end - start + 1
        content_type = mimetypes.guess_type(candidate)[0] or "application/octet-stream"
        if candidate.lower().endswith(".flac"):
            content_type = "audio/flac"
        elif candidate.lower().endswith(".opus"):
            content_type = "audio/ogg"

        self.send_response(206 if partial else 200)
        self.send_header("Content-Type", content_type)
        self.send_header("Accept-Ranges", "bytes")
        self.send_header("Content-Length", str(content_length))
        self.send_header("Cache-Control", "no-store")
        if partial:
            self.send_header("Content-Range", f"bytes {start}-{end}/{file_size}")
        self.end_headers()

        if not send_body:
            return

        with open(candidate, "rb") as file:
            file.seek(start)
            remaining = content_length
            while remaining > 0:
                chunk = file.read(min(1024 * 128, remaining))
                if not chunk:
                    break
                self.wfile.write(chunk)
                remaining -= len(chunk)

    def log_message(self, format, *args):
        return


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--root", required=True)
    parser.add_argument("--port", type=int, required=True)
    args = parser.parse_args()

    root = os.path.abspath(args.root)
    if not os.path.isdir(root):
        raise SystemExit(f"Media root not found: {root}")

    server = ThreadingHTTPServer(("127.0.0.1", args.port), MediaHandler)
    server.media_root = root
    print(f"Studify local media server listening at http://127.0.0.1:{args.port}/ for {root}", flush=True)
    server.serve_forever()


if __name__ == "__main__":
    main()
