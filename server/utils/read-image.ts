import { Buffer } from "node:buffer";
import type { H3Event } from "h3";
import { createError, getRequestHeader } from "h3";

const MAX_IMAGE_BYTES = 8 * 1024 * 1024;

const rasterValidators = {
  "image/jpeg": (data: Buffer) => data.length >= 4 && data.toString("hex", 0, 3) === "ffd8ff",
  "image/png": (data: Buffer) =>
    data.length >= 24 && data.toString("hex", 0, 8) === "89504e470d0a1a0a",
};

type RasterMimeType = keyof typeof rasterValidators;

export interface ImageInput {
  data: Buffer;
  mimeType: RasterMimeType;
}

export function getImageMimeType(event: H3Event) {
  const contentType = getRequestHeader(event, "content-type")?.split(";")[0]?.trim().toLowerCase();
  if (contentType === "image/jpg") return "image/jpeg";
  if (contentType && Object.hasOwn(rasterValidators, contentType))
    return contentType as RasterMimeType;
  throw createError({
    statusCode: 415,
    statusMessage: "Send a JPEG or PNG image.",
  });
}

export async function readImage(
  event: H3Event,
  mimeType: ReturnType<typeof getImageMimeType>,
): Promise<ImageInput> {
  const tooLarge = () =>
    createError({ statusCode: 413, statusMessage: "Maximum image size is 8 MiB." });
  if (Number(getRequestHeader(event, "content-length")) > MAX_IMAGE_BYTES) {
    throw tooLarge();
  }

  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of event.node.req.iterator({ destroyOnReturn: false })) {
    const bytes = Buffer.from(chunk);
    size += bytes.length;
    if (size > MAX_IMAGE_BYTES) throw tooLarge();
    chunks.push(bytes);
  }

  const data = Buffer.concat(chunks, size);
  if (!rasterValidators[mimeType](data)) {
    throw createError({
      statusCode: 400,
      statusMessage: "Image data does not match the content type.",
    });
  }
  return { data, mimeType };
}
