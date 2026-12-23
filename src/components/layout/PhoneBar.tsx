import * as DialogPrimitive from '@radix-ui/react-dialog';
import { Menu, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Sidebar } from './Sidebar';
import { Brand } from './SidebarView';

/** Below 768px the sidebar is a drawer behind this bar's Menu button. The Mac window never gets that narrow. */
export function PhoneBar() {
  const [open, setOpen] = useState(false);

  // Close the drawer when the window grows to show the sidebar.
  useEffect(() => {
    const wide = window.matchMedia('(min-width: 48rem)');
    const close = () => {
      if (wide.matches) setOpen(false);
    };
    wide.addEventListener('change', close);
    return () => wide.removeEventListener('change', close);
  }, []);

  return (
    <DialogPrimitive.Root open={open} onOpenChange={setOpen}>
      <header className="flex shrink-0 items-center justify-between border-b border-line bg-side py-2 pr-4 pl-1.5 md:hidden">
        <Brand />
        <DialogPrimitive.Trigger asChild>
          <Button className="h-11">
            <Menu size={17} aria-hidden="true" />
            Menu
          </Button>
        </DialogPrimitive.Trigger>
      </header>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className="fixed inset-0 z-40 bg-text/30 md:hidden" />
        <DialogPrimitive.Content aria-describedby={undefined} className="fixed inset-y-0 left-0 z-50 flex max-w-[85vw] shadow-sheet md:hidden">
          <DialogPrimitive.Title className="sr-only">Menu</DialogPrimitive.Title>
          <Sidebar className="w-[272px] shrink overflow-y-auto" onNavigate={() => setOpen(false)} />
          <DialogPrimitive.Close
            aria-label="Close menu"
            className="absolute top-2.5 right-2 flex h-11 w-11 cursor-pointer items-center justify-center rounded-[8px] border-0 bg-transparent text-muted hover:bg-raised hover:text-text"
          >
            <X size={17} aria-hidden="true" />
          </DialogPrimitive.Close>
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}
