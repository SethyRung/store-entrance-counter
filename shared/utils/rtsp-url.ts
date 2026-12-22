import { z } from "zod";

const credentialSchema = z.string().regex(/^\P{Surrogate}*$/u, "Enter valid text.");

export const rtspChannelSchema = z.int("Enter a whole channel number.").min(1);
export const rtspConnectionSchema = z.strictObject({
  address: z
    .string()
    .trim()
    .pipe(z.union([z.ipv4(), z.ipv6()], { error: "Enter an IPv4 or IPv6 address." })),
  port: z.int().min(1).max(65_535),
  username: credentialSchema.min(1, "Enter the device username."),
  password: credentialSchema.min(1, "Enter the device password."),
  stream: z.enum(["01", "02"]),
});

export type RtspConnection = z.infer<typeof rtspConnectionSchema>;

export function buildChannelRtspUrl(
  { address, port, username, password, stream }: RtspConnection,
  channel: number,
) {
  const host = address.includes(":") ? `[${address}]` : address;
  const credentials = `${encodeURIComponent(username)}:${encodeURIComponent(password)}`;
  return `rtsp://${credentials}@${host}:${port}/Streaming/Channels/${channel}${stream}`;
}
