from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.error import HTTPError, URLError
from urllib.request import urlopen
from urllib.parse import urlsplit
from pathlib import Path
import mimetypes
import os
import re


BASE = Path(__file__).resolve().parent
FRP_SITE = Path("/etc/frp-panel/site")
HOME_STYLE = b'<link rel="stylesheet" href="/ecs-portal/home.css">'
HOME_SCRIPT = b'<script defer src="/ecs-portal/home.js"></script>'
HOME_HEADERS = (
    "Content-Security-Policy", "Cross-Origin-Opener-Policy",
    "Cross-Origin-Resource-Policy", "Origin-Agent-Cluster", "Referrer-Policy",
    "X-Content-Type-Options", "X-DNS-Prefetch-Control", "X-Frame-Options",
)
ASSET_NAME = r"(?:[\w.-]+/)*[\w.-]+"


def port(name, default):
    return int(os.environ.get(name, default))


LINEWEB = port("ECS_LINEWEB_PORT", 18780)
CENTER = port("ECS_CENTER_PORT", 18787)
CLASSMESSAGE = port("ECS_CLASSMESSAGE_PORT", 18788)
ZHIYOU = port("ECS_ZHIYOU_PORT", 18789)
PANEL = port("ECS_PANEL_PORT", 18790)
SERVERMASTER = port("ECS_SERVERMASTER_PORT", 18700)


def mount_paths(body, prefix, paths):
    matcher = rb"""(?<=[`"'])/(?=(?:%s))""" % paths
    return re.sub(matcher, prefix + b"/", body)


def upstream(port, path):
    with urlopen(f"http://127.0.0.1:{port}{path}", timeout=8) as response:
        return response.read(), response.headers.get_content_type(), response.headers


def inject_lineweb(body):
    if b"</body>" not in body:
        raise ValueError("LineWeb no longer has a closing body tag")
    additions = b""
    if HOME_STYLE not in body:
        additions += HOME_STYLE
    if HOME_SCRIPT not in body:
        additions += HOME_SCRIPT
    if additions:
        if b"</head>" in body:
            body = body.replace(b"</head>", additions + b"</head>", 1)
        else:
            body = additions + body
    return body


