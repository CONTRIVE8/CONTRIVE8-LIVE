/**
 * A small, dependency-free stand-in for the parts of @testing-library/react these tests use
 * (render / screen / within / fireEvent / waitFor), built on React's own createRoot + act.
 * (The real library needs the separate @testing-library/dom package, which this project doesn't install.)
 *
 * Queries follow the same rules as the real ones where it matters: getBy* throws unless exactly one element
 * matches, queryBy* returns null when none do, and elements hidden behind an open modal (aria-hidden) are
 * not found by role.
 */
import { act, type ReactElement } from "react";
import { createRoot, type Root } from "react-dom/client";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const mounted: { root: Root; container: HTMLElement }[] = [];

export function render(ui: ReactElement) {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  mounted.push({ root, container });
  act(() => root.render(ui));
  return {
    container,
    rerender: (next: ReactElement) => act(() => root.render(next)),
    unmount: () => { act(() => root.unmount()); container.remove(); const i = mounted.findIndex((m) => m.root === root); if (i >= 0) mounted.splice(i, 1); },
  };
}

export function cleanup() {
  for (const m of mounted.splice(0)) { act(() => m.root.unmount()); m.container.remove(); }
  document.body.innerHTML = "";
}

type Matcher = string | RegExp;
const norm = (s: string | null | undefined) => (s ?? "").replace(/\s+/g, " ").trim();
const matches = (value: string, m: Matcher) => (typeof m === "string" ? norm(value) === norm(m) : m.test(norm(value)));
const describeMatcher = (m: Matcher) => (typeof m === "string" ? `"${m}"` : String(m));

const hiddenByModal = (el: Element) => !!el.closest('[aria-hidden="true"]');
/** Text content WITHOUT anything inside aria-hidden="true" (as the accessible-name rules say). */
const visibleText = (el: Element) => { const c = el.cloneNode(true) as Element; c.querySelectorAll('[aria-hidden="true"]').forEach((n) => n.remove()); return norm(c.textContent); };
const accessibleName = (el: Element) => el.getAttribute("aria-label") ?? visibleText(el);

const ROLE_SELECTOR: Record<string, string> = {
  button: 'button, [role="button"]', link: "a[href]", dialog: '[role="dialog"]', alert: '[role="alert"]', listitem: "li", list: "ul, ol", heading: "h1, h2, h3, h4, h5, h6",
};

