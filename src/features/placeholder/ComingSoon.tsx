interface ComingSoonProps {
  title: string;
  phase: number;
  summary: string;
}

/** Shown for sections that are scheduled for a later build phase. */
export function ComingSoon({ title, phase, summary }: ComingSoonProps) {
  return (
    <div className="flex flex-col gap-6">
      <h1 className="m-0 font-display text-[34px] leading-[1.05] font-semibold tracking-[-0.03em]">{title}</h1>
      <div className="max-w-xl rounded-[8px] bg-panel p-7 shadow-sheet">
        <p className="m-0 text-[13px] font-medium text-signal-ink">Planned for Phase {phase}</p>
        <p className="mt-2 mb-0 text-[15px] leading-relaxed">{summary}</p>
      </div>
    </div>
  );
}
