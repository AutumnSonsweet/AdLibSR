// Very large results are written to the browser's private file system instead of memory, then
// downloaded from there. The files are ours to delete: a while after the download, or on the next
// visit.

import type { ByteSink } from '../core/png.ts';

const FOLDER = 'results';
/** How long a saved file is kept for the browser to copy it into the downloads. */
const KEEP_MS = 10 * 60_000;

/** The part of FileSystemSyncAccessHandle used here (workers only, missing from the DOM types). */
interface AccessHandle {
  write(data: Uint8Array<ArrayBuffer>): number;
  close(): void;
}

async function folder(create: boolean): Promise<FileSystemDirectoryHandle> {
  const root = await navigator.storage.getDirectory();
  return root.getDirectoryHandle(FOLDER, { create });
}

/** A file on disk to write to, from a worker; null where the browser has no such thing. */
export async function openDiskSink(name: string): Promise<ByteSink | null> {
  try {
    const dir = await folder(true);
    const file = await dir.getFileHandle(name, { create: true });
    const open = file as unknown as { createSyncAccessHandle(): Promise<AccessHandle> };
    const access = await open.createSyncAccessHandle();
    return {
      write(bytes) {
        if (access.write(bytes) !== bytes.length) throw new Error('the disk is full');
      },
      async close() {
        access.close();
        return file.getFile();
      },
      abort() {
        access.close();
        dir.removeEntry(name).catch(() => {});
      },
    };
  } catch {
    return null;
  }
}

/** Delete results saved a while ago. */
export async function sweepDisk(): Promise<void> {
  try {
    const dir = await folder(false);
    const entries = dir as unknown as { values(): AsyncIterable<FileSystemFileHandle> };
    for await (const entry of entries.values()) {
      const { lastModified } = await entry.getFile();
      if (Date.now() - lastModified > KEEP_MS) await dir.removeEntry(entry.name);
    }
  } catch {
    // Nothing there, or still being written by another tab.
  }
}

/** Delete what has been saved by now once the browser has had time to copy it. */
export function sweepDiskLater(): void {
  setTimeout(() => void sweepDisk(), KEEP_MS + 60_000);
}