function queriesFor(root: ParentNode) {
  const byRole = (role: string, opts: { name?: Matcher } = {}) => {
    const sel = ROLE_SELECTOR[role] ?? `[role="${role}"]`;
    return Array.from(root.querySelectorAll(sel)).filter((el) => {
      if (hiddenByModal(el)) return false;
      if (role === "alert" && norm(el.textContent) === "") return false; // an empty live region has nothing to report
      return opts.name === undefined || matches(accessibleName(el), opts.name);
    }) as HTMLElement[];
  };
  const byText = (m: Matcher, opts: { selector?: string } = {}) =>
    (Array.from(root.querySelectorAll(opts.selector ?? "*")) as HTMLElement[]).filter((el) => {
      if (["SCRIPT", "STYLE"].includes(el.tagName)) return false;
      const own = Array.from(el.childNodes).filter((n) => n.nodeType === 3).map((n) => n.textContent).join("");
      return own.trim() !== "" && matches(own, m);
    });
  const byLabel = (m: Matcher) => {
    const found = new Set<HTMLElement>();
    root.querySelectorAll("[aria-label]").forEach((el) => { if (matches(el.getAttribute("aria-label")!, m)) found.add(el as HTMLElement); });
    root.querySelectorAll("label").forEach((label) => {
      if (!matches(label.textContent ?? "", m)) return;
      const id = label.getAttribute("for");
      const target = id ? (root as Document | HTMLElement).querySelector?.(`#${CSS.escape(id)}`) : label.querySelector("input, textarea, select");
      if (target) found.add(target as HTMLElement);
    });
    return Array.from(found);
  };

  const one = <T extends Element>(list: T[], what: string): T => {
    if (list.length === 0) throw new Error(`Unable to find an element ${what}`);
    if (list.length > 1) throw new Error(`Found ${list.length} elements ${what}, expected exactly one`);
    return list[0];
  };
  const maybe = <T extends Element>(list: T[], what: string): T | null => {
    if (list.length > 1) throw new Error(`Found ${list.length} elements ${what}, expected at most one`);
    return list[0] ?? null;
  };

  const q = {
    getByRole: (role: string, o?: { name?: Matcher }) => one(byRole(role, o), `with role ${role}${o?.name ? ` and name ${describeMatcher(o.name)}` : ""}`),
    getAllByRole: (role: string, o?: { name?: Matcher }) => { const l = byRole(role, o); if (!l.length) throw new Error(`No elements with role ${role}`); return l; },
    queryByRole: (role: string, o?: { name?: Matcher }) => maybe(byRole(role, o), `with role ${role}`),
    getByText: (m: Matcher, o?: { selector?: string }) => one(byText(m, o), `with text ${describeMatcher(m)}`),
    getAllByText: (m: Matcher, o?: { selector?: string }) => { const l = byText(m, o); if (!l.length) throw new Error(`No elements with text ${describeMatcher(m)}`); return l; },
    queryByText: (m: Matcher, o?: { selector?: string }) => maybe(byText(m, o), `with text ${describeMatcher(m)}`),
    getByTestId: (id: string) => one(Array.from(root.querySelectorAll(`[data-testid="${id}"]`)) as HTMLElement[], `with test id ${id}`),
    getAllByTestId: (id: string) => { const l = Array.from(root.querySelectorAll(`[data-testid="${id}"]`)) as HTMLElement[]; if (!l.length) throw new Error(`No elements with test id ${id}`); return l; },
    queryAllByTestId: (id: string) => Array.from(root.querySelectorAll(`[data-testid="${id}"]`)) as HTMLElement[],
    queryByTestId: (id: string) => maybe(Array.from(root.querySelectorAll(`[data-testid="${id}"]`)) as HTMLElement[], `with test id ${id}`),
    getByLabelText: (m: Matcher) => one(byLabel(m), `labelled ${describeMatcher(m)}`),
    queryByLabelText: (m: Matcher) => maybe(byLabel(m), `labelled ${describeMatcher(m)}`),
  };
  return {
    ...q,
    findByRole: (role: string, o?: { name?: Matcher }) => waitFor(() => q.getByRole(role, o)),
    findAllByRole: (role: string, o?: { name?: Matcher }) => waitFor(() => q.getAllByRole(role, o)),
    findByText: (m: Matcher, o?: { selector?: string }) => waitFor(() => q.getByText(m, o)),
    findByLabelText: (m: Matcher) => waitFor(() => q.getByLabelText(m)),
  };
}

export const screen = queriesFor(document);
export const within = (el: HTMLElement) => queriesFor(el);

export async function waitFor<T>(cb: () => T, opts: { timeout?: number; interval?: number } = {}): Promise<T> {
  const { timeout = 2000, interval = 10 } = opts;
  const start = Date.now();
  for (;;) {
    try { return cb(); } catch (e) {
      if (Date.now() - start > timeout) throw e;
      await act(async () => { await new Promise((r) => setTimeout(r, interval)); });
    }
  }
}

const setNativeValue = (el: HTMLInputElement | HTMLTextAreaElement, value: string) => {
  const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  Object.getOwnPropertyDescriptor(proto, "value")!.set!.call(el, value);
};

/** jsdom has no PointerEvent: a MouseEvent of the pointer type carrying clientX / clientY / pointerId is what React's handlers read. */
const pointer = (type: string) => (el: Element, init: { clientX?: number; clientY?: number; pointerId?: number } = {}) => {
  act(() => {
    const e = new MouseEvent(type, { bubbles: true, cancelable: true, clientX: init.clientX ?? 0, clientY: init.clientY ?? 0 });
    Object.defineProperty(e, "pointerId", { value: init.pointerId ?? 1 });
    el.dispatchEvent(e);
  });
};

export const fireEvent = {
  pointerDown: pointer("pointerdown"), pointerMove: pointer("pointermove"), pointerUp: pointer("pointerup"), pointerCancel: pointer("pointercancel"),
  click: (el: Element) => { act(() => { el.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true })); }); },
  change: (el: Element, init: { target: { value: string } }) => {
    if (el instanceof HTMLSelectElement) { act(() => { el.value = init.target.value; el.dispatchEvent(new Event("change", { bubbles: true })); }); return; }
    act(() => { setNativeValue(el as HTMLInputElement, init.target.value); el.dispatchEvent(new Event("input", { bubbles: true })); });
  },
  keyDown: (el: Element | Document, init: { key: string }) => { act(() => { el.dispatchEvent(new KeyboardEvent("keydown", { key: init.key, bubbles: true, cancelable: true })); }); },
};
