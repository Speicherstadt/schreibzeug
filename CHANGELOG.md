# Changelog

What changed for people who use or run Schreibzeug, newest first. Images:
`tristanteu/schreibzeug:<version>` on Docker Hub (also `ghcr.io/speicherstadt/schreibzeug`);
installers: the [releases](https://github.com/Speicherstadt/schreibzeug/releases). How to update:
[installation](https://schreibzeug.app/installation.html#updates).

## Unreleased

- **Signing, recognizing text and restoring while others have the file open**: the new version now stays the newest, and
  everyone who is connected gets it with a note. Before, the next automatic save of someone else replaced it, for
  example a digitally signed PDF by one without the signature. If someone else has changed the PDF meanwhile, signing and
  text recognition now say so instead of saving without the change. A signed PDF that was changed can be signed again
  without everyone closing it first. Over the API, saving without a session and restoring answer 409 `not_all_saved`
  while someone's change is not saved yet: try again after a few seconds.
  Rows an assistant adds (`append_rows`) no longer replace what someone saved meanwhile: the assistant is told and can try
  again.
- **Old tabs**: a copy from a tab that lost its connection no longer replaces a version that came from elsewhere since,
  nor text that others had saved before the shared session ran out after an hour.
- **Signature requests, reason for declining**: whoever asked for the signature now sees the reason, in the list of
  requests and in the API (`declineReason`). The dialog to decline says who can read it. Reasons given before this
  version stay hidden, because the dialog did not say so then.
- **Several files at once**: in a folder you can select several entries (boxes, Shift and a click, Ctrl+A, a long press
  on a phone) and move them, download them one by one or put them into the trash together. If some fail, the message
  names them and why; the others are done. You can also drag rows onto a folder, and a right click or Shift+F10 on a row
  opens its menu ([files](https://schreibzeug.app/files.html#selection)).
- **Text files, changed by someone else meanwhile**: the question now says that loading the new version loses your text,
  and so does the button ("Discard and reload"). The highlighted button is "Save as copy", which loses nothing.
  If the new version cannot be loaded, your text now stays. Before, it was gone as well.
- **Text files, restoring a version**: what you typed just before is now saved first and stays under "Versions". If it
  cannot be saved, nothing is restored. Before, it was gone without a word.
- **Leaving a folder while something still runs**: if moving, deleting, copying, downloading, renaming or creating
  fails after you have gone to another folder, the list you are in says so, or the next one you open. A single download
  now arrives even if you have left the folder. Before, both were lost without a word.
- **Uploads, going elsewhere meanwhile**: if files could not be uploaded, the list you are in says so, or the next one
  you open, also if you have left the folder. Back in the folder you see again how many are left. The browser or the
  desktop app asks before the tab or window closes while something is being uploaded. Before, all this happened without a
  word. A second upload no longer removes the messages of the first. If a folder was dropped, or a file was moved or
  changed meanwhile, the message says that it could not be read instead of that the server cannot be reached.
- **Desktop app on Windows**: dragging rows in the list and dropping files on a folder should now work in its window;
  Tauri's own drop handler blocked both.
- **Text typed just before the connection broke**: in a document, sheet, presentation or PDF, it is now saved once the
  connection is back, also if everything before it had already been saved. Before, the server refused that save if nobody
  else was in the file, and the text was only in the open tab. It can still refuse it if someone else saved the
  newest version or has changed the file since, or if it has been opened for editing elsewhere since; then download your
  copy.
- **Large pastes with several people**: when the change log of a file is full, for example after pasting 50,000 cells,
  what you pasted last stays in the file and everyone goes on with it. Before, it was only in an older version as soon as
  someone else saved, and nobody was told. What the others had not sent by then, such as text in an open cell, is not
  saved, and their editor says so. If someone else has just changed something, your editor says that it could not save,
  and to download a copy.
- **Undo while someone else is disconnected**: if you undo something while another person's connection is down, it no
  longer comes back into the file with them. Their editor now asks them to reload. Before, this could happen if what you
  undid had been sent together with something that stayed, and both of you saw "Saved".
- **Who is in the file**: the top of the editor shows who else has the document, spreadsheet, presentation or PDF
  open, with initials in the color of their cursor. A click opens the list of names; an eye marks people who can only
  view ([collaboration](https://schreibzeug.app/collaboration.html#names-over-the-cursors)).
- **Joining an open file**: the server takes your id and name from your account only and ignores everything else an
  editor sends about its user.
- **File lists, messages**: a message above a list no longer pushes the rows down, so a second click does not hit another
  row. It lies at the top of the page instead and stays there while you scroll, confirmations too. An alert covers the
  search field until you close it.
- **Accounts, long lists**: what worked at an account far down the list (locked, unlocked, made admin, deleted) is now
  shown for a few seconds at the top of the window, and no row moves for it. Before, it stood above the list, out of
  sight.
- **Without the server or a network**: after more than five minutes in a document, "Back" now leads to the folder.
  Before, the document stayed open without a word, or an English error page took the place of the app. If a page
  cannot open, it now says why, with a button to try again, and tries by itself once the network is back. If a part of
  the app is missing, as after an update of the server, the button reloads it.
- **Messages when something fails in the editor**: saving, PDF, mail merge, signing, e-invoice and text recognition now
  say in plain words whether the server cannot be reached or something went wrong in the editor. Before, they showed
  technical text such as "Failed to fetch". "Select recipients" also says when the spreadsheet is damaged or the file
  is gone from the computer, and offers another try when a folder does not load.
- **A file that does not open**: the editor and the page to sign now say in plain words why, and what to do: the
  server cannot be reached, something did not load, or the file may be damaged or protected with a password. Before,
  they showed technical text. Without a connection, the file could stay at "Opening …" forever, and a PDF that needs a
  password for a minute.
- **Server updates with open documents**: before it stops, the server has the open editors save, for five seconds at
  most, and then closes the database. Before, it hung as long as a document was open, until Docker killed it after ten
  seconds. The status line says "Server startet neu …" until the editor is connected again. Without Compose, stop the
  container with `docker stop`, not `docker rm -f` ([updates](https://schreibzeug.app/backups.html#updating)).
- **Server start**: if the database is still locked for a moment, for example by the old server after a restart, the new
  one now waits for up to five seconds. Before, it stopped at once with "database is locked".
- **Spreadsheets, two people in one cell**: if someone else has just finished a cell and you type in it before you see
  their value, both of you now see theirs, and so does the file. Before, you kept seeing different values, and the
  saved file could hold either.
- **Spreadsheets, inserting or deleting rows and columns together**: a cell that someone else opened at the same moment
  without changing it no longer stays locked for you. Before, what you typed there next was dropped without a word.
- **Spreadsheets, undo with several people**: if someone else is typing in a cell you undo, nothing is undone and the
  editor says so; once they are done, undo works. Before, you kept seeing different values.
- **Still locked after a break in the connection**: if someone else left a cell, paragraph, shape or PDF annotation while
  your connection was gone for a moment, you can change it again. Before, it stayed locked for you until you reloaded.
- **Spreadsheets, sheets with several people**: adding, renaming or deleting a sheet while someone else's new sheet is
  still being saved now waits for it and then works for everyone. Before, it was lost without a word. If it takes
  longer than ten seconds, the editor says so, and the name you typed stays in the dialog. It also says so if the file
  protects its sheets against renaming and deleting.
- **Spreadsheets, pivot tables with several people**: creating one while someone else has the spreadsheet open closes
  the dialog again. Before, the dialog said the range needed headings although the table was there, and another click
  made a second one.
- **Spreadsheets, renaming a sheet that someone else deletes**: the dialog now says that the sheet has been deleted.
  Before, it jumped to another sheet, and "Rename" changed that one.
- **Spreadsheets, undoing inserted and deleted rows and columns with several people**: undo now restores each value in
  its own cell, also when you undo several steps or someone else inserts or deletes rows meanwhile. Before, an old value
  could land in a cell next to it, over what was there, without a word. For several steps it was enough that someone else
  had the spreadsheet open. If someone has deleted cells of a step, undo leaves that step as it is. A spreadsheet changed
  this way may still hold the wrong value.
- **Desktop app, closing and changing the folder**: what you typed last is in the file when you close a window, quit
  the app or show another folder, on macOS also by opening a file from the system. Before, what you had typed since the
  last save was lost without a warning. If saving fails, or if text still waits for you to sign in again, the window asks
  whether you want to stay. If nothing answers, the app still ends within about ten seconds.
  The last words can still be missing then, if you quit from the Dock on macOS, or if the computer shuts
  down ([desktop app](https://schreibzeug.app/desktop.html#files-on-this-computer)).
- **Signed out while a text file had unsaved text**: the sign-in page now says so, and that it comes back if you sign in
  with the same account and keep the page open. In Kontext, the module stays marked as unsaved until the text is saved;
  before, the mark went away. Signing out in Kontext drops the text, as signing out in Schreibzeug already did.
- **Unsaved text in a text file after signing in again**: if you may only view the file by then, a message says that the
  text could not be kept. Until the file is open again, the browser warns before you close the tab, not only on the
  sign-in page.
- **Questions that come up while you are typing**: typing on no longer answers them. Before, the space bar, or Tab and
  Enter in a sheet, could press a button, for example "Save as copy" when someone else had saved a text file, or "Allow"
  when an assistant asked to change the document. To answer with the keyboard, stop typing for a moment, then press Tab;
  letters and digits never answer. If you were typing in a field, such as the file's name, you can go on there after you
  answer or close the question. Before, if you clicked in or beside the question in Chrome, Edge or the desktop app, the
  field looked active but took no keys until you clicked it again.
- **Desktop app, no permission or no space**: if a folder is read-only, a folder or file must not be read, another
  program has a file open, or the drive is full, the message now says so. Before, it said "Internal error", and a folder
  you may not read looked empty. On a full drive, "Make a copy" no longer leaves half a file
  ([desktop app](https://schreibzeug.app/desktop.html#files-on-this-computer)).
- **Desktop app, without the first window**: if you closed it and another window is still open, "Choose folder…" and
  "Connect to server…" open it again. Before, choosing a folder ended the app, and "Connect to server…" did nothing.
- **Signature requests, log and audit report**: a request now has a log of who opened the link, signed or declined,
  when and over which state of the PDF; only the owner sees it. It stores IP addresses only if you turn that on
  (`SCHREIBZEUG_SIGNING_LOG_IP`). The signed PDF ends with an audit report made from it, without IP and email
  addresses. A PDF that was digitally signed before is left as it is and gets the report as a second file. Open
  requests go on and get theirs as a second file too.
- **Signature requests, links by email**: if you enter a mail server (`SCHREIBZEUG_SMTP_URL`, `SCHREIBZEUG_SMTP_PASSWORD`,
  `SCHREIBZEUG_SMTP_FROM`), Schreibzeug sends everyone with an email address their link to sign, and whoever asked never
  sees it. The list says whether the mail server took each email, and can send it again. Without these settings
  nothing changes, and inside Kontext neither
  ([how to set it up](https://schreibzeug.app/server-setup.html#email)). In the API, `token` is `null` for a link sent this way.
- **Signature requests on a phone**: with text at 200 % nothing sticks out of the dialog any more, and long names
  without a space wrap on the page to sign.
- **Signature requests for Kontext and other programs**: the API reads one request (`GET /signature-requests/:id`) or
  a person's newest 100 (`GET /signature-requests`), with links, state and deadline, but not with a read-only
  token. Inside Kontext's window, Schreibzeug tells Kontext the id of a new request, so that Kontext can send the links
  by email once it supports that.
- **PDF signatures, security**: the library that signs and checks them is updated to node-forge 1.5.0, a
  security release.
- **PDF signatures, large files**: checking the signatures of a large PDF takes a fraction of the time, and the page
  and the server go on working meanwhile. In the browser this needs HTTPS.
- **Certificate files with very many iterations**: a PKCS#12 file (.p12, .pfx) that asks for more than 1,000,000
  iterations to derive its key is now refused. Export it again with fewer, for example with the default of OpenSSL.
- **Damaged and unusual files**: reading an Office file or the signatures of a PDF, over MCP, for mail merge or for an
  e-invoice, now takes time in proportion to its size, also if many parts of it have no end or a line is very long. A
  file whose zip archive names the same content many times, or more than 65,535 parts, counts as damaged. Over MCP,
  lists are indented by at most eight levels, as in Word, and empty rows of a sheet are left out. A PDF that names far
  more objects than it holds is not signed.
- **Documentation in German**: the home page, the overview and "Hosted or with a partner" are now in German too,
  at [schreibzeug.app/de/](https://schreibzeug.app/de/).
- **Opening a folder**: its name stands above the list at once when you open it from a list, the path or the
  search. Before, "Ordner" stood there for a moment until the folder had loaded.
- **Files without a network**: a folder, *Recent*, *Shared with me*, the trash, the search, the versions and the
  dialogs for sharing, deleting an account, choosing mail merge recipients and requesting signatures now say that the
  server cannot be reached, and load by themselves once the network is back. Before, most of them stayed at "Lädt …",
  and sharing looked as if nothing was shared. The search no longer shows the hits of the term before.
- **SVG pictures**: icons and other SVG pictures of an opened document, sheet or presentation now show in the
  editor, in the PDF and in print. Before, they were missing in the editor and a black area in the PDF. You see the
  PNG that Office stores beside the SVG; both stay in the file unchanged.
- **Text documents and presentations, saving while a font loads**: when the font for text you typed or pasted arrives
  during a save, the editor no longer says "Gespeichert" before that text is in the file. Before, closing
  the tab right then lost it without a warning. In a PDF form field, the first character counts as not saved
  while its font loads, too.
- **PDFs, umlauts from other programs**: saving no longer garbles umlauts in the title and author of a PDF, in
  the names on notes, in page labels and in the hints of form fields ("Cärl" became "CÃ¤rl", and worse with
  every save). Some encrypted PDFs no longer opened after saving; they do now. Files that are already
  garbled stay as they are.
- **PDFs, low form fields**: you can type into a multi-line field that does not scroll even if its font is
  higher than the field. Before, it stayed empty. What needs a second line that does not fit is still refused.
- **PDFs, comments with several people**: when two people write the first comment on the same shape, highlight or
  text box at the same moment, both stay for everyone and in the file, the later one as a reply. Undoing or
  deleting one of them leaves the other. Before, each person saw only their own and the file kept only one.
- **PDFs, comments on empty notes**: a comment on a note that has no text yet, for example from another program, or on
  a shape or highlight that has only answers, now reaches the others with its text, and stays after their reply.
  Before, they saw it empty, and replying deleted the text, also in the file. When two people comment on such a note
  at the same moment, both comments stay.
- **PDFs, names on comments**: the first comment on a note, highlight or shape that someone made in another program is
  now saved under the name of whoever wrote it. Before, the file kept the other person's name on it. A PDF has room for
  one name per note or shape, so the earlier one is replaced; comments already saved keep the name they have.
- **PDFs, saving a signed one**: a signed PDF can be changed and saved again, also one with a signature field nobody
  has signed yet. Before, saving often failed with “WriteToBinary is not a function”. The signatures stay in the file
  but no longer cover all of it, or are invalid after a redaction; above the pages none shows as valid. A signed PDF
  you have not changed is downloaded and saved unchanged, so its signature stays valid.
- **PDFs, a signed one open for several people**: when someone else changes it, the notice above the pages says so for
  everyone right away. "Digital signieren" no longer signs it without their change; the message says how to sign the
  new state.
- **PDFs, requesting signatures**: a person's email address is now optional, for example for a customer who signs
  on your device. An address you do enter still has to be a valid one.
- **Signing in again after the session ended or you signed out**: if the server refuses a change you made before,
  such as a new folder on a slow connection, only after you have signed in again in the same tab, you stay signed
  in. Before, the sign-in page opened once more.
- **Word files with text boxes**: Claude and the e-invoice dialog now read the text beside a text box, for example an
  invoice number, and the text in the box once. Before, the text beside it was missing without a word, and the
  text in the box could come twice.
- **E-invoices, address in a text box**: the dialog also finds the buyer when the text box with the address sits at
  the paragraph with the invoice number, if the letter names the seller and the dialog finds no other address in it.
- **E-invoices, clearer dialog**: when no totals are shown yet, it says what they need. The message about a VAT rate
  that can't be read gives an example, and the button under the items says “Add item”. Screen readers say which item
  was removed and how many are left.
- **E-invoices in English**: the dialog says what is missing, and the units, in the interface's language. Before, they
  were always in German.

**Upgrading:**

- Make a [backup](https://schreibzeug.app/backups.html#backing-up) first. On the first start the database gets the log
  of signature requests (migration 0013) and a column that says whether the owner may read a reason for declining
  (migration 0014) and a table for the emails with links (migration 0015), and never goes back.
- The server now stores who opened a link to sign, signed or declined, and when, until the file is deleted for good.
  Check whether your privacy notice covers that
  ([what to name](https://schreibzeug.app/server-setup.html#signing-privacy)). The log holds IP addresses only
  with `SCHREIBZEUG_SIGNING_LOG_IP=true` ([what it does](https://schreibzeug.app/server-setup.html#signing-log-ip)).
- Links to sign go out by email only once you set the three `SCHREIBZEUG_SMTP_*` settings. With `deploy/`, take the new
  `compose.yaml`, or they do not reach the server. Then name the mail provider in your privacy notice.
- **No more empty PDFs**: if the server answers with an error for the fonts of a PDF, for instance while it restarts
  behind a proxy, the editor now says so and makes no PDF. Before, text was missing in it without a word, often all of
  it. This goes for downloading as PDF and PDF/A, printing, the archive, e-invoices and assistants (`export_pdf`). The
  next try loads the fonts again. Without a network a PDF now works if the browser still has the fonts of its text.
- **Desktop app, a new file with the name of a deleted one**: a window that still has the deleted file open no longer
  saves over the new one. It says at once that its file no longer exists (Markdown and text files: with the next save)
  and keeps the text to download. A file deleted while it was being saved stays deleted.

## 0.1.41 – 2026-12-26

- **Longer breaks in the connection**: an open document, sheet, presentation or PDF connects again after a break of up
  to about 90 seconds, such as a server update, and saves what you typed before. Before, it gave up after a few
  seconds and went on saying "verbindet neu". If it does give up now, it says so and, if something is not saved,
  tells you to download a copy before you reload. What stands in an open PDF field or cell is in that copy too.
  Text sent just as the connection breaks no longer appears twice.
- **Collection of unused blobs**: one blob that cannot be deleted (for example after a backup was
  restored with another owner) no longer stops the whole run; every failure is logged by name. Temporary
  files of a save that was cut off (`blobs/.tmp-…`) are removed once they are over an hour old. Before, the
  run ended at the first error every six hours, and those files stayed for good.
- **Saving a file again while unused bytes are cleaned up**: When the server removed unused bytes (every six
  hours) just as the same bytes were uploaded or saved again, the new version could lose its content and
  open with an error. The cleanup now leaves bytes that were stored again in the meantime.
- **Commenting together**: when two people comment in the same paragraph of a text document at the same moment,
  its text no longer appears twice. The second comment waits briefly until the first one is in. Undoing a comment
  also leaves the text alone if someone else has commented, written or formatted there since.
- **Headers in the mobile view**: switching a text document to the mobile view while you edit a header or footer
  no longer breaks the editor; the cursor goes back into the text. The mobile view does not show headers and
  footers, so "Kopfzeile bearbeiten" and "Fußzeile bearbeiten" are greyed out there, and undo or a search no longer
  lets you type into one unseen.
- **Fonts that never arrive**: if the request for a font gets no answer, documents, spreadsheets, presentations
  and PDFs take your typing again after about 25 seconds, with everything you typed meanwhile. Before, they took
  no more keys until you reloaded, and that text was lost. A font that is only slow still loads.
- **Leaving right after typing**: what you typed last is no longer lost when you leave a document, sheet,
  presentation, PDF or text file at once, also with the browser's back button. The editor saves first and asks
  only if that fails or takes long.
- **Access changed while a file is open**: if you may now only view a document, spreadsheet, presentation or PDF
  you have open, it opens again for viewing by itself and says why. If you may no longer open it, it stays on
  the screen so you can download a copy, without the buttons for editing. Before, it only asked you to reload.
- **Tables on a phone**: dragging a handle of a table in the mobile view changes only that column or row in
  the document. Before, the whole table became about half as wide, and a row with much text several times as
  high.
- **Several font sizes selected**: "Schrift vergrößern" and "Schrift verkleinern" change each size on its
  own in text documents and presentations, in steps (11, 12, 14 …), and the toolbar shows "–". Before, all
  of the text got the same size.
- **Editing together**: when one person deletes a paragraph of a text document while another joins it with the
  next one, the next one's text stays and both can go on. Before, one editor silently took no more input, and
  saving there wrote an empty file. An editor that breaks down while it takes in the others' changes now says so
  and saves nothing.
- **PDFs, saving right after typing**: text you type or paste in a script whose font still loads, such as
  Chinese, Japanese or Korean, is no longer lost when you save at once. Saving waits for it; if the font
  does not come within half a minute, the editor says that the file is not saved.
- **PDFs, text boxes for other programs**: the text of a text box stays in the file for programs that list
  comments, also when another person saves, and undo changes it there, too. Several lines no longer stick
  together.
- **PDFs, typing into a text box together**: every key counts, also on a slow connection. Before, letters went
  missing while someone else had the PDF open. When someone else changes or deletes the text box meanwhile,
  what you are typing stays.
- **PDFs, clicking on right after pasting**: text in a script whose font still loads goes into the field you
  pasted it into, no longer into the one you clicked next.
- **PDFs, pasting into a field with a character limit**: text that is too long keeps its beginning, as when
  typing. Before, the beginning was cut off.
- **PDFs, emoji in form fields**: emoji and rare Chinese characters stay what they are when you leave the
  field, also in the file. Before, each turned into a wrong character.
- **E-invoice from a document**: "§ 19 Abs. 1 UStG" is recognized as a small business, so the dialog no
  longer starts with 19 % VAT. A note that § 19 UStG does not apply is no longer taken for one.
  A VAT amount under "U.St.-Betrag", "VAT-Betrag" or "zzgl. USt-Betrag" is no longer taken as the price.
- **Text files and notes, session ended**: text that is not saved yet is no longer lost when you have to sign in
  again. It is back in the editor after you sign in in the same tab, and is saved then. It is dropped if
  someone else signs in or you sign out yourself.
- **EMF and WMF pictures**: documents, sheets and presentations with such a picture, often drawings, logos
  and formulas from older versions of Office, open and can be saved. The editor shows a grey box in its
  place; the picture stays in the file unchanged.
- **Linked pictures**: documents, sheets and presentations with a picture that is only linked from the web
  open. The editor shows a grey box in its place and never contacts the other server; the link stays in the
  file when you save.
- **PDFs, pages and open form fields**: a page that is deleted, added, turned or moved while you fill in a
  form field changes for everyone and in the file. If someone deletes the page you are typing on, your
  text is kept and is back for everyone when they undo it. A signature you put in and redactions you
  apply while a form field is open reach the others too.
- **Presentations, comments with several people**: when two people delete different comments of a slide at
  the same moment, the other comments stay in the file. Undoing your own comment no longer removes someone
  else's.
- **Presentations, moving slides with several people**: a slide that two people move at the same moment is
  there once, where the later one put it, also after undo. Before, it was there twice.
- **Spreadsheets, short break in the connection**: if the connection broke for a moment just as someone else entered
  something, nothing you typed afterwards reached the others or the file, although it said "Gespeichert", and you no
  longer saw their entries. Now both go on.
- **Designs of presentations**: the pictures of "Klassisch", "Grünes Blatt", "Linien" and "Safari" are saved
  with the presentation and shown in a PDF. Before, they were gone when it was opened again.
- **TIFF and other rare pictures**: they stay in documents, sheets and presentations as they are, also in a sheet
  inside a document. Before, a TIFF was saved as a smaller JPEG, a PICT was lost, and a file with a HEIC or
  Photoshop picture did not open. The editor shows a TIFF, and a grey box for formats it cannot read.
- **Linked sheets, films and sounds**: the address of the file stays in documents and presentations when you save.
  Before, only the file name was left of it, or nothing. Schreibzeug never contacts that address.

## 0.1.40 – 2026-12-25

- **Editing together**: what you type while someone else edits the same document or presentation is no
  longer dropped, everyone sees the lines in the same order, and two replies written to one comment at
  the same moment both stay. What you typed into a cell stays when the connection breaks for a moment.
  Undo takes back only its own step and never what someone else wrote, saving goes on after it, and
  whoever joins then sees everything. After a restart of the server, documents that were fully saved go
  on too, and "Gespeichert" no longer shows while the newest version still holds what was undone. Rare
  gaps remain: copies can still differ until you reload, above all when people start in the same
  paragraph at the same moment, or when a connection breaks just as someone undoes, saves or leaves a
  cell ([collaboration](https://schreibzeug.app/collaboration.html)).
- **When something fails, the editor says so**: if the editing engine breaks down, it stops saving
  instead of overwriting the others' work, and offers a copy to download. The reason why something is
  not saved, not downloaded or not copied is there in full. A font that does not load no longer blocks
  typing.
- **PDFs**:
  - New: Ctrl+F and "Suchen" find text, links open, and people who may only view see changes as they
    happen.
  - On a phone you can type into form fields and text boxes, and opening the comments no longer closes
    the editor.
  - Form fields: copying, pasting several lines, Tab, Enter and input methods work without losing text.
    When several people fill in a form together, every key and every click on a box counts, also over a
    slow connection. In the same field, whoever is typing keeps their text.
  - When two people append a PDF at the same moment, all pages are in the file, and undo takes back only
    your own. The editor keeps working when someone undoes a page that another person removed or moved.
  - Comments from other programs show in full and survive saving; deleted ones stay deleted; replies
    keep their order. Replies that were saved twice before stay in the file.
  - PDFs that did not open because a shape or a note in them was incomplete now do.
- **Signed by the server**: after each signature through a link the server signs the PDF, so that a later
  change shows. Nothing needs to be set up
  ([certificate](https://schreibzeug.app/installation.html#signing-certificate)).
- **Signing with your own certificate** ("Digital signieren …") makes a PAdES signature with the whole
  chain. It takes RSA certificates from authorities with an EC key and passwords with umlauts. The
  signature always lands in its own field, even in a PDF prepared to misplace it.
- **Text documents**: comments between paragraphs, without selected text or in an empty place stay after
  saving. Text typed or pasted after inserting a picture comes behind it, without a missing first letter.
  LibreOffice opens files with a comment in a header, footer or note, which it refused before.
- **Sheets**: nothing you type is lost after using the formula bar or while a font loads, and emoji typed
  into a cell stay. Whoever starts typing in a cell first gets it; the other person's
  entry disappears at once, and both see the same value. A cell has room for only one comment: a second
  one is refused with a message, and when two people comment at the same moment, the second becomes a
  reply. "Speichern", Ctrl+S and downloading take along what is typed in a cell not left yet.
- **Presentations**: a slide keeps its comments when you move it. A double click on "Präsentieren" or
  holding Enter no longer skips slides.
- **OpenDocument** (.odt, .ods, .odp): headers and footers of each section, comments from LibreOffice,
  comments on slides, and emoji survive opening and saving, and an .odt with a drop-down list opens again
  after saving. **What an earlier version already lost or garbled does not come back.** Comments in text
  boxes, and in headers and footers of some documents with several page styles, are still lost; replies
  become comments of their own, and "Erledigt" is not kept. Different headers or footers on left and
  right pages still come out wrong.
- **Pictures**: pasting a picture or dragging a file into a document works. Documents with SVG or BMP
  pictures can be saved, and pictures of an opened file are no longer black in the PDF and in print.
- **E-invoices from a document**: a price or tax rate that is unreadable or contradicts the total is
  asked for instead of guessed; before, it could count as 0, and a gross price as net. Prices and
  quantities keep all their decimals, up to six. A missing entry is marked at its field.
  An invoice number without any digit is no longer taken over; enter it by hand
  ([e-invoices](https://schreibzeug.app/e-invoice.html)).
- **On a phone**: in the mobile view, font size, indents and tables get into the document with the right
  measures. Before, making text smaller there made it larger; documents changed that way keep the wrong
  values. Opening the comments of a presentation no longer freezes the page, and menus and dialogs stay
  inside the screen.
- **Accounts**: admins delete an account in the settings under “Accounts” and either transfer its files
  to another account, with versions, shares, links and signature requests, or delete them for good at
  once ([accounts](https://schreibzeug.app/accounts.html#deleting-an-account)). Backups made before
  still hold the account.
- **Trash**: entries are deleted for good one by one ("Endgültig löschen") or all at once
  ("Papierkorb leeren"), or by the server after a number of days, if you set `SCHREIBZEUG_TRASH_DAYS`
  ([files](https://schreibzeug.app/files.html#trash)).
- **Files and settings**: without a network every action says at once that the server cannot be reached,
  and nothing is sent later by itself; only the editor goes on trying to save. Saving right after a change
  makes one version, not two. A file that stays open for days can still be opened by others. Names in the
  file list show at every width, and the browser tab names the page or file.
- **Reading only**: whoever may only view a file, or looks at an older version, reads its comments and
  switches between sheets.
- **Keyboard, screen reader and contrast mode**: the shortcuts the menus name also work in sheets,
  presentations and PDFs. Shift+F10 opens the context menu everywhere, and F6 leads out of the document in
  small windows and notes too. After a menu, a dialog or a button, typing goes on where you were. Copy and
  cut in the menus fill the clipboard. More messages are read out, and in the system's contrast mode you
  see what is selected.
- **Assistant (MCP)**: a tool reports success only for what is really in the document. A request that was
  withdrawn or timed out before it began no longer changes it, and the assistant leaves a cell alone while
  someone types in it. "Find and replace" takes every text literally: `^p` or `^t` are no longer special
  characters ([MCP](https://schreibzeug.app/mcp.html)).
- **Look**: checkboxes, date fields, lists and scrollbars follow the light or dark theme, text fields have
  a visible border, and in Safari Schreibzeug has its own icon on the Home Screen or in the Dock.
- **Security**: someone allowed to edit a file can no longer keep the server so busy that everyone else has
  to wait. Whoever may only view a sheet can no longer loosen the locks others hold on its cells.
- The engine is Euro-Office 9.3.10; dependency updates (Bun 1.5 in the image).

**Upgrading:**

- Make a [backup](https://schreibzeug.app/installation.html#backups) first. On the first start the
  database gets two columns (migrations 0011 and 0012), and never goes back: to return to 0.1.39, restore
  the backup.
- Afterwards, reload tabs that were open during the update. Until then the server can refuse to save from
  them, with a message, and the fixes for undo do not work there. Every browser loads the editing engine
  once again (about 15 MB compressed).
- Without a certificate of your own, the server makes one on its first start to sign PDFs with,
  `signing-certificate.p12` in the data folder. It holds the private key and belongs in the backup; the
  backup script takes it along.
- All new settings are optional: `SCHREIBZEUG_TRASH_DAYS`, `SCHREIBZEUG_SIGNING_P12` and
  `SCHREIBZEUG_SIGNING_PASSWORD` for a certificate of your own (RSA), and `SCHREIBZEUG_TSA_URL` for a
  timestamp; while that service does not answer, no one can sign through a link. With `deploy/`, run
  `git pull`: only the new `deploy/compose.yaml` passes them on from `deploy/.env`.
- **Check whether `deploy/.env` already has one of them.** So far they did nothing there; now they count:
  - `SCHREIBZEUG_TRASH_DAYS`: within about six hours the server deletes for good, in every account,
    whatever has been in the trash for longer, also from before the update. The app does not announce it.
  - `SCHREIBZEUG_SIGNING_P12`: the server does not start if it cannot read the file, if the password is
    wrong, or if only the password is set. Also uncomment the file's line under `volumes` in
    `deploy/compose.yaml`. The backup does not contain this file.
- Behind your own nginx add `proxy_read_timeout 150s;` and reload it
  ([reverse proxy](https://schreibzeug.app/installation.html#behind-a-reverse-proxy)), otherwise an open
  document loses its connection after 60 seconds without typing. With the Caddy from `deploy/` there is
  nothing to do.
- From 0.1.35 to 0.1.39, a password changed without a network could later be set to what was in the field
  at that moment. Whoever cannot sign in since then gets a reset link from an admin; for the only admin,
  see [accounts](https://schreibzeug.app/accounts.html#for-administrators).

## 0.1.39 – 2026-12-20

- Desktop app: the AppImage carries its icon where the
  [AppImage catalog](https://appimage.github.io/Schreibzeug/) looks for it.
- Dependency updates.

## 0.1.38 – 2026-12-18

- Desktop app: its own start page, dialogs, error messages and the macOS menu are in English,
  unless the system is in German (before: German only)
  ([desktop](https://schreibzeug.app/desktop.html)).

## 0.1.37 – 2026-12-18

- Desktop app: the AppImage names search words and office categories for the AppImage catalog and
  software centers.

## 0.1.36 – 2026-12-18

- Desktop app: the AppImage carries a description, screenshots and links for the AppImage catalog.

## 0.1.35 – 2026-12-16

- **Signatures from others**: the owner of a PDF asks up to ten people to sign it, "Kommentieren →
  Unterschriften anfordern …". Each signs through a link without an account, in the fields set for
  them, or declines, which ends the request; if the owner chooses, one after another. Schreibzeug
  sends no mail: the owner passes the links on. When all have signed, the result is a new PDF
  beside the original ([PDFs](https://schreibzeug.app/pdf.html#signatures-from-others)).
- **Signing on this device**: "Hier unterschreiben lassen" opens a person's link in a new tab, to
  hand them your tablet or phone
  ([PDFs](https://schreibzeug.app/pdf.html#signing-on-this-device)).
- **Several digital signatures**: a signed PDF can be signed again, and the earlier signatures stay
  valid ([PDFs](https://schreibzeug.app/pdf.html#digital-signatures)).
- **Install as an app**: Schreibzeug from your server installs from the browser, in its own window
  with its own icon; it does not work offline
  ([installation](https://schreibzeug.app/installation.html#install-as-an-app)).
- **Searching and sorting**: a search field finds files and folders by name (key `/`); the file
  list sorts by name, date and size. Download and "Kopie erstellen" are new in the list; with
  rename, move, versions and trash they are in the "…" menu of each row
  ([files](https://schreibzeug.app/files.html#file-list)).
- **Versions** name who saved them, and "Ansehen" opens an older one read-only before you restore
  it ([files](https://schreibzeug.app/files.html#versions)). Versions saved before the update have
  no name.
- **Backup while the server runs**: `bun apps/server/src/backup.ts /data/backup` in the container
  ([installation](https://schreibzeug.app/installation.html#backups)).
- **Health check**: `/api/health` checks the database and the data folder and answers 503 with what
  failed, so the container turns unhealthy when one of them does
  ([installation](https://schreibzeug.app/installation.html#health-check)).
- **Content-Security-Policy**: the server sends it, with `nosniff` and `Referrer-Policy`, whatever
  proxy is in front; of these headers `deploy/Caddyfile` now sets only HSTS
  ([installation](https://schreibzeug.app/installation.html#hardening)).
- **Errors in the interface's language**: with the interface in English, the server's messages show
  in English too (a few, such as a name with a forbidden character, stay German), and a copy is
  named "(Copy)". The API's expected errors now carry a `code` (a request that fails validation
  has only its message); `message` stays German.
- **Shared editing survives a server restart**: the changes of an open session are written to the
  database as they come. After a restart, open editors reconnect and go on instead of reopening
  the document, and changes no saved version holds yet are not lost.
- **Accounts**: everyone with a password changes it in the settings; that signs out their other
  devices, personal access tokens stay valid. The first account of a server is admin: admins see
  “Accounts” in the settings, lock and unlock accounts (a locked account is out everywhere, also
  with an access token or through Kontext), pass on the admin role and make a link to reset
  someone's password, which they pass on themselves; it works once and for 24 hours.
- **Image for arm64**: `tristanteu/schreibzeug` runs on ARM servers and on a Raspberry Pi with a
  64-bit system, without emulation. Docker picks the right one; nothing to change.
- **On a phone**: signing out is in the menu behind your initials, at the top.
- **E-invoices** are checked for more: a VAT ID without its country prefix and required fields of
  control characters only are refused. The XML is now written by `@speicherstadt/einvoice`, as in
  Haben: it names the business process (BT-23), and without an IBAN it carries no payment
  reference (BT-83), also from the MCP tool `einvoice_xml`
  ([e-invoices](https://schreibzeug.app/e-invoice.html)).
- **Fixes**: a tab from an earlier session no longer marks a new shared session as saved; autosave
  waits while you type in a form field of a PDF; in Firefox the name box of a spreadsheet keeps the
  focus, and in Firefox and Safari the filter button opens its dialog; copy buttons say when
  copying failed.
- Desktop app: security fixes in serde_json
  ([RUSTSEC-2026-0649](https://rustsec.org/advisories/RUSTSEC-2026-0649.html),
  [RUSTSEC-2026-0650](https://rustsec.org/advisories/RUSTSEC-2026-0650.html)).

**Upgrading:**

- Make a backup first,
  [with the server stopped](https://schreibzeug.app/installation.html#with-the-server-stopped):
  0.1.32 has no backup script yet. On the first start the database is brought up to date
  (migrations 0006 to 0010: tables for signature requests, the author of each version, open
  editing sessions, admins) and never back: to return to 0.1.32, restore the backup.
- The update makes the oldest account of the server admin. To have someone else as admin, that
  admin passes the role on in the settings.
- With `deploy/`: after `git pull`, restart Caddy, so that it reads the new `Caddyfile`
  (`docker compose -f deploy/compose.yaml up -d --force-recreate caddy`).
- Your own reverse proxy passes `Content-Security-Policy`, `X-Content-Type-Options` and
  `Referrer-Policy` through instead of replacing them
  ([installation](https://schreibzeug.app/installation.html#behind-a-reverse-proxy)).
- Every browser loads the editing engine once again (about 15 MB compressed).

## 0.1.34 – 2026-12-16

Tagged only; no image or release was published. Its changes came out with 0.1.35.

## 0.1.33 – 2026-12-16

Tagged only; no image or release was published. Its changes came out with 0.1.35.

## 0.1.32 – 2026-12-07

- **Sign-in**: new passwords need at least 12 characters (before: 8). The limit on sign-in and
  sign-up tries is always on. A sign-in through OpenID Connect no longer links an existing account
  by its e-mail address alone, and the provider's tokens are no longer stored in the database.
- The MCP endpoint refuses requests from a foreign origin.

**Upgrading:** the 12 characters apply to passwords set from now on. With OpenID Connect
(Kontext), a person whose account has a password and is not linked yet signs in with the password
once; the sign-in page then links it.

## 0.1.31 – 2026-12-04

- **Documentation in English only**: [schreibzeug.app](https://schreibzeug.app/) and the README are
  English only; the German pages are gone. Links to the former German pages under `/de/` lead to the
  same page. The app itself stays in German and English.
- Dependency updates, among them a security fix in node-forge (1.4.4).

## 0.1.30 – 2026-11-27

- The navigation shows the version that runs, small beside "Schreibzeug". Drop-down lists have the
  same arrow everywhere, with room to the edge.

## 0.1.29 – 2026-11-24

- Desktop app: it registers as an editor for Office, OpenDocument, PDF, Markdown and text files and
  opens the file the system hands to it.

## 0.1.28 – 2026-11-24

- On a phone every editor runs in the engine's mobile mode: the keyboard opens after a tap and
  stays closed while scrolling, and touch targets, zoom and cell editing fit a finger. Tablets and
  computers stay as before.

## 0.1.27 – 2026-11-23

- iPhone and iPad: the keyboard opens after a tap into the text.

## 0.1.26 – 2026-11-23

- Shared text documents: each person's name over their cursor.
- Touch screens: smoother scrolling, pages drawn while they glide after a flick, and text in the
  mobile view at a readable size.

## 0.1.25 – 2026-11-20

No change for users: dependency updates.

## 0.1.24 – 2026-11-19

- **Documentation in German only**: [schreibzeug.app](https://schreibzeug.app/) and the README are
  German only; the English pages are gone. The app itself stays in German and English. (English
  again since 0.1.31.)

## 0.1.23 – 2026-11-19

Image only: the Linux installers failed to build, so there are no desktop installers and no GitHub
release. It brings the changes of 0.1.22:

- **Saving to an archive**: with the new settings `SCHREIBZEUG_ARCHIVE_URL` and
  `SCHREIBZEUG_ARCHIVE_TOKEN` (and optionally `SCHREIBZEUG_ARCHIVE_NAME`), "Datei → Im Archiv
  ablegen …" sends the saved version of a document as PDF/A, and on request the Office file too, to
  an archive such as Belegt, links to the new documents there and keeps that version. The token
  stays on the server; without the settings nothing changes
  ([files](https://schreibzeug.app/files.html#saving-to-an-archive)).
- **Opening a file from another app**: an app such as an archive can open
  `https://<schreibzeug>/open?url={url}&name={name}`; Schreibzeug fetches a copy of the file behind
  the link into your files and opens it in its editor, after signing in if needed. Only links on the
  origins in the new setting `SCHREIBZEUG_IMPORT_ORIGINS` are fetched; without it nothing changes
  ([files](https://schreibzeug.app/files.html#opening-a-file-from-another-app)).
- The engine is Euro-Office 9.3.8.
- The project moved to the Speicherstadt organization; the documentation is at
  [schreibzeug.app](https://schreibzeug.app/).

**Upgrading:** on GitHub's registry the image is now `ghcr.io/speicherstadt/schreibzeug`; older
versions stay at `ghcr.io/firsttris/schreibzeug`, which gets no new ones. Docker Hub
(`tristanteu/schreibzeug`) stays the same.

## 0.1.22 – 2026-11-18

Tagged only; the image job was refused before it started, so no image or release was published.
Its changes came out with 0.1.23.

## 0.1.21 – 2026-11-11

Image only: the Linux desktop build was cancelled, so there are no desktop installers and no
GitHub release.

- **Container hardening**: `deploy/compose.yaml` and the `docker run` examples start the server
  read-only except `/data` and `/tmp`, without capabilities and with `no-new-privileges`. The image
  leaves out the peer dependencies and with them the build tools (vite, vitest, drizzle-kit,
  esbuild): `node_modules` 314 instead of 432 MB. Your own `docker run` or compose file keeps
  working; take over the new flags to harden it
  ([installation](https://schreibzeug.app/installation.html#hardening)).
- **Image on Wolfi** instead of Debian, as Kontext: current system packages and few known
  vulnerabilities. The user `bun` keeps uid 1000; nothing to do on update.
- Security fixes in node-forge (1.4.3) and fast-xml-parser (5.12.0).

## 0.1.20 – 2026-11-10

Image only: the Linux installers failed to build, so there are no desktop installers and no GitHub
release.

- The documentation in German too, in the browser's language on a first visit.
- The converter is x2t 9.3.2+4; Caddy in `deploy/compose.yaml` is 2.11.9.

## 0.1.19 – 2026-11-04

No change for users: dependency updates.

## 0.1.18 – 2026-11-01

No change for users: dependency updates.

## 0.1.17 – 2026-11-01

- The engine is Euro-Office 9.3.7-1, the converter x2t 9.3.2+3; Caddy in `deploy/compose.yaml` is
  2.11.7.

## 0.1.16 – 2026-10-31

- Documents open faster, on a phone too: the engine loads while the file is converted, and the
  file list fetches it in advance.
- Printing works in Safari and in Chrome on Android: where the browser cannot print a PDF from the
  page, Schreibzeug prints the pages as pictures.

## 0.1.15 – 2026-10-30

No change for users: the README.

## 0.1.14 – 2026-10-30

No change for users: wording in the README and the documentation.

## 0.1.13 – 2026-10-30

- On a phone a PDF's pages take the width of the screen, without the page thumbnails beside them.
- A demo of the app without a server, in the browser.

## 0.1.12 – 2026-10-29

- **The interface in German and English**: the language chosen under *Einstellungen → Sprache*,
  else the browser's, else German.

## 0.1.11 – 2026-10-28

- **Keyboard**: F6 and Umschalt+F6 lead out of the document to the menu bar and the toolbar and
  back, as in Word and LibreOffice (Tab stays a tab in the document); each toolbar is one stop for
  Tab, with the arrow keys along its buttons
  ([accessibility](https://schreibzeug.app/accessibility.html)).

## 0.1.10 – 2026-10-28

- **Screen reader support**: *Hilfe → Unterstützung für Screenreader*, or Strg+Alt+Z in the
  document, lets the engine read out the text the cursor passes, a selection, a cell with its
  address, a slide's number and a picture's alternative text, in German. Off unless switched on,
  and then it costs nothing; remembered in the browser
  ([accessibility](https://schreibzeug.app/accessibility.html)).
- The menu bar works with the arrow keys, Home, End and Escape, as the ARIA menu bar pattern has
  it. Every page and editor is checked against WCAG 2.2 AA with axe-core.
- **Installing with Docker Compose**: `deploy/` holds `compose.yaml` (Schreibzeug and Caddy for
  HTTPS), `.env.example` and the `Caddyfile`; `git clone`, fill in `deploy/.env`, `docker compose
  up -d`, as with Kontext
  ([installation](https://schreibzeug.app/installation.html#with-docker-compose)).
  A server started with `docker run` keeps working as before.

## 0.1.9 – 2026-10-28

- **Versions are thinned out with age**: every version of the last day stays, then the newest per
  hour up to 30 days, per day up to a year, per week after that. "Version behalten" in the
  versions dialog keeps a version for good, and the newest always stays
  ([versions](https://schreibzeug.app/files.html#versions)). The bytes of dropped
  versions are removed every six hours.

**Upgrading:** the thinning applies to a file's older versions at its next save or restore, also
to versions saved before the update. To keep every version as before, set
`SCHREIBZEUG_VERSIONS=all` before you start the new image. The database gets a new column at
start (`apps/server/drizzle/0005_kept_versions.sql`).

## 0.1.8 – 2026-10-27

- On a phone the editor gives the document the room: the header is one row (back, name, save
  state, the editor's buttons, "Werkzeuge" and "Speichern"); menus, file buttons and toolbar show
  after a tap on "Werkzeuge". Text documents open in the engine's mobile view, so text is no
  longer shrunk to fit the page.

## 0.1.7 – 2026-10-27

- Storage at a glance: a bar at the foot of the navigation shows how full the server's drive is,
  the new "Speicher" section in the settings what your files, older versions and trash take, and a
  notice above the file pages warns when less than 1 GB is left.

## 0.1.6 – 2026-10-27

- Documents open faster, on a phone too: the server compresses the app and the editing engine and
  lets browsers keep the engine, and a file is converted while the engine loads.
- The file pages and the editor's header fit on a phone (from 0.1.5).

## 0.1.5 – 2026-10-27

Tagged only; no image or release was published. Its change came out with 0.1.6.

## 0.1.4 – 2026-10-26

- **Markdown notes and text files**: open, create and edit `.md` and `.txt` files, with live
  preview, split view and source view.
- Desktop app: no menu bar of its own on Windows and Linux; "Auf diesem Computer", "Ordner wählen …"
  and "Mit Server verbinden …" are in the ⋮ menu beside the name. On Linux the app brings Chromium
  (CEF) instead of WebKitGTK.
- Security fixes from an audit: changes made with a session cookie must come from Schreibzeug's own
  origin; sign-in tries are counted by an address the client cannot forge; code a document carries
  (macros, custom functions, PDF scripts) never runs; limits on request bodies, collaboration
  messages and archives; open editors close when the sign-in ends or access is taken away.
- New setting `SCHREIBZEUG_TRUSTED_PROXIES` for the reverse proxy in front of the server.

**Upgrading:**

- The server in the image now runs as the unprivileged user `bun` (uid 1000) instead of root. A
  data volume from an older image belongs to root; hand it over once with the container stopped
  ([installation](https://schreibzeug.app/installation.html#updates)), else the
  server stops at start with "attempt to write a readonly database".
- Behind an HTTPS proxy, set `SCHREIBZEUG_URL` to the address people open; without it sign-in and
  changes are refused (403).
- With sign-in through OpenID Connect (`OIDC_*`) the server no longer starts without
  `SCHREIBZEUG_URL`.
- Behind a proxy, name it in `SCHREIBZEUG_TRUSTED_PROXIES`, so the sign-in rate limit counts each
  client on its own.

## 0.1.3 – 2026-10-26

- The first published Docker image: the image build now installs the tools the engine's
  preparation needs.

## 0.1.2 – 2026-10-26

Tagged only; the image build failed (the build stage lacked the tools the engine's preparation
needs), so no image or release was published.

## 0.1.1 – 2026-10-26

The first tagged version; no image or release was published. What it holds came out with 0.1.3:

- Editors for documents (.docx), spreadsheets (.xlsx) and presentations (.pptx) on the Euro-Office
  engine, with real-time co-editing without a document server; OpenDocument files edited as they
  are, older formats opened as an Office copy.
- PDFs: fill in, comment, sign by hand or digitally, black out, rearrange pages, text recognition
  for scans, PDF/A export.
- E-invoices: a ZUGFeRD invoice from a Word invoice, the e-invoice inside a ZUGFeRD PDF as a card.
- Mail merge, templates, spell checking in German and English.
- Files with folders, versions and trash; accounts, sharing with accounts or by link.
- Sign-in through Kontext and Schreibzeug inside Kontext.
- The MCP server for AI assistants, with personal access tokens.
- The desktop app for Windows, macOS and Linux.
