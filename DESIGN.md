# Gestaltung von Schreibzeug

Regeln für alles, was man in Schreibzeug sieht und bedient, für Menschen und Agenten. Maßstab für neue Ansichten und
den Skill `design-pruefen`; eine neue Regel kommt im selben Pull Request hierher wie die Änderung, die sie braucht.

## Grundsätze

- **Betriebsmodus Operate & Read:** Office-Werkzeug für Dokumente, Tabellen, Präsentationen und PDFs. Die Oberfläche
  tritt hinter das Dokument zurück: ruhig, klar, ohne Dekoration und ohne Verläufe.
- **Klare Grenze zur Engine:** `sdkjs` rendert das Dokument im eigenen Canvas; Tailwind und diese Regeln gelten für
  Dateiverwaltung, Kopfzeile, Menüleiste, Werkzeugleisten, Seitenleisten und Dialoge drumherum.
- **Eine Hauptaktion je Ansicht** (`primary`); übrige Aktionen `outline`, `ghost` oder `toggle` (für Zustands-Knöpfe in
  Werkzeugleisten mit `aria-pressed`).
- **Drei Umgebungen, ein Look:** eigenständige Web-App, Desktop-App (Tauri) und eingebettet in Kontext (`embed/bridge.tsx`).
  Im Embed-Modus blendet die Shell Marke und Konto aus (Kontext zeigt beides selbst) und bietet im Editor „In neuem Tab
  öffnen“.

## Farben und Tokens

Tailwind CSS v4 mit Zinc-Grundpalette in `apps/web/src/styles.css` (dort stehen alle konkreten Werte); keine rohen
Farbwerte in Komponenten. Hell als Standard, Dunkelmodus über `<html data-theme="dark">` (vom System oder aus Kontext
über `embed/bridge.tsx`). `color-scheme` und `accent-color` auf `<html>` lassen native Bedienelemente (Checkbox, Radio,
Auswahlliste, Datumsfeld, Scrollbalken) dem Theme folgen; Komponenten setzen dafür nichts, außer den Kästchen einer
Aufgabenliste in Notizen (`--md`, `editor/text-view.css`). Für Fehler, zerstörende Aktionen und
dringende Warnungen (kaum noch Platz) nur `--danger`, für andere Warnungen, die nichts aufhalten, nur `--warning`, keine
`red-*`- oder `amber-*`-Klassen (geprüft in `apps/web/theme.test.ts`). Die Startseite der Desktop-App
(`apps/desktop/src/start.css`) lädt `styles.css` nicht; der Test hält ihr `--danger` und `--input` gleich.

| Token | Wofür |
| --- | --- |
| `--background`, `--muted` | Seite, ruhige Flächen und Hover |
| `--foreground`, `--muted-foreground` | Inhalt und Nebentext |
| `--border` | Linien, Rahmen und die Spur des Speicherbalkens |
| `--input` | Rand von Feldern, mindestens 3:1 auf `--background` und `--muted` |
| `--primary`, `--primary-foreground` | Hauptaktion und Text darauf |
| `--danger`, `--danger-muted` | Fehlermeldungen, ungültige Felder, zerstörende Aktionen und dringende Warnungen (Hinweis auf wenig Platz, Speicherbalken ab 95 %); `--danger-muted` als Fläche dieses Hinweises |
| `--warning` | Übrige Warnungen, die nichts aufhalten, als Text und als Balken (Speicherbalken ab 80 %) |
| `--docx` / `--docx-muted` | Dokument-Badge (`.docx`, `.odt`, Blau) |
| `--xlsx` / `--xlsx-muted` | Tabellen-Badge (`.xlsx`, `.ods`, `.csv`, Grün) |
| `--pptx` / `--pptx-muted` | Präsentations-Badge (`.pptx`, `.odp`, Orange) |
| `--pdf` / `--pdf-muted` | PDF-Badge (Rot) |
| `--md` / `--md-muted`, `--txt` / `--txt-muted` | Markdown- und Text-Badges (Petrol, Stein) |
| `--paper`, `--paper-ink`, `--paper-muted` | Was auf einem Seitenbild liegt (Felder zum Unterschreiben): Die Seite ist in beiden Themes weiß, diese Werte auch |

