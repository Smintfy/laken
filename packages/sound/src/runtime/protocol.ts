import { z } from "zod";
import type { SoundRender } from "../core/stats.ts";

export interface RenderCall {
  id: number;
  definition: unknown;
}

const failureSchema = z.object({ message: z.string(), problems: z.array(z.string()) });
const renderSchema = z.object({ wav: z.instanceof(Uint8Array), seconds: z.number(), peak: z.number(), rms: z.number(), clips: z.boolean(), silent: z.boolean(), outline: z.array(z.number()) }) satisfies z.ZodType<SoundRender>;

export const helloSchema = z.union([z.object({ ready: z.literal(true), locked: z.boolean() }), z.object({ ready: z.literal(false), error: z.string() })]);
export const replySchema = z.union([
  z.object({ id: z.number(), ok: z.literal(true), value: renderSchema }),
  z.object({ id: z.number(), ok: z.literal(false), error: failureSchema }),
]);

export type RenderFailure = z.output<typeof failureSchema>;
export type ChildHello = z.output<typeof helloSchema>;
export type RenderReply = z.output<typeof replySchema>;
