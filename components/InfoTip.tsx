"use client";

import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";

interface InfoTipProps {
  /** Short name of the option, used for the button's accessible label. */
  label: string;
  /** Plain-English explanation shown on hover, keyboard focus, or tap. */
  text: string;
  /** Optional extra tip, e.g. what raising or lowering the value does. */
  effect?: string;
}

const GAP = 8;
const EDGE = 12;

/**
 * Accessible tooltip trigger (?) that works with mouse hover, keyboard focus, and touch tap.
 * Renders a viewport-clamped fixed popover so it never clips inside cards or on 320px screens.
 */
export function InfoTip({ label, text, effect }: InfoTipProps) {
  const tipId = useId();
  const btnRef = useRef<HTMLButtonElement>(null);
  const tipRef = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [pinned, setPinned] = useState(false);
  const [pos, setPos] = useState<{ top: number; left: number; ready: boolean }>({ top: 0, left: 0, ready: false });

  useLayoutEffect(() => {
    if (!open || !btnRef.current || !tipRef.current) return;
    const br = btnRef.current.getBoundingClientRect();
    const tr = tipRef.current.getBoundingClientRect();
    const vw = window.innerWidth;
    const vh = window.innerHeight;

    let left = br.left + br.width / 2 - tr.width / 2;
    left = Math.max(EDGE, Math.min(left, vw - tr.width - EDGE));

    let top = br.top - tr.height - GAP;
    if (top < EDGE) top = Math.min(br.bottom + GAP, vh - tr.height - EDGE);

    setPos({ top, left, ready: true });
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const close = () => {
      setOpen(false);
      setPinned(false);
      setPos((p) => (p.ready ? { ...p, ready: false } : p));
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") close();
    };
    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as Node;
      if (btnRef.current?.contains(target) || tipRef.current?.contains(target)) return;
      close();
    };
    window.addEventListener("keydown", onKey);
    window.addEventListener("pointerdown", onPointerDown);
    window.addEventListener("scroll", close, true);
    window.addEventListener("resize", close);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("pointerdown", onPointerDown);
      window.removeEventListener("scroll", close, true);
      window.removeEventListener("resize", close);
    };
  }, [open]);

  return (
    <span className="inline-flex shrink-0 items-center">
      <button
        ref={btnRef}
        type="button"
        aria-label={`About ${label}`}
        aria-expanded={open}
        aria-describedby={open ? tipId : undefined}
        onMouseEnter={() => setOpen(true)}
        onMouseLeave={() => {
          if (!pinned) {
            setOpen(false);
            setPos((p) => (p.ready ? { ...p, ready: false } : p));
          }
        }}
        onFocus={() => setOpen(true)}
        onBlur={() => {
          if (!pinned) {
            setOpen(false);
            setPos((p) => (p.ready ? { ...p, ready: false } : p));
          }
        }}
        onClick={(e) => {
          e.preventDefault();
          e.stopPropagation();
          if (pinned) {
            setPinned(false);
            setOpen(false);
            setPos((p) => (p.ready ? { ...p, ready: false } : p));
          } else {
            setPinned(true);
            setOpen(true);
          }
        }}
        className={`inline-flex h-5 w-5 cursor-help items-center justify-center rounded-full border text-[11px] font-semibold leading-none ${
          open
            ? "border-entry bg-raised text-entry"
            : "border-rule-strong bg-panel text-muted hover:border-entry hover:text-entry"
        }`}
      >
        ?
      </button>
      {open && (
        <div
          ref={tipRef}
          id={tipId}
          role="tooltip"
          style={{ top: pos.top, left: pos.left, visibility: pos.ready ? "visible" : "hidden" }}
          className="fixed z-50 w-72 max-w-[calc(100vw-24px)] rounded-lg border border-rule-strong bg-raised p-3.5 text-left text-xs leading-relaxed text-body shadow-xl"
        >
          <p className="font-bold text-text">{label}</p>
          <p className="mt-1">{text}</p>
          {effect && <p className="mt-1.5 border-t border-rule pt-1.5 text-muted">{effect}</p>}
        </div>
      )}
    </span>
  );
}