Dateityp-Badges (`apps/web/src/files/file-badge.tsx`) kombinieren Farbe mit Icon und Typbezeichnung als `title`
(Tooltip), nie Farbe allein.

## Typografie und Icons

- **Geist** (`@fontsource-variable/geist`) für die Oberfläche, **Geist Mono** (`@fontsource-variable/geist-mono`) für
  technische Werte und Code; beide selbst gehostet (OFL).
- **Icons** ausschließlich aus `lucide-react` (nie Grafiken oder Icons aus ONLYOFFICE/Euro-Office, siehe `AGENTS.md`).
  Icon-Knöpfe tragen immer `aria-label` (und bei Platzmangel auf dem Handy `sr-only sm:not-sr-only` über `ButtonLabel`
  aus `ui/button.tsx`).

## Aufbau und Bildschirmgrößen

- **Dateiverwaltung (`apps/web/src/shell.tsx`):** ab `md` Seitenleiste links (`md:w-60`) mit Marke/Version, Bereichen
  (Dateien, Zuletzt, Geteilt, Papierkorb, Einstellungen), Speicheranzeige (`StorageMeter`) und Kontobox; darunter eine
  waagerecht scrollbare Navigationsleiste oben, in der der aktive Bereich beim Öffnen, beim Wechsel und nach dem Drehen
  ganz zu sehen ist und seine Nachbarn hereinschauen, mit der Kontobox als Initialen-Knopf (`AccountMenu`, Menü mit
  Name und Abmelden) rechts in der Kopfzeile. Inhalt zentriert bis `max-w-5xl` (`p-4 md:p-8`), darüber das Suchfeld
  (`files/search-field.tsx`, bis `max-w-md`, Taste `/`), auf jeder Seite der Shell gleich, auch über „Einstellungen“.
- **Editor (`apps/web/src/editor/editor-header.tsx`):** kompakte Kopfzeile mit Zurück, Dateityp-Badge, bearbeitbarem
  Dateinamen, Speicherstatus (`SaveStatus`), Menüleiste (`MenuBar`), den anderen in der Datei (`Participants`: je
  Person ein Kreis mit Initialen in der Farbe ihres Cursors, vier Plätze, unter `sm` zwei, bei mehr Personen auf dem
  letzten „+n“; der Knopf öffnet die Liste mit Namen und fehlt, solange niemand da ist; wer kommt oder geht,
  wird nicht angesagt, das störte beim Schreiben), Editor-Aktionen (Kommentare,
  Versionen, Download, Teilen) und Werkzeugleiste direkt über dem Dokument-Canvas (unter `sm` zusammen mit Menüleiste
  und Datei-Aktionen über „Werkzeuge“ ein-/ausklappbar; zugeklappt führt F6 auf diesen Knopf). Eine ältere Version
  (`/edit/:id?version=n`) zeigt der Editor schreibgeschützt unter der Versionsleiste (`editor/version-bar.tsx`,
  `region` „Ältere Version“): Version, Zeitpunkt und Autor,
  „Wiederherstellen“ als Hauptaktion, „Zur aktuellen Version“; unter `sm` brechen die Knöpfe unter den Text um.
  Beim Öffnen hat die Leiste den Fokus. Ist die Engine ausgefallen, steht anstelle der Werkzeugleiste ein Hinweis
  (`editor/engine-failed-notice.tsx`, `role="alert"`, auch am Handy) mit „Kopie herunterladen“ und „Neu laden“; die
  Knöpfe zum Bearbeiten und Speichern fehlen dann. Er nimmt den Fokus nicht, damit Tippen nichts auslöst;
  F6 führt hin. Dialoge zum Bearbeiten gehen zu, ein angefangener Kommentar bleibt zum Kopieren stehen.
  Die Statuszeile neben dem Namen ist kurz, damit er sichtbar bleibt; warum etwas nicht gespeichert, nicht offen
  oder beendet ist, steht ganz in einer umbrechenden Zeile unter der Kopfzeile (`SaveNotice`, `role="status"`).
  Darf jemand die offene Datei nur noch ansehen, öffnet sie sich so neu, und ein Hinweis unten (`PageNotice`,
  `role="status"`, 10 s) nennt den Grund: Die Kopfzeile entsteht dabei neu und könnte ihn nicht ansagen. Ohne
  Zugriff bleibt das Dokument stehen, ohne Knöpfe zum Bearbeiten; das sagt `SaveNotice`.
  Nimmt das Dokument nichts an, weil Bilder eines Einfügens noch unterwegs sind, steht nach 0,7 s unter der Menüleiste
  „Bilder werden eingefügt … Tippen geht gleich wieder.“ (`editor/pasting-notice.tsx`, `role="status"`), bis es
  weitergeht. Will jemand dann gehen, sagt die Zeile sofort, dass sich das Dokument danach schließt. Kurze Meldungen
  (`ui/use-notice.ts`) stehen 6 s, lange so lange, wie man zum Lesen braucht; in der Kopfzeile von Textdateien
  mindestens 15 s, solange sie stimmen, denn dort sagen sie, was nicht gespeichert ist.
