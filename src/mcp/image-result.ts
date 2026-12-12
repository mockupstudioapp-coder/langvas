import sharp from "sharp";

// Only accept a URL returned by a stored fal job. Never forward provider credentials.
export async function resultBytes(raw: string, signal?: AbortSignal) {
  try {
    const url = new URL(raw);
    if (
      url.protocol !== "https:" ||
      url.username ||
      url.password ||
      url.port ||
      !/^(?:[a-z0-9-]+\.)*fal\.media$/.test(url.hostname)
    )
      return;
    const max = 16 * 1024 * 1024;
    const res = await fetch(url, {
      redirect: "error",
      signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(6000)]) : AbortSignal.timeout(6000),
    });
    if (!res.ok || !res.body || Number(res.headers.get("content-length")) > max) return;
    const reader = res.body.getReader(),
      chunks: Uint8Array[] = [];
    let size = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.length;
      if (size > max) {
        await reader.cancel();
        return;
      }
      chunks.push(value);
    }
    const data = Buffer.concat(chunks);
    const source = sharp(data, { limitInputPixels: 24000000 });
    const { format } = await source.metadata();
    if (!["jpeg", "png", "webp"].includes(format)) return;
    return data;
  } catch {
    return;
  }
}

export async function resultImage(raw: string) {
  try {
    const data = await resultBytes(raw);
    if (!data) return;
    const bytes = await sharp(data, { limitInputPixels: 24000000 })
      .rotate()
      .resize(960, 960, { fit: "inside", withoutEnlargement: true })
      .flatten({ background: "white" })
      .jpeg({ quality: 86 })
      .toBuffer();
    return {
      type: "image" as const,
      mimeType: "image/jpeg",
      data: bytes.toString("base64"),
    };
  } catch {
    return;
  }
}
