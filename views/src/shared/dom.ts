/**
 * @file Small DOM helpers. Text only ever goes in through text nodes and
 * attributes, never as HTML: titles, channels and error messages come from the
 * open web.
 */

export type Child = Node | string | number | null | undefined | false;

type Attrs = Record<string, string | number | boolean | null | undefined | ((event: Event) => void)>;

/** Creates an element. `on…` attributes are listeners; null, undefined and false leave an attribute out. */
export function el<K extends keyof HTMLElementTagNameMap>(tag: K, attrs: Attrs = {}, ...children: Child[]): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  for (const [name, value] of Object.entries(attrs)) {
    if (typeof value === "function") node.addEventListener(name.slice(2), value);
    else if (value !== null && value !== undefined && value !== false) node.setAttribute(name, value === true ? "" : String(value));
  }
  node.append(...kept(children));
  return node;
}

function kept(children: Child[]): (Node | string)[] {
  return children
    .filter((child) => child !== null && child !== undefined && child !== false)
    .map((child) => (child instanceof Node ? child : String(child)));
}

/** Who drew what a root shows now. */
const owners = new WeakMap<HTMLElement, object>();

export interface Draw {
  /** Draws again. */
  (): void;
  /** Whether nothing newer has drawn into the root. */
  current(): boolean;
}

/**
 * Draws `view` into `root` and returns a function that draws it again. Focus
 * stays on the element with the same `data-k`; when that one is gone, it moves
 * to the one named by the old element's `data-k-next`. A box with a `data-s` name
 * stays scrolled where it was.
 *
 * A chat can run the tool again while a page is open. Once something newer has
 * drawn into `root`, drawing again does nothing, so an answer that arrives late
 * for the old view can't cover the new one.
 */
export function mount(root: HTMLElement, view: () => Child[]): Draw {
  const self = {};
  owners.set(root, self);
  const current = (): boolean => owners.get(root) === self;
  const draw = (): void => {
    if (!current()) return;
    const active = document.activeElement;
    const focused = active instanceof HTMLElement && root.contains(active) ? active.dataset : undefined;
    const scrolled = [...root.querySelectorAll<HTMLElement>("[data-s]")].map((box) => [box.dataset.s, box.scrollLeft, box.scrollTop] as const);
    root.replaceChildren(...kept(view()));
    for (const [name, left, top] of scrolled) {
      const box = root.querySelector(`[data-s="${CSS.escape(name ?? "")}"]`);
      if (box) [box.scrollLeft, box.scrollTop] = [left, top];
    }
    for (const key of [focused?.k, focused?.kNext]) {
      const target = key === undefined ? null : root.querySelector<HTMLElement>(`[data-k="${CSS.escape(key)}"]`);
      if (target) {
        target.focus({ preventScroll: true });
        break;
      }
    }
  };
  draw();
  return Object.assign(draw, { current });
}

/** Fills the page with one short message, for when there is nothing else to show. */
export function showState(root: HTMLElement, title: string, detail?: string, tone: "plain" | "error" = "plain"): void {
  owners.set(root, {});
  root.replaceChildren(
    el("div", { class: `state ${tone}`, role: tone === "error" ? "alert" : "status" }, el("p", {}, title), detail ? el("p", { class: "muted sm" }, detail) : null),
  );
}