- **Lokal / Desktop:** im lokalen Modus (`info.mode === "local"`) entfallen „Geteilt“, „Papierkorb“, Suchfeld,
  Speicheranzeige und Abmelden; im Desktop-Menü lassen sich Ordner und Server wechseln.

## Bausteine

Eigene schlanke Komponenten in `apps/web/src/ui/` ohne externe UI-Bibliothek, auf nativen Elementen:

- **`Button` (`ui/button.tsx`):** Varianten `primary`, `outline`, `ghost`, `toggle` (`aria-pressed`), sichtbarer
  Fokusring `outline-2 outline-offset-2 outline-[var(--foreground)]`. `primary` hat dazu einen durchsichtigen Rand für
  erzwungene Farben („Barrierefreiheit“). Solange eine Anfrage läuft, sperrt `busy` den Knopf und lässt ihm den Fokus,
  auch für den nächsten Versuch nach einem Fehler; `disabled` nimmt ihn weg und heißt nur „geht gerade nicht“ (nichts
  ausgewählt). Lange Beschriftungen in einem Dialog brechen mit großem Text um, statt herauszuragen, und der Knopf ist
  am Handy mindestens 44 px hoch: in Rückfragen und bei „E-Rechnung erstellen“ mit `WRAPPING`, sonst in Listen und
  Formularen mit `PHONE_WRAPPING`, das auch Wörter trennt. „Rückgängig“ und „Wiederholen“ (`toolbar/undo-redo.tsx`)
  werden erst `disabled`, wenn der Fokus sie verlässt.
  Innen steht der Ring (`ui/focus-ring.ts`) auf der gewählten Ansicht einer Notiz, in der Schriftfarbe der Fläche, weil
  der Rahmen der Gruppe ihn außen abschneidet, auf den Blattreitern, weil ihre Leiste scrollt, und auf jedem Farbfeld,
  hell und dunkel zugleich, weil der Umriss außen dort „gewählt“ heißt. Auch eine Notiz oder Textdatei, die man nur
  lesen darf, zeigt ihn innen um den sichtbaren Text (`editor/text-view.css`), weil dort die Schreibmarke fehlt.
- **`Input`, `Textarea` (`ui/input.tsx`) und `Select` (`ui/select.tsx`):** jedes Feld, mit Rand in `--input`, demselben
  Fokusring wie `Button` und Platzhalter in `--muted-foreground`. Ungültig (`aria-invalid`) ist der Rand `--danger`, bei
  erzwungenen Farben 3 px dick. Höhe `md` in Formularen, `sm` neben 32 px hohen Knöpfen
  und in der E-Rechnung, beide unter `sm` 44 px mit 16 px Schrift; Auswahllisten in Werkzeugleisten (`bar`) bleiben 32 px
  hoch wie die Knöpfe daneben, in der Pivot-Leiste (`xs`) 28 px. Mit `readOnly` ein Feld zum Kopieren, immer mit 12 px
  Schrift. Ein rohes `<input>` nur für Checkbox, Radio, Datei und den Dateinamen im Editor (geprüft in
  `apps/web/theme.test.ts`). Suche und „Gehe zu Zeile“ in Notizen und Textdateien (CodeMirror) bilden das in
  `editor/text-view.css` nach.
  Zellbezug und Formelleiste der Tabelle stehen in der Rahmenseite der Engine; ihr Ring liegt innen.
