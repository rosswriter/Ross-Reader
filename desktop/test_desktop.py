"""Ross Reader on the desktop: the window, books handed to it, its library kept, saving, a second `rr`.
Run under a display: xvfb-run -a python3 desktop/test_desktop.py OUTDIR BOOK.epub COMIC.cbz"""
import faulthandler, importlib.util, json, os, shutil, subprocess, sys, time
faulthandler.dump_traceback_later(80, exit=True)

OUT, BOOK, COMIC = [os.path.abspath(a) for a in sys.argv[1:4]]
HERE = os.path.dirname(os.path.abspath(__file__))
phase = sys.argv[4] if len(sys.argv) > 4 else "first"
if phase == "first":
    shutil.rmtree(OUT, ignore_errors=True)
    os.makedirs(OUT)
os.environ["HOME"] = OUT
os.environ["XDG_DATA_HOME"] = os.path.join(OUT, "data")
os.environ["XDG_CONFIG_HOME"] = os.path.join(OUT, "cfg")
os.environ.setdefault("QTWEBENGINE_DISABLE_SANDBOX", "1")       # (the tests run as root)
os.environ["QTWEBENGINE_CHROMIUM_FLAGS"] = "--no-sandbox --disable-gpu"
fails = []
phase = sys.argv[4] if len(sys.argv) > 4 else "first"


def check(cond, msg):
    print(("  ok   " if cond else "  FAIL ") + msg, flush=True)
    if not cond:
        fails.append(msg)


spec = importlib.util.spec_from_file_location("ross_reader", os.path.join(HERE, "ross_reader.py"))
rr = importlib.util.module_from_spec(spec)
spec.loader.exec_module(rr)
from PyQt6.QtCore import QEventLoop, QTimer


def wait(ms):
    loop = QEventLoop()
    QTimer.singleShot(ms, loop.quit)
    loop.exec()


def js(code, ms=4000):
    out = {}
    loop = QEventLoop()
    rr.ui["page"].runJavaScript(code, lambda v: (out.update(v=v), loop.quit()))
    QTimer.singleShot(ms, loop.quit)
    loop.exec()
    return out.get("v")


def ajs(code, ms=8000):
    """An async expression's value (runJavaScript doesn't wait for promises)."""
    js("window.__t = undefined; (async () => (" + code + "))().then(v => window.__t = v, e => window.__t = 'ERR ' + e)")
    end = time.time() + ms / 1000
    while time.time() < end:
        v = js("window.__t === undefined ? '__wait' : window.__t")
        if v != "__wait":
            return v
        wait(150)
    return None


def until(code, ms=15000):
    end = time.time() + ms / 1000
    while time.time() < end:
        v = js(code)
        if v:
            return v
        wait(250)
    return None


COUNT = "await new Promise((res) => { const q = indexedDB.open('rossreader'); q.onsuccess = () => { try { const c = q.result.transaction('books').objectStore('books').count(); c.onsuccess = () => res(c.result); } catch (e) { res('stores: ' + [...q.result.objectStoreNames] + ' v' + q.result.version); } q.result.close && setTimeout(() => q.result.close(), 50); }; q.onerror = () => res(-1); })"


def shot(name):
    wait(600)
    rr.ui["win"].grab().save(os.path.join(OUT, name))


