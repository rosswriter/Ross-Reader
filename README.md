# Ross Reader

A reader for phone and tablet: e-books (EPUB), comics and graphic novels (CBZ, CBR, CB7, CBT), PDFs, Word files (.docx), PowerPoint slide shows (.pptx), and Markdown or plain text (.md, .txt). It has the same outline, bookmarks, highlights, comments and export as Ross Note and RW-Draft.

**Open it:** https://rosswriter.github.io/Ross-Reader/

On a phone or tablet, use the browser's menu and choose *Add to Home screen* or *Install app*. It then opens like any other app and works offline.

**As an Android app (1.10.2):** the Ross Reader APK opens Ross Reader from this site, so it stays up to date, and adds **Open With** from the file apps (EPUB, PDF, comics, Word, Markdown, text, PowerPoint), with Share, Save, Print and Read aloud through Android's own. Its page side is `js/apkbridge.js`, which does nothing elsewhere.

**On a Linux computer (Debian, Ubuntu, RossDeck):** install `ross-reader_1.10.1-1_all.deb` (`sudo apt install ./ross-reader_1.10.1-1_all.deb`), built from the `desktop` folder with `sh desktop/build-deb.sh OUT-DIR`. It's the same app in a window of its own, with no browser needed, and works without the internet. Start it from the menu, or type `rr` (or `ross-reader`); `rr book.epub` adds a book and opens it, and while Ross Reader is open, `rr` hands the book to it. Saving notes asks where, Print opens the print dialog, links go to your browser, and Read aloud uses the computer's own voices. The library is kept in `~/.local/share/ross-reader`, separate from the one in a browser.

## Reading

- **Turning pages:** tap the outer margin at the left or right, or slide the page left or right with your finger: it follows your finger and turns when you let go (a short slide springs back). Ross Reader can also show the book as one continuous scroll instead (Aa ▸ Reading).
- **With a mouse:** the wheel turns the pages (or scrolls, when scrolling), and faint ‹ › arrows at the sides go back and forward a page. Aa ▸ Page arrows shows them with a mouse only (the usual), always, or never. The arrow keys turn pages too.
- **Text size:** pinch the text, or use Aa ▸ A− / A+. The text rewraps to the screen, and you stay where you were.
- **Aa** also sets:
  - the typeface (Cambria-style Caladea, Literata, Garamond, Lora, Georgia, Inter);
  - justified or left-aligned text;
  - line spacing;
  - margins, set by hand: a slider for the sides and one for top and bottom (or the Narrow, Normal and Wide presets);
  - page width (Narrow, Medium, Wide or Full: lines of about 55, 65 or 80 letters, or the whole screen);
  - two pages side by side on a tablet held sideways, or one page;
  - light, sepia or dark;
  - how the screen turns: with the tablet, or held upright or sideways while reading (most reliable when Ross Reader is installed to the home screen);
  - where the highlight menu opens: beside the words (close, further or far from them), or wherever you drag it by the bar along its top.
- **Progress** shows as a percentage at the foot, with the chapter and page.
- **Bars:** tap the middle of the page to hide or show them.
- **Footnotes:** tap a footnote number to read the note without losing your page.
- **Find** (⌕) searches the whole book.
- **Screen:** it stays on while you read. You can turn this off under ⋮.
- **Library:** the shelf shows each book's cover and how far you've read. Each book opens at your place.

## Marking

Choose words in the text and a menu opens right beside them, as in ReadEra:

- **Colours along the top** (grey first, the usual colour; then yellow, green, blue, pink, orange): one tap highlights in that colour, and Ross Reader remembers it as your colour.
- **Comment** first below them, then **Copy**, **Share** (as text in the message or as a file attached), **Print**, **Read** aloud from there, and **More** (Save the passage as a text file).

Tap a highlight and the same menu opens for it: change its colour, add or edit its comment, Copy, Share, Read, or Remove it. The bookmark button (🔖) marks the page.

The panel (☰) has four tabs: **Contents**, **Bookmarks**, **Highlights** and **Find**. Under Highlights:

- **Export…** saves all your highlights and comments, chapter by chapter, as Word, Markdown or plain text.
- **Share / Email** sends them.
- **Print** prints them.

## With Ross Writer and RW-Draft

⋮ ▸ *Save Notes for Ross Writer* saves the book's marks as `<book>.epub.notes`. Put that file beside the book on your computer, and Ross Writer and RW-Draft will open the book with these marks.

⋮ ▸ *Bring In a Notes File…* brings in marks made there.

## Comics and graphic novels

CBZ, CBR, CB7 and CBT files, and EPUBs laid out page by page (fixed layout), open as comics: a page to the screen, edge to edge on black, with covers and progress on the shelf.

- Tap the left or right of the page, swipe, or use the arrow keys, Page Up/Down or the mouse wheel to turn.
- Two pages side by side on a screen held sideways, the cover alone so the spreads pair as printed (Aa ▸ Two pages).
- Fit the whole page, or fit the width and scroll down a tall page before it turns (Aa ▸ Fit).
- Pinch or double-tap to zoom; a finger moves a zoomed page about.
- Right to left for manga (Aa ▸ Reading), per book; set by itself when the file says so.
- ☰ shows every page as a small picture, with your bookmarks: tap one to go there. 🔖 bookmarks the page. ⋮ ▸ Go to Page.
- Tap the middle to hide the bars.


### Putting the presenting bar away (1.10.1)

