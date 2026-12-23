import type { Key, ReactNode } from 'react';

/**
 * The window layout: sidebar beside one scrolling page. No storage, so the Mac app and the
 * hosted web app share it. `topBar` is the hosted app's phone bar; the Mac app has none.
 */
export function AppShell({ sidebar, topBar, mainKey, children }: {
  sidebar: ReactNode;
  topBar?: ReactNode;
  /** Changing it redraws the page from scratch. */
  mainKey?: Key;
  children: ReactNode;
}) {
  return (
    <div className="flex h-full max-md:flex-col">
      {topBar}
      {sidebar}
      <main key={mainKey} className="min-h-0 min-w-0 flex-1 overflow-y-auto px-4 pt-5 pb-8 md:px-8 md:pt-7">
        {children}
      </main>
    </div>
  );
}
