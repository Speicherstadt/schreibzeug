import { describe, expect, it, vi } from "vitest";
import { attachRovingToolbar } from "../ui/roving-toolbar";
import { moveRegion } from "./regions";

const page = () => {
  document.body.innerHTML = `
    <div role="menubar"><button>Datei</button><button>Hilfe</button></div>
    <div role="toolbar"><button tabindex="-1">Fett</button><button tabindex="0">Kursiv</button></div>`;
  let inDocument = 0;
  const focusDocument = () => {
    inDocument += 1;
    (document.activeElement as HTMLElement | null)?.blur();
  };
  const shownAll = () => true;
  return { focusDocument, shownAll, inDocument: () => inDocument };
};

describe("moveRegion", () => {
  it("goes from the document to the menus, the toolbar's current button and back", () => {
    const { focusDocument, shownAll, inDocument } = page();
    moveRegion(document, 1, focusDocument, shownAll);
    expect(document.activeElement?.textContent).toBe("Datei");
    moveRegion(document, 1, focusDocument, shownAll);
    expect(document.activeElement?.textContent).toBe("Kursiv");
    moveRegion(document, 1, focusDocument, shownAll);
    expect(inDocument()).toBe(1);
  });

  it("goes backwards with Umschalt+F6", () => {
    const { focusDocument, shownAll } = page();
    moveRegion(document, -1, focusDocument, shownAll);
    expect(document.activeElement?.textContent).toBe("Kursiv");
    moveRegion(document, -1, focusDocument, shownAll);
    expect(document.activeElement?.textContent).toBe("Datei");
  });

  it("passes over parts that are not shown", () => {
    const { focusDocument, inDocument } = page();
    const menusHidden = (element: HTMLElement) => element.getAttribute("role") !== "menubar";
    moveRegion(document, 1, focusDocument, menusHidden);
    expect(document.activeElement?.textContent).toBe("Kursiv");
    moveRegion(document, 1, focusDocument, () => false);
    expect(inDocument()).toBe(1);
  });
});

describe("moveRegion in a narrow window", () => {
  // Wie editor-header.tsx: die Menüleiste für breite Fenster bleibt verborgen, die zweite kommt mit „Werkzeuge“.
  const narrowPage = (unfolded: string) => {
    document.body.innerHTML = `
      <div role="menubar" data-hidden><button>Datei breit</button></div>
      <button>Kommentare</button><div data-region="tools"><button>Werkzeuge</button></div>${unfolded}`;
  };
  const shown = (element: HTMLElement) => !element.hasAttribute("data-hidden");

  it.each([1, -1] as const)("goes to the button that unfolds the menus, and back (step %i)", (step) => {
    narrowPage("");
    const focusDocument = vi.fn();
    moveRegion(document, step, focusDocument, shown);
    expect(document.activeElement?.textContent).toBe("Werkzeuge");
    moveRegion(document, step, focusDocument, shown);
    expect(focusDocument).toHaveBeenCalledOnce();
  });

  it("goes to the unfolded menus and the toolbar", () => {
    narrowPage(
      `<div role="menubar"><button>Datei</button></div><div role="toolbar"><button>Fett</button></div>`,
    );
    moveRegion(document, 1, () => {}, shown);
    expect(document.activeElement?.textContent).toBe("Datei");
    moveRegion(document, 1, () => {}, shown);
    expect(document.activeElement?.textContent).toBe("Fett");
  });
});

describe("moveRegion with a notice in the toolbar's place", () => {
  it("goes to its first button that can be pressed", () => {
    document.body.innerHTML = `
      <div role="menubar"><button>Datei</button></div>
      <div data-region="tools"><button>Werkzeuge</button></div>
      <div data-region="notice"><p>Fehler</p><button>Kopie</button><button>Neu laden</button></div>`;
    const menusHidden = (element: HTMLElement) => element.getAttribute("role") !== "menubar";
    moveRegion(document, 1, () => {}, menusHidden);
    expect(document.activeElement?.textContent).toBe("Kopie");
  });
});

describe("moveRegion with a roving toolbar", () => {
  it("reaches the toolbar after its stop for Tab turned disabled", async () => {
    document.body.innerHTML = `
      <div role="toolbar"><button>Rückgängig</button><button>Fett</button></div>`;
    const bar = document.querySelector<HTMLElement>('[role="toolbar"]');
    const undo = bar?.querySelector("button");
    if (!bar || !undo) throw new Error("no toolbar");
    attachRovingToolbar(bar);
    // Typing makes "Rückgängig" usable and the toolbar's stop; undoing everything disables it again.
    undo.disabled = true;
    await Promise.resolve();
    moveRegion(
      document,
      -1,
      () => {},
      () => true,
    );
    expect(document.activeElement?.textContent).toBe("Fett");
  });
});

describe("moveRegion with text that did not get into the document", () => {
  const box = '<div data-region="left-out"><button>Kopieren</button></div>';
  const stops = (html: string, count: number) => {
    document.body.innerHTML = html;
    return Array.from({ length: count }, () => {
      moveRegion(
        document,
        1,
        () => (document.activeElement as HTMLElement | null)?.blur(),
        () => true,
      );
      return document.activeElement?.textContent;
    });
  };

  it("goes there and still to the toolbar, to the notice of a failed engine and to “Werkzeuge”", () => {
    const menus = '<div role="menubar"><button>Datei</button></div>';
    expect(stops(`${menus}${box}<div role="toolbar"><button>Fett</button></div>`, 3)).toEqual([
      "Datei",
      "Kopieren",
      "Fett",
    ]);
    expect(stops(`${menus}${box}<div data-region="notice"><button>Neu laden</button></div>`, 3)).toEqual([
      "Datei",
      "Kopieren",
      "Neu laden",
    ]);
    expect(stops(`<div data-region="tools"><button>Werkzeuge</button></div>${box}`, 2)).toEqual([
      "Werkzeuge",
      "Kopieren",
    ]);
  });
});