- **`Dialog` (`ui/dialog.tsx`):** natives `<dialog>` mit `showModal()` (Fokusfalle, `Escape`, Backdrop vom Browser);
  Breiten `normal` (`26rem`), `wide` (`32rem`, z. B. Teilen) und `large` (`56rem`, z. B. E-Rechnung mit Tabelle).
  Er hängt am `body`, damit er offen und bedienbar bleibt, wenn sich die Zeile dahinter verschiebt; solange er offen
  ist, nimmt die Dateiliste keine abgelegten Dateien an.
  Lange Dateinamen ohne Leerstelle brechen darin um, in Titel und Text; Auswahllisten kürzen sie (`truncate`).
  Beim Schließen geht der Fokus ins Dokument, von einem Knopf mit der Tastatur geöffnet zurück auf ihn
  (`ui/return-focus.tsx`); das gilt auch für die Suchleiste.
  `locked` sperrt das Schließen, solange etwas unterwegs ist, das sich nicht zurückholen lässt und dessen Fehlschlag
  Eingaben kosten würde (die gezeichnete Unterschrift), höchstens 30 Sekunden; dann sagt der Dialog, woran man ist,
  und gibt frei. In hohen Dialogen, die auf einen Server warten, stehen Knöpfe und Fehlermeldung zusammen in einer
  unten festgehaltenen Zeile, ab `23rem` Fensterhöhe; was darüber den Fokus bekommt, hält mit `scroll-mb-*` Abstand
  zu ihr. „Verschieben“, der Namensdialog, „Neu aus Vorlage“ und „Versionen“ prüfen mit `useShown`
  (`ui/use-shown.ts`), ob sie noch offen sind: Ihre späte Antwort schließt keinen anderen Dialog, und eine spät
  angelegte Datei öffnet sich nicht. „Als Kopie speichern“ in Textdateien öffnet die Kopie auch nach dem Schließen
  des Dialogs, aber nur, solange die Datei offen und ihr Text seit dem Klick gleich ist (`editor/use-text-copy.ts`).
  Rückfragen vor einer Aktion mit Folgen: `ConfirmDialog` (`ui/confirm-dialog.tsx`), Fokus zuerst auf „Abbrechen“
  (außer `uninvited`, unten) und die Folgen als Beschreibung des Dialogs (`aria-describedby`), damit ein Screenreader
  sie beim Öffnen vorlesen kann; wechselt der Text, während sie offen ist, sagt er ihn an (`aria-live`).
  Andere Dialoge bekommen sie (`describedBy` an `Dialog`) nur, wenn ein kurzer Text die
  Folgen nennt (eine Unterschrift ablehnen) oder allein die Aussage des Dialogs ist (das letzte Blatt lässt sich nicht
  löschen); einen langen Inhalt läse er am Stück.
  Heißt Abbrechen etwas Bestimmtes, sagt der Knopf es (`cancel`): „Bleiben“ neben „Ohne Speichern schließen“
  (`editor/leave-dialog.tsx`). Diese Rückfrage kommt nur, wenn das Speichern beim Verlassen nicht gelingt, und in der
  Desktop-App, solange ungespeicherter Text auf die Anmeldung wartet (`account/waiting-text.tsx`) oder etwas hochlädt
  oder scheiterte und noch niemand es las (`files/uploads-hold.tsx`).
  Hauptknopf ist sonst die Aktion, um die es geht („Endgültig löschen“). Kommt die Frage dagegen ungebeten und
  verlöre die Aktion Eingaben, ist es „Abbrechen“, die Aktion dann `outline` (`primary: "cancel"`), oder was die
  Eingaben behält: „Als Kopie speichern“ neben „Verwerfen und neu laden“ (`editor/conflict-dialog.tsx`).
  Jede Frage, die von selbst kommt, auch die, ob ein Assistent das Dokument ändern darf (`editor/use-agent.tsx`),
  bekommt `uninvited` (`ui/dialog.tsx`, bei `primary: "cancel"` von selbst), denn sie kann mitten ins Tippen kommen.
  Der Fokus beginnt dann auf dem Dialog statt auf einem Knopf: Die nächste Leertaste gäbe sonst die Antwort. Tasten
  nimmt sie erst an, wenn 0,7 s niemand getippt hat (`ui/use-typing-pause.ts`), denn in Tabellen gehört auch Tab zum
  Tippen; mit jedem Zeichen und jedem Einfügen beginnt die Zeit neu, und der Fokus geht vom Knopf zurück auf den
  Dialog, denn manche tippen langsamer; nach einem Klick in den Dialog gelten sie sofort. Ihr Text ist die
  Beschreibung des Dialogs und lässt sich nicht markieren: Ein Mausklick nähme dem Feld dahinter sonst die
  Schreibmarke.
  Gibt es in einer Rückfrage vorher etwas zu wählen, steht es darin, was am wenigsten verliert zuerst und
  vorgewählt (Konto löschen, `settings/delete-account-dialog.tsx`). Lässt sich nicht mehr aufhalten, was läuft,
  sagt die untere Zeile es als `role="status"`, und „Abbrechen“ heißt solange „Schließen“ (`pending`).
