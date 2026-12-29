import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import categories from "../../../../../internal/connectors/custom_icons.json";
import type { Locale } from "../i18n";
import { t } from "../i18n";
import { RippleButton } from "./RippleButton";

export const customConnectorIcon = (icon?: string) => categories.some((category) => category.icons.includes(icon ?? "")) ? icon! : "🌿";

export function ConnectorEmojiPicker({ locale, value, onChange }: { locale: Locale; value: string; onChange: (icon: string) => void }) {
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(() => Math.max(0, categories.findIndex((c) => c.icons.includes(value))));
  const [position, setPosition] = useState<{top: number; left: number; width: number; maxHeight: number}>();
  const trigger = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const close = () => { setOpen(false); trigger.current?.focus(); };
  useLayoutEffect(() => {
    if (!open) return;
    const place = () => {
      const rect = trigger.current?.getBoundingClientRect();
      if (!rect) return;
      const width = Math.min(320, window.innerWidth - 16);
      const below = window.innerHeight - rect.bottom - 16;
      const above = rect.top - 16;
      const height = Math.min(280, Math.max(below, above));
      setPosition({left: Math.max(8, Math.min(rect.left, window.innerWidth - width - 8)), top: below >= height ? rect.bottom + 8 : Math.max(8, rect.top - height - 8), width, maxHeight: height});
    };
    place();
    window.addEventListener("resize", place);
    window.addEventListener("scroll", place, true);
    return () => { window.removeEventListener("resize", place); window.removeEventListener("scroll", place, true); };
  }, [open]);
  useEffect(() => {
    if (!open) return;
    const pointer = (event: PointerEvent) => {
      if (!menu.current?.contains(event.target as Node) && !trigger.current?.contains(event.target as Node)) setOpen(false);
    };
    const key = (event: KeyboardEvent) => { if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); close(); } };
    document.addEventListener("pointerdown", pointer);
    document.addEventListener("keydown", key, true);
    return () => { document.removeEventListener("pointerdown", pointer); document.removeEventListener("keydown", key, true); };
  }, [open]);
  useEffect(() => {
    if (!open || !position) return;
    menu.current?.querySelector<HTMLButtonElement>('[aria-pressed="true"]')?.focus();
  }, [open, position, active]);
  return <>
    <button ref={trigger} type="button" aria-label={t(locale, "connectorsCustomIcon")} aria-haspopup="dialog" aria-expanded={open} onClick={() => { setActive(Math.max(0,categories.findIndex(c=>c.icons.includes(value)))); setOpen(v=>!v); }} className="flex h-10 w-12 items-center justify-center rounded-lg border border-[var(--line)] bg-[var(--panel-2)] text-[24px] hover:border-[var(--brass)]">
      <span aria-hidden="true">{value}</span>
    </button>
    {open && position ? createPortal(<div ref={menu} role="dialog" aria-label={t(locale, "connectorsCustomIcon")} style={position} className="fixed z-[100] flex flex-col overflow-hidden rounded-lg border border-[var(--line)] bg-[var(--panel)] shadow-xl">
      <div role="tablist" aria-label={t(locale, "connectorsCustomIcon")} className="flex shrink-0 flex-wrap gap-1 border-b border-[var(--line)] p-2">
        {categories.map((category,index)=><button key={category.id} type="button" role="tab" aria-selected={active===index} tabIndex={active===index?0:-1} onClick={()=>setActive(index)} onKeyDown={event=>{ if(event.key==='ArrowRight'||event.key==='ArrowLeft'){ event.preventDefault(); const next=(index+(event.key==='ArrowRight'?1:-1)+categories.length)%categories.length;setActive(next);menu.current?.querySelectorAll<HTMLButtonElement>('[role="tab"]')[next]?.focus(); } }} className={`rounded-md px-2 py-1 text-[11px] ${active===index?'bg-[var(--hover)] text-[var(--brass)]':'text-[var(--muted)] hover:bg-[var(--hover)]'}`}>{locale==='zh'?category.zh:category.en}</button>)}
      </div>
      <div role="tabpanel" aria-label={locale==='zh'?categories[active].zh:categories[active].en} className="grid min-h-0 grid-cols-6 gap-1 overflow-y-auto p-2">
        {categories[active].icons.map(icon=><RippleButton key={icon} aria-label={icon} aria-pressed={icon===value} onClick={()=>{onChange(icon);close();}} className={`flex h-9 items-center justify-center rounded-md border text-[22px] ${icon===value?'border-[var(--brass)] bg-[var(--hover)]':'border-transparent hover:bg-[var(--hover)]'}`}><span aria-hidden="true">{icon}</span></RippleButton>)}
      </div>
    </div>,document.body):null}
  </>;
}
