import { useState } from 'react';
import { CustomList, WatchlistItem } from '@/types/movie';
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { ReleaseCard } from '@/components/release/ReleaseCard';
import { fromMovie } from '@/types/digest';
import { useSeasons } from '@/hooks/useSeasons';
import { useProviders } from '@/hooks/useProviders';
import { Plus, Pencil, Trash2, ChevronDown, FolderOpen, Sparkles } from 'lucide-react';

interface CustomListsPanelProps {
  lists: CustomList[];
  listItems: Record<number, WatchlistItem[]>;
  onCreate: (name: string) => void;
  /** Resolves to whether it worked. */
  onRename: (id: number, name: string) => Promise<boolean>;
  onDelete: (id: number) => void;
  onRemoveItem: (listId: number, dbId: number) => void;
}

export function CustomListsPanel({ lists, listItems, onCreate, onRename, onDelete, onRemoveItem }: CustomListsPanelProps) {
  const [newName, setNewName] = useState('');
  const [openListId, setOpenListId] = useState<number | null>(null);
  const [renaming, setRenaming] = useState<CustomList | null>(null);
  const [rename, setRename] = useState('');
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState<CustomList | null>(null);
  const deletingCount = deleting ? (listItems[deleting.id] ?? []).length : 0;
  // One batch across every list's items, not one per list — see useRatings'
  // own comment for why this matters once there's more than a couple of lists.
  const seasonsFor = useSeasons(Object.values(listItems).flat());
  const providersFor = useProviders(Object.values(listItems).flat());

  const handleCreate = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newName.trim()) return;
    onCreate(newName.trim());
    setNewName('');
  };

  const handleRename = async (e: React.FormEvent) => {
    e.preventDefault();
    const name = rename.trim();
    if (!renaming || !name || saving) return;
    if (name !== renaming.name) {
      setSaving(true);
      const saved = await onRename(renaming.id, name);
      setSaving(false);
      // Left open on failure, so what was typed is still there to try again.
      if (!saved) return;
    }
    setRenaming(null);
  };

  return (
    <div className="space-y-5">
      <form onSubmit={handleCreate} className="flex items-center gap-2">
        <input
          type="text"
          aria-label="List name"
          value={newName}
          onChange={e => setNewName(e.target.value)}
          placeholder="e.g. Horror Marathon, K-Drama Binge..."
          className="flex-1 px-3.5 py-2.5 bg-card border border-border rounded-xl text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-accent/40 text-sm"
        />
        <button type="submit" className="inline-flex items-center justify-center gap-1.5 shrink-0 px-4 py-2.5 bg-accent text-accent-foreground rounded-xl hover:brightness-110 active:scale-95 transition-all text-sm font-semibold leading-none">
          <Plus size={16} className="shrink-0" /> Create
        </button>
      </form>

      {lists.length === 0 && (
        <div className="flex flex-col items-center justify-center py-16 text-muted-foreground">
          <Sparkles size={40} strokeWidth={1.5} className="mb-3 opacity-30 shrink-0" />
          <p className="text-sm font-medium">Create your first list</p>
          <p className="text-xs mt-1">Organize titles into themed collections</p>
        </div>
      )}

      <div className="space-y-2">
        {lists.map(list => {
          const items = listItems[list.id] || [];
          const isOpen = openListId === list.id;
          return (
            <div key={list.id} className="border border-border rounded-xl overflow-hidden bg-card">
              <div className="flex items-center justify-between p-3.5 hover:bg-card-hover transition-colors">
                <button
                  type="button"
                  aria-expanded={isOpen}
                  className="-my-2 min-h-10 flex-1 min-w-0 flex items-center gap-2.5 text-left"
                  onClick={() => setOpenListId(isOpen ? null : list.id)}
                >
                  <ChevronDown size={16} aria-hidden className={`text-muted-foreground shrink-0 transition-transform duration-200 ${isOpen ? '' : '-rotate-90'}`} />
                  <span className="font-medium text-sm text-foreground leading-none">{list.name}</span>
                  <span className="inline-flex min-w-5 items-center justify-center text-[10px] text-muted-foreground bg-secondary px-1.5 py-0.5 rounded-md font-semibold leading-none">{items.length}</span>
                </button>
                <button
                  type="button"
                  aria-label={`Rename list ${list.name}`}
                  onClick={() => {
                    setRename(list.name);
                    setRenaming(list);
                  }}
                  className="-my-2 inline-flex size-10 shrink-0 items-center justify-center sm:size-control hover:bg-secondary rounded-lg text-muted-foreground hover:text-foreground transition-colors"
                >
                  <Pencil size={16} className="shrink-0" />
                </button>
                <button type="button" aria-label={`Delete list ${list.name}`} onClick={() => setDeleting(list)} className="-my-2 inline-flex size-10 shrink-0 items-center justify-center sm:size-control hover:bg-danger/10 rounded-lg text-muted-foreground hover:text-danger transition-colors">
                  <Trash2 size={16} className="shrink-0" />
                </button>
              </div>
              {isOpen && (
                <div className="border-t border-border p-2.5 space-y-2 bg-secondary/30">
                  {items.length === 0 ? (
                    <p className="text-xs text-muted-foreground p-4 text-center">Search and add movies to this list</p>
                  ) : (
                    items.map(item => (
                      <ReleaseCard
                        key={item.dbId}
                        item={fromMovie(item)}
                        compact
                        seasons={seasonsFor(item.mediaType, item.id)}
                        providers={providersFor(item.mediaType, item.id)}
                        onRemove={() => onRemoveItem(list.id, item.dbId)}
                      />
                    ))
                  )}
                </div>
              )}
            </div>
          );
        })}
      </div>

      <Dialog open={renaming !== null} onOpenChange={(open) => !open && !saving && setRenaming(null)}>
        <DialogContent aria-describedby={undefined}>
          <DialogHeader>
            <DialogTitle>Rename list</DialogTitle>
          </DialogHeader>
          <form onSubmit={handleRename}>
            <input
              type="text"
              aria-label="New name"
              value={rename}
              onChange={(e) => setRename(e.target.value)}
              onFocus={(e) => e.target.select()}
              maxLength={200}
              className="w-full px-3.5 py-2.5 bg-secondary border border-border rounded-xl text-foreground focus:outline-none focus:ring-2 focus:ring-accent/40 text-sm"
            />
            <div className="mt-5 flex justify-end gap-2">
              <DialogClose type="button" className="rounded-lg bg-secondary px-4 py-2 text-xs font-semibold text-secondary-foreground hover:bg-card-hover">
                Cancel
              </DialogClose>
              <button
                type="submit"
                disabled={saving || !rename.trim()}
                className="rounded-lg bg-accent px-4 py-2 text-xs font-semibold text-accent-foreground hover:brightness-110 disabled:opacity-50"
              >
                Save
              </button>
            </div>
          </form>
        </DialogContent>
      </Dialog>

      <Dialog open={deleting !== null} onOpenChange={(open) => !open && setDeleting(null)}>
        <DialogContent>
          {deleting && (
            <>
              <DialogHeader>
                <DialogTitle>Delete list?</DialogTitle>
              </DialogHeader>
              <DialogDescription className="text-sm leading-relaxed break-words">
                {deletingCount === 0
                  ? `“${deleting.name}” is empty.`
                  : `“${deleting.name}” and the ${deletingCount} ${deletingCount === 1 ? 'title' : 'titles'} in it will be removed.`}{' '}
                This cannot be undone.
              </DialogDescription>
              <div className="mt-5 flex justify-end gap-2">
                <DialogClose className="rounded-lg bg-secondary px-4 py-2 text-xs font-semibold text-secondary-foreground hover:bg-card-hover">
                  Cancel
                </DialogClose>
                <button
                  type="button"
                  onClick={() => {
                    onDelete(deleting.id);
                    setDeleting(null);
                  }}
                  className="rounded-lg bg-danger/10 px-4 py-2 text-xs font-semibold text-danger hover:bg-danger/15"
                >
                  Delete list
                </button>
              </div>
            </>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}
