interface ComingSoonProps {
  title: string;
  phase: number;
  summary: string;
}

/** Shown for sections that are scheduled for a later build phase. */
export function ComingSoon({ title, phase, summary }: ComingSoonProps) {
  return (
    <div className="flex flex-col gap-6">
      <h1 className="m-0 font-display text-[30px] font-semibold tracking-tight">{title}</h1>
      <div className="max-w-xl rounded-[14px] border border-line bg-panel p-6 shadow-card">
        <p className="m-0 text-xs font-semibold text-atext">Planned for Phase {phase}</p>
        <p className="mt-2 mb-0 text-[15px] leading-relaxed">{summary}</p>
      </div>
    </div>
  );
}
