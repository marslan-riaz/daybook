import * as DialogPrimitive from '@radix-ui/react-dialog';
import { ListChecks, LogOut, Menu, X } from 'lucide-react';
import { useEffect, useState, type ReactNode } from 'react';
import { AppShell } from '@/components/layout/AppShell';
import { Brand, SidebarFrame, SidebarItem, WORKSPACE_ICONS, workspaceTile, workspaceTray } from '@/components/layout/SidebarView';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';

const PersonalIcon = WORKSPACE_ICONS.personal;

/** Only what this release has: the Personal workspace and Daily Tasks. */
function HostedSidebar({ className, onNavigate, signOut }: { className?: string; onNavigate: () => void; signOut: () => void }) {
  return (
    <SidebarFrame className={className}>
      {/* One workspace, so this is a label and not a switch. */}
      <div role="group" aria-label="Workspace" className={workspaceTray}>
        <div className={workspaceTile(true)}>
          <PersonalIcon size={14} strokeWidth={1.9} aria-hidden="true" />
          <span>Personal</span>
        </div>
      </div>
      <div className="flex flex-col gap-0.5">
        <SidebarItem icon={ListChecks} label="Daily Tasks" active onClick={onNavigate} />
      </div>
      <div className="mt-auto flex flex-col border-t border-line pt-3">
        <SidebarItem icon={LogOut} label="Sign out" onClick={signOut} />
      </div>
    </SidebarFrame>
  );
}

/** The Mac app's layout for the signed-in web app. On phones the sidebar is a drawer behind a Menu button. */
export function HostedShell({ signOut, children }: { signOut: () => void; children: ReactNode }) {
  const [open, setOpen] = useState(false);

  // The drawer is for phones only: close it when the window grows to show the sidebar.
  useEffect(() => {
    const wide = window.matchMedia('(min-width: 48rem)');
    const close = () => {
      if (wide.matches) setOpen(false);
    };
    wide.addEventListener('change', close);
    return () => wide.removeEventListener('change', close);
  }, []);

  const topBar = (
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
          <HostedSidebar className="w-[272px] shrink overflow-y-auto" onNavigate={() => setOpen(false)} signOut={signOut} />
          <DialogPrimitive.Close
            aria-label="Close menu"
            className={cn(
              'absolute top-2.5 right-2 flex h-11 w-11 cursor-pointer items-center justify-center rounded-[8px]',
              'border-0 bg-transparent text-muted hover:bg-raised hover:text-text',
            )}
          >
            <X size={17} aria-hidden="true" />
          </DialogPrimitive.Close>
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );

  return (
    <AppShell topBar={topBar} sidebar={<HostedSidebar className="hidden md:flex" onNavigate={() => {}} signOut={signOut} />}>
      {children}
    </AppShell>
  );
}
