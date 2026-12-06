/** Shared by live channel photos and the static promo image generator. */
export async function renderBrandWatermark(sharp, source, width, opacity) {
  const original = await sharp(source).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  // Remove the lockup's low-alpha glow BEFORE resizing. A continuous ramp
  // preserves soft edges; thresholding the enlarged image leaves jagged seams.
  for (let i = 3; i < original.data.length; i += 4)
    original.data[i] = Math.round((Math.max(0, original.data[i] - 80) / 175) * 255);
  const { data, info } = await sharp(original.data, {
    raw: { width: original.info.width, height: original.info.height, channels: 4 },
  })
    .resize({ width, kernel: "lanczos3" })
    .raw()
    .toBuffer({ resolveWithObject: true });
  for (let i = 3; i < data.length; i += 4) data[i] = Math.round(data[i] * opacity);
  // OutputInfo.premultiplied describes Sharp's resize processing, NOT the
  // encoding of these raw pixels. Passing it back as raw.premultiplied makes
  // Sharp divide RGB by the reduced alpha again, bleaching/clipping the gold.
  return sharp(data, { raw: { width: info.width, height: info.height, channels: 4 } })
    .png()
    .toBuffer();
}
