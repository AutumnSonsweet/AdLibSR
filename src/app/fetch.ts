// Getting a file of the site's own, for those the page cannot do without.

/** Waits before asking again. */
const RETRY_MS = [500, 1500];

/** The file's bytes; asked for again if it does not arrive. Throws when it still has not. */
export async function fetchFile(url: string): Promise<Blob> {
  for (let i = 0; ; i++) {
    try {
      // (Again from the server: the browser may have kept the answer that failed.)
      const response = await fetch(url, i ? { cache: 'reload' } : {});
      if (!response.ok) throw new Error(`${url}: ${response.status}`);
      return await response.blob();
    } catch (e) {
      if (i === RETRY_MS.length) throw e;
      await new Promise((r) => setTimeout(r, RETRY_MS[i]));
    }
  }
}
