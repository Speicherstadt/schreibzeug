# How Schreibzeug works inside

For developers. These files are read here in the repository; they are not part of the website
(<https://schreibzeug.app/>). Start with [Architecture](https://schreibzeug.app/architecture.html).

| File | What it is about |
|---|---|
| [engine.md](engine.md) | Where the sdkjs engine comes from, how it loads fast, and how documents open, convert and save. |
| [engine-interface.md](engine-interface.md) | The calls between Schreibzeug's own interface and sdkjs: state, menus, dialogs and events. |
| [engine-documents.md](engine-documents.md) | Text documents: styles, tables, headers, mail merge, track changes, PDF export and printing. |
| [engine-images.md](engine-images.md) | Pictures, shapes and charts, and how they survive converting and saving. |
| [engine-sheets.md](engine-sheets.md) | Spreadsheets and presentations: cells, formulas, pivot tables, slides and the slide show. |
| [collaboration-protocol.md](collaboration-protocol.md) | The messages between editor and relay, locks, and how someone joins a session. |
| [collaboration-editing.md](collaboration-editing.md) | Working together inside the editor: other people's changes, cursors, comments and undo. |
| [collaboration-saving.md](collaboration-saving.md) | Who saves a shared session and when, and what happens when saving or leaving fails. |
| [pdf-editor.md](pdf-editor.md) | Editing PDFs: the changes file, saving, pages, text recognition and redaction. |
| [pdf-signatures.md](pdf-signatures.md) | Digital signatures, certificates, timestamps and signature requests with a link. |
| [pdf-together.md](pdf-together.md) | Several people in the same PDF at once. |
| [files-internals.md](files-internals.md) | The file list on the server: blobs, versions, thinning, trash, search and storage. |
| [accounts-internals.md](accounts-internals.md) | Sessions, passwords, invitations, sharing rules and the administration of accounts. |
| [mcp-internals.md](mcp-internals.md) | The MCP endpoint, access tokens, the tools and editing in an open tab. |
| [kontext-internals.md](kontext-internals.md) | Single sign-on, embedding in a frame and tokens from Kontext. |
| [e-invoice-internals.md](e-invoice-internals.md) | How an e-invoice (ZUGFeRD) is built from a document and checked. |
| [text-internals.md](text-internals.md) | The editor for Markdown and text files: saving, drafts and working together. |
| [desktop-internals.md](desktop-internals.md) | The desktop app: files on this computer, the local server, updates and the patched Tauri CLI. |
| [accessibility-internals.md](accessibility-internals.md) | Keyboard, focus and screen reader support, and the tests that hold them. |
