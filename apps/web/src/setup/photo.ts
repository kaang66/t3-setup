import type { GhostSetupInput } from "@t3tools/contracts";

export type SetupPhoto = GhostSetupInput["photos"][number];

/** Enough for the largest picture of a look, 2880 pixels wide, with room to crop. */
const LONGEST_EDGE = 3200;
const KEEP_PNG_BYTES = 8 * 1024 * 1024;

const base64 = (blob: Blob) =>
  new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(reader.error ?? new Error("unreadable"));
    reader.onload = () => resolve(String(reader.result).split(",", 2)[1] ?? "");
    reader.readAsDataURL(blob);
  });

/** Scales a picture down for sending. Rejects when the browser cannot read it, such as HEIC. */
export async function readSetupPhoto(file: Blob): Promise<SetupPhoto> {
  const bitmap = await createImageBitmap(file);
  try {
    const scale = Math.min(1, LONGEST_EDGE / Math.max(bitmap.width, bitmap.height));
    // A small PNG goes as it is: it may be cut out already.
    if (file.type === "image/png" && scale === 1 && file.size <= KEEP_PNG_BYTES) {
      return { mimeType: "image/png", base64: await base64(file) };
    }
    const canvas = new OffscreenCanvas(
      Math.round(bitmap.width * scale),
      Math.round(bitmap.height * scale),
    );
    canvas.getContext("2d")!.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    const jpeg = await canvas.convertToBlob({ type: "image/jpeg", quality: 0.92 });
    return { mimeType: "image/jpeg", base64: await base64(jpeg) };
  } finally {
    bitmap.close();
  }
}
