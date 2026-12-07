import { z } from 'zod';

export const assistantPersonaSchema = z.enum([
  'PLATFORM_ADMIN',
  'NASJ_OPERATOR',
  'NASJ_COORDINATOR',
  'NASJ_FINANCE',
  'BUYER_REPRESENTATIVE',
  'ASSOCIATION_COORDINATOR',
  'ARTISAN',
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
// Gift idea images (draw_gift_idea): JPEG from the image model, at most 5 per user per day.
export const ASSISTANT_GIFT_IDEA_FILENAME = 'nasouj-gift-idea.jpg';
export const ASSISTANT_MAX_GIFT_IDEAS_PER_DAY = 5;
export const ASSISTANT_MAX_GIFT_IDEA_BYTES = 2 * 1024 * 1024;
export const assistantGiftIdeaSchema = z
  .object({
    base64: z
      .string()
      .min(4)
      .max(4 * Math.ceil(ASSISTANT_MAX_GIFT_IDEA_BYTES / 3))
      .regex(/^[A-Za-z0-9+/]+={0,2}$/),
  })
  .strict();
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
// draw_gift_idea (buyers only) is run by the worker, which holds the image model key; the
// website lists it, signs it into the token and stores the result (POST /internal/gift-ideas).
// propose_* (agent mode, buyers only, ASSISTANT_AGENT_ENABLED) never change anything: they
// check the request and return an action the widget shows as a card for the user to confirm.
// get_my_work and the list_* work views serve associations and NASJ staff: small summaries,
// no personal data. get_my_artisane_work is the only tool of a woman artisan: her own orders
// and her own pay.
export const assistantToolNames = [
  'search_products',
  'get_my_cart',
  'list_my_orders',
  'get_order',
  'list_my_notifications',
  'draw_gift_idea',
  'propose_cart_quantity',
  'propose_cancel_order',
  'propose_custom_request',
  'get_my_work',
  'list_my_products',
  'get_artisanes_summary',
  'list_payments_to_check',
  'list_products_to_review',
  'list_organizations_to_review',
  'get_my_artisane_work',
] as const;
export type AssistantToolName = (typeof assistantToolNames)[number];

// Agent mode: what Nasouj may propose. The widget shows each one as a card; only the user's
// click calls the normal REST endpoint, with their own session and CSRF token, so every
// permission and state check of that endpoint still applies. The AI never writes.
const recordId = z.string().regex(/^[A-Za-z0-9_-]{1,128}$/);
export const assistantActionSchema = z.discriminatedUnion('kind', [
  // PUT /api/v1/market/cart/:productId {quantity}: the cart line becomes this quantity.
  z
    .object({
      kind: z.literal('set_cart_quantity'),
      productId: recordId,
      product: z.string().min(1).max(120),
      quantity: z.number().int().min(1).max(100000),
      inCart: z.number().int().min(0).max(100000),
      pricePerPieceTnd: z.string().max(32),
    })
    .strict(),
  // POST /api/v1/market/orders/:id/cancel {reason}: only while SENT or AWAITING_APPROVAL.
  z
    .object({
      kind: z.literal('cancel_order'),
      orderId: recordId,
      code: z.string().min(1).max(32),
      title: z.string().min(1).max(120),
      reason: z.string().trim().min(3).max(1000),
    })
    .strict(),
  // Opens /custom-request filled in; the buyer still adds the photo and sends the form.
  z
    .object({
      kind: z.literal('custom_request'),
      title: z.string().trim().min(3).max(120),
      description: z.string().trim().min(10).max(2000),
      quantity: z.number().int().min(1).max(100000),
      ideaId: uploadId.optional(),
    })
    .strict(),
]);
export type AssistantAction = z.infer<typeof assistantActionSchema>;
export const ASSISTANT_MAX_ACTIONS_PER_ANSWER = 3;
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
  // A gift idea image Nasouj drew (draw_gift_idea), stored as one of the user's uploads.
  // The widget loads it from GET /api/v1/assistant/uploads/:id. Never a product photo.
  z.object({ ...base, type: z.literal('image'), id: uploadId }).strict(),
  // Agent mode: a proposal for the user to confirm (see assistantActionSchema).
  z.object({ ...base, type: z.literal('action'), action: assistantActionSchema }).strict(),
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

// Voice input: the widget records, converts to WAV (PCM 16-bit, mono, 16 kHz) and sends it to
// be turned into text the user can edit before sending. The audio is never stored.
export const ASSISTANT_VOICE_RATE = 16000;
export const ASSISTANT_MAX_VOICE_SECONDS = 30;
// Header + 30 s of samples, with room for small extra chunks some encoders add.
export const ASSISTANT_MAX_VOICE_BYTES =
  44 + ASSISTANT_VOICE_RATE * 2 * ASSISTANT_MAX_VOICE_SECONDS + 4096;
const base64Of = (bytes: number) =>
  z
    .string()
    .min(64)
    .max(4 * Math.ceil(bytes / 3))
    .regex(/^[A-Za-z0-9+/]+={0,2}$/);
export const assistantTranscribeSchema = z
  .object({ language: z.enum(['en', 'fr', 'ar']), audio: base64Of(ASSISTANT_MAX_VOICE_BYTES) })
  .strict();
export type AssistantTranscribeInput = z.infer<typeof assistantTranscribeSchema>;
export type AssistantTranscriptView = { text: string };
// API -> broker (queue nasouj.transcribe.v1) -> worker. Personas are not needed: no data access.
export const assistantTranscribeRequestSchema = z
  .object({
    version: z.literal(1),
    requestId: z.uuid(),
    deadline: z.number().int().positive(),
    language: z.enum(['en', 'fr', 'ar']),
    audio: base64Of(ASSISTANT_MAX_VOICE_BYTES),
  })
  .strict();
// One reply per request. Must equal the transcript events in ai-backend voice.py.
export const assistantTranscriptEventSchema = z.discriminatedUnion('type', [
  z
    .object({
      ...base,
      type: z.literal('transcript'),
      text: z.string().max(1000),
      provider: z.enum(['elevenlabs', 'omni']),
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
export type AssistantTranscriptEvent = z.infer<typeof assistantTranscriptEventSchema>;
