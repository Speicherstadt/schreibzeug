/** Hands bytes made or fetched in the page to the browser as a download named `name`. */
export const downloadBytes = (bytes: Uint8Array, name: string, mime: string): void => {
  const url = URL.createObjectURL(new Blob([bytes as BlobPart], { type: mime }));
  const link = Object.assign(document.createElement("a"), { href: url, download: name });
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
};