- **Menüs & Werkzeugleisten:** `MenuBar`, `MenuButton`, `ContextMenu`, `Select` mit Tastatursteuerung (`ui/menu-keys.ts`)
  und Roving Tabindex in Werkzeugleisten (`ui/roving-toolbar.ts`). Was unter dem Knopf nicht ganz zu sehen wäre, klappt
  nach oben, wenn dort mehr Platz ist; reicht auch der nicht, scrollt das Menü selbst und endet mitten in einem Eintrag,
  als Hinweis, dass es weitergeht (`keepInWindow` in `ui/use-popover.ts`, der Schnitt in
  `ui/fit-height.ts`). Menüeinträge sind unter `sm` mindestens 44 px hoch; nach
  einer Wahl geht der Fokus zurück auf den `MenuButton`. Im Editor gilt das nur mit der Tastatur; mit
  der Maus bedient geht der Fokus nach Menü, Werkzeugleiste, Kopfzeile, Blattleiste, Kommentaren, Serienbriefleiste
  und der Sprechblase einer Änderung ins Dokument. Nach einer Wahl im Kontextmenü oder in der Menüleiste geht er
  immer dorthin, auch mit der Tastatur; Escape bleibt in der Menüleiste auf dem Titel. Öffnet ein Eintrag etwas,
  bleibt der Fokus dort. Mit der Tastatur geht er auch nach Enter oder Escape im Dateinamen und nach der letzten
  Änderung in der Sprechblase ins Dokument, von einem gelöschten Kommentar auf die nächste Karte (sonst die davor,
  zuletzt auf „Kommentare schließen“) und nach „Antworten“ ins Feld (auf Touch-Geräten auf die Karte). Auf
  Touch-Geräten geht er nur nach Escape ins Dokument, sonst ginge die Bildschirmtastatur auf; ein angetippter Knopf
  behält ihn.
  Ein eigenes Panel unter einem Knopf nutzt `popoverPanel` und als `ref` `keepInWindow` (`ui/use-popover.ts`);
  `MenuButton` und `MenuBar` bringen das mit. Es rückt seitlich ins Fenster, statt die Seite breiter zu machen; sein
  Inhalt bricht um, auch bei 200 % Schrift.
