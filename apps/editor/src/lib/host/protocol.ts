import { z } from "zod";

export const TOKEN_HEADER = "x-laken-token";

export const CLOSING_HEADER = "x-laken-closing";

export const hostMessageSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("ready"), port: z.number().int() }),
  z.object({ type: z.literal("held"), url: z.string() }),
]);
export type HostMessage = z.infer<typeof hostMessageSchema>;
