// What the Next server and the host process it starts say to each other.
import { z } from "zod";

/** The header that carries the token the Next server gave the host. */
export const TOKEN_HEADER = "x-laken-token";

/** Marks a closing host's refusal: the request did nothing, and goes to the next host. */
export const CLOSING_HEADER = "x-laken-closing";

/** The host's word over IPC: it serves at `port`, or another live host holds the data folder. */
export const hostMessageSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("ready"), port: z.number().int() }),
  z.object({ type: z.literal("held"), url: z.string() }),
]);
export type HostMessage = z.infer<typeof hostMessageSchema>;
