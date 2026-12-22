import { describe, expect, it } from "vitest";
import {
  buildChannelRtspUrl,
  rtspChannelSchema,
  rtspConnectionSchema,
} from "../../shared/utils/rtsp-url";

describe("channel RTSP URL", () => {
  const connection = {
    address: "192.168.1.100",
    port: 554,
    username: "operator",
    password: "example",
    stream: "01",
  };

  it("builds a main stream URL", () => {
    expect(buildChannelRtspUrl(rtspConnectionSchema.parse(connection), 1)).toBe(
      "rtsp://operator:example@192.168.1.100:554/Streaming/Channels/101",
    );
  });

  it("builds a sub stream URL with a custom port and escaped credentials", () => {
    const parsed = rtspConnectionSchema.parse({
      address: " 2001:db8::1 ",
      port: 8554,
      username: "ops:team",
      password: "p@ss/%?#",
      stream: "02",
    });
    const rtspUrl = buildChannelRtspUrl(parsed, 12);
    expect(rtspUrl).toBe(
      "rtsp://ops%3Ateam:p%40ss%2F%25%3F%23@[2001:db8::1]:8554/Streaming/Channels/1202",
    );
    expect(URL.canParse(rtspUrl)).toBe(true);
  });

  it.each([
    { address: "192.168.1.100/path" },
    { port: 65_536 },
    { password: "\ud800" },
    { stream: "03" },
  ])("rejects invalid connection details %j", (invalid) => {
    expect(rtspConnectionSchema.safeParse({ ...connection, ...invalid }).success).toBe(false);
  });

  it("rejects invalid channel numbers", () => {
    expect(rtspChannelSchema.safeParse(0).success).toBe(false);
    expect(rtspChannelSchema.safeParse(1.5).success).toBe(false);
  });
});
