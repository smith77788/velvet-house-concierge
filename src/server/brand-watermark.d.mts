import type sharp from "sharp";

export function renderBrandWatermark(
  renderer: typeof sharp,
  source: Buffer,
  width: number,
  opacity: number,
): Promise<Buffer>;
