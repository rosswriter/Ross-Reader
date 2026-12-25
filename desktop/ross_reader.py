#!/usr/bin/env python3
"""Ross Reader on the desktop: the Ross Reader web app in a window of its own (Qt WebEngine), with no browser
needed. Its own copy of the app is served from this computer only (127.0.0.1), so it works without the internet,
and the library (books, places, highlights, notes) is kept in ~/.local/share/ross-reader.

    ross-reader [BOOK...]      (or rr)  opens Ross Reader, adding any books named (EPUB, PDF, CBZ, DOCX, PPTX, MD…)

Run again while it's open, it hands the books to the open window instead of opening another.
By Jacob Ross."""
import json, mimetypes, os, secrets, socket, sys, threading, urllib.parse, urllib.request
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer

VERSION = "1.10.2"
APP_NAME = "Ross Reader"
PORT = 47318                    # fixed: the library is kept with the address, so it must stay the same
HOST = "127.0.0.1"
HERE = os.path.dirname(os.path.abspath(__file__))
APP_DIR = next(d for d in (os.environ.get("ROSS_READER_APP", ""), os.path.join(HERE, "app"), os.path.join(HERE, ".."),
                           "/usr/share/ross-reader/app") if d and os.path.isfile(os.path.join(d, "index.html")))
APP_DIR = os.path.abspath(APP_DIR)
# 1.9.0: pdf.js built for older browsers too: the web engine of Qt is a Chrome a little behind (Debian 13's is
# Chrome 122), and the app's pdf.js wants newer (Promise.withResolvers, URL.parse…). Served in its place.
LEGACY = next((d for d in (os.path.join(HERE, "pdfjs-legacy"), "/usr/share/ross-reader/pdfjs-legacy")
               if os.path.isfile(os.path.join(d, "pdf.min.mjs"))), None)
DATA = os.path.join(os.environ.get("XDG_DATA_HOME") or os.path.expanduser("~/.local/share"), "ross-reader")
KEY_FILE = os.path.join(DATA, "running.key")
BOOKS = (".epub", ".pdf", ".cbz", ".cbr", ".cb7", ".cbt", ".docx", ".pptx", ".md", ".markdown", ".txt", ".notes")
TYPES = {".js": "text/javascript", ".mjs": "text/javascript", ".wasm": "application/wasm", ".css": "text/css",
         ".json": "application/json", ".webmanifest": "application/manifest+json", ".svg": "image/svg+xml",
         ".woff2": "font/woff2", ".woff": "font/woff", ".ttf": "font/ttf", ".html": "text/html; charset=utf-8"}

handed = {}                     # token -> a book's path, handed to the window (only these can be read)
inbox = None                    # set to a function once the window is up: books from another `rr`
ui = {}                         # the window's parts (for the tests)
on_ready = None                 # called once the app has loaded (the tests)
key = secrets.token_hex(16)


class Handler(SimpleHTTPRequestHandler):
    def __init__(self, *a, **k):
        super().__init__(*a, directory=APP_DIR, **k)

    def log_message(self, *a):
        if os.environ.get("ROSS_READER_DEBUG"):
            super().log_message(*a)

    def end_headers(self):
        self.send_header("Cache-Control", "no-cache")
        super().end_headers()

    def guess_type(self, path):
        return TYPES.get(os.path.splitext(path)[1].lower()) or mimetypes.guess_type(path)[0] or "application/octet-stream"

    def list_directory(self, path):
        self.send_error(404)
        return None

    def do_GET(self):
        u = urllib.parse.urlsplit(self.path)
        if u.path == "/__ping":
            return self._say(200, b"ross-reader")
        if u.path.startswith("/__book/"):                   # a book handed over: by its token only
            p = handed.get(u.path[len("/__book/"):])
            if not p or not os.path.isfile(p):
                return self._say(404, b"")
            with open(p, "rb") as f:
                data = f.read()
            return self._say(200, data, "application/octet-stream")
        if u.path in ("/sw.js",):                           # no offline cache here: it's on this computer already
            return self._say(404, b"")
        if LEGACY and u.path in ("/vendor/pdfjs/pdf.min.mjs", "/vendor/pdfjs/pdf.worker.min.mjs"):
            with open(os.path.join(LEGACY, os.path.basename(u.path)), "rb") as f:
                return self._say(200, f.read(), "text/javascript")
        return super().do_GET()

    def do_POST(self):
        u = urllib.parse.urlsplit(self.path)
        if u.path == "/__open":                             # from `rr BOOK` while Ross Reader is open
            n = int(self.headers.get("Content-Length") or 0)
            try:
                msg = json.loads(self.rfile.read(n) or b"{}")
            except ValueError:
                msg = {}
            if msg.get("key") != key:
                return self._say(403, b"")
            if inbox:
                inbox(msg.get("paths") or [])
            return self._say(200, b"ok")
        return self._say(404, b"")

    def _say(self, code, body, ctype="text/plain"):
        self.send_response(code)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        if self.command != "HEAD":
            self.wfile.write(body)


