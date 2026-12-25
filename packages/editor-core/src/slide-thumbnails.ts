/** slide/Drawing/DrawingDocument.js `CThumbnailsManager`: die Miniaturen der Folien, am Handy unter der Folie. */
export type SlideThumbnails = {
  /** Die Plätze der Miniaturen, je Folie. */
  m_arrPages: { left: number; right: number; top: number; bottom: number }[];
  /** Die erste und letzte sichtbare Miniatur; -1, wenn keine zu sehen ist. */
  m_lDrawingFirst: number;
  m_lDrawingEnd: number;
  /** Zeichnet die nächste Miniatur, die neu oder anders groß ist; läuft mit jedem Bild. */
  onCheckUpdate(): void;
};

/**
 * Lässt die Engine keine Miniaturen zeichnen, für die kein Platz ist. In einem schmalen Rahmen, etwa
 * am Handy neben den Kommentaren, berechnet sie eine negative Breite und zeichnet trotzdem. Schon ein
 * Durchlauf kann dann viele Sekunden im Zeichnen der Schrift hängen, und er wiederholt sich, weil das
 * Bild nie die verlangte Größe hat (#419). Mit mehr Platz holt die Engine es von selbst nach.
 */
export const skipThumbnailsWithoutRoom = (thumbnails: SlideThumbnails): void => {
  const draw = thumbnails.onCheckUpdate.bind(thumbnails);
  thumbnails.onCheckUpdate = () => {
    const { m_arrPages: pages, m_lDrawingFirst: first, m_lDrawingEnd: last } = thumbnails;
    const shown = first < 0 ? [] : pages.slice(first, last + 1);
    if (shown.every(({ left, right, top, bottom }) => right > left && bottom > top)) draw();
  };
};
