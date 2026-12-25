import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Button } from "./button";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const host = document.createElement("div");
let root: Root;

const show = (element: React.ReactElement) => act(async () => root.render(element));
const button = () => host.querySelector("button") as HTMLButtonElement;
const click = () => act(async () => button().click());

beforeEach(() => {
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

describe("Button", () => {
  it("is locked while busy, but not `disabled`, which would cost it the focus", async () => {
    await show(<Button>Teilen</Button>);
    expect(button().hasAttribute("aria-disabled")).toBe(false);
    await show(<Button busy>Teilen</Button>);
    expect(button().getAttribute("aria-disabled")).toBe("true");
    expect(button().disabled).toBe(false);
  });

  it("lets no click through while busy", async () => {
    const onClick = vi.fn();
    await show(
      <Button busy onClick={onClick}>
        Teilen
      </Button>,
    );
    await click();
    expect(onClick).not.toHaveBeenCalled();
    await show(<Button onClick={onClick}>Teilen</Button>);
    await click();
    expect(onClick).toHaveBeenCalledTimes(1);
  });

  it("does not submit its form while busy", async () => {
    const onSubmit = vi.fn((event: React.FormEvent) => event.preventDefault());
    const form = (busy: boolean) => (
      <form onSubmit={onSubmit}>
        <Button type="submit" busy={busy}>
          Teilen
        </Button>
      </form>
    );
    await show(form(true));
    await click();
    expect(onSubmit).not.toHaveBeenCalled();
    await show(form(false));
    await click();
    expect(onSubmit).toHaveBeenCalledTimes(1);
  });

  /** Ob der Browser aus der gehaltenen Enter-Taste noch einen Klick machte. */
  const repeatsClick = async () => {
    const event = new KeyboardEvent("keydown", {
      key: "Enter",
      repeat: true,
      bubbles: true,
      cancelable: true,
    });
    await act(async () => button().dispatchEvent(event));
    return !event.defaultPrevented;
  };

  it("sends once for a held Enter, also when the answer is there before the key is up", async () => {
    await show(<Button busy={false}>Link erstellen</Button>);
    expect(await repeatsClick()).toBe(false);
  });

  it("repeats with a held Enter where nothing is sent", async () => {
    await show(<Button>Einzug vergrößern</Button>);
    expect(await repeatsClick()).toBe(true);
  });

  it("keeps an `aria-disabled` of the caller, who then says why nothing happens", async () => {
    await show(<Button aria-disabled>Unterschreiben</Button>);
    expect(button().getAttribute("aria-disabled")).toBe("true");
  });
});
