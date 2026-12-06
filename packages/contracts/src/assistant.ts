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
// Files a user attaches to a Nasouj chat: uploaded first, then referenced by id.
export const ASSISTANT_MAX_UPLOAD_BYTES = 4 * 1024 * 1024;
export const assistantUploadMimes = [
  'image/png',
  'image/jpeg',
  'image/webp',
  'application/pdf',
] as const;
export const assistantUploadSchema = z
  .object({
    filename: z.string().trim().min(1).max(120),
    mime: z.enum(assistantUploadMimes),
    base64: z
      .string()
      .min(4)
      .max(4 * Math.ceil(ASSISTANT_MAX_UPLOAD_BYTES / 3))
      .regex(/^[A-Za-z0-9+/]+={0,2}$/),
  })
  .strict();
export type AssistantUploadInput = z.infer<typeof assistantUploadSchema>;
export type AssistantUploadView = { id: string; filename: string; kind: 'image' | 'pdf' };
const uploadId = z.string().regex(/^[a-z0-9]{20,40}$/);
export const assistantChatSchema = z
  .object({
    language: z.enum(['en', 'fr', 'ar']),
    messages: z.array(assistantMessageSchema).min(1).max(10),
    // Attached to the last user message only.
    attachments: z
      .array(z.object({ id: uploadId }).strict())
      .max(3)
      .optional(),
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
    // Checked by the website: owned by this user, not expired. The worker fetches the bytes
    // from /internal/files/:id with the tool token; they never travel through the broker.
    attachments: z
      .array(
        z
          .object({
            id: uploadId,
            kind: z.enum(['image', 'pdf']),
            name: z.string().min(1).max(120),
          })
          .strict(),
      )
      .max(3)
      .optional(),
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
  // Progress, shown as a short label in the widget: a tool running (with its name) or an
  // attached file being read. Sent only to requests that carried a toolToken, so an older
  // website never receives it.
  z
    .object({
      ...base,
      type: z.literal('status'),
      stage: z.enum(['tool', 'reading']),
      tool: z.enum(assistantToolNames).optional(),
    })
    .strict()
    .refine((e) => (e.stage === 'tool') === (e.tool !== undefined), 'tool only with stage tool'),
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
