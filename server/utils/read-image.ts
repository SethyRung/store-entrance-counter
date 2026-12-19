import { Buffer } from "node:buffer";
import { execFile } from "node:child_process";
import type { H3Event } from "h3";
import { createError, getRequestHeader } from "h3";

const MAX_IMAGE_BYTES = 8 * 1024 * 1024;

const heicBrands = ["heic", "heix", "hevc", "hevx", "heim", "heis", "hevm", "hevs"];

const rasterValidators = {
  "image/jpeg": (data: Buffer) => data.length >= 4 && data.toString("hex", 0, 3) === "ffd8ff",
  "image/png": (data: Buffer) =>
    data.length >= 24 && data.toString("hex", 0, 8) === "89504e470d0a1a0a",
  "image/webp": (data: Buffer) =>
    data.length >= 20 &&
    data.toString("latin1", 0, 4) === "RIFF" &&
    ["WEBPVP8 ", "WEBPVP8L", "WEBPVP8X"].includes(data.toString("latin1", 8, 16)),
  "image/heic": (data: Buffer) => hasHeifBrand(data, heicBrands),
  "image/heif": (data: Buffer) => hasHeifBrand(data, [...heicBrands, "mif1", "msf1"]),
  "image/gif": (data: Buffer) =>
    data.length >= 13 && ["GIF87a", "GIF89a"].includes(data.toString("latin1", 0, 6)),
  "image/bmp": (data: Buffer) => data.length >= 14 && data.toString("latin1", 0, 2) === "BM",
  "image/tiff": (data: Buffer) =>
    (data.length >= 8 && ["49492a00", "4d4d002a"].includes(data.toString("hex", 0, 4))) ||
    (data.length >= 16 &&
      ["49492b0008000000", "4d4d002b00080000"].includes(data.toString("hex", 0, 8))),
};

type RasterMimeType = keyof typeof rasterValidators;

export interface ImageInput {
  data: Buffer;
  mimeType: RasterMimeType;
}

export function getImageMimeType(event: H3Event) {
  const contentType = getRequestHeader(event, "content-type")?.split(";")[0]?.trim().toLowerCase();
  if (contentType === "image/jpg") return "image/jpeg";
  if (contentType === "image/svg+xml") return contentType;
  if (contentType && Object.hasOwn(rasterValidators, contentType))
    return contentType as RasterMimeType;
  throw createError({
    statusCode: 415,
    statusMessage: "Send a JPEG, PNG, WebP, HEIC, HEIF, GIF, BMP, TIFF, or SVG image.",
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
  if (mimeType === "image/svg+xml") {
    return { data: await renderSvg(data), mimeType: "image/png" };
  }

  if (!rasterValidators[mimeType](data)) {
    throw createError({
      statusCode: 400,
      statusMessage: "Image data does not match the content type.",
    });
  }
  return { data, mimeType };
}

function hasHeifBrand(data: Buffer, acceptedBrands: readonly string[]) {
  if (data.length < 16 || data.toString("latin1", 4, 8) !== "ftyp") return false;
  const boxSize = data.readUInt32BE(0);
  if (boxSize < 16 || boxSize > data.length || boxSize % 4 !== 0) return false;

  const major = data.toString("latin1", 8, 12);
  if (major === "avif" || major === "avis") return false;
  let matched = acceptedBrands.includes(major);
  for (let offset = 16; offset < boxSize; offset += 4) {
    const brand = data.toString("latin1", offset, offset + 4);
    if (brand === "avif" || brand === "avis") return false;
    if (acceptedBrands.includes(brand)) matched = true;
  }
  return matched;
}

function renderSvg(data: Buffer): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    // Reading from stdin gives librsvg no base URL for external file references.
    const child = execFile(
      "rsvg-convert",
      ["--format=png", "--width=1024", "--height=1024", "--keep-aspect-ratio"],
      { encoding: "buffer", timeout: 5000, maxBuffer: MAX_IMAGE_BYTES, killSignal: "SIGKILL" },
      (error, png) => {
        if (!error) resolve(png);
        else if (error.code === "ENOENT") {
          reject(
            createError({ statusCode: 503, statusMessage: "SVG rendering requires rsvg-convert." }),
          );
        } else {
          reject(createError({ statusCode: 400, statusMessage: "SVG could not be rendered." }));
        }
      },
    );
    child.stdin?.on("error", () => {});
    child.stdin?.end(data);
  });
}