def get_asset(path):
    if path == "/home":
        body, mime, headers = upstream(LINEWEB, "/")
        return inject_lineweb(body), mime, headers
    if path == "/portal/home.js":
        return (BASE / "portal.js").read_bytes(), "text/javascript", {}
    if path == "/portal/home.css":
        return (BASE / "portal.css").read_bytes(), "text/css", {}
    if path == "/portal/services.json":
        return (BASE / "portal.json").read_bytes(), "application/json", {}
    if path.startswith("/center/assets/"):
        asset = path.removeprefix("/center/assets/")
        if not re.fullmatch(ASSET_NAME + r"\.js", asset):
            raise FileNotFoundError(path)
        body, mime, _ = upstream(CENTER, "/assets/" + asset)
        if mime not in ("text/javascript", "application/javascript"):
            raise FileNotFoundError(path)
        body = mount_paths(body, b"/center", rb"api/(?!v1/)")
        # Template literals can place the endpoint immediately after a JS interpolation.
        body = re.sub(rb"(?<=\})/api/(?!(?:v1/))", b"/center/api/", body)
        return body, mime, {}
    if path.startswith("/classmessage/"):
        asset = path.removeprefix("/classmessage")
        allowed = {"/", "/index.html", "/admin", "/admin.html", "/reply", "/reply.html", "/reply.js"}
        if asset not in allowed:
            raise FileNotFoundError(path)
        body, mime, _ = upstream(CLASSMESSAGE, asset)
        body = mount_paths(body, b"/classmessage", rb"api/|style\.css|reply(?:\.js|\.html|\?|[\x22\x27])")
        return body, mime, {}
    if path.startswith("/zhiyou/"):
        asset = path.removeprefix("/zhiyou")
        if not re.fullmatch(r"/" + rf"(?:{ASSET_NAME})?/?", asset):
            raise FileNotFoundError(path)
        body, mime, headers = upstream(ZHIYOU, asset)
        if mime == "text/html":
            body = mount_paths(body, b"/zhiyou", rb"assets/|favicon\.svg")
        elif re.fullmatch(r"/assets/index-[\w-]+\.js", asset):
            routers = re.findall(rb"function (\w+)\(\{basename:\w+,children:\w+,useTransitions:", body)
            if len(routers) != 1:
                raise ValueError("Could not identify the Zhiyou browser router")
            entry = rb"(\.jsx\(" + routers[0] + rb",\{)(children:)"
            body, count = re.subn(entry, rb'\1basename:"/zhiyou",\2', body)
            if count != 1:
                raise ValueError("Could not configure the Zhiyou browser router")
            body = mount_paths(body, b"/zhiyou", rb"api(?:/|\$|[\x22\x27])")
        return body, mime, headers
    if path.startswith("/panel/"):
        asset = path.removeprefix("/panel") or "/lineweb_panel"
        if asset == "/":
            asset = "/lineweb_panel"
        elif asset.startswith("/public/") or asset.startswith("/assets/"):
            if ".." in asset.split("/") or not re.fullmatch(r"/(?:assets|public)/" + ASSET_NAME, asset):
                raise FileNotFoundError(path)
        else:
            # All other panel paths are browser-side routes served by its SPA entry.
            asset = "/lineweb_panel"
        body, mime, headers = upstream(PANEL, asset)
        if mime == "text/html":
            body = body.replace(b'"/assets/', b'"/panel/assets/').replace(b'"/public/', b'"/panel/public/')
        elif mime in ("text/javascript", "application/javascript"):
            body = body.replace(b"/api/", b"/panel/api/").replace(b"/assets/", b"/panel/assets/").replace(b"/public/", b"/panel/public/")
            body, preload_count = re.subn(
                rb"function\((\w+)\)\{return`/`\+\1\}",
                rb"function(\1){return`/panel/`+\1}",
                body,
            )
            if preload_count > 1:
                raise ValueError("Unexpected multiple 1Panel preload helpers")
            body, count = re.subn(
                rb"history:(\w+)\(`/`\)", rb"history:\1(`/panel/`)", body
            )
            if count > 1:
                raise ValueError("Unexpected multiple 1Panel router definitions")
        elif mime == "text/css":
            body = body.replace(b"/assets/", b"/panel/assets/").replace(b"/public/", b"/panel/public/")
        return body, mime, headers
    if path.startswith("/servermaster/"):
        asset = path.removeprefix("/servermaster") or "/"
        if asset in {"/app.js", "/xterm-chunk.js", "/addon-fit-chunk.js", "/manage.js"}:
            body, mime, headers = upstream(SERVERMASTER, asset)
            if asset == "/manage.js":
                body = body.replace(b"fetch('/manage'", b"fetch('/servermaster/manage'")
            else:
                if body.count(b"window.location.pathname") != 2 or b"/api/" not in body:
                    raise ValueError("ServerMaster browser bundle changed; review its path adapter")
                pathname = b'window.location.pathname.replace(/^\\/servermaster(?=\\/|$)/,"")||"/"'
                body = body.replace(b"window.location.pathname", pathname)
                body = body.replace(b"/api/", b"/servermaster/api/")
                body = body.replace(b"/terminal`", b"/servermaster/terminal`")
                marker = b"history.replaceState({},``,e):window.history.pushState({},``,e)"
                if body.count(marker) != 1:
                    raise ValueError("ServerMaster history helper changed; review its path adapter")
                body = body.replace(marker, b"history.replaceState({},``,__ecsPath(e)):window.history.pushState({},``,__ecsPath(e))")
                helper = b'const __ecsPath=e=>{e=String(e||"/");return e==="/servermaster"||e.startsWith("/servermaster/")?e:"/servermaster"+(e.startsWith("/")?e:"/"+e)};'
                body = helper + body
            return body, mime, headers
        if asset == "/style.css":
            return upstream(SERVERMASTER, asset)
        if "." in asset.rsplit("/", 1)[-1]:
            raise FileNotFoundError(path)
        body, mime, headers = upstream(SERVERMASTER, asset)
        if mime != "text/html":
            raise FileNotFoundError(path)
        body = body.replace(b'="/app.js"', b'="/servermaster/app.js"').replace(b'="/style.css"', b'="/servermaster/style.css"')
        return body, mime, headers
    if path.startswith("/frp/"):
        asset = path.removeprefix("/frp/") or "index.html"
        if asset == "accounts/":
            asset = "accounts/index.html"
        if not re.fullmatch(ASSET_NAME, asset) or ".." in asset.split("/"):
            raise FileNotFoundError(path)
        file = FRP_SITE / asset
        if file.suffix not in {".html", ".js", ".css", ".ico"}:
            raise FileNotFoundError(path)
        body = file.read_bytes()
        if file.suffix in {".html", ".js"}:
            body = mount_paths(body, b"/frp", rb"api/|account-api/|accounts/|#")
            body = body.replace(b'href="/"', b'href="/frp/"')
        return body, mimetypes.guess_type(file)[0] or "application/octet-stream", {}
    body, mime, headers = upstream(LINEWEB, path)
    if mime != "text/html":
        raise FileNotFoundError(path)
    return inject_lineweb(body), mime, headers


class AssetsHandler(BaseHTTPRequestHandler):
    def do_GET(self):
        self.send_asset(True)

    def do_HEAD(self):
        self.send_asset(False)

    def send_asset(self, include_body):
        try:
            body, mime, headers = get_asset(urlsplit(self.path).path)
        except (FileNotFoundError, IsADirectoryError):
            self.send_error(404)
            return
        except HTTPError as error:
            self.send_error(error.code)
            return
        except (URLError, TimeoutError, ValueError):
            self.send_error(502)
            return
        self.send_response(200)
        self.send_header("Content-Type", mime + ("; charset=utf-8" if mime.startswith("text/") else ""))
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        for name in HOME_HEADERS:
            if name in headers:
                self.send_header(name, headers[name])
        self.end_headers()
        if include_body:
            self.wfile.write(body)

    def log_message(self, format, *args):
        # Asset queries may carry reply tokens.
        pass


if __name__ == "__main__":
    ThreadingHTTPServer(("127.0.0.1", 17411), AssetsHandler).serve_forever()
