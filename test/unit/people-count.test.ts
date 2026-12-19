import { Buffer } from "node:buffer";
import { createServer } from "node:http";
import { createApp, toNodeListener } from "h3";
import { afterAll, afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";
import countPeople from "../../server/api/decisions/count.post";

const { decide, execFile } = vi.hoisted(() => ({ decide: vi.fn(), execFile: vi.fn() }));
vi.mock("@google/genai", () => ({
  GoogleGenAI: class {
    decisions = { create: decide };
  },
}));
vi.mock("node:child_process", () => ({ execFile }));

const jpeg = Uint8Array.of(0xff, 0xd8, 0xff, 0xd9);
const png = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aVXYAAAAASUVORK5CYII=",
  "base64",
);
const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16"/>';
const answer = {
  answers: {
    over_limit: { type: "noul", noul: 0.02, confidence: 0.98 },
    people_count: {
      type: "score",
      score: 7.6,
      confidence: 0.63,
      probabilities: { "4": 0.4, "10": 0.6 },
    },
  },
};
const countResult = {
  count: 10,
  overLimit: false,
  countConfidence: 0.63,
  overLimitConfidence: 0.98,
};

const server = createServer(toNodeListener(createApp().use(countPeople)));
let url: string;

beforeAll(async () => {
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("Test server has no TCP address.");
  url = `http://127.0.0.1:${address.port}/api/decisions/count`;
});

