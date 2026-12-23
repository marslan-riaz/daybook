import { ImagePlus, X } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { Dialog, DialogContent } from '@/components/ui/dialog';
import { getRepositories } from '@/data';
import type { Attachment } from '@/domain/types';
import { attachmentUrl, deleteAttachmentFile, pickImages, saveAttachmentFile } from '@/platform/files';

function Thumb({ attachment, onOpen, onRemove }: { attachment: Attachment; onOpen: (url: string) => void; onRemove: () => void }) {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    let cancelled = false;
    attachmentUrl(attachment.storedPath)
      .then((resolved) => !cancelled && setUrl(resolved))
      .catch(() => !cancelled && setUrl(null));
    return () => {
      cancelled = true;
    };
  }, [attachment.storedPath]);

  return (
    <div className="relative h-[72px] overflow-hidden rounded-[7px] border border-line bg-raised">
      {url ? (
        <button
          type="button"
          className="block h-full w-full cursor-zoom-in border-0 p-0"
          aria-label={`Open ${attachment.fileName}`}
          onClick={() => onOpen(url)}
        >
          <img src={url} alt={attachment.fileName} className="h-full w-full object-cover" />
        </button>
      ) : (
        <span className="flex h-full items-center justify-center px-1 text-center text-[11px] text-muted">
          {attachment.fileName}
        </span>
      )}
      <button
        type="button"
        aria-label={`Remove ${attachment.fileName}`}
        onClick={onRemove}
        className="absolute top-1 right-1 flex h-5 w-5 cursor-pointer items-center justify-center rounded-full border-0 bg-text/70 text-bg"
      >
        <X size={12} aria-hidden="true" />
      </button>
    </div>
  );
}

/** Image attachments of one task: view, add, remove. */
export function Attachments({ taskId }: { taskId: string }) {
  const [items, setItems] = useState<Attachment[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [preview, setPreview] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const { attachments } = await getRepositories();
      setItems(await attachments.listForTask(taskId));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }, [taskId]);

  useEffect(() => {
    setItems([]);
    setError(null);
    void load();
  }, [load]);

  const add = async () => {
    setError(null);
    try {
      const picked = await pickImages();
      const { attachments } = await getRepositories();
      for (const image of picked) {
        const storedPath = await saveAttachmentFile(taskId, image);
        await attachments.add(taskId, image.name, storedPath);
      }
      await load();
    } catch (e) {
      setError(`Could not attach the image: ${e instanceof Error ? e.message : String(e)}`);
    }
  };

  const remove = async (attachment: Attachment) => {
    setError(null);
    try {
      const { attachments } = await getRepositories();
      // Remove the database row first so a failed file delete never leaves a broken thumbnail.
      await attachments.remove(attachment.id);
      await deleteAttachmentFile(attachment.storedPath);
    } catch (e) {
      setError(`Could not remove the image: ${e instanceof Error ? e.message : String(e)}`);
    }
    await load();
  };

  return (
    <div className="flex flex-col gap-1.5">
      <span className="text-[13px] text-muted">Images</span>
      <div className="grid grid-cols-3 gap-2">
        {items.map((attachment) => (
          <Thumb key={attachment.id} attachment={attachment} onOpen={setPreview} onRemove={() => void remove(attachment)} />
        ))}
        <button
          type="button"
          onClick={() => void add()}
          className="flex h-[72px] cursor-pointer flex-col items-center justify-center gap-1 rounded-[7px] border border-dashed border-line-strong bg-transparent text-xs text-muted transition-colors hover:border-signal-ink hover:text-text"
        >
          <ImagePlus size={16} aria-hidden="true" />
          Add image
        </button>
      </div>
      {error ? (
        <p role="alert" className="m-0 text-xs text-urg">
          {error}
        </p>
      ) : null}

      <Dialog open={preview !== null} onOpenChange={(open) => !open && setPreview(null)}>
        <DialogContent title="Image" className="w-[min(1000px,94vw)]">
          {preview ? <img src={preview} alt="Attachment" className="max-h-[72vh] w-full rounded-lg object-contain" /> : null}
        </DialogContent>
      </Dialog>
    </div>
  );
}
