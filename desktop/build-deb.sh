#!/bin/sh
# Ross Reader for the desktop, as a Debian package (Architecture: all):  sh desktop/build-deb.sh OUT-DIR
set -eu
HERE=$(cd "$(dirname "$0")" && pwd)
APP=$(cd "$HERE/.." && pwd)
OUT=$1
REV=1           # the package's own revision (1.9.0-2: PDFs opened, with pdf.js for older web engines; 1.10.0-1: PowerPoint)
VER=$(sed -n 's/^VERSION = "\(.*\)"/\1/p' "$HERE/ross_reader.py")
WEB=$(sed -n 's/.*const VERSION = "\([0-9.]*\)".*/\1/p' "$APP/js/reader.js" | head -1)
[ -z "$WEB" ] || [ "$WEB" = "$VER" ] || { echo "the web app is $WEB, the desktop $VER: make them the same" >&2; exit 1; }
T=$(mktemp -d); D=$T/ross-reader
mkdir -p $D/DEBIAN $D/usr/bin $D/usr/share/ross-reader/app $D/usr/share/applications $D/usr/share/doc/ross-reader
sed "s/@VERSION@/$VER-$REV/" "$HERE/debian/control" > $D/DEBIAN/control
install -m 755 "$HERE/debian/postinst" "$HERE/debian/postrm" $D/DEBIAN/
# the web app itself, as on the website (not its notes, tests or this folder)
(cd "$APP" && tar cf - --exclude=./desktop --exclude=./README.md --exclude='./.git*' --exclude='*.zip' --exclude='__pycache__' .) |
  (cd $D/usr/share/ross-reader/app && tar xf -)
for f in index.html js/reader.js css/reader.css; do [ -f "$D/usr/share/ross-reader/app/$f" ] || { echo "missing $f" >&2; exit 1; }; done
install -m 644 "$HERE/ross_reader.py" $D/usr/share/ross-reader/ross_reader.py
mkdir -p $D/usr/share/ross-reader/pdfjs-legacy
install -m 644 "$HERE"/pdfjs-legacy/* $D/usr/share/ross-reader/pdfjs-legacy/
printf '#!/bin/sh\nexec python3 /usr/share/ross-reader/ross_reader.py "$@"\n' > $D/usr/bin/ross-reader
chmod 755 $D/usr/bin/ross-reader
install -m 644 "$HERE/ross-reader.desktop" $D/usr/share/applications/ross-reader.desktop
python3 - "$APP/icons/icon-512.png" "$D/usr/share/icons/hicolor" <<'PY'
import os, sys
from PIL import Image
src, dst = sys.argv[1:3]
im = Image.open(src).convert("RGBA")
for s in (32, 48, 64, 128, 256, 512):
    d = os.path.join(dst, "%dx%d" % (s, s), "apps"); os.makedirs(d, exist_ok=True)
    im.resize((s, s), Image.LANCZOS).save(os.path.join(d, "ross-reader.png"))
PY
echo "Ross Reader $VER, by Jacob Ross." > $D/usr/share/doc/ross-reader/copyright
find $D -type d -exec chmod 755 {} +
find $D/usr/share -type f -exec chmod 644 {} +
SIZE=$(du -sk $D/usr | cut -f1)
sed -i "/^Section:/i Installed-Size: $SIZE" $D/DEBIAN/control
mkdir -p "$OUT"
dpkg-deb --root-owner-group --build $D "$OUT/ross-reader_${VER}-${REV}_all.deb" >/dev/null
rm -rf "$T"
echo "$OUT/ross-reader_${VER}-${REV}_all.deb"
