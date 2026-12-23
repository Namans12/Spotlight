import { useRef, useState } from 'react';
import { Check } from 'lucide-react';

/** Resolves to whether the save happened. Never rejects: whoever saves is the
 *  one who explains a failure. */
export type SaveHandler = () => boolean | Promise<boolean>;

interface ActionButtonProps {
  onClick: SaveHandler;
  icon: React.ReactNode;
  label: string;
  className: string;
  successClassName?: string;
  /** Needed when `label` is empty (icon-only button) so it stays announceable. */
  ariaLabel?: string;
  /** For labels that hide when their container is too narrow. */
  labelClassName?: string;
}

export function ActionButton({ onClick, icon, label, className, successClassName, ariaLabel, labelClassName }: ActionButtonProps) {
  const [added, setAdded] = useState(false);
  const saving = useRef(false);
  const name = ariaLabel || label;

  const handleClick = async (e: React.MouseEvent) => {
    // These buttons can sit inside a clickable card; the click is theirs alone.
    e.preventDefault();
    e.stopPropagation();
    if (saving.current || added) return;
    saving.current = true;
    const saved = await onClick();
    saving.current = false;
    if (!saved) return;
    setAdded(true);
    setTimeout(() => setAdded(false), 1500);
  };

  return (
    <button
      type="button"
      onClick={handleClick}
      // Renamed on success so the change is announced: the button keeps focus,
      // which is also why it is not disabled while it says "Added".
      aria-label={(added && name ? `Added: ${name}` : name) || undefined}
      className={`${added ? (successClassName || 'bg-watched/20 text-watched') : className} transition-all duration-200`}
      aria-disabled={added || undefined}
    >
      {added ? (
        <>
          <Check size={13} strokeWidth={3} className="shrink-0 animate-scale-in" />
          {label && <span className={labelClassName}>Added</span>}
        </>
      ) : (
        <>
          {icon}
          {label && <span className={labelClassName}>{label}</span>}
        </>
      )}
    </button>
  );
}
