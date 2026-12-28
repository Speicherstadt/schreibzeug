---
title: "Engine: images"
description: >-
  How Schreibzeug inserts, converts and saves pictures, what happens to linked files and how pasted images reach the
  server.
---

# Images in the engine { #engine-images }

For developers: pictures and linked files in the editors.

## Images { #images }

The converter keeps a document's images separate from its binary form: when opening a .docx x2t writes them to
`media/` next to the output, and when saving or printing it reads them from there (`engine/frame/x2t/worker.js`;
CryptPad does the same in `www/common/outer/x2t.js`).

The engine itself never sees files; it looks up every image by its name in `AscCommon.g_oDocumentUrls`
(`common/editorscommon.js` `DocumentUrls`), which the Document Server fills with download links. `src/media.ts` fills
it with blob URLs (`createMediaUrls`) after the converter has answered, and when saving or printing turns every
`media/` entry back into bytes (`withMediaOf`), including images added while editing.

The map also keeps images that were removed again, and only x2t knows which ones the document still needs. So a PNG,
JPG, GIF or BMP that does not load goes to x2t empty: if the document needs it, x2t aborts, nothing is saved and the
message says what the server answered (`expectReply`); if not, saving works (`e2e/image-save.spec.ts`).

Leaving it out would lose it silently, because x2t skips a missing image. `media/` also holds the file's embedded
objects, videos and sounds, which x2t writes empty without an error. If one of those, or a picture in another format
(SVG, EMF, WMF, WebP), cannot be read, nothing is saved.

The pictures of the built-in **designs** of the presentation editor are not in DocumentUrls. The engine loads them
from its own folder and the presentation names them `theme5/media/image1.jpg` (`common/Shapes/Serialize.js`,
`IsThemeLoader`). `themePictures` in `src/media.ts` hands over those the engine has loaded, and the worker puts them
where x2t looks for such names, below `m_sThemeDir`.

Without them the saved file names pictures it does not hold (`e2e/slide-design-pictures.spec.ts`).

x2t cannot deal with a BMP file as a picture: its WebAssembly build aborts on every one, and if it did read them,
opening a file would shrink them: to 1200 pixels in a text document, to 2000 in a spreadsheet or presentation (core
`OOXML/Binary/Presentation/imagemanager.cpp` `SaveImage` and `c_nMaxImageSize`; for a text document `imagemanager.h`
`Clear` sets 1200).

A PNG it copies as it is, also under the name of the BMP, because it recognises images by their content. Bitmaps
inside an old .doc or .ppt it reads itself, without that check.

So the browser turns every other BMP into a PNG before x2t sees it (`apps/web/src/editor/bitmaps.ts` around the
converter, `bmpToPng` in `src/bmp.ts`): in the archive of a file that is opened, beside a document that is saved,
printed or exported, and before “Insert → Image…” or pasting stores it.

In an archive only the BMPs are unpacked; the PNGs go behind the other parts, which stay packed as they are
(`packages/ooxml/src/replace.ts`), so a large document does not block the page, and between two BMPs the page can
answer. The file on the server changes only when it is saved.

A BMP that is incomplete or too large for a canvas is not inserted, and a document that holds one is refused with that
reason.

`bmpToPng` checks this itself: of a BMP without all its pixels, WebKitGTK makes an empty picture and Firefox, with
run-length encoding, a partly black one, and a canvas that is too large can stay empty without an error.

An **SVG** in a .docx, .xlsx or .pptx crashes x2t when saving: it draws a PNG of it for programs that read none (core
v9.3.2, `OOXML/Binary/Presentation/BinaryFileReaderWriter.cpp`, `GenerateImageExec`), although such a file usually has
a picture beside the SVG for them, a PNG or a JPEG. x2t loses that one when opening, so the app keeps it
(`packages/ooxml` `svgFallbacks`, called in `apps/web/src/editor/engine.ts`). x2t looks at the content, not the name:
when saving it gets a tiny empty PNG in the SVG's place and only copies it (`withSvgStandIns`).

Then the SVG and the picture beside it go back into the file, with the reference to the SVG where x2t leaves it out:
when the picture is there again, as a fill, as a background, as a bullet or in a chart (`e2e/svg-save.spec.ts`,
`packages/ooxml/test/svg-pictures.test.ts`).

If the same SVG has different pictures beside it in one file, only one of them is kept. The empty PNG stays if there
was no such picture beside the SVG, or if the pictures or the parts naming them are too large to read (128 MB of
pictures).

The editor, a PDF and printing show the picture beside the SVG, under the SVG's name (`newSvgKeeper` in
`packages/ooxml/src/svg-keeper.ts`, `e2e/svg-pictures.spec.ts`). The browser never gets the SVG itself: with an
address of its own it could run scripts, and a prepared one of 2 KB would freeze the tab.

