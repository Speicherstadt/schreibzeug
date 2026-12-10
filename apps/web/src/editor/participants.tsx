import type { Participant } from "@schreibzeug/editor-core";
import { Eye } from "lucide-react";
import { useId, useRef } from "react";
import { initialsOf } from "../account/initials";
import { m } from "../paraglide/messages";
import { Button, TOUCH_SIZE } from "../ui/button";
import { usePopover } from "../ui/use-popover";

/** Places for circles in the head; from one person more, the last says "+n" (issue #151). */
const PLACES = 4;
/** On a phone the row also holds back, name, saving and the tools. */
const PHONE_PLACES = 2;

/** How many circles `count` people get in `places`, and how many the "+n" stands for. */
export const circlesFor = (count: number, places: number): { shown: number; more: number } =>
  count <= places ? { shown: count, more: 0 } : { shown: places - 1, more: count - (places - 1) };

const nameOf = (person: Participant) => person.name || m.participants_guest();

/** The name, and that the person may only look if so. */
const describe = (person: Participant) =>
  person.viewer ? m.participants_as_viewer({ name: nameOf(person) }) : nameOf(person);

type CircleProps = { person: Participant; className?: string; hidden?: boolean; layer?: number };

/**
 * Initials on the person's cursor colour, as the name over their cursor (cursor-labels.tsx): the
 * engine's dark shade of it, which takes white text. An eye marks someone who may only look. In the
 * row each circle lies over the next (`layer`), so the eye stays in sight.
 */
const Circle = ({ person, className = "", hidden = false, layer }: CircleProps) => (
  <span
    // In the list the name follows the circle; there it would only repeat it.
    aria-hidden={hidden || undefined}
    title={hidden ? undefined : describe(person)}
    className={`relative flex size-6 shrink-0 items-center justify-center rounded-full text-[0.625rem] leading-none font-semibold text-white ring-2 ring-[var(--background)] ${className}`}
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

const More = ({ count, className }: { count: number; className: string }) => (
  <span
    className={`flex h-6 min-w-6 shrink-0 items-center justify-center rounded-full bg-[var(--border)] px-1 text-[0.625rem] font-semibold text-[var(--foreground)] ring-2 ring-[var(--background)] ${className}`}
  >
    +{count}
  </span>
);

/**
 * Who else has the file open, in the editor's head: a circle per person, with the name as tooltip,
 * and behind the button the list with names, for touch and screen readers. Nobody else, no button.
 */
export const Participants = ({ people }: { people: readonly Participant[] }) => {
  const button = useRef<HTMLButtonElement>(null);
  const { open, toggle, ref } = usePopover(button);
  const listId = useId();
  if (people.length === 0) return null;
  const wide = circlesFor(people.length, PLACES);
  const phone = circlesFor(people.length, PHONE_PLACES);
  return (
    <div ref={ref} className="relative">
      <Button
        ref={button}
        variant="ghost"
        aria-label={m.participants_button({ names: people.map(describe).join(", ") })}
        aria-expanded={open}
        aria-controls={listId}
        className={TOUCH_SIZE}
        onClick={toggle}
      >
        <span className="flex -space-x-1">
          {people.slice(0, wide.shown).map((person, index) => (
            <Circle
              key={person.id}
              person={person}
              layer={wide.shown - index}
              className={index < phone.shown ? "" : "max-sm:hidden"}
            />
          ))}
          {wide.more > 0 && <More count={wide.more} className="max-sm:hidden" />}
          {phone.more > 0 && <More count={phone.more} className="sm:hidden" />}
        </span>
      </Button>
      <ul
        id={listId}
        hidden={!open}
        aria-label={m.participants_list()}
        className="absolute top-full right-0 z-20 m-0 mt-1 flex w-max max-w-72 list-none flex-col gap-1 rounded-lg border border-[var(--border)] bg-[var(--background)] p-2 text-sm shadow-lg"
      >
        {people.map((person) => (
          <li key={person.id} className="flex min-h-8 items-center gap-2">
            <Circle person={person} hidden />
            <span className="flex min-w-0 flex-col">
              <span className="truncate">{nameOf(person)}</span>
              {person.viewer && (
                <span className="text-xs text-[var(--muted-foreground)]">{m.participants_viewer()}</span>
              )}
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
};
