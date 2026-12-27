interface SectionHeadingProps {
  title: string;
  icon?: React.ReactNode;
  count?: number;
  /** A few words of context after the title. */
  note?: string | null;
  /** Sits at the far end of the line. */
  action?: React.ReactNode;
  id?: string;
}

/** The one heading for a section of titles, so every page lines up the same way. */
export function SectionHeading({ title, icon, count, note, action, id }: SectionHeadingProps) {
  return (
    <div className="mb-3 flex min-h-6 items-center gap-2">
      {icon && <span className="grid size-5 shrink-0 place-items-center text-accent" aria-hidden>{icon}</span>}
      <h2 id={id} className="font-display text-base font-semibold leading-6 text-foreground max-sm:whitespace-nowrap">{title}</h2>
      {count != null && <span className="shrink-0 text-xs leading-6 tabular-nums text-muted-foreground">{count}</span>}
      {note && <span className="min-w-0 truncate text-xs leading-6 text-muted-foreground max-sm:hidden">{note}</span>}
      <span aria-hidden className="h-px min-w-4 flex-1 bg-border" />
      {action}
    </div>
  );
}