A picture beside many SVG counts once for each, and beyond 128 MB together the remaining SVG stay invisible
(`packages/ooxml/test/svg-keeper.test.ts`). Without a PNG or JPEG beside it, an SVG stays invisible in the editor and
in the PDF, but it stays in the file. Copied into another document, the picture is only the PNG or JPEG.

Still not saved: an .ods or .odp with an SVG, an .odt with an SVG and no PNG beside it (with one, x2t keeps only the
PNG), a .pptx with an SVG and a chart or SmartArt filled with a picture, which x2t leaves out when opening, or with a
linked sound or film whose icon is an SVG, because x2t loses the link.

### Pictures the editor cannot show { #hidden-pictures }

Three kinds of pictures in a .docx, .xlsx or .pptx do not get through x2t. It turns an **EMF or WMF** into an SVG when
opening, and whether it crashes at that depends on how its memory happens to be used, so on the single file
(`OOXML/Binary/Presentation/imagemanager.cpp` `GenerateImageID`).

A picture the file holds only as an **address** (Word's “Link to File”) makes x2t wait forever: it wants to download
it (core v9.3.2, `WriteImage` in the same file). Nobody downloads it here either, because the other server would learn
who opens the file, and when.

Of the **rare formats**, x2t loses PICT when saving and aborts on PSD, SVM, HEIC, JPEG XR and everything it does not
know, so the document does not open.

Before x2t reads the file, the app puts a placeholder in the place of each, a grey box with a cross in the shape of
the picture if that is known (`packages/ooxml/src/kept-pictures.ts`), and a notice says that some pictures cannot be
shown.

Behind the end of the placeholder's PNG stands what it replaces (`packages/ooxml/src/placeholder.ts`). x2t copies a
PNG as it is, so after saving, the app finds it in the file, also when the picture was copied, and puts back the
original, byte by byte, or the reference.

It takes only a picture that looks exactly like the placeholder for what it carries, so a prepared one cannot show
something else in the editor than in the saved file. An address comes back only if it was in the opened file: a pasted
picture must not bring one in, because Word would load it.

So a linked picture copied into another document stays the grey box there. A PDF shows the grey box, too.

x2t can read a **TIFF**, JPEG 2000, ICO or PCX, but saves a smaller JPEG or PNG instead, at most 1200 pixels wide. So
x2t draws them first, in a small document of their own (`packages/ooxml/src/picture-previews.ts`). What it draws takes
the picture's place in the editor, with a key behind its end, and saving puts the original back for it.

If x2t fails at one of them, all of them in this file become grey boxes. A copy in another document stays the smaller
picture, there and in a PDF without the key. A TGA has no mark to know it by and becomes a grey box.

x2t also reads an Office file **inside** another one, such as a sheet in a letter, and writes it anew when saving. The
app keeps the pictures in it the same way, one level deep (`packages/ooxml/src/embedded-files.ts`), always with grey
boxes; they show only in the inner file's editor. A BMP is among them there.

Not covered: OpenDocument and RTF files. Nor is what would take too much memory, each counted for itself and unpacked:
more than 128 MB of EMF and WMF, of rare pictures, or of inner files with such pictures.

When saving, up to 384 MB of inner files get their pictures back; in copies beyond that the grey boxes stay, with the
pictures behind them. A TIFF whose list of pages never ends becomes a grey box, because x2t would follow it forever
(`packages/ooxml/src/tiff-pages.ts`).

`newKeeper` (`packages/ooxml/src/keeper.ts`, called in `apps/web/src/editor/engine.ts`) puts these steps together for
an open document. A file with nothing of this kind goes to x2t byte by byte as it is.

### Linked sheets, films and sounds { #linked-files }

Of a film or sound that is only linked, x2t saves the last part of the address (`film.mp4`), and of a linked sheet it
drops the address when opening. So before opening, the app appends a key where x2t and the engine keep it: to the
film's address, and to the sheet's `ProgID` (`packages/ooxml/src/kept-sources.ts`).

After saving, the address stands in place of the key, and the sheet is a link again; the engine writes every object as
embedded. Nobody asks for the address. As with pictures, only an address from the opened file comes back, so a film
copied into another presentation keeps only its file name, and no key (`e2e/pasted-objects.spec.ts`).

Not covered: linked objects in a .xlsx, and linked objects without a preview picture, which x2t drops.

PowerPoint knows a film by two references. Of the second one (`p14:media`) x2t writes only the relationship, to a file in
the presentation that is not there, so it gets the address, too, or in another presentation
the file name as a link.

“Insert → Image…” inserts an image from the computer at the cursor (`insertImage`): the app stores it on the server,
which answers with its name, and the image goes into DocumentUrls under this name with its server URL; then
`AddImageUrl([url])` (`common/apiBase.js`) finds the URL there and passes it on to the editor's `_addImageUrl`
(word/api.js, cell/api.js, slide/api.js), as after an upload to the Document Server (`UploadImageFiles`).

Saving maps the URL back to the name (`Shapes/SerializeWriter.js` `getImageLocal`), so that the image lands in the
file's `media/`. How the others in a session get it is described under [Collaboration](collaboration-saving.md#saving).

In the text editor the engine leaves the new picture selected, as after a click on one. Typing then only took the
selection away and dropped the letter, in a text box all of them (`common/Drawings/CommonController.js`
`applyTextFunction`).

`src/word-picture.ts` puts the cursor behind the picture first, so typing, Enter, line, page and column breaks, text
from an input method and what is pasted go on there; a section break does nothing while a picture is selected
(`word/Editor/Document.js` `AddSectionBreak`).

A paragraph pasted behind a picture joins the one it is in, and the engine then selected that picture as if it had
been pasted (`common/wordcopypaste.js` `_selectShapesBeforeInsert`); it does so now only for pictures that are all
new.

In a paragraph someone else has locked none of this is written, except for Enter: with a picture selected the engine
checks only the picture's own lock (`word/Editor/GraphicObjects/GraphicObjects.js` `documentIsSelectionLocked`).

### Pasted and dropped images { #pasted-images }

When pasted content has images, the engine locks itself, sends their addresses to the Document Server and waits for
the answer, without a time limit (`common/wordcopypaste.js` `sendImgUrls`). A dropped file it uploads there itself
(`common/editorscommon.js` `UploadImageFiles`). `src/pasted-images.ts` replaces both functions as soon as the document
is shown; before that, `sdk-all.js` would set `sendImgUrls` again.

The browser reads each image and stores it the way “Insert → Image…” does:

- **Embedded images** (`data:`), such as a screenshot, and dropped files are stored. The server takes PNG, JPEG, GIF
  and BMP; an SVG is refused, as from the menu.

  An image the browser cannot decode is not stored: the server looks only at the first bytes, and x2t gives up on the
  whole file when it meets one.
- **Images of another Schreibzeug document** are read from this server or from the blob URL of the document they came
  from.

  That URL still works after the document was closed, as long as the tab stays open and until the next document with
  images closes or the session ends (`forgetCopiedImages`).

  If such an image cannot be read or stored, a grey box takes its place, because x2t would otherwise write a reference
  to a file that does not exist.

  Every editor has this box from the start (`providePlaceholder`), so nobody in the session has to load it.
- **Images from any other address** are left out. The server never gets the address, so nobody can make it fetch one,
  and the [Content-Security-Policy](server-setup.md#hardening) keeps the browser from loading it.

  “Copy image” in a browser puts the image file next to such an address; then the file is stored. The spreadsheet
  editor would still send the address to the others, so `renameSources` replaces it first.

Reading and storing the images of one paste may take 30 seconds; what is not there by then counts as missing,
and the lock ends. The editor says why images are missing (`onImagesMissing`,
`apps/web/src/editor/use-missing-images.ts`).

Until then nothing pasted is in the document, and the engine takes no input. `src/pasting.ts` keeps this time
in the store as `document.pasting`, until the engine has put everything in place. In a shared session it first asks
the relay for the locks, once a running save is answered, for up to 10 seconds; `document.pasting` waits 2 seconds
longer. Meanwhile:

- After a moment the header says that images are being inserted and typing has to wait
  (`apps/web/src/editor/pasting-notice.tsx`). In a shared text document, what is typed anyway is kept and follows the
  pasted content (`src/held-input.ts`).

  In a spreadsheet it is kept too and then goes into the active cell, replacing what was pasted there. In a
  presentation it does not arrive.
- Content dropped meanwhile is refused. The engine checks for a running action on Ctrl+V only, but keeps one
  paste at a time (`word/api.js` `pre_Paste`), so the first would be lost and its lock would never end.
- Undo and redo do nothing. A paste opens its history step with Ctrl+V; without that step, the engine would put the
  content into the one before, which may already be sent, so the others would never get it.
- “Insert → Image…” waits, because `AddImageUrl` does nothing during an action, without saying so.
- Leaving the editor within the app waits as well, says so, then saves
  ([Leaving the document](collaboration-saving.md#leaving-the-document)). If that takes too long or fails, a dialog asks. If
  the engine has failed, nobody has to wait for the pictures.

  Closing the tab warns.
- When the connection is lost, the spreadsheet editor would drop the whole paste, text included
  (`cell/view/WorksheetView.js` `setSelectionInfo`). So its paste waits for the connection, for up to another
  30 seconds; after that the editor says that nothing was pasted.