def first():
    try:
        check(until("!!(window.RR && window.RR.addFile)"), "the app loaded in its own window, from this computer")
        check(rr.ui["win"].windowTitle() != "", "a window title (%s)" % rr.ui["win"].windowTitle())
        check(until("document.querySelector('#library') && !document.querySelector('#library').hidden || !!(window.RR.B && window.RR.B.book)"),
              "the bookshelf showing")
        shot("rr-1-shelf.png")
        # the book given on the command line: on the shelf and open
        ok = until("!!(window.RR.B && window.RR.B.book)", 20000)
        check(ok, "`rr book.epub`: the book open")
        shot("rr-2-book.png")
        # sw.js not served (no stale copies after an upgrade), the app files are
        check(ajs("(await fetch('/sw.js')).status") == 404, "no offline cache here")
        check(ajs("(await fetch('/__book/nonsense')).status") == 404,
              "only books handed over can be read")
        # a second `rr COMIC`: handed to this window
        p = subprocess.Popen([sys.executable, os.path.join(HERE, "ross_reader.py"), COMIC], env=dict(os.environ))
        for _ in range(60):
            wait(200)
            if p.poll() is not None:
                break
        check(p.poll() == 0, "a second `rr` hands the book over and quits (%s)" % p.poll())
        n = 0
        for _ in range(40):
            n = ajs(COUNT)
            if n == 2:
                break
            wait(300)
        check(n == 2, "the comic on the shelf too (%s)" % n)
        shot("rr-3-comic.png")
        # a PDF (pdf.js, built for older web engines: Qt's is a Chrome a little behind)
        pdf = os.environ.get("RR_TEST_PDF")
        if pdf:
            rr.ui["give"]([pdf])
            got = until("document.querySelector('.pdfpage canvas, canvas') && document.body.innerText.includes(' of ')", 20000)
            check(got and not js("document.body.innerText.includes(\"couldn't be read\")"), "a PDF opens, its pages drawn")
            shot("rr-5-pdf.png")
        # saving a file: asks where (the test answers), and it's saved there
        from PyQt6.QtWidgets import QFileDialog
        target = os.path.join(OUT, "saved notes.md")
        QFileDialog.getSaveFileName = staticmethod(lambda *a, **k: (target, ""))
        js("(()=>{const a=document.createElement('a');a.href=URL.createObjectURL(new Blob(['# Notes\\nseine'],{type:'text/markdown'}));a.download='x.md';document.body.appendChild(a);a.click();})()")
        for _ in range(40):
            wait(200)
            if os.path.isfile(target):
                break
        wait(300)
        check(os.path.isfile(target) and "seine" in open(target).read(), "a download: saved where you chose")
        # links to the web: to the browser, not here
        opened = []
        from PyQt6.QtGui import QDesktopServices
        QDesktopServices.openUrl = staticmethod(lambda u: opened.append(u.toString()) or True)
        js("location.href='https://example.org/'")
        wait(800)
        check(opened and "example.org" in opened[0] and rr.ui["page"].url().host() == "127.0.0.1",
              "a web link: to the browser, Ross Reader stays")
        # read aloud: the app's speech goes to the computer's (here a stand-in that says each line has ended)
        sp = rr.ui.get("speech")
        check(sp is not None, "read aloud: the computer's speech joined up")
        if sp is not None:
            said = []
            sp.tts.say = lambda text: (said.append(text), QTimer.singleShot(80, lambda: sp.state(sp.tts.State.Ready)))
            check((until("speechSynthesis.getVoices().length", 8000) or 0) > 0, "voices offered to the app")
            js("window.__ends = 0; for (const w of ['One line.', 'Two lines.']) { const u = new SpeechSynthesisUtterance(w); u.onend = () => window.__ends++; speechSynthesis.speak(u); }")
            wait(1500)
            check(said == ["One line.", "Two lines."] and js("window.__ends") == 2, "lines spoken, each telling the app it's done (%s)" % said)
    except Exception as e:
        import traceback
        traceback.print_exc()
        fails.append(str(e))
    rr.ui["win"].close()


def second():
    try:
        check(until("!!(window.RR && window.RR.addFile)"), "next time: the app again")
        wait(1500)
        n = ajs(COUNT)
        want = 3 if os.environ.get("RR_TEST_PDF") else 2
        check(n == want, "the library kept: every book still on the shelf (%s)" % n)
        check(until("!!(window.RR.B && (window.RR.B.book || window.RR.B.rec)) || document.querySelector('#library').hidden", 15000), "and the book you were reading (the comic), open again")
        shot("rr-4-again.png")
    except Exception as e:
        import traceback
        traceback.print_exc()
        fails.append(str(e))
    rr.ui["win"].close()


rr.on_ready = first if phase == "first" else second
sys.argv = [sys.argv[0]] + ([BOOK] if phase == "first" else [])
rc = rr.main()
print("FAILS:", fails if fails else "none")
sys.exit(1 if fails else 0)
