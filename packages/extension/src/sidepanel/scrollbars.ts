const IDLE_MS = 900;

const installed = new WeakSet<Document>();

export function installScrollbarAutoHide(doc: Document = document): void {
  if (installed.has(doc)) return;
  installed.add(doc);

  const timers = new WeakMap<Element, number>();
  const reveal = (target: Element) => {
    target.setAttribute("data-scrolling", "");
    const existing = timers.get(target);
    if (existing !== undefined) window.clearTimeout(existing);
    const timer = window.setTimeout(() => {
      target.removeAttribute("data-scrolling");
      timers.delete(target);
    }, IDLE_MS);
    timers.set(target, timer);
  };

  doc.addEventListener(
    "scroll",
    (event) => {
      const target = event.target;
      if (target instanceof Element) {
        reveal(target);
      } else if (target === doc) {
        reveal(doc.documentElement);
      }
    },
    { capture: true, passive: true },
  );
}
