import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { cn } from '@/lib/utils';

export type MenuEntry =
  | { kind: 'item'; label: string; icon?: ReactNode; onSelect: () => void; danger?: boolean }
  | { kind: 'label'; label: string }
  | { kind: 'separator' };

interface MenuProps {
  /** Accessible name of the trigger button. */
  label: string;
  trigger: ReactNode;
  entries: MenuEntry[];
  triggerClassName?: string;
}

const WIDTH = 220;

const dismissals = new WeakSet<Event>();

/** Whether this press closed an open menu, so what is underneath should not also act on it. */
export const closedAMenu = (event: Event) => dismissals.has(event);

/**
 * A small dropdown menu. Rendered in a portal with fixed positioning so a
 * scrolling parent (the weekly board) cannot clip it. Closes on outside click,
 * Escape, scroll or resize; arrow keys move between items.
 */
export function Menu({ label, trigger, entries, triggerClassName }: MenuProps) {
  const [open, setOpen] = useState(false);
  const [position, setPosition] = useState<{ top: number; left: number } | null>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    if (!open || !buttonRef.current) return;
    const rect = buttonRef.current.getBoundingClientRect();
    const height = menuRef.current?.offsetHeight ?? 0;
    const below = rect.bottom + 4;
    const top = below + height > window.innerHeight - 8 ? Math.max(8, rect.top - height - 4) : below;
    const left = Math.min(Math.max(8, rect.right - WIDTH), window.innerWidth - WIDTH - 8);
    setPosition({ top, left });
    menuRef.current?.querySelector<HTMLButtonElement>('[role=menuitem]')?.focus();
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const close = () => setOpen(false);
    const onPointer = (event: PointerEvent) => {
      const target = event.target as Node;
      if (!menuRef.current?.contains(target) && !buttonRef.current?.contains(target)) {
        dismissals.add(event);
        close();
      }
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.stopPropagation();
        close();
        buttonRef.current?.focus();
      }
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        event.preventDefault();
        const items = [...(menuRef.current?.querySelectorAll<HTMLButtonElement>('[role=menuitem]') ?? [])];
        const index = items.indexOf(document.activeElement as HTMLButtonElement);
        const next = event.key === 'ArrowDown' ? index + 1 : index - 1;
        items[(next + items.length) % items.length]?.focus();
      }
    };
    document.addEventListener('pointerdown', onPointer, true);
    document.addEventListener('keydown', onKey, true);
    window.addEventListener('resize', close);
    window.addEventListener('scroll', close, true);
    return () => {
      document.removeEventListener('pointerdown', onPointer, true);
      document.removeEventListener('keydown', onKey, true);
      window.removeEventListener('resize', close);
      window.removeEventListener('scroll', close, true);
    };
  }, [open]);

  return (
    <>
      <button
        ref={buttonRef}
        type="button"
        aria-label={label}
        title={label}
        aria-haspopup="menu"
        aria-expanded={open}
        // Keep a click here from also starting a drag or selecting the card underneath.
        onPointerDown={(e) => e.stopPropagation()}
        onClick={(e) => {
          e.stopPropagation();
          setOpen((o) => !o);
        }}
        className={cn(
          'flex h-7 w-7 shrink-0 cursor-pointer items-center justify-center rounded-md border-0 bg-transparent text-muted hover:bg-raised hover:text-text',
          open && 'bg-raised text-text',
          triggerClassName,
        )}
      >
        {trigger}
      </button>
      {open
        ? createPortal(
            <div
              ref={menuRef}
              role="menu"
              aria-label={label}
              style={{ top: position?.top ?? -9999, left: position?.left ?? -9999, width: WIDTH }}
              className="fixed z-50 flex flex-col rounded-[8px] border border-line bg-panel p-1 shadow-[0_12px_30px_-8px_oklch(20%_0.02_40/0.28)]"
              onPointerDown={(e) => e.stopPropagation()}
              onClick={(e) => e.stopPropagation()}
            >
              {entries.map((entry, index) =>
                entry.kind === 'separator' ? (
                  <div key={index} role="separator" className="my-1 h-px bg-line" />
                ) : entry.kind === 'label' ? (
                  <span key={index} className="px-2.5 pt-1.5 pb-0.5 text-[11px] font-semibold text-muted">
                    {entry.label}
                  </span>
                ) : (
                  <button
                    key={index}
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setOpen(false);
                      entry.onSelect();
                    }}
                    className={cn(
                      'flex h-8 w-full cursor-pointer items-center gap-2 rounded-md border-0 bg-transparent px-2.5 text-left text-[13px] outline-none hover:bg-raised focus:bg-raised',
                      entry.danger ? 'text-urg' : 'text-text',
                    )}
                  >
                    {entry.icon ? <span className="flex w-4 justify-center text-muted">{entry.icon}</span> : null}
                    {entry.label}
                  </button>
                ),
              )}
            </div>,
            document.body,
          )
        : null}
    </>
  );
}
