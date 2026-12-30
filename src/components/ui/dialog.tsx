import * as DialogPrimitive from '@radix-ui/react-dialog';
import { X } from 'lucide-react';
import type { ReactNode } from 'react';
import { cn } from '@/lib/utils';

export const Dialog = DialogPrimitive.Root;
export const DialogClose = DialogPrimitive.Close;

interface DialogContentProps {
  title: string;
  description?: string;
  children: ReactNode;
  className?: string;
  /** Call `preventDefault` to choose where focus goes on close. */
  onCloseAutoFocus?: (event: Event) => void;
}

export function DialogContent({ title, description, children, className, onCloseAutoFocus }: DialogContentProps) {
  return (
    <DialogPrimitive.Portal>
      <DialogPrimitive.Overlay className="fixed inset-0 z-40 bg-text/30 backdrop-blur-[1px]" />
      <DialogPrimitive.Content
        onCloseAutoFocus={onCloseAutoFocus}
        className={cn(
          'fixed top-1/2 left-1/2 z-50 flex max-h-[92vh] w-[min(700px,94vw)] -translate-x-1/2 -translate-y-1/2 flex-col gap-4 overflow-y-auto rounded-[10px] border border-line bg-panel p-7 shadow-[0_24px_60px_-12px_oklch(20%_0.02_40/0.35)]',
          className,
        )}
      >
        <div className="flex items-start justify-between gap-3 border-b border-line pb-4">
          <div className="flex flex-col gap-1">
            <DialogPrimitive.Title className="font-display text-[22px] font-semibold tracking-[-0.02em]">
              {title}
            </DialogPrimitive.Title>
            {description ? (
              <DialogPrimitive.Description className="text-muted">{description}</DialogPrimitive.Description>
            ) : (
              <DialogPrimitive.Description className="sr-only">{title}</DialogPrimitive.Description>
            )}
          </div>
          <DialogPrimitive.Close
            aria-label="Close"
            className="flex h-[30px] w-[30px] cursor-pointer items-center justify-center rounded-[7px] border-0 bg-transparent text-muted hover:bg-raised hover:text-text"
          >
            <X size={14} aria-hidden="true" />
          </DialogPrimitive.Close>
        </div>
        {children}
      </DialogPrimitive.Content>
    </DialogPrimitive.Portal>
  );
}