While presenting, a tap on the bar's empty space puts it away, and a **three-finger tap** anywhere on the slide shows or hides it (without zooming or turning the slide).

### PowerPoint slide shows, and presenting full screen (1.10.0)

**PowerPoint (.pptx).** Slide shows go on the bookshelf (their first slide as the cover) and open as their slides, one under another, each as large as the window allows. Their words can be selected and copied. **Notes** shows the speaker's notes under each slide; hidden slides are marked, and left out of Present. They're laid out as their slides were made, from the slide, its layout, its master and its theme: text (sizes, fonts, colours, bold, italic, underlines, spacing, alignment, indents, bullets and numbering, shrink-to-fit), shapes (boxes, rounded boxes, ovals, arrows, stars, chevrons, callouts and the rest, freeforms, lines and elbow connectors with arrowheads), fills (colours, gradients, pictures), outlines, shadows, rotation, groups, pictures (cropped), tables (with their table style), charts (column, bar, line, area, stacked and 100%, pie, doughnut, scatter, bubble, radar), SmartArt, and backgrounds. Fonts a tablet hasn't got are stood in for by ones made to the same widths (Carlito for Calibri, Arimo for Arial, Tinos for Times New Roman, Caladea for Cambria), so lines break where they did.

**Present (▶ Present, or P / F5)** shows the slides a slide at a time, filling the screen, with the drawing tools a PDF has (pen, highlighter, lines, arrows, boxes, circles, colours, eraser, undo). Back where you were when you finish.

**True full screen, for slides and PDFs.** Presenting now gives the page the whole screen. The bar floats over it and slides away after a few seconds, the mouse pointer with it. Move the mouse, or tap along the bottom of the screen, to bring it back; **T** shows or hides it from the keyboard. Swipe, tap the sides, the arrow keys, Space and a presenter's clicker turn the slides as before; Esc finishes.

### The search box in dark mode (1.9.1)

The bookshelf's search box now follows dark mode, so what you type in it shows clearly (it stayed white, with pale words in it).

### Books read, and the list view (1.9.0)

- **Mark as Read**: choose books on the shelf (Ctrl-click, Select, or press and hold) and press **Mark as Read**, or use **Mark as Read (Finished)** in a book's ⋮ menu. Books read go apart, under a **Read** heading below the others, each with a green **✓ Read** and the date. Tap the heading to fold it away. **Mark as Not Read** puts a book back.
- **List** (beside Select) shows the shelf as a list: a small cover, title, author, when it was last opened, the kind of book, and how far you've read. **Covers** goes back. Ross Reader remembers which you chose.

### Opening and deleting several books (1.8.0)

- **Ctrl+O** opens books, from the bookshelf or from inside a book.
- To choose books on the shelf: **Ctrl-click** them (**Shift-click** for a run of them), press **Select**, or on a tablet **press and hold** one, then tap the others. **Ctrl+A** chooses all the books shown (after a search, only those found).
- **Delete Selected…** (or the **Delete** key) asks first, listing them: **Delete Selected** or **Cancel**. The files they came from aren't touched. **Esc** or **Cancel** stops choosing.

### Adding several books at once (1.7.0)

In **Open a Book…**, choose as many files as you like (Ctrl-click or Shift-click, or a long press then tap more on a tablet), or drop them on the bookshelf from a file manager. They all go on the shelf, and a message says how many were added, which were already there and any that couldn't be read. Choosing just one opens it, as before.

### Finding a book on the shelf (1.6.0)

- Type in the **search box** at the top of the bookshelf (or just start typing, or press **Ctrl+F**): only the books whose title, author or file name has those words stay on the shelf. Capitals and accents don't matter. **Enter** opens the book when one is left; **Esc** clears the search.
- The menu beside it puts the shelf in order: **Recently opened**, **Recently added**, **Title** (leaving out "The", "A" and "An") or **Author** (by surname).
- PDFs now take their title, author and cover from the PDF itself.

### Zooming PDFs and comics (1.5.0)

- **Fit Page** shows a whole PDF page as large as the screen allows and turns a page at a time (arrow keys, Page Down, Space, or a swipe). PDFs made only of pictures, such as comics and scanned books, open this way by themselves; **Fit Width** is the other choice, and each PDF remembers the one you chose.
- **Ctrl+=** and **Ctrl+−** zoom the pages (not the whole window), **Ctrl+0** fits them again. Ctrl with the mouse wheel, a touchpad pinch, or two fingers on a touch screen zoom too.
- **Full Screen** (in the PDF bar, and in a comic's Aa settings) gives the pages the whole screen; press it again, or Esc, to leave.
- Comics and picture e-books (EPUB) take Ctrl+= / Ctrl+− / Ctrl+0 as well, beside pinch and double-tap.

## Word and Markdown files

Word files and Markdown read like e-books. Their top headings are the chapters in the contents; footnotes open at the foot; pictures, lists, tables, bold and italic are kept. The comments already in a Word file come in as comments, with their authors' names, the first time it's opened. Your own highlights, comments and bookmarks work as for e-books; they're kept in Ross Reader, not written into the file.

## PDFs

PDFs open in RW-Draft's PDF reader. It has:

- highlights, comments and Find;
- pictures;
- Present.

Saving writes the changes into the copy kept in Ross Reader. *Save a Copy* gives you the file itself.

## Privacy

Your books and marks never leave your device. They are stored in the browser's storage for this site. Removing a book from the shelf also removes its marks, so save them first if you want them.

Maintainer: Jacob Ross
