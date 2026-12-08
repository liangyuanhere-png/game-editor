"""Isolated HTML game preview and standalone HTML5 archive."""
import base64
import html
import io
import zipfile


GAME_POLICY = ("default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; "
               "img-src data: blob:; media-src data: blob:; font-src data:; connect-src 'none'; "
               "object-src 'none'; base-uri 'none'; form-action 'none'; worker-src 'none'")
FRAME_POLICY = GAME_POLICY + "; frame-src data:"
GAME_PERMISSIONS = "camera=(), microphone=(), geolocation=(), payment=(), usb=(), display-capture=()"


def game_page(source, title):
    def head(policy):
        return ('<!doctype html><html><head><meta charset="utf-8">'
                '<meta http-equiv="Content-Security-Policy" content="' + policy + '">'
                '<meta name="referrer" content="no-referrer">'
                '<meta http-equiv="x-dns-prefetch-control" content="off">'
                '<meta name="viewport" content="width=device-width,initial-scale=1">')
    inner = (head(GAME_POLICY + "; frame-src 'none'") + source).encode("utf-8")
    encoded = base64.b64encode(inner).decode("ascii")
    title = html.escape(title, quote=True)
    return (head(FRAME_POLICY) + '<title>' + title + '</title>'
            '<style>html,body,iframe{margin:0;width:100%;height:100%;border:0;display:block}'
            'body{background:#131417}</style></head><body><iframe title="' + title +
            '" sandbox="allow-scripts" referrerpolicy="no-referrer" '
            'src="data:text/html;charset=utf-8;base64,' + encoded + '"></iframe></body></html>').encode("utf-8")


def html_artifact(source, name, revision, target, preview=False):
    page = game_page(source, name)
    if preview:
        return page, "text/html; charset=utf-8", None
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w") as archive:
        archive.writestr(zipfile.ZipInfo("index.html"), page, zipfile.ZIP_DEFLATED)
    return buf.getvalue(), "application/zip", f"game-r{revision}-{target}.zip"
