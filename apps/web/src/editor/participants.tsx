import type { Participant } from "@schreibzeug/editor-core";
import { Eye } from "lucide-react";
import { type RefObject, useLayoutEffect, useRef } from "react";
import { initialsOf } from "../account/initials";
import { m } from "../paraglide/messages";
import { Button, TOUCH_SIZE } from "../ui/button";
import { FOCUS_RING } from "../ui/focus-ring";
import { hasLostFocus, useLeaveToDocument } from "../ui/return-focus";
import { keepInWindow, popoverPanel, usePopover } from "../ui/use-popover";

/** Plätze für Kreise im Kopf; sind es mehr Personen, steht auf dem letzten „+n“ (#151). */
const PLACES = 4;
/** Am Handy stehen in derselben Zeile noch Zurück, Name, Werkzeuge und Speichern. */
const PHONE_PLACES = 2;

/** Wie viele Kreise `count` Personen auf `places` Plätzen bekommen und für wie viele „+n“ steht. */
export const circlesFor = (count: number, places: number): { shown: number; more: number } =>
  count <= places ? { shown: count, more: 0 } : { shown: places - 1, more: count - (places - 1) };

const nameOf = (person: Participant) => person.name.trim() || m.cursor_labels_guest();

const describe = (person: Participant) =>
  person.viewer ? m.participants_as_viewer({ name: nameOf(person) }) : nameOf(person);

/** Der durchsichtige Rand wird mit erzwungenen Farben sichtbar; dort fällt die Fläche weg. */
const CIRCLE =
  "flex h-6 min-w-6 shrink-0 items-center justify-center rounded-full border border-transparent " +
  "text-[0.625rem] leading-none font-semibold ring-2 ring-[var(--background)]";

/**
 * Initialen auf der Farbe des Cursors, weiß wie auf dem Schild daran (cursor-labels.tsx). Ein Auge heißt „nur
 * ansehen“. `layer` legt einen Kreis über den nächsten, sonst verdeckte der das Auge.
 */
const Circle = ({
  person,
  layer,
  className = "",
}: {
  person: Participant;
  layer?: number;
  className?: string;
}) => (
  <span
    title={describe(person)}
    className={`relative text-white ${CIRCLE} ${className}`}
    style={{ backgroundColor: person.color, zIndex: layer }}
  >
    {initialsOf(nameOf(person))}
    {person.viewer && (
      <span className="absolute -right-1 -bottom-1 flex size-3.5 items-center justify-center rounded-full bg-[var(--background)] text-[var(--foreground)]">
        <Eye size={10} aria-hidden />
      </span>
    )}
  </span>
);

const More = ({ count, className }: { count: number; className: string }) =>
  count > 0 && (
    <span className={`bg-[var(--border)] px-1 text-[var(--foreground)] ${CIRCLE} ${className}`}>
      +{count}
    </span>
  );

const PersonRow = ({ person }: { person: Participant }) => (
  <li className="flex min-h-8 items-center gap-2">
    <span aria-hidden className="contents">
      <Circle person={person} />
    </span>
    <span className="flex max-w-64 min-w-0 flex-col">
      <span className="[overflow-wrap:anywhere]">{nameOf(person)}</span>
      {person.viewer && (
        <span className="text-xs text-[var(--muted-foreground)]">{m.participants_viewer()}</span>
      )}
    </span>
  </li>
);

/** Geht die letzte Person, verschwindet der Knopf; hatte er den Fokus, bekommt ihn das Dokument. */
const useFocusAfterwards = (trigger: RefObject<HTMLButtonElement | null>) => {
  const leaveToDocument = useLeaveToDocument();
  // Läuft auch bei jeder Änderung der Liste; ob der Knopf wirklich weg ist, zeigt sich erst danach.
  useLayoutEffect(() => {
    const button = trigger.current;
    return () => {
      if (document.activeElement !== button) return;
      setTimeout(() => {
        if (!button?.isConnected && hasLostFocus()) leaveToDocument();
      });
    };
  });
};

const ParticipantsButton = ({ people }: { people: readonly Participant[] }) => {
  const trigger = useRef<HTMLButtonElement>(null);
  const { open, toggle, ref } = usePopover(trigger);
  useFocusAfterwards(trigger);
  const wide = circlesFor(people.length, PLACES);
  const phone = circlesFor(people.length, PHONE_PLACES);
  return (
    <div ref={ref} className="relative">
      <Button
        ref={trigger}
        variant="ghost"
        aria-expanded={open}
        // Am Handy höher als die Knöpfe daneben; die Kopfzeile wächst dafür nicht, sonst rückte das Dokument.
        className={`${TOUCH_SIZE} max-sm:-my-1`}
        onClick={toggle}
      >
        {/* Kein `aria-label`: Der Name des Knopfs muss enthalten, was darauf steht (WCAG 2.5.3). */}
        <span className="sr-only">{m.participants_button({ names: people.map(describe).join(", ") })}</span>
        <span className="flex -space-x-0.5">
          {people.slice(0, wide.shown).map((person, index) => (
            <Circle
              key={person.id}
              person={person}
              layer={wide.shown - index}
              className={index < phone.shown ? "" : "max-sm:hidden"}
            />
          ))}
          <More count={wide.more} className="max-sm:hidden" />
          <More count={phone.more} className="sm:hidden" />
        </span>
      </Button>
      {open && (
        // Die Liste wächst, während sie offen ist; `keepInWindow` merkt das an der Größe der `<ul>` in seinem Panel.
        <div
          ref={keepInWindow}
          data-panel
          // In der Liste ist nichts, was den Fokus nimmt; ohne das scrollt sie in Safari nicht mit der Tastatur.
          // biome-ignore lint/a11y/noNoninteractiveTabindex: eine scrollende Fläche (WCAG 2.1.1)
          tabIndex={0}
          className={`${popoverPanel} right-0 left-auto text-sm max-sm:top-12 ${FOCUS_RING}`}
        >
          <ul aria-label={m.participants_list()} className="m-0 flex list-none flex-col gap-2 p-0">
            {people.map((person) => (
              <PersonRow key={person.id} person={person} />
            ))}
          </ul>
        </div>
      )}
    </div>
  );
};

/**
 * Wer die Datei sonst noch offen hat, im Kopf des Editors: je Person ein Kreis mit ihrem Namen als Tooltip, und
 * hinter dem Knopf die Liste mit Namen, für Touch und Screenreader. Ist niemand da, fehlt auch der Knopf; eine
 * offene Liste ist danach zu.
 */
export const Participants = ({ people }: { people: readonly Participant[] }) =>
  people.length > 0 && <ParticipantsButton people={people} />;