afterAll(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

beforeEach(() => {
  vi.stubGlobal("useRuntimeConfig", () => ({ geminiApiKey: "test" }));
  decide.mockResolvedValue(answer);
});

afterEach(() => {
  vi.unstubAllGlobals();
  decide.mockReset();
  execFile.mockReset();
});

function send(body: BodyInit, mimeType = "image/jpeg") {
  const request = {
    method: "POST",
    headers: { "content-type": mimeType },
    body,
    duplex: "half" as const,
  };
  return fetch(url, request);
}

function mockSvgRender(error: NodeJS.ErrnoException | null) {
  execFile.mockImplementationOnce((_command, _args, _options, callback) => ({
    stdin: {
      on: vi.fn(),
      end: (data: Buffer) => {
        expect(data.toString()).toBe(svg);
        callback(error, png);
      },
    },
  }));
}

it("uses the most probable exact count through 10 and returns both confidence values", async () => {
  expect(await (await send(jpeg, "image/jpg")).json()).toEqual(countResult);
  expect(decide).toHaveBeenCalledTimes(1);
  expect(decide).toHaveBeenCalledWith(
    expect.objectContaining({
      model: "gemini-decision-2",
      input: [{ type: "image", data: "/9j/2Q==", mime_type: "image/jpeg", resolution: "medium" }],
      questions: expect.objectContaining({
        people_count: expect.objectContaining({
          type: "score",
          criteria: Array.from(
            { length: 11 },
            (_, count) => `${count} ${count === 1 ? "person" : "people"}`,
          ),
        }),
        over_limit: expect.objectContaining({
          type: "noul",
          instructions: expect.stringContaining("more than 10"),
        }),
      }),
    }),
    expect.any(Object),
  );
  decide.mockResolvedValueOnce({
    answers: { ...answer.answers, over_limit: { type: "noul", noul: 0.51, confidence: 0.51 } },
  });
  expect(await (await send(jpeg)).json()).toEqual({
    ...countResult,
    count: null,
    overLimit: true,
    overLimitConfidence: 0.51,
  });
});

it("returns 503 when the Gemini key is missing", async () => {
  vi.stubGlobal("useRuntimeConfig", () => ({}));
  expect((await send(jpeg)).status).toBe(503);
  expect(decide).not.toHaveBeenCalled();
});

it.each(["safety", "prohibited_content", "blocklist", "image_safety", "content_blocked"])(
  "passes the Gemini 400 %s error code and message through",
  async (code) => {
    const details = { code, message: "Image blocked by Gemini." };
    decide.mockRejectedValueOnce({ statusCode: 400, error: { error: details } });
    const response = await send(jpeg);
    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({ data: details });
  },
);

it.each([
  { status: 400, error: { error: { code: "invalid_argument", message: "Malformed request" } } },
  { status: 500, error: { code: "safety", message: "Upstream failure" } },
  new Error("Upstream connection failed"),
])("reports other Gemini failures as 502", async (error) => {
  decide.mockRejectedValueOnce(error);
  const response = await send(jpeg);
  expect(response.status).toBe(502);
  expect(await response.json()).toMatchObject({
    statusMessage: "Gemini could not analyze the image.",
  });
});

it("rejects unexpected answer levels and missing confidence", async () => {
  decide.mockResolvedValueOnce({
    answers: {
      ...answer.answers,
      people_count: { ...answer.answers.people_count, probabilities: { "11": 1 } },
    },
  });
  expect((await send(jpeg)).status).toBe(502);
  decide.mockResolvedValueOnce({
    answers: { ...answer.answers, over_limit: { type: "noul", noul: 0.02 } },
  });
  expect((await send(jpeg)).status).toBe(502);
});

it("rejects unsupported, mismatched, and oversized images", async () => {
  expect((await send("not a JPEG")).status).toBe(400);
  expect((await send(jpeg, "image/png")).status).toBe(400);
  expect((await send(jpeg, "image/gif")).status).toBe(400);
  expect((await send(jpeg, "image/avif")).status).toBe(415);
  expect((await send(new Uint8Array(8 * 1024 * 1024 + 1))).status).toBe(413);
  const chunk = new Uint8Array(1024 * 1024);
  let chunks = 0;
  const upload = new ReadableStream<Uint8Array>({
    pull(controller) {
      if (chunks++ < 9) controller.enqueue(chunk);
      else controller.close();
    },
  });
  expect((await send(upload)).status).toBe(413);
  expect(decide).not.toHaveBeenCalled();
});

it.each([
  ["image/png", png],
  ["image/webp", Buffer.from("524946461400000057454250565038580a00000000000000", "hex")],
  ["image/heic", Buffer.from("00000018667479706d696631000000006d69663168656963", "hex")],
  ["image/heif", Buffer.from("00000014667479706d696631000000006d696631", "hex")],
  ["image/gif", Buffer.from("47494638396101000100800000", "hex")],
  ["image/bmp", Buffer.from("424d1a000000000000001a000000", "hex")],
  ["image/tiff", Buffer.from("49492a0008000000", "hex")],
  ["image/tiff", Buffer.from("4d4d002a00000008", "hex")],
])("forwards %s with its original MIME type and bytes", async (mimeType, data) => {
  expect(await (await send(Uint8Array.from(data), mimeType)).json()).toEqual(countResult);
  expect(decide).toHaveBeenCalledWith(
    expect.objectContaining({
      input: [
        { type: "image", data: data.toString("base64"), mime_type: mimeType, resolution: "medium" },
      ],
    }),
    expect.any(Object),
  );
});

it("sends SVG rendered as PNG", async () => {
  mockSvgRender(null);
  expect(await (await send(svg, "image/svg+xml")).json()).toEqual(countResult);
  expect(execFile).toHaveBeenCalledWith(
    "rsvg-convert",
    expect.any(Array),
    expect.any(Object),
    expect.any(Function),
  );
  expect(decide).toHaveBeenCalledWith(
    expect.objectContaining({
      input: [
        {
          type: "image",
          data: png.toString("base64"),
          mime_type: "image/png",
          resolution: "medium",
        },
      ],
    }),
    expect.any(Object),
  );
});

it.each([
  ["ENOENT", 503],
  ["EIO", 400],
])("handles SVG render errors (%s) without calling Gemini", async (code, status) => {
  mockSvgRender(Object.assign(new Error("Render failed"), { code }));
  expect((await send(svg, "image/svg+xml")).status).toBe(status);
  expect(decide).not.toHaveBeenCalled();
});