def books_from(args):
    out = []
    for a in args:
        if a.startswith("file://"):
            a = urllib.parse.unquote(urllib.parse.urlsplit(a).path)
        if a.startswith("-"):
            continue
        p = os.path.abspath(os.path.expanduser(a))
        if os.path.isfile(p):
            out.append(p)
    return out


def hand_over(paths):
    """Ross Reader already open: give it the books, and say so. True if it took them."""
    try:
        with urllib.request.urlopen("http://%s:%d/__ping" % (HOST, PORT), timeout=2) as r:
            if r.read() != b"ross-reader":
                return False
        with open(KEY_FILE) as f:
            k = f.read().strip()
        req = urllib.request.Request("http://%s:%d/__open" % (HOST, PORT), method="POST",
                                     data=json.dumps({"key": k, "paths": paths}).encode(),
                                     headers={"Content-Type": "application/json"})
        with urllib.request.urlopen(req, timeout=3) as r:
            return r.status == 200
    except Exception:
        return False


def serve():
    """The app, from this computer only. None if the address is taken."""
    try:
        srv = ThreadingHTTPServer((HOST, PORT), Handler)
    except OSError:
        return None
    srv.daemon_threads = True
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    os.makedirs(DATA, exist_ok=True)
    fd = os.open(KEY_FILE, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
    with os.fdopen(fd, "w") as f:
        f.write(key)
    return srv


def main():
    args = sys.argv[1:]
    if args and args[0] in ("-v", "--version"):
        print("%s %s" % (APP_NAME, VERSION))
        return 0
    if args and args[0] in ("-h", "--help"):
        print(__doc__)
        return 0
    paths = books_from(args)
    srv = serve()
    if srv is None:
        if hand_over(paths):
            return 0
        sys.stderr.write("Ross Reader: the address it uses (%s:%d) is taken by another program.\n" % (HOST, PORT))
        return 1
    return run_window(paths)


SPEECH_JS = r"""
(function () {
  if (window.__rrSpeech) return; window.__rrSpeech = 1;
  new QWebChannel(qt.webChannelTransport, function (ch) {
    var sp = ch.objects.speech, n = 0, live = {}, voices = [], speaking = false, paused = false;
    function Utt(text) { this.text = text || ""; this.lang = ""; this.voice = null; this.rate = 1; this.pitch = 1;
      this.volume = 1; this.onend = null; this.onstart = null; this.onerror = null; this._l = {}; }
    Utt.prototype.addEventListener = function (k, f) { (this._l[k] = this._l[k] || []).push(f); };
    Utt.prototype.removeEventListener = function (k, f) { this._l[k] = (this._l[k] || []).filter(function (g) { return g !== f; }); };
    Utt.prototype._fire = function (k) { var e = { type: k, utterance: this }; if (this["on" + k]) this["on" + k](e);
      (this._l[k] || []).forEach(function (f) { f(e); }); };
    var synth = {
      get speaking() { return speaking; }, get paused() { return paused; }, get pending() { return false; },
      getVoices: function () { return voices; },
      speak: function (u) { var id = ++n; live[id] = u; speaking = true;
        sp.speak(id, u.text || "", (u.voice && u.voice.lang) || u.lang || "", u.rate || 1); u._fire("start"); },
      cancel: function () { live = {}; speaking = false; paused = false; sp.cancel(); },
      pause: function () { paused = true; sp.pause(); },
      resume: function () { paused = false; sp.resume(); },
      addEventListener: function () {}, removeEventListener: function () {}, onvoiceschanged: null
    };
    sp.ended.connect(function (id) { var u = live[id]; delete live[id];
      if (!Object.keys(live).length) speaking = false; if (u) u._fire("end"); });
    sp.voices(function (v) { voices = JSON.parse(v); if (synth.onvoiceschanged) synth.onvoiceschanged({}); });
    try { Object.defineProperty(window, "speechSynthesis", { value: synth, configurable: true }); } catch (e) {}
    window.SpeechSynthesisUtterance = Utt;
  });
})();
"""


def speech_bridge(app, page):
    """Read aloud: the web engine here has no voices of its own, so the app's speech goes to the computer's
    (Qt's text to speech, through speech-dispatcher). Nothing happens if those aren't installed."""
    try:
        from PyQt6.QtCore import QFile, QIODevice, QObject, pyqtSignal, pyqtSlot
        from PyQt6.QtTextToSpeech import QTextToSpeech
        from PyQt6.QtWebChannel import QWebChannel
        from PyQt6.QtWebEngineCore import QWebEngineScript
    except ImportError:
        return None
    if not QTextToSpeech.availableEngines():
        return None

    class Speech(QObject):
        ended = pyqtSignal(int)

        def __init__(self):
            super().__init__(app)
            self.tts = QTextToSpeech(self)
            self.now = 0
            self.queue = []                             # lines waiting their turn, as a browser keeps them
            self.tts.stateChanged.connect(self.state)

        def state(self, st):
            if st == QTextToSpeech.State.Ready and self.now:
                done, self.now = self.now, 0
                self.ended.emit(done)
                self.next()

        @pyqtSlot(int, str, str, float)
        def speak(self, n, text, lang, rate):
            self.queue.append((n, text, lang, rate))
            if not self.now:
                self.next()

        def next(self):
            if self.now or not self.queue:
                return
            n, text, lang, rate = self.queue.pop(0)
            self.now = n
            try:
                self.tts.setRate(max(-1.0, min(1.0, float(rate) - 1.0)))
                if lang:
                    want = lang.replace("-", "_").lower()
                    vs = self.tts.availableVoices()
                    v = next((v for v in vs if v.locale().name().lower() == want), None) or \
                        next((v for v in vs if v.locale().name().lower().startswith(want[:2])), None)
                    if v is not None:
                        self.tts.setVoice(v)
            except Exception:
                pass
            if not text.strip():
                self.now = 0
                self.ended.emit(n)
                self.next()
                return
            self.tts.say(text)

        @pyqtSlot()
        def cancel(self):
            self.queue = []
            self.now = 0
            self.tts.stop()

        @pyqtSlot()
        def pause(self):
            self.tts.pause()

        @pyqtSlot()
        def resume(self):
            self.tts.resume()

        @pyqtSlot(result=str)
        def voices(self):
            out, seen = [], set()
            for v in self.tts.availableVoices():
                loc = v.locale().name().replace("_", "-")
                if loc in ("C", ""):
                    loc = "en-GB"
                key = (v.name(), loc)
                if key not in seen:
                    seen.add(key)
                    out.append({"name": v.name(), "lang": loc, "voiceURI": v.name(), "localService": True, "default": False})
            return json.dumps(out[:200])

    speech = Speech()
    ch = QWebChannel(page)
    ch.registerObject("speech", speech)
    page.setWebChannel(ch)
    f = QFile(":/qtwebchannel/qwebchannel.js")
    lib = bytes(f.readAll()).decode() if f.open(QIODevice.OpenModeFlag.ReadOnly) else ""
    if not lib:
        return None
    sc = QWebEngineScript()
    sc.setName("ross-reader-speech")
    sc.setSourceCode(lib + "\n" + SPEECH_JS)
    sc.setInjectionPoint(QWebEngineScript.InjectionPoint.DocumentReady)
    sc.setWorldId(QWebEngineScript.ScriptWorldId.MainWorld)
    sc.setRunsOnSubFrames(False)
    page.scripts().insert(sc)
    ui["speech"] = speech
    return speech


def run_window(paths):
    os.environ.setdefault("QTWEBENGINE_CHROMIUM_FLAGS", "")
    from PyQt6.QtCore import QObject, QSettings, Qt, QTimer, QUrl, pyqtSignal
    from PyQt6.QtGui import QDesktopServices, QIcon, QKeySequence, QShortcut
    from PyQt6.QtWidgets import QApplication, QFileDialog, QMainWindow, QMessageBox
    from PyQt6.QtWebEngineCore import QWebEnginePage, QWebEngineProfile, QWebEngineSettings
    from PyQt6.QtWebEngineWidgets import QWebEngineView

    app = QApplication(sys.argv[:1])
    app.setApplicationName(APP_NAME)
    app.setApplicationVersion(VERSION)
    app.setOrganizationName("Ross")
    app.setDesktopFileName("ross-reader")
    icon = QIcon.fromTheme("ross-reader")
    if icon.isNull():
        for p in (os.path.join(APP_DIR, "icons", "icon-512.png"),):
            if os.path.isfile(p):
                icon = QIcon(p)
    app.setWindowIcon(icon)
    home = "http://%s:%d/" % (HOST, PORT)

    profile = QWebEngineProfile("ross-reader", app)
    profile.setPersistentStoragePath(os.path.join(DATA, "library"))
    profile.setCachePath(os.path.join(DATA, "cache"))
    profile.setPersistentCookiesPolicy(QWebEngineProfile.PersistentCookiesPolicy.ForcePersistentCookies)
    profile.setHttpCacheType(QWebEngineProfile.HttpCacheType.NoCache)
    st = profile.settings()
    for a, on in ((QWebEngineSettings.WebAttribute.LocalStorageEnabled, True),
                  (QWebEngineSettings.WebAttribute.FullScreenSupportEnabled, True),
                  (QWebEngineSettings.WebAttribute.JavascriptCanAccessClipboard, True),
                  (QWebEngineSettings.WebAttribute.JavascriptCanPaste, True),
                  (QWebEngineSettings.WebAttribute.PdfViewerEnabled, False)):
        try:
            st.setAttribute(a, on)
        except AttributeError:
            pass
    settings = QSettings("Ross", "Ross Reader")

    def external(url):
        if url.scheme() in ("http", "https", "mailto", "ftp"):
            QDesktopServices.openUrl(url)

    class Page(QWebEnginePage):
        def acceptNavigationRequest(self, url, kind, main):
            if url.scheme() in ("data", "blob", "about") or (url.host() == HOST and url.port() == PORT):
                return True
            external(url)                                  # a link in a book: the browser; an email: the mail program
            return False

        def createWindow(self, kind):                      # target=_blank: to the browser, not a window here
            p = QWebEnginePage(profile, self)
            p.urlChanged.connect(lambda u, p=p: (external(u), p.deleteLater()))
            return p

        def javaScriptConsoleMessage(self, level, msg, line, source):
            if os.environ.get("ROSS_READER_DEBUG"):
                sys.stderr.write("js: %s (%s:%d)\n" % (msg, source, line))

    class Window(QMainWindow):
        def closeEvent(self, e):
            settings.setValue("geometry", self.saveGeometry())
            settings.setValue("maximized", self.isMaximized())
            page.runJavaScript("window.dispatchEvent(new Event('pagehide'))")   # your place, kept
            QTimer.singleShot(250, app.quit)
            e.ignore()
            self.hide()

    win = Window()
    view = QWebEngineView(win)
    page = Page(profile, view)
    view.setPage(page)
    win.setCentralWidget(view)
    win.setWindowTitle(APP_NAME)
    win.resize(1100, 820)
    g = settings.value("geometry")
    if g:
        win.restoreGeometry(g)
    page.titleChanged.connect(lambda t: win.setWindowTitle(t if t and t != home else APP_NAME))

    # saving a file (notes, a passage, a book's marks): asks where, as any program would
    last_dir = [settings.value("save_dir") or os.path.expanduser("~")]

    def download(item):
        name = item.downloadFileName() or "Ross Reader file"
        path, _ = QFileDialog.getSaveFileName(win, "Save", os.path.join(last_dir[0], name))
        if not path:
            item.cancel()
            return
        last_dir[0] = os.path.dirname(path)
        settings.setValue("save_dir", last_dir[0])
        item.setDownloadDirectory(os.path.dirname(path))
        item.setDownloadFileName(os.path.basename(path))
        item.accept()
    profile.downloadRequested.connect(download)

    # printing: the print dialog (a printer, or Print to File for a PDF)
    printing = {}

    def print_page():
        from PyQt6.QtPrintSupport import QPrintDialog, QPrinter
        pr = QPrinter(QPrinter.PrinterMode.HighResolution)
        dlg = QPrintDialog(pr, win)
        dlg.setWindowTitle("Print")
        if dlg.exec() != QPrintDialog.DialogCode.Accepted:
            return
        printing["p"] = pr
        view.print(pr)
    for src in (view, page):
        sig = getattr(src, "printRequested", None)
        if sig is not None:
            sig.connect(print_page)
            break
    if hasattr(view, "printFinished"):
        view.printFinished.connect(lambda ok: printing.pop("p", None))

    # full screen (the app's own button, or F11)
    def full(req):
        req.accept()
        if req.toggleOn():
            win.showFullScreen()
        else:
            win.showMaximized() if settings.value("maximized") in (True, "true") else win.showNormal()
    page.fullScreenRequested.connect(full)

    def f11():
        if win.isFullScreen():
            page.triggerAction(QWebEnginePage.WebAction.ExitFullScreen)
            win.showNormal()
        else:
            win.showFullScreen()
    QShortcut(QKeySequence("F11"), win, f11)
    speech_bridge(app, page)
    QShortcut(QKeySequence("Ctrl+Q"), win, win.close)
    zoom = [float(settings.value("zoom") or 1.0)]

    def set_zoom(z):
        zoom[0] = max(0.5, min(3.0, z))
        view.setZoomFactor(zoom[0])
        settings.setValue("zoom", zoom[0])
    QShortcut(QKeySequence("Ctrl+Shift+="), win, lambda: set_zoom(zoom[0] + 0.1))
    QShortcut(QKeySequence("Ctrl+Shift+-"), win, lambda: set_zoom(zoom[0] - 0.1))
    QShortcut(QKeySequence("Ctrl+Shift+0"), win, lambda: set_zoom(1.0))

    # books from the command line, a file manager's Open With, or a second `rr`
    class Inbox(QObject):
        got = pyqtSignal(list)
    box = Inbox()
    ready = [False]
    waiting = []

    def give(ps):
        ps = [p for p in ps if os.path.isfile(p)]
        if not ps:
            return
        if not ready[0]:
            waiting.extend(ps)
            return
        items = []
        for p in ps:
            t = secrets.token_urlsafe(16)
            handed[t] = p
            items.append(["/__book/" + t, os.path.basename(p)])
        js = """(async (items) => {
  for (let i = 0; i < 100 && !(window.RR && window.RR.addFile); i++) await new Promise((r) => setTimeout(r, 100));
  const RR = window.RR; if (!RR) return;
  const fs = [];
  for (const [u, n] of items) { try { const b = await (await fetch(u)).blob(); fs.push(new File([b], n)); } catch (e) {} }
  try {
    if (fs.length === 1) { await RR.addFile(fs[0]); return; }
    for (const f of fs) { try { await RR.addFile(f, { open: false, quiet: true }); } catch (e) { console.log("rr: " + f.name + ": " + e); } }
    if (RR.showLibrary) await RR.showLibrary();
  } catch (e) { console.log("rr: couldn't add: " + e + " " + (e && e.stack)); }
})(%s)""" % json.dumps(items)
        page.runJavaScript(js)
        if win.isMinimized():
            win.showNormal()
        win.raise_()
        win.activateWindow()
    box.got.connect(give)
    global inbox
    inbox = lambda ps: box.got.emit(list(ps))          # (from the server's thread: queued to the window's)

    tries = [0]

    def loaded(ok):
        if os.environ.get("ROSS_READER_DEBUG"):
            sys.stderr.write("loaded: %s\n" % ok)
        if not ok and not ready[0] and tries[0] < 20:      # (the first moment, before the app is being served)
            tries[0] += 1
            QTimer.singleShot(400, lambda: view.setUrl(QUrl(home)))
            return
        if ok and not ready[0]:
            ready[0] = True
            set_zoom(zoom[0])
            QTimer.singleShot(300, lambda: give(waiting.copy()) or waiting.clear())
            if on_ready:
                QTimer.singleShot(500, on_ready)
    page.loadFinished.connect(loaded)
    waiting.extend(paths)
    ui.update(app=app, win=win, view=view, page=page, profile=profile, give=give, settings=settings)
    if settings.value("maximized") in (True, "true"):
        win.showMaximized()
    else:
        win.show()

    started = [0]
    page.loadProgress.connect(lambda v: started.__setitem__(0, max(started[0], v)))

    def start(n=0):                                     # the app, once the window is up; asked again if nothing
        if ready[0] or (n and started[0] > 0):          # came (the very first request can go astray)
            return
        if os.environ.get("ROSS_READER_DEBUG"):
            sys.stderr.write("loading (%d)\n" % n)
        view.setUrl(QUrl(home))
        if n < 20:
            QTimer.singleShot(1200, lambda: start(n + 1))
    QTimer.singleShot(0, start)
    rc = app.exec()
    view.setPage(None)                                  # the page before its profile, so the engine shuts down cleanly
    page.deleteLater()
    QTimer.singleShot(0, profile.deleteLater)
    QTimer.singleShot(50, app.quit)
    app.exec()
    try:
        os.remove(KEY_FILE)
    except OSError:
        pass
    return rc


if __name__ == "__main__":
    sys.exit(main())
