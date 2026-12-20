import { Buffer } from "node:buffer";
import { createServer } from "node:http";
import { createApp, createError, toNodeListener } from "h3";
import { afterAll, afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { createPeopleCounter } from "../../server/utils/count-people";
import { getImageMimeType, readImage } from "../../server/utils/read-image";
import { ApiResponseCode } from "../../shared/types/response";

const { decide, execFile } = vi.hoisted(() => ({ decide: vi.fn(), execFile: vi.fn() }));
const requireUserSession = vi.fn();
const loadAppSettings = vi.fn();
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
const scoreAnswer = {
  answers: {
    people_count: {
      type: "score",
      score: 7.6,
      confidence: 0.63,
      probabilities: { "4": 0.4, "10": 0.6 },
    },
  },
};
const rangeAnswer = {
  answers: {
    over_limit: { type: "noul", noul: 0.02, confidence: 0.98 },
    people_range: { type: "choice", choice: "0_10", confidence: 0.81 },
    ...scoreAnswer.answers,
  },
};
const countResult = {
  count: 10,
  overLimit: false,
  rangeConfidence: 0.81,
  countConfidence: 0.63,
  overLimitConfidence: 0.98,
};

let server: ReturnType<typeof createServer> | undefined;
let url: string;

beforeAll(async () => {
  vi.stubGlobal("ApiResponseCode", ApiResponseCode);
  vi.stubGlobal("loadAppSettings", loadAppSettings);
  vi.stubGlobal("createPeopleCounter", createPeopleCounter);
  vi.stubGlobal("getImageMimeType", getImageMimeType);
  vi.stubGlobal("readImage", readImage);
  const { default: countPeople } = await import("../../server/api/decisions/count.post");
  const listener = createServer(toNodeListener(createApp().use(countPeople)));
  server = listener;
  await new Promise<void>((resolve) => listener.listen(0, "127.0.0.1", resolve));
  const address = listener.address();
  if (!address || typeof address === "string") throw new Error("Test server has no TCP address.");
  url = `http://127.0.0.1:${address.port}/api/decisions/count`;
});

afterAll(async () => {
  vi.unstubAllGlobals();
  const listener = server;
  if (!listener) return;
  await new Promise<void>((resolve) => listener.close(() => resolve()));
});

beforeEach(() => {
  requireUserSession.mockResolvedValue({ user: { role: "admin" } });
  vi.stubGlobal("requireUserSession", requireUserSession);
  loadAppSettings.mockResolvedValue({ geminiMode: "live", geminiApiKey: "test" });
  decide.mockImplementation(async ({ questions }) =>
    "people_range" in questions ? rangeAnswer : scoreAnswer,
  );
});

afterEach(() => {
  decide.mockReset();
  execFile.mockReset();
  requireUserSession.mockReset();
  loadAppSettings.mockReset();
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

async function readCount(response: Promise<Response>) {
  return (await (await response).json()).data;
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

it("scores 0–10 in a single request and preserves confidence", async () => {
  expect(await (await send(jpeg, "image/jpg")).json()).toEqual({
    status: {
      code: "SUCCESS",
      message: "",
      requestId: expect.any(String),
      requestTime: expect.any(Number),
    },
    data: countResult,
  });
  expect(requireUserSession).toHaveBeenCalledWith(expect.anything(), {
    rule: expect.any(Function),
  });
  expect(decide).toHaveBeenCalledTimes(1);
  expect(decide).toHaveBeenCalledWith(
    expect.objectContaining({
      model: "gemini-decision-2",
      input: [{ type: "image", data: "/9j/2Q==", mime_type: "image/jpeg", resolution: "medium" }],
      questions: {
        people_count: expect.objectContaining({
          type: "score",
          criteria: Array.from(
            { length: 11 },
            (_, count) => `${count} ${count === 1 ? "person" : "people"}`,
          ),
        }),
        people_range: expect.objectContaining({
          type: "choice",
          criteria: Object.fromEntries([
            ["0_10", "0–10 people"],
            ...Array.from({ length: 9 }, (_, index) => {
              const start = 11 + index * 10;
              return [`${start}_${start + 9}`, `${start}–${start + 9} people`];
            }),
          ]),
        }),
        over_limit: expect.objectContaining({
          type: "noul",
          instructions: expect.stringContaining("more than 100"),
        }),
      },
    }),
    expect.any(Object),
  );
});

it.each([
  ["11_20", 11, 0, 11],
  ["31_40", 31, 5, 36],
  ["91_100", 91, 9, 100],
])(
  "ignores the first score and maps a zero-based score in range %s to the exact count",
  async (choice, min, level, count) => {
    decide
      .mockResolvedValueOnce({
        answers: {
          ...rangeAnswer.answers,
          people_range: { type: "choice", choice, confidence: 0.77 },
        },
      })
      .mockResolvedValueOnce({
        answers: {
          people_count: { type: "score", confidence: 0.63, probabilities: { [level]: 1 } },
        },
      });
    expect(await readCount(send(jpeg))).toEqual({
      ...countResult,
      count,
      rangeConfidence: 0.77,
    });
    expect(decide).toHaveBeenCalledTimes(2);
    const first = decide.mock.calls[0]?.[0];
    const second = decide.mock.calls[1]?.[0];
    expect(second.input).toEqual(first.input);
    expect(second.questions.people_count.criteria).toEqual(
      Array.from({ length: 10 }, (_, index) => `${min + index} people`),
    );
  },
);

it("counts 11–100 even when the first response omits people_count", async () => {
  decide
    .mockResolvedValueOnce({
      answers: {
        over_limit: rangeAnswer.answers.over_limit,
        people_range: { type: "choice", choice: "11_20", confidence: 0.77 },
      },
    })
    .mockResolvedValueOnce({
      answers: { people_count: { type: "score", confidence: 0.63, probabilities: { "0": 1 } } },
    });
  expect(await readCount(send(jpeg))).toEqual({
    ...countResult,
    count: 11,
    rangeConfidence: 0.77,
  });
  expect(decide).toHaveBeenCalledTimes(2);
});

it("skips scoring on overflow and returns the overflow confidence", async () => {
  decide.mockResolvedValueOnce({
    answers: { over_limit: { type: "noul", noul: 0.51, confidence: 0.51 } },
  });
  expect(await readCount(send(jpeg))).toEqual({
    count: null,
    overLimit: true,
    rangeConfidence: null,
    countConfidence: null,
    overLimitConfidence: 0.51,
  });
  expect(decide).toHaveBeenCalledTimes(1);
});

it("returns zero when the first score level wins at the overflow threshold", async () => {
  decide.mockResolvedValueOnce({
    answers: {
      ...rangeAnswer.answers,
      over_limit: { type: "noul", noul: 0.5, confidence: 0.5 },
      people_count: { ...scoreAnswer.answers.people_count, probabilities: { "0": 1 } },
    },
  });
  expect(await readCount(send(jpeg))).toEqual({
    ...countResult,
    count: 0,
    overLimitConfidence: 0.5,
  });
  expect(decide).toHaveBeenCalledTimes(1);
});

it.each([
  [401, "UNAUTHORIZED"],
  [403, "FORBIDDEN"],
])("returns %i with the API response envelope before calling Gemini", async (statusCode, code) => {
  requireUserSession.mockRejectedValueOnce(
    createError({ statusCode, statusMessage: "Access denied" }),
  );
  const response = await send(jpeg);
  expect(response.status).toBe(statusCode);
  expect(await response.json()).toMatchObject({ status: { code }, data: null });
  expect(decide).not.toHaveBeenCalled();
  expect(loadAppSettings).not.toHaveBeenCalled();
});

it.each([{}, { geminiApiKey: "test" }])(
  "defaults to mock counts without calling Gemini (%j)",
  async (config) => {
    loadAppSettings.mockResolvedValue(config);
    const response = await send(jpeg);
    expect(response.headers.get("X-Count-Mode")).toBe("mock");
    expect(await response.json()).toMatchObject({
      status: { code: "SUCCESS" },
      data: { count: 3, overLimit: false },
    });
    expect(decide).not.toHaveBeenCalled();
  },
);

it("returns 503 when live mode is enabled and the Gemini key is missing", async () => {
  loadAppSettings.mockResolvedValue({ geminiMode: "live" });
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
    expect(await response.json()).toMatchObject({ data: null, details });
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
    status: { message: "Gemini could not analyze the image." },
  });
});

it.each([
  { people_range: { type: "choice", choice: "101_110", confidence: 0.8 } },
  { people_range: { type: "choice", choice: "0_10" } },
  { over_limit: { type: "noul", noul: 0.02 } },
])("rejects an invalid first answer without scoring (%j)", async (answers) => {
  decide.mockResolvedValueOnce({ answers: { ...rangeAnswer.answers, ...answers } });
  expect((await send(jpeg)).status).toBe(502);
  expect(decide).toHaveBeenCalledTimes(1);
});

it.each([
  { type: "score", confidence: 0.8, probabilities: { "11": 1 } },
  { type: "score", confidence: 0.8, probabilities: {} },
  { type: "score", confidence: 0.8, probabilities: { "0": 0 } },
  { type: "score", probabilities: { "0": 1 } },
])(
  "rejects an invalid score answer for 0–10 without a second request (%j)",
  async (people_count) => {
    decide.mockResolvedValueOnce({
      answers: { ...rangeAnswer.answers, people_count },
    });
    expect((await send(jpeg)).status).toBe(502);
    expect(decide).toHaveBeenCalledTimes(1);
  },
);

it.each([
  { type: "score", confidence: 0.8, probabilities: { "10": 1 } },
  { type: "score", confidence: 0.8, probabilities: {} },
  { type: "score", confidence: 0.8, probabilities: { "0": 0 } },
  { type: "score", probabilities: { "0": 1 } },
])("rejects an invalid score answer for 11–20 (%j)", async (people_count) => {
  decide
    .mockResolvedValueOnce({
      answers: {
        ...rangeAnswer.answers,
        people_range: { type: "choice", choice: "11_20", confidence: 0.8 },
      },
    })
    .mockResolvedValueOnce({ answers: { people_count } });
  expect((await send(jpeg)).status).toBe(502);
  expect(decide).toHaveBeenCalledTimes(2);
});

it("preserves safety errors from the second request", async () => {
  const details = { code: "image_safety", message: "Image blocked by Gemini." };
  decide
    .mockResolvedValueOnce({
      answers: {
        ...rangeAnswer.answers,
        people_range: { type: "choice", choice: "11_20", confidence: 0.8 },
      },
    })
    .mockRejectedValueOnce({ statusCode: 400, error: { error: details } });
  const response = await send(jpeg);
  expect(response.status).toBe(400);
  expect(await response.json()).toMatchObject({ data: null, details });
  expect(decide).toHaveBeenCalledTimes(2);
});

it("returns 502 for a non-safety error from the second request", async () => {
  decide
    .mockResolvedValueOnce({
      answers: {
        ...rangeAnswer.answers,
        people_range: { type: "choice", choice: "11_20", confidence: 0.8 },
      },
    })
    .mockRejectedValueOnce(new Error("Upstream failure"));
  expect((await send(jpeg)).status).toBe(502);
  expect(decide).toHaveBeenCalledTimes(2);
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
  expect(await readCount(send(Uint8Array.from(data), mimeType))).toEqual(countResult);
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
  expect(await readCount(send(svg, "image/svg+xml"))).toEqual(countResult);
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
