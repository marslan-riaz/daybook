import { useState } from 'react';
import { cn } from '@/lib/utils';

const URL_PATTERN = /(https?:\/\/[^\s]+)/g;

/** "https://www.example.com/servicehub?id=…" -> "example.com/servicehub…" */
export function shortUrl(url: string): string {
  try {
    const parsed = new URL(url);
    const host = parsed.hostname.replace(/^www\./, '');
    const path = parsed.pathname === '/' ? '' : parsed.pathname;
    const short = `${host}${path}`;
    if (short.length > 40) return `${short.slice(0, 38)}…`;
    return parsed.search || parsed.hash ? `${short}…` : short;
  } catch {
    return url.length > 40 ? `${url.slice(0, 38)}…` : url;
  }
}

/**
 * Notes text: folded to two lines with "more" when long, and links shortened to
 * their address. Clicking a link copies the full address (Daybook does not open
 * a browser itself).
 */
export function NotesText({ text, className }: { text: string; className?: string }) {
  const [open, setOpen] = useState(false);
  const [copied, setCopied] = useState<string | null>(null);
  const long = text.length > 140 || text.split('\n').length > 2;

  const copy = async (url: string) => {
    try {
      await navigator.clipboard.writeText(url);
      setCopied(url);
      window.setTimeout(() => setCopied(null), 1500);
    } catch {
      setCopied(null);
    }
  };

  return (
    <div className={cn('flex flex-col items-start gap-0.5 text-xs text-muted', className)}>
      <span className={cn('whitespace-pre-wrap break-words', !open && long && 'line-clamp-2')}>
        {(open || !long ? text : text.replace(/\n\s*\n+/g, '\n')).split(URL_PATTERN).map((part, i) =>
          i % 2 === 1 ? (
            <button
              key={i}
              type="button"
              title={`${part}\nClick to copy`}
              onClick={() => void copy(part)}
              className="cursor-pointer border-0 bg-transparent p-0 text-left text-xs text-atext underline decoration-atext/40 underline-offset-2 hover:decoration-atext"
            >
              {copied === part ? 'Copied ✓' : shortUrl(part)}
            </button>
          ) : (
            <span key={i}>{part}</span>
          ),
        )}
      </span>
      {long ? (
        <button
          type="button"
          onClick={() => setOpen((o) => !o)}
          className="cursor-pointer border-0 bg-transparent p-0 text-[11px] font-medium text-atext hover:underline"
        >
          {open ? 'less' : 'more'}
        </button>
      ) : null}
    </div>
  );
}
