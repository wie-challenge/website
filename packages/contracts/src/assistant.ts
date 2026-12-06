import { z } from 'zod';

export const assistantPersonaSchema = z.enum([
  'PLATFORM_ADMIN',
  'NASJ_OPERATOR',
  'NASJ_COORDINATOR',
  'NASJ_FINANCE',
  'BUYER_REPRESENTATIVE',
  'ASSOCIATION_COORDINATOR',
]);
export const assistantMessageSchema = z
  .object({
    role: z.enum(['user', 'assistant']),
    content: z.string().trim().min(1).max(2000),
  })
  .strict();
export const assistantChatSchema = z
  .object({
    language: z.enum(['en', 'fr', 'ar']),
    messages: z.array(assistantMessageSchema).min(1).max(10),
  })
  .strict()
  .refine((v) => v.messages.at(-1)?.role === 'user', 'End with a user message.')
  .refine(
    (v) => v.messages.reduce((n, m) => n + m.content.length, 0) <= 16000,
    'History too large.',
  );
export const assistantRequestSchema = z
  .object({
    version: z.literal(1),
    requestId: z.uuid(),
    deadline: z.number().int().positive(),
    personas: z.array(assistantPersonaSchema).max(6),
    chat: assistantChatSchema,
    // Short-lived signed token for the internal MCP tool endpoint. Only present when
    // ASSISTANT_TOOLS_ENABLED; travels API -> broker -> worker, never to the browser.
    toolToken: z.string().min(20).max(2048).optional(),
  })
  .strict();
// Tool names the worker may report in a status event. Must equal the MCP tool names.
export const assistantToolNames = [
  'search_products',
  'get_my_cart',
  'list_my_orders',
  'get_order',
  'list_my_notifications',
] as const;
export type AssistantToolName = (typeof assistantToolNames)[number];
const base = { version: z.literal(1), requestId: z.uuid(), seq: z.number().int().min(0).max(4096) };
export const assistantEventSchema = z.discriminatedUnion('type', [
  z.object({ ...base, type: z.literal('delta'), text: z.string().min(1).max(4096) }).strict(),
  // Progress while a tool runs, shown as a short label in the widget. Sent only to
  // requests that carried a toolToken, so an older website never receives it.
  z
    .object({
      ...base,
      type: z.literal('status'),
      stage: z.literal('tool'),
      tool: z.enum(assistantToolNames),
    })
    .strict(),
  // Must equal DoneProvider in ai-backend/src/nasj_ai/assistant_v1/schemas.py.
  // primary/fallback: which tier of the model router produced the answer.
  z
    .object({
      ...base,
      type: z.literal('done'),
      provider: z.enum(['fake', 'ollama', 'primary', 'fallback']),
    })
    .strict(),
  z
    .object({
      ...base,
      type: z.literal('error'),
      code: z.enum(['ASSISTANT_UNAVAILABLE', 'ASSISTANT_TIMEOUT']),
    })
    .strict(),
]);
export type AssistantChat = z.infer<typeof assistantChatSchema>;
export type AssistantEvent = z.infer<typeof assistantEventSchema>;
