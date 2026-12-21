import { describe, expect, it } from "vitest";
import {
  buildEntriesCsv,
  formatBytes,
  formatCalendarDate,
  formatClockTime,
  formatCompact,
  formatLocalDate,
  formatPercent,
  inferImageMimeType,
  shiftLocalDate,
} from "../../app/utils/format";
import { ApiResponseCode } from "../../shared/types/response";
import { extractApiError } from "../../shared/utils/api";
import { isAdminUser } from "../../shared/utils/auth";

describe("isAdminUser", () => {
  it("supports single and multi-role admin accounts while enforcing bans", () => {
    expect(isAdminUser({ role: "admin" })).toBe(true);
    expect(isAdminUser({ role: "user,admin" })).toBe(true);
    expect(isAdminUser({ role: " user , admin " })).toBe(true);
    expect(isAdminUser({ role: "user" })).toBe(false);
    expect(isAdminUser({ role: null })).toBe(false);
    expect(isAdminUser(null)).toBe(false);
    expect(isAdminUser(undefined)).toBe(false);
    expect(isAdminUser({ role: "admin", banned: true, banExpires: null })).toBe(false);
    expect(
      isAdminUser({ role: "admin", banned: true, banExpires: new Date(Date.now() + 60_000) }),
    ).toBe(false);
    expect(
      isAdminUser({ role: "admin", banned: true, banExpires: new Date(Date.now() - 60_000) }),
    ).toBe(true);
  });
});

describe("extractApiError", () => {
  it("unwraps structured ApiResponseError payloads including safety details", () => {
    const fetchErr = {
      statusCode: 400,
      data: {
        status: {
          code: ApiResponseCode.ValidationError,
          message: "Gemini blocked the image.",
          requestId: "req-1",
          requestTime: 1,
        },
        data: null,
        details: { code: "safety", message: "Image rejected by safety filter." },
      },
    };

    expect(extractApiError(fetchErr)).toEqual({
      message: "Gemini blocked the image.",
      statusCode: 400,
      code: ApiResponseCode.ValidationError,
      details: { code: "safety", message: "Image rejected by safety filter." },
    });
  });

  it("extracts statusMessage, Error instances, strings, and fallbacks", () => {
    expect(
      extractApiError({ statusCode: 409, statusMessage: "Daily entry total already exists." }),
    ).toEqual({
      message: "Daily entry total already exists.",
      statusCode: 409,
    });
    expect(extractApiError(new Error("Network down"))).toEqual({
      message: "Network down",
      statusCode: undefined,
    });
    expect(extractApiError("Plain error")).toEqual({ message: "Plain error" });
    expect(extractApiError(null, "Default message")).toEqual({ message: "Default message" });
  });
});

describe("format utilities", () => {
  it("formats local calendar dates without shifting", () => {
    const sample = new Date(2026, 11, 20, 23, 55, 0);
    expect(formatLocalDate(sample)).toBe("2026-12-20");
    expect(shiftLocalDate(-6, sample)).toBe("2026-12-14");
    expect(shiftLocalDate(15, sample)).toBe("2027-01-04");
    expect(formatCalendarDate("2026-12-20")).toBe("Dec 20, 2026 (Sun)");
    expect(formatCalendarDate("2026-02-30")).toBe("2026-02-30");
  });

  it("formats numbers, percentages, and byte sizes", () => {
    expect(formatCompact(1500)).toBe("1.5K");
    expect(formatPercent(0.846)).toBe("85%");
    expect(formatPercent(1.4)).toBe("100%");
    expect(formatPercent(-0.2)).toBe("0%");
    expect(formatBytes(512)).toBe("512 B");
    expect(formatBytes(1536)).toBe("1.50 KiB");
    expect(formatBytes(8 * 1024 * 1024)).toBe("8.00 MiB");
    expect(formatClockTime("invalid")).toBe("—");
    expect(formatClockTime("2026-12-21T07:21:28.000Z")).toMatch(/^\d{2}:\d{2}:\d{2}$/);
  });

  it("infers supported image MIME types", () => {
    expect(inferImageMimeType({ name: "photo.jpg", type: "image/jpg" })).toBe("image/jpeg");
    expect(inferImageMimeType({ name: "frame.heic", type: "" })).toBe("image/heic");
    expect(inferImageMimeType({ name: "diagram.svg", type: "image/svg+xml; charset=utf-8" })).toBe(
      "image/svg+xml",
    );
    expect(inferImageMimeType({ name: "notes.txt", type: "text/plain" })).toBeNull();
  });

  it("builds RFC 4180 CSV with formula injection protection", () => {
    expect(buildEntriesCsv([])).toBe("date,entries,updated_at\n");

    const csv = buildEntriesCsv([
      { date: "2026-12-19", entries: 0, updatedAt: "2026-12-19T12:00:00Z" },
      { date: "2026-12-20", entries: 42, updatedAt: "=SUM(1,2)" },
      { date: "2026-12-21", entries: 7, updatedAt: "+1" },
    ]);
    expect(csv).toBe(
      "date,entries,updated_at\n2026-12-19,0,2026-12-19T12:00:00Z\n2026-12-20,42,\"'=SUM(1,2)\"\n2026-12-21,7,'+1\n",
    );
  });
});