- **Dateiliste (`files/node-table.tsx`):** eine Tabelle für alle Listen; Spaltenköpfe sind Knöpfe zum Sortieren
  (`aria-sort`, Ansage über die eine `role="status"`-Zeile über der Tabelle, auch sichtbar, wenn ein einzelner
  Eintrag kopiert, verschoben, nach „Abbrechen“ angelegt, in den Papierkorb gelegt, wiederhergestellt oder endgültig
  gelöscht ist;
  Fehler darunter als `role="alert"`, höchstens `max-h-24` hoch. Beides nimmt keinen Platz, damit keine Zeile rutscht:
  Es liegt oben auf der Seite über dem Suchfeld, unter den Menüs, und haftet ab `20rem` Fensterhöhe beim Scrollen
  (`ui/floating-message.tsx`). Kopf und Zeilen halten mit `scroll-mt-*` Abstand, außer nach einem Mausklick: Dann
  bleibt die Liste stehen, auch wenn die Zeile darunter liegt. Hat dort oben etwas den Fokus, weicht die Meldung zur
  Liste aus. Ist die Seite schmaler als `21rem`, darf die Meldung `max-h-32` hoch sein und zeigt ein X statt „Schließen“;
  eine Bestätigung ist daneben nur zu hören. Wann sie kommt und geht: `docs/internals/files-internals.md`,
  „The file list“. Liegt der Fokus darin, geht er mit zur nächsten Meldung oder in die Liste), Ordner oben. Je Zeile
  höchstens ein
  eigener Knopf (Teilen) und das Menü „…“ für alles Weitere (im Papierkorb ohne Menü, dafür „Wiederherstellen“ und
  „Endgültig löschen“), damit die Zeile auf 360 px passt. Welche Spalten da sind, richtet sich nach dem
  Platz der Seite (`@container` an `<main>`, `shell.tsx`), nicht nach dem Fenster, damit neben der Seitenleiste Platz
  für den Namen bleibt: Unter `@2xl` fehlt „Größe“, unter `@xl` auch „Geändert“, und das Menü zum Sortieren steht da;
  unter `@2xs` (große Schrift am Handy) stehen die Knöpfe der Zeile untereinander. Unter `sm` sind
  die Knöpfe 44 px groß (`TOUCH_SIZE`). Ausgeblendet bis Hover oder Fokus nur bei `(hover: hover)`, auf
  Touch-Geräten immer sichtbar. Rechtsklick und Umschalt+F10 öffnen dasselbe Menü am Zeiger
  (`ContextMenu`), nicht im Papierkorb.
- **Auswahl (`files/selection-bar.tsx`):** in einem Ordner ein Kästchen je Zeile (mit dem Namen als
  `aria-label`, unter `sm` 44 px) und eines im Kopf; die Zahl der Auswahl sagt die `role="status"`-Zeile.
  Solange etwas gewählt ist, liegt eine Leiste (`role="group"`) mit Zahl und `ghost`-Knöpfen über den Spaltenköpfen,
  die solange unsichtbar sind: Keine Zeile rutscht, und beim Scrollen haftet sie oben, unter einer Meldung, die dort
  auch haftet (schmaler als `21rem` scrollt sie neben einem Fehler mit, außer der
  Fokus liegt in ihr). Papierkorb in `--danger`; unter `@3xl` nur Icons, das Wort steht dann im `title` und für Screenreader da.
  Gewählte Zeilen haben `--muted`, Hover nur `--muted`/60. Während mit einer gewählten Zeile etwas läuft, auch nach dem
  Ziehen, ist sie gesperrt und zählt mit. Was dabei scheitert, steht gesammelt in einer Meldung mit Namen und
  Grund; die Zeilen bleiben gewählt. Ein Ziel beim Ziehen zeigt einen Rahmen in `--docx`,
  eines, das nicht annimmt, einen gestrichelten in `--danger`; auf Touch-Geräten wird nicht gezogen, langes
  Tippen wählt aus.

## Barrierefreiheit

- Kontrast nach WCAG AA in Hell und Dunkel.
- Was nur eine Hintergrundfarbe zeigt, ist bei erzwungenen Farben (Kontrastmodus, `forced-colors:`) unsichtbar. Ein
  Balken (Speicherbalken) bekommt dort eine Systemfarbe und einen Rand, eine Fläche mit Text (Hauptknopf, aktiver
  Punkt der Navigation) einen Rand, in `apps/web` ohne dass sich ihre Größe ändert. Gewähltes, Gedrücktes und das
  offene Menü zeigt eine Regel in `apps/web/src/styles.css` mit `Highlight`, erkannt an `aria-pressed`,
  `aria-selected`, `aria-expanded` in der Menüleiste und an Karten mit verborgenem Radio. Was keinen dieser Zustände
  trägt (aktiver Kommentar), bekommt selbst einen Umriss in `Highlight`. Ist die Farbe der Inhalt (Farbauswahl),
  bleibt sie und bekommt einen Rand.
