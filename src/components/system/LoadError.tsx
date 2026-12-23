interface LoadErrorProps {
  message: string;
  onRetry: () => unknown;
  retrying?: boolean;
}

/** "That did not load, try again" for a whole page or panel. */
export function LoadError({ message, onRetry, retrying = false }: LoadErrorProps) {
  return (
    <div role="alert" className="py-20 text-center text-sm text-muted-foreground">
      <p>{message}</p>
      <button
        type="button"
        onClick={() => void onRetry()}
        disabled={retrying}
        className="mt-4 rounded-lg bg-secondary px-4 py-2.5 text-sm font-semibold text-secondary-foreground hover:bg-card-hover disabled:opacity-60"
      >
        {retrying ? 'Trying again…' : 'Try again'}
      </button>
    </div>
  );
}
