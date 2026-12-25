# Messdateien: Bilder, die beim Speichern fehlen

Nur zum Nachmessen auf `main`, nicht zum Mergen. Fund bei der Arbeit an #603.

| Datei | Beobachtet |
| --- | --- |
| `diagramm-png-bild.pptx` | Diagramm, mit einem PNG gefüllt: Das Bild fehlt nach dem Speichern (am Konverter gemessen) |
| `diagramm-svg-bild.pptx` | dasselbe mit SVG und PNG |
| `svg-und-png.odt` | aus LibreOffice 24.2, SVG und PNG daneben: Das SVG fehlt nach dem Speichern |
| `nur-svg.odt` | nur ein SVG: lässt sich nicht speichern |

Noch zu messen: Bildfüllung in SmartArt (`ppt/diagrams/_rels/data1.xml.rels`) und ein Bild in `chartUserShapes`.
