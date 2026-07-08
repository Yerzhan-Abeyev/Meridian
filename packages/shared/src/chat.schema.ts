import { z } from "zod";

export const chatRole = z.enum(["user", "assistant"]);
export type ChatRole = z.infer<typeof chatRole>;

export const chatMessage = z.object({
  role: chatRole,
  content: z.string().min(1),
});
export type ChatMessage = z.infer<typeof chatMessage>;

export const assistRequest = z.object({
  message: z.string().min(1).max(2000),
  history: z.array(chatMessage).default([]),
});
export type AssistRequest = z.infer<typeof assistRequest>;

// SSE payloads relayed from Ollama's stream.
export const assistChunk = z.discriminatedUnion("type", [
  z.object({ type: z.literal("token"), text: z.string() }),
  z.object({ type: z.literal("itinerary-updated") }),
  z.object({ type: z.literal("done") }),
  z.object({ type: z.literal("error"), message: z.string() }),
]);
export type AssistChunk = z.infer<typeof assistChunk>;
