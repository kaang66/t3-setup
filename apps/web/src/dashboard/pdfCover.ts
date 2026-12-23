import { openPdf } from "../components/files/pdfDocument";

const COVER_WIDTH = 520;

/** A PDF's first page as a picture. */
export async function pdfCover(url: string): Promise<string> {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  const task = openPdf(await response.arrayBuffer());
  try {
    const page = await (await task.promise).getPage(1);
    const viewport = page.getViewport({
      scale: COVER_WIDTH / page.getViewport({ scale: 1 }).width,
    });
    const canvas = document.createElement("canvas");
    canvas.width = Math.ceil(viewport.width);
    canvas.height = Math.ceil(viewport.height);
    await page.render({ canvas, viewport, background: "white" }).promise;
    return canvas.toDataURL("image/jpeg", 0.85);
  } finally {
    void task.destroy();
  }
}