- Setzt eine Taste aus dem Dokument den Fokus in die Oberfläche, dann mit `focus({ focusVisible: true })`: Der Browser
  hält sonst einen früheren Mausklick für die letzte Eingabe und zeigt keinen Ring.
- Inhalte bei erzwungenen Farben: Auch das Unterschriftenfeld behält seine Farbe, die weiße Fläche unter der dunklen
  Tinte (`forced-color-adjust: none`, Rand in `CanvasText`). In Notizen und Textdateien (CodeMirror) nehmen Suchtreffer
  und die übrigen Vorkommen eines markierten Worts Fläche und Schrift aus einem Paar statt eines Rands: `Mark` und
  `MarkText`, der aktuelle Treffer `Highlight` und `HighlightText`. Der gewählte Bereich einer Tabellengröße ist mit
  `Highlight` gefüllt, der Fokusring darin steht in `HighlightText`.
- Jede Seite nennt sich im Tab, das Besondere zuerst: „Papierkorb – Schreibzeug“, im Editor der Dateiname
  (`usePageTitle`, `ui/document-title.ts`). Dateiseiten bekommen das von `PageHeader`.
  Die Gastseite zum Unterschreiben nennt nur sich, nicht die App (`useDocumentTitle`).
- Was sich ohne Zutun ändert, steht in einer `role="status"`-Zeile, die vorher schon da ist; eine, die erst mit dem Text
  kommt, bleibt oft stumm. Dateiseiten sagen Laden, „leer“, Hochladen und „Liste nicht aktualisiert“ über
  die Zeile des Rahmens (`files/page-status.tsx`), andere Fehler als `role="alert"`.
  Was die Anmeldeseite zu wartendem Text zeigt, sagt eine Zeile über allen Seiten an (`account/waiting-text.tsx`).
- Gilt in einem Menü höchstens einer von mehreren Einträgen (Ausrichtung, Zoom, Sortierung), bekommt die Gruppe mit
  `choiceOf` (`ui/menu-choice.ts`) einen Namen und `menuitemradio`; Schalter wie Fett bleiben `menuitemcheckbox`, auch
  Hoch- und Tiefgestellt, die bei ihnen stehen.
- Tastaturbedienung für Menüleiste, Kontextmenüs und Werkzeugleisten (Roving Tabindex); in Editoren mit
  Engine-Unterstützung gibt es im Hilfe-Menü den Screenreader-Schalter (`ScreenReaderSwitch`).
- Ein Feld ist nur ungültig (`aria-invalid`, Rand in `--danger`, Meldung per `aria-describedby`), wenn es an der
  Eingabe liegt. Fällt der Server aus, steht nur die Meldung im Dialog (`apps/web/src/api/input-error.ts`).
- Kurze Rückmeldungen (z. B. Zwischenablage) über `useNotice` ohne Fokusverlust. In der Liste der Konten haften sie oben
  und nehmen keinen Platz, wie in den Dateilisten (`settings/done-notice.tsx`); Fehler stehen dort in der Zeile des
  Kontos. Kopier-Knöpfe sind immer `ui/copy-button.tsx`: ein Pflicht-Label, in Listen eines je Eintrag (sonst heißen
  alle gleich), und Erfolg wie Fehler sagt die Live-Region des Knopfes an.

## Texte und Screenshots

- Oberfläche zweisprachig in `apps/web/messages/de.json` und `apps/web/messages/en.json` über Paraglide (`m.*`), geprüft
  durch `apps/web/i18n.test.ts`; kein sichtbarer Text direkt im Code.
- Screenshots (`bun run screenshots`, `e2e/screenshots.shot.ts`, Ausgabe in `docs/screenshots/`) in Hell und Dunkel mit
  festen Beispieldateien aus `test-files/` und eingefrorener Uhr.
