import { isMacLocal, isTauri } from './runtime';

/**
 * Image attachment storage. All platform-specific file handling lives here;
 * features call these four functions and never touch Tauri APIs directly.
 *
 * Desktop: files are copied into `<app data>/attachments/<taskId>/` by a Rust
 * command and referenced by relative path.
 * Browser dev mode: the image is kept as a data URL (fine for development only).
 */
export interface PickedImage {
  name: string;
  /** Absolute path (desktop) or data URL (browser). */
  source: string;
}

const IMAGE_EXTENSIONS = ['png', 'jpg', 'jpeg', 'gif', 'webp', 'heic', 'bmp'];

const baseName = (path: string) => path.split(/[\\/]/).pop() ?? path;

export async function pickImages(): Promise<PickedImage[]> {
  if (isMacLocal) {
    const { open } = await import('@tauri-apps/plugin-dialog');
    const selected = await open({
      multiple: true,
      filters: [{ name: 'Images', extensions: IMAGE_EXTENSIONS }],
    });
    if (!selected) return [];
    const paths = Array.isArray(selected) ? selected : [selected];
    return paths.map((path) => ({ name: baseName(path), source: path }));
  }
  return pickImagesInBrowser();
}

function pickImagesInBrowser(): Promise<PickedImage[]> {
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = 'image/*';
    input.multiple = true;
    input.onchange = async () => {
      const files = Array.from(input.files ?? []);
      const images = await Promise.all(
        files.map(
          (file) =>
            new Promise<PickedImage>((done, fail) => {
              const reader = new FileReader();
              reader.onload = () => done({ name: file.name, source: String(reader.result) });
              reader.onerror = () => fail(reader.error);
              reader.readAsDataURL(file);
            }),
        ),
      );
      resolve(images);
    };
    input.oncancel = () => resolve([]);
    input.click();
  });
}

/** Stores a picked image for a task and returns the value to save as `storedPath`. */
export async function saveAttachmentFile(taskId: string, image: PickedImage): Promise<string> {
  if (!isMacLocal) return image.source;
  const { invoke } = await import('@tauri-apps/api/core');
  return invoke<string>('save_attachment', {
    taskId,
    fileId: crypto.randomUUID(),
    sourcePath: image.source,
  });
}

export async function deleteAttachmentFile(storedPath: string): Promise<void> {
  if (!isMacLocal) return;
  const { invoke } = await import('@tauri-apps/api/core');
  await invoke('delete_attachment', { storedPath });
}

/** Turns a `storedPath` into a URL an <img> can load. */
export async function attachmentUrl(storedPath: string): Promise<string> {
  if (!isMacLocal) return storedPath;
  const [{ convertFileSrc }, { appDataDir, join }] = await Promise.all([
    import('@tauri-apps/api/core'),
    import('@tauri-apps/api/path'),
  ]);
  return convertFileSrc(await join(await appDataDir(), storedPath));
}

// ---- Export, backup and restore files ---------------------------------------------

/**
 * Lets the user save `contents` (Save dialog on desktop, a download in the browser).
 * Returns where it was saved, or null if the user cancelled.
 */
export async function saveFile(
  defaultName: string,
  contents: Uint8Array,
  filter: { name: string; extensions: string[]; mime: string },
): Promise<string | null> {
  if (isTauri) {
    const { invoke } = await import('@tauri-apps/api/core');
    return invoke<string | null>('save_file', {
      defaultName,
      filterName: filter.name,
      extensions: filter.extensions,
      contents: Array.from(contents),
    });
  }
  const blob = new Blob([contents as BlobPart], { type: filter.mime });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = defaultName;
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 10_000);
  return defaultName;
}

/** Lets the user pick a text file and returns its contents, or null if cancelled. */
export async function openTextFile(filter: { name: string; extensions: string[] }): Promise<string | null> {
  if (isTauri) {
    const { invoke } = await import('@tauri-apps/api/core');
    return invoke<string | null>('open_text_file', { filterName: filter.name, extensions: filter.extensions });
  }
  return new Promise((resolve, reject) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = filter.extensions.map((e) => `.${e}`).join(',');
    input.onchange = () => {
      const file = input.files?.[0];
      if (!file) return resolve(null);
      file.text().then(resolve, reject);
    };
    input.oncancel = () => resolve(null);
    input.click();
  });
}

/** Keeps a copy of the data before a restore: in `<app data>/backups/` on the desktop, a file the user
 * saves in a browser or in cloud mode, where the Mac keeps no copy of cloud data by itself. Returns where. */
export async function writeSafetyBackup(contents: string): Promise<string | null> {
  if (!isMacLocal) {
    const stamp = new Date().toISOString().slice(0, 16).replace(/[-:]/g, '');
    const saved = await saveFile(`Nudge before restore ${stamp}.json`, new TextEncoder().encode(contents), {
      name: 'Nudge backup',
      extensions: ['json'],
      mime: 'application/json',
    });
    if (saved === null) throw new Error('Restore cancelled: the copy of your current data was not saved. Nothing was changed.');
    return saved;
  }
  const { invoke } = await import('@tauri-apps/api/core');
  return invoke<string>('write_safety_backup', { contents });
}
