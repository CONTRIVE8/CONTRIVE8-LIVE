/** A controllable IntersectionObserver for tests: call show(el, ratio) / hide(el) to simulate scrolling items in and out of the list. */
type Cb = (entries: Partial<IntersectionObserverEntry>[]) => void;
export class FakeIO {
  static all: FakeIO[] = [];
  observed = new Set<Element>();
  disconnected = false;
  constructor(public cb: Cb, public opts?: IntersectionObserverInit) { FakeIO.all.push(this); }
  observe(el: Element) { this.observed.add(el); }
  unobserve(el: Element) { this.observed.delete(el); }
  disconnect() { this.observed.clear(); this.disconnected = true; }
  takeRecords() { return []; }
  static install() { FakeIO.all = []; (globalThis as unknown as { IntersectionObserver: unknown }).IntersectionObserver = FakeIO; }
  static live() { return FakeIO.all.filter((o) => !o.disconnected); }
  /** report every observed element matching `pick` as visible at `ratio` */
  static show(pick: (el: Element) => boolean, ratio = 1) { FakeIO.live().forEach((o) => { const hits = [...o.observed].filter(pick); if (hits.length) o.cb(hits.map((t) => ({ target: t, isIntersecting: ratio > 0, intersectionRatio: ratio }))); }); }
  static hide(pick: (el: Element) => boolean) { FakeIO.show(pick, 0); }
}
