import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
  type RefObject,
} from "react";

const IDLE_MS = 900;
const MIN_THUMB_PX = 24;

export function OverlayScrollbar({
  scrollerRef,
  reversed = false,
}: {
  scrollerRef: RefObject<HTMLElement | null>;
  reversed?: boolean;
}) {
  const rootRef = useRef<HTMLDivElement>(null);
  const thumbRef = useRef<HTMLDivElement>(null);
  const hideTimerRef = useRef(0);
  const draggingRef = useRef(false);
  const dragRef = useRef({ startY: 0, startScrollTop: 0, travel: 1, maxScroll: 0 });

  const hideLater = useCallback(() => {
    window.clearTimeout(hideTimerRef.current);
    if (draggingRef.current) return;
    hideTimerRef.current = window.setTimeout(() => {
      hideTimerRef.current = 0;
      rootRef.current?.removeAttribute("data-visible");
    }, IDLE_MS);
  }, []);

  const reveal = useCallback(() => {
    rootRef.current?.setAttribute("data-visible", "true");
    hideLater();
  }, [hideLater]);

  const update = useCallback(() => {
    const scroller = scrollerRef.current;
    const root = rootRef.current;
    const thumb = thumbRef.current;
    if (!scroller || !root || !thumb) return;
    const maxScroll = scroller.scrollHeight - scroller.clientHeight;
    const trackHeight = root.clientHeight;
    const viewport = root.parentElement;
    const setFade = (top: boolean, bottom: boolean) => {
      if (!viewport) return;
      viewport.dataset.fadeTop = top ? "true" : "false";
      viewport.dataset.fadeBottom = bottom ? "true" : "false";
    };
    if (maxScroll <= 0 || trackHeight <= 0) {
      root.setAttribute("data-scrollable", "false");
      thumb.style.height = "0px";
      thumb.style.transform = "translate3d(0, 0, 0)";
      setFade(false, false);
      return;
    }
    root.setAttribute("data-scrollable", "true");
    const atBottom = reversed ? Math.abs(scroller.scrollTop) <= 2 : scroller.scrollTop >= maxScroll - 2;
    const atTop = reversed ? scroller.scrollTop <= -maxScroll + 2 : scroller.scrollTop <= 2;
    setFade(!atTop, !atBottom);
    const thumbHeight = Math.max(
      MIN_THUMB_PX,
      Math.min(trackHeight, (scroller.clientHeight / scroller.scrollHeight) * trackHeight),
    );
    const travel = Math.max(0, trackHeight - thumbHeight);
    const rawProgress = reversed
      ? (scroller.scrollTop + maxScroll) / maxScroll
      : scroller.scrollTop / maxScroll;
    const progress = Math.min(1, Math.max(0, rawProgress));
    thumb.style.height = `${thumbHeight}px`;
    thumb.style.transform = `translate3d(0, ${travel * progress}px, 0)`;
  }, [reversed, scrollerRef]);

  const setProgress = useCallback(
    (progress: number) => {
      const scroller = scrollerRef.current;
      if (!scroller) return;
      const maxScroll = scroller.scrollHeight - scroller.clientHeight;
      if (maxScroll <= 0) return;
      const clamped = Math.min(1, Math.max(0, progress));
      scroller.scrollTop = reversed ? -((1 - clamped) * maxScroll) : clamped * maxScroll;
      update();
      reveal();
    },
    [reversed, scrollerRef, update, reveal],
  );

  useEffect(() => {
    const scroller = scrollerRef.current;
    const viewport = rootRef.current?.parentElement;
    if (!scroller) return;
    let frame = 0;
    const scheduleUpdate = () => {
      if (frame) return;
      frame = window.requestAnimationFrame(() => {
        frame = 0;
        update();
      });
    };
    const onScroll = () => {
      scheduleUpdate();
      reveal();
    };
    scroller.addEventListener("scroll", onScroll, { passive: true });
    const resizeObserver = new ResizeObserver(scheduleUpdate);
    resizeObserver.observe(scroller);
    let observedBody: Element | null = null;
    const observeBody = () => {
      const body = scroller.querySelector("[data-thread-body]");
      if (body && body !== observedBody) {
        if (observedBody) resizeObserver.unobserve(observedBody);
        observedBody = body;
        resizeObserver.observe(body);
      }
      scheduleUpdate();
    };
    observeBody();
    const mutationObserver = new MutationObserver(observeBody);
    mutationObserver.observe(scroller, { childList: true });
    update();
    return () => {
      window.cancelAnimationFrame(frame);
      window.clearTimeout(hideTimerRef.current);
      scroller.removeEventListener("scroll", onScroll);
      resizeObserver.disconnect();
      mutationObserver.disconnect();
      if (viewport) {
        delete viewport.dataset.fadeTop;
        delete viewport.dataset.fadeBottom;
      }
    };
  }, [scrollerRef, update, reveal]);

  useLayoutEffect(() => {
    update();
  });

  useEffect(() => () => window.clearTimeout(hideTimerRef.current), []);

  const onThumbPointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    const scroller = scrollerRef.current;
    const root = rootRef.current;
    const thumb = thumbRef.current;
    if (!scroller || !root || !thumb) return;
    event.preventDefault();
    event.stopPropagation();
    const maxScroll = scroller.scrollHeight - scroller.clientHeight;
    const travel = Math.max(1, root.clientHeight - thumb.getBoundingClientRect().height);
    draggingRef.current = true;
    dragRef.current = { startY: event.clientY, startScrollTop: scroller.scrollTop, travel, maxScroll };
    root.setAttribute("data-dragging", "true");
    root.setAttribute("data-visible", "true");
    window.clearTimeout(hideTimerRef.current);
    event.currentTarget.setPointerCapture(event.pointerId);
  };

  const onThumbPointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (!draggingRef.current) return;
    const scroller = scrollerRef.current;
    if (!scroller) return;
    const drag = dragRef.current;
    if (drag.maxScroll <= 0 || drag.travel <= 0) return;
    const dy = event.clientY - drag.startY;
    scroller.scrollTop = drag.startScrollTop + (dy / drag.travel) * drag.maxScroll;
    update();
  };

  const endThumbDrag = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (!draggingRef.current) return;
    draggingRef.current = false;
    rootRef.current?.removeAttribute("data-dragging");
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
    hideLater();
  };

  const onTrackPointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== 0 || event.target !== event.currentTarget) return;
    const scroller = scrollerRef.current;
    const root = rootRef.current;
    const thumb = thumbRef.current;
    if (!scroller || !root || !thumb) return;
    event.preventDefault();
    const maxScroll = scroller.scrollHeight - scroller.clientHeight;
    if (maxScroll <= 0) return;
    const rect = root.getBoundingClientRect();
    const thumbHeight = thumb.getBoundingClientRect().height;
    const travel = Math.max(1, rect.height - thumbHeight);
    const progress = (event.clientY - rect.top - thumbHeight / 2) / travel;
    setProgress(progress);
  };

  return (
    <div
      ref={rootRef}
      aria-hidden="true"
      className="cs-overlay-scrollbar"
      data-scrollable="false"
      onPointerDown={onTrackPointerDown}
    >
      <div
        ref={thumbRef}
        className="cs-overlay-scrollbar-thumb"
        onPointerDown={onThumbPointerDown}
        onPointerMove={onThumbPointerMove}
        onPointerUp={endThumbDrag}
        onPointerCancel={endThumbDrag}
        onLostPointerCapture={() => {
          if (!draggingRef.current) return;
          draggingRef.current = false;
          rootRef.current?.removeAttribute("data-dragging");
          hideLater();
        }}
      />
    </div>
  );
}

export function OverlayScrollArea({
  scrollerRef,
  wrapperClassName = "",
  scrollerClassName = "",
  reversed = false,
  children,
}: {
  scrollerRef?: RefObject<HTMLDivElement | null>;
  wrapperClassName?: string;
  scrollerClassName?: string;
  reversed?: boolean;
  children: ReactNode;
}) {
  const localRef = useRef<HTMLDivElement>(null);
  const ref = scrollerRef ?? localRef;
  return (
    <div className={`relative flex min-h-0 min-w-0 flex-col ${wrapperClassName}`}>
      <div
        ref={ref}
        className={`cs-overlay-scroll-host min-h-0 flex-1 overflow-y-auto ${scrollerClassName}`}
      >
        {children}
      </div>
      <OverlayScrollbar scrollerRef={ref} reversed={reversed} />
    </div>
  );
}
