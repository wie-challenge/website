import 'reflect-metadata';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { EventEmitter } from 'node:events';
import type { Request, Response } from 'express';
import { HttpException } from '@nestjs/common';
import { SignJWT } from 'jose';
import {
  assistantActionSchema,
  assistantEventSchema,
  assistantRequestSchema,
  type AssistantEvent,
  type MarketOrderView,
} from '@nasj/contracts';
import { AssistantService } from '../../src/modules/assistant/assistant.service.js';
import type { openAssistantTransport } from '../../src/modules/assistant/assistant.transport.js';
import {
  AssistantMcpService,
  MAX_MCP_CALLS_PER_REQUEST,
} from '../../src/modules/assistant/assistant-mcp.service.js';
import type { AssistantUploadService } from '../../src/modules/assistant/assistant-upload.service.js';
import { runTool, toolsFor } from '../../src/modules/assistant/assistant-tools.js';
import { mintToolToken, verifyToolToken } from '../../src/modules/assistant/tool-token.js';
import type { AccessService } from '../../src/modules/foundation/access.service.js';
import type { MarketService } from '../../src/modules/market/market.service.js';
import type { PrismaService } from '../../src/database/prisma.service.js';
import type { Actor } from '../../src/common/identity.js';
import { validateEnvironment } from '../../src/config/env.js';

const SECRET = 't'.repeat(64);
const FILE_ID = 'cmfile0000000000000000001';
const PNG = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 1, 2, 3]);
const config = (extra = {}) =>
  validateEnvironment({
    PUBLIC_APP_URL: 'http://localhost:3000',
    DATABASE_URL: 'postgresql://unused:unused@localhost/test',
    BETTER_AUTH_SECRET: 'a'.repeat(64),
    ASSISTANT_LIVE_ENABLED: 'true',
    ASSISTANT_AMQP_URL: 'amqp://unused:unused@localhost',
    ASSISTANT_TOOLS_ENABLED: 'true',
    ASSISTANT_TOOL_TOKEN_SECRET: SECRET,
    ...extra,
  });
const actor: Actor = {
  id: 'user-1',
  role: 'USER',
  sessionId: 'session-1',
  sessionCreatedAt: new Date(),
  sessionExpiresAt: new Date(Date.now() + 3600000),
};
const grant = {
  userId: 'user-1',
  sessionId: 'session-1',
  requestId: '11111111-1111-4111-8111-111111111111',
  tools: toolsFor(['BUYER_REPRESENTATIVE']),
  files: [] as string[],
};

// --- Config and token ----------------------------------------------------------------------

test('tools need their own secret, different from the auth secret', () => {
  assert.throws(() => config({ ASSISTANT_TOOL_TOKEN_SECRET: '' }), /required/);
  assert.throws(() => config({ ASSISTANT_TOOL_TOKEN_SECRET: 'a'.repeat(64) }), /differ/);
  assert.equal(
    config({ ASSISTANT_TOOLS_ENABLED: 'false', ASSISTANT_TOOL_TOKEN_SECRET: '' })
      .ASSISTANT_TOOLS_ENABLED,
    false,
  );
});

test('a tool token round-trips and rejects tampering, other secrets and unknown tools', async () => {
  const token = await mintToolToken(SECRET, grant);
  const verified = await verifyToolToken(SECRET, token);
  assert.deepEqual({ ...verified, expiresAt: 0 }, { ...grant, expiresAt: 0 });
  assert.equal(await verifyToolToken('x'.repeat(64), token), null);
  const [head, , sig] = token.split('.');
  const forged = Buffer.from(JSON.stringify({ sub: 'admin', tools: grant.tools })).toString(
    'base64url',
  );
  assert.equal(await verifyToolToken(SECRET, `${head}.${forged}.${sig}`), null);
  const key = new TextEncoder().encode(SECRET);
  const base = () =>
    new SignJWT({ sid: 's', tools: ['delete_everything'] })
      .setProtectedHeader({ alg: 'HS256' })
      .setIssuer('nasj-api')
      .setAudience('nasouj-mcp')
      .setSubject('u')
      .setJti('r')
      .setIssuedAt();
  assert.equal(
    await verifyToolToken(SECRET, await base().setExpirationTime('60s').sign(key)),
    null,
  );
  const expired = await new SignJWT({ sid: 's', tools: [] })
    .setProtectedHeader({ alg: 'HS256' })
    .setIssuer('nasj-api')
    .setAudience('nasouj-mcp')
    .setSubject('u')
    .setJti('r')
    .setIssuedAt(Math.floor(Date.now() / 1000) - 300)
    .setExpirationTime(Math.floor(Date.now() / 1000) - 200)
    .sign(key);
  assert.equal(await verifyToolToken(SECRET, expired), null);
  const csrfLike = await new SignJWT({ sid: 's', purpose: 'csrf' })
    .setProtectedHeader({ alg: 'HS256' })
    .setIssuedAt()
    .setExpirationTime('1h')
    .sign(key);
  assert.equal(await verifyToolToken(SECRET, csrfLike), null);
});

// --- Chat service: token minting and status events ------------------------------------------

class Output extends EventEmitter {
  headersSent = false;
  destroyed = false;
  writableEnded = false;
  chunks: AssistantEvent[] = [];
  status() {
    return this;
  }
  set() {
    return this;
  }
  flushHeaders() {
    this.headersSent = true;
  }
  write(line: string) {
    this.chunks.push(JSON.parse(line));
    return true;
  }
  end() {
    this.writableEnded = true;
  }
}
const chat = { language: 'en' as const, messages: [{ role: 'user' as const, content: 'Orders?' }] };
const access = (personas: string[]) =>
  ({ context: async () => ({ personas }) }) as unknown as AccessService;

test('the request carries a token for this user and request only when tools are on', async () => {
  for (const enabled of [true, false]) {
    let seen: ReturnType<typeof assistantRequestSchema.parse> | undefined;
    const transport: typeof openAssistantTransport = async () => ({
      close: async () => {},
      start: async (id, body, emit) => {
        seen = assistantRequestSchema.parse(body);
        emit({
          version: 1,
          requestId: id,
          seq: 0,
          type: 'status',
          stage: 'tool',
          tool: 'list_my_orders',
        });
        emit({ version: 1, requestId: id, seq: 1, type: 'delta', text: 'NSJ-1 is ready.' });
        emit({ version: 1, requestId: id, seq: 2, type: 'done', provider: 'primary' });
      },
    });
    const service = new AssistantService(
      config({ ASSISTANT_TOOLS_ENABLED: String(enabled) }),
      access(['BUYER_REPRESENTATIVE']),
      transport,
    );
    const out = new Output();
    await service.stream(actor, chat, out as unknown as Response);
    assert.deepEqual(
      out.chunks.map((e) => e.type),
      ['status', 'delta', 'done'],
    );
    if (!enabled) {
      assert.equal(seen?.toolToken, undefined);
      continue;
    }
    const verified = await verifyToolToken(SECRET, seen!.toolToken!);
    assert.equal(verified?.userId, actor.id);
    assert.equal(verified?.sessionId, actor.sessionId);
    assert.equal(verified?.requestId, seen!.requestId);
    assert.deepEqual(verified?.tools, toolsFor(['BUYER_REPRESENTATIVE']));
  }
});

test('a status event cannot name a tool outside the contract', () => {
  const event = { version: 1, requestId: grant.requestId, seq: 0, type: 'status', stage: 'tool' };
  assert.equal(assistantEventSchema.safeParse({ ...event, tool: 'get_order' }).success, true);
  assert.equal(assistantEventSchema.safeParse({ ...event, tool: 'delete_order' }).success, false);
});

// --- Tools: projections and errors --------------------------------------------------------

const order = (code: string, status: MarketOrderView['status']): MarketOrderView => ({
  id: `id-${code}`,
  code,
  kind: 'CATALOG',
  status,
  title: 'Hand-painted mug',
  description: null,
  note: null,
  neededBy: '2026-12-20T00:00:00.000Z',
  photoUrl: null,
  quantity: 20,
  buyerName: 'Harbor Events',
  associationName: 'Golden Thread',
  totals: { subtotal: '560.000', tva: '106.400', stamp: '1.000', total: '667.400' },
  artisanPay: '300.000',
  priceStatus: 'NOT_NEEDED',
  qualityStatus: 'NOT_CHECKED',
  invoiceAvailable: true,
  invoiceFinal: false,
  billing: {
    legalName: 'Harbor Events SARL',
    taxId: '1234567A',
  } as unknown as MarketOrderView['billing'],
  estimatedFinish: null,
  nasjDelivery: null,
  packed: false,
  items: [
    { id: 'i', name: 'Mug', imageUrl: '/x', quantity: 20, unitPrice: '28.000', unitPay: '15' },
  ],
  women: [
    {
      id: 'w',
      name: 'Fatma B.',
      pay: '150',
      paidRecorded: false,
      paymentChecked: false,
      proofUrl: null,
    },
  ],
  ratings: [{ role: 'COMPANY', stars: 2, qualityStars: null, comment: 'private comment' }],
  canRate: false,
  events: [
    {
      id: 'e',
      status,
      title: 'Your order is being made',
      note: null,
      actor: 'Nora Wells',
      at: '2026-11-03T10:00:00.000Z',
    },
  ],
  createdAt: '2026-11-03T10:00:00.000Z',
});
const market = {
  listOrders: async () => [order('NSJ-1', 'WORKING'), order('NSJ-2', 'DELIVERED')],
  getOrder: async (_a: Actor, id: string) => {
    if (id === 'id-NSJ-1') return order('NSJ-1', 'WORKING');
    throw new HttpException({ code: 'NOT_FOUND' }, 404);
  },
  cart: async () => {
    throw new HttpException({ code: 'FORBIDDEN' }, 403);
  },
  listProducts: async () => [],
  notifications: async () => ({ unread: 0, items: [] }),
} as unknown as MarketService;

test('order tools return small projections without personal or internal data', async () => {
  const detail = await runTool(market, actor, 'get_order', { order: 'nsj-1' });
  assert.ok(detail.ok);
  const text = JSON.stringify(detail.data);
  for (const secret of [
    'Fatma',
    'taxId',
    '1234567A',
    'Nora Wells',
    'private comment',
    'artisanPay',
    '300.000',
  ])
    assert.equal(text.includes(secret), false, `leaked ${secret}`);
  assert.match(text, /"code":"NSJ-1"/);
  const open = await runTool(market, actor, 'list_my_orders', { status: 'open' });
  assert.ok(open.ok);
  assert.deepEqual(
    (open.data as { orders: { code: string }[] }).orders.map((o) => o.code),
    ['NSJ-1'],
  );
});

test('service errors become short codes and bad input never reaches the service', async () => {
  assert.deepEqual(await runTool(market, actor, 'get_order', { order: 'id-missing' }), {
    ok: false,
    code: 'NOT_FOUND',
  });
  assert.deepEqual(await runTool(market, actor, 'get_order', { order: 'NSJ-999' }), {
    ok: false,
    code: 'NOT_FOUND',
  });
  assert.deepEqual(await runTool(market, actor, 'get_my_cart', {}), {
    ok: false,
    code: 'FORBIDDEN',
  });
  for (const input of [{ order: "x'; drop" }, { order: 'NSJ-1', extra: 1 }, {}])
    assert.deepEqual(await runTool(market, actor, 'get_order', input), {
      ok: false,
      code: 'INVALID_INPUT',
    });
});

// --- MCP endpoint: authorization and wiring -----------------------------------------------

function fakeDb(state: {
  session?: { userId: string; expiresAt: Date } | null;
  user?: { status: string; emailVerified: boolean } | null;
}) {
  return {
    session: {
      findUnique: async () =>
        state.session === undefined
          ? { userId: 'user-1', createdAt: new Date(), expiresAt: new Date(Date.now() + 60000) }
          : state.session && { createdAt: new Date(), ...state.session },
    },
    user: {
      findUnique: async () =>
        state.user === undefined
          ? { status: 'ACTIVE', emailVerified: true, role: 'USER' }
          : state.user && { role: 'USER', ...state.user },
    },
  } as unknown as PrismaService;
}
const mcp = (db = fakeDb({}), personas = ['BUYER_REPRESENTATIVE'], extra = {}) =>
  new AssistantMcpService(config(extra), db, access(personas), market, uploadsFake);
let ideasLeft = 5;
const uploadsFake = {
  read: async (userId: string, id: string) =>
    userId === 'user-1' && id === FILE_ID ? { mime: 'image/png', bytes: PNG } : null,
  saveGiftIdea: async (_userId: string, bytes: Buffer) => {
    if (bytes[0] !== 0xff) throw new HttpException('Not a JPEG image.', 400);
    return ideasLeft-- > 0 ? { id: 'cmidea0000000000000000001' } : null;
  },
} as unknown as AssistantUploadService;
const bearer = async (g = grant) => `Bearer ${await mintToolToken(SECRET, g)}`;

test('the endpoint refuses missing, forged, revoked and switched-off access', async () => {
  assert.equal(await mcp().authorize(undefined), 401);
  assert.equal(await mcp().authorize('Bearer not-a-token-at-all-really'), 401);
  assert.equal(await mcp(fakeDb({ session: null })).authorize(await bearer()), 401);
  assert.equal(
    await mcp(
      fakeDb({ session: { userId: 'someone-else', expiresAt: new Date(Date.now() + 60000) } }),
    ).authorize(await bearer()),
    401,
  );
  assert.equal(
    await mcp(
      fakeDb({ session: { userId: 'user-1', expiresAt: new Date(Date.now() - 1) } }),
    ).authorize(await bearer()),
    401,
  );
  assert.equal(
    await mcp(fakeDb({ user: { status: 'SUSPENDED', emailVerified: true } })).authorize(
      await bearer(),
    ),
    403,
  );
  assert.equal(
    await mcp(fakeDb({}), ['BUYER_REPRESENTATIVE'], { ASSISTANT_TOOLS_ENABLED: 'false' }).authorize(
      await bearer(),
    ),
    401,
  );
});

test('a token never grants more than the current personas, and calls are bounded', async () => {
  const caller = await mcp(fakeDb({}), ['ASSOCIATION_COORDINATOR']).authorize(await bearer());
  assert.ok(typeof caller === 'object');
  assert.equal(caller.tools.includes('get_my_cart'), false);
  const service = mcp();
  const header = await bearer({ ...grant, requestId: '22222222-2222-4222-8222-222222222222' });
  for (let i = 0; i < MAX_MCP_CALLS_PER_REQUEST; i++)
    assert.equal(typeof (await service.authorize(header)), 'object');
  assert.equal(await service.authorize(header), 429);
  await service.onModuleDestroy();
});

class Reply {
  code = 0;
  headers: Record<string, string> = {};
  body = '';
  status(code: number) {
    this.code = code;
    return this;
  }
  set(name: string | Record<string, string>, value = '') {
    Object.assign(this.headers, typeof name === 'string' ? { [name]: value } : name);
    return this;
  }
  setHeader(name: string, value: string) {
    this.headers[name] = value;
  }
  json(value: unknown) {
    this.body = JSON.stringify(value);
  }
  send(value: Buffer) {
    this.body = value.toString('utf8');
  }
}
async function rpc(
  service: AssistantMcpService,
  authorization: string,
  method: string,
  params = {},
) {
  const body = { jsonrpc: '2.0', id: 7, method, params };
  const req = {
    method: 'POST',
    originalUrl: '/internal/mcp',
    headers: {
      authorization,
      'content-type': 'application/json',
      accept: 'application/json, text/event-stream',
      'mcp-protocol-version': '2025-06-18',
    },
    body,
  } as unknown as Request;
  const res = new Reply();
  await service.handle(req, res as unknown as Response);
  const line = res.body.split('\n').find((l) => l.startsWith('data:'));
  return { code: res.code, message: JSON.parse(line ? line.slice(5) : res.body) };
}

test('MCP lists only allowed tools and returns tool results to an authorized caller', async () => {
  const service = mcp(fakeDb({}), ['ASSOCIATION_COORDINATOR']);
  const header = await bearer({ ...grant, requestId: '33333333-3333-4333-8333-333333333333' });
  const listed = await rpc(service, header, 'tools/list');
  assert.equal(listed.code, 200);
  const names = listed.message.result.tools.map((t: { name: string }) => t.name);
  // Offered = the token's list ∩ what the current personas allow (here a buyer's token).
  const allowed = new Set(toolsFor(['ASSOCIATION_COORDINATOR']));
  assert.deepEqual(names.sort(), grant.tools.filter((t) => allowed.has(t)).sort());
  const cart = await rpc(service, header, 'tools/call', { name: 'get_my_cart', arguments: {} });
  assert.ok(cart.message.error, 'a tool outside the persona list does not exist');
  const found = await rpc(service, header, 'tools/call', {
    name: 'get_order',
    arguments: { order: 'NSJ-1' },
  });
  assert.match(found.message.result.content[0].text, /"code":"NSJ-1"/);
  const refused = await rpc(service, 'Bearer nope-nope-nope-nope-nope', 'tools/list');
  assert.equal(refused.code, 401);
  await service.onModuleDestroy();
});

// --- Attached files -----------------------------------------------------------------------

test('a token carries at most three well-formed file ids', async () => {
  const withFile = { ...grant, files: [FILE_ID] };
  assert.deepEqual((await verifyToolToken(SECRET, await mintToolToken(SECRET, withFile)))?.files, [
    FILE_ID,
  ]);
  for (const files of [['../../etc/passwd'], [FILE_ID, FILE_ID, FILE_ID, FILE_ID]])
    assert.equal(
      await verifyToolToken(SECRET, await mintToolToken(SECRET, { ...grant, files })),
      null,
    );
});

async function download(
  service: AssistantMcpService,
  authorization: string | undefined,
  id: string,
) {
  const req = { method: 'GET', headers: { authorization } } as unknown as Request;
  const res = new Reply();
  await service.download(req, res as unknown as Response, id);
  return res;
}

test('the worker reads only files listed in this chat token, as raw bytes', async () => {
  const service = mcp();
  const listed = await bearer({
    ...grant,
    requestId: '44444444-4444-4444-8444-444444444444',
    files: [FILE_ID],
  });
  const ok = await download(service, listed, FILE_ID);
  assert.equal(ok.code, 200);
  assert.equal(ok.headers['Content-Type'], 'image/png');
  assert.equal(ok.headers['Cache-Control'], 'no-store');
  assert.equal(ok.body, PNG.toString('utf8'));
  // Same user and a real file, but this chat's token does not list it.
  const unlisted = await bearer({ ...grant, requestId: '55555555-5555-4555-8555-555555555555' });
  assert.equal((await download(service, unlisted, FILE_ID)).code, 404);
  // Listed, but it belongs to someone else (the store answers null).
  const other = await bearer({
    ...grant,
    requestId: '66666666-6666-4666-8666-666666666666',
    files: ['cmother000000000000000001'],
  });
  assert.equal((await download(service, other, 'cmother000000000000000001')).code, 404);
  assert.equal((await download(service, undefined, FILE_ID)).code, 401);
  await service.onModuleDestroy();
});

// --- Gift idea images (draw_gift_idea) ----------------------------------------------------

const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 16]);
async function saveIdea(
  service: AssistantMcpService,
  authorization: string | undefined,
  body: unknown,
) {
  const req = { method: 'POST', headers: { authorization }, body } as unknown as Request;
  const res = new Reply();
  await service.saveGiftIdea(req, res as unknown as Response);
  return { code: res.code, body: JSON.parse(res.body || 'null') };
}

test('only buyers get draw_gift_idea, and the website never runs it itself', async () => {
  assert.ok(toolsFor(['BUYER_REPRESENTATIVE']).includes('draw_gift_idea'));
  assert.equal(toolsFor(['ASSOCIATION_COORDINATOR']).includes('draw_gift_idea'), false);
  assert.equal(toolsFor(['NASJ_FINANCE']).includes('draw_gift_idea'), false);
  assert.deepEqual(
    await runTool(market, actor, 'draw_gift_idea', { description: 'blue Nabeul cups' }),
    { ok: false, code: 'UNAVAILABLE' },
  );
});

test('the worker saves one gift idea per message, for buyers, within the daily cap', async () => {
  ideasLeft = 1;
  const service = mcp();
  const jpeg = { base64: JPEG.toString('base64') };
  const header = await bearer({ ...grant, requestId: '77777777-7777-4777-8777-777777777777' });
  assert.deepEqual(await saveIdea(service, header, jpeg), {
    code: 201,
    body: { id: 'cmidea0000000000000000001' },
  });
  // A second image for the same chat message is refused.
  assert.deepEqual(await saveIdea(service, header, jpeg), {
    code: 429,
    body: { code: 'ONE_PER_MESSAGE' },
  });
  // A new message, but the user has used the day's images.
  const next = await bearer({ ...grant, requestId: '88888888-8888-4888-8888-888888888888' });
  assert.deepEqual(await saveIdea(service, next, jpeg), {
    code: 429,
    body: { code: 'DAILY_LIMIT' },
  });
  // Not a JPEG, or extra fields: refused before anything is stored.
  ideasLeft = 5;
  const third = await bearer({ ...grant, requestId: '99999999-9999-4999-8999-999999999999' });
  assert.equal((await saveIdea(service, third, { base64: PNG.toString('base64') })).code, 400);
  const fourth = await bearer({ ...grant, requestId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa' });
  assert.equal((await saveIdea(service, fourth, { ...jpeg, userId: 'x' })).code, 400);
  // An association coordinator's token (no draw_gift_idea for that persona).
  const coordinator = mcp(fakeDb({}), ['ASSOCIATION_COORDINATOR']);
  const theirs = await bearer({ ...grant, requestId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb' });
  assert.equal((await saveIdea(coordinator, theirs, jpeg)).code, 403);
  assert.equal((await saveIdea(service, undefined, jpeg)).code, 401);
  await service.onModuleDestroy();
  await coordinator.onModuleDestroy();
});

// --- Agent mode proposals -------------------------------------------------------------------

const shop = {
  ...market,
  listOrders: async () => [order('NSJ-3', 'SENT'), order('NSJ-1', 'WORKING')],
  listProducts: async () => [
    { id: 'prod-cups', name: 'Nabeul cups', price: '12.500', minQuantity: 20 },
  ],
  cart: async () => ({ lines: [{ product: { id: 'prod-cups' }, quantity: 10 }] }),
} as unknown as MarketService;

test('proposal tools exist only for buyers, and only with agent mode on', () => {
  const proposals = ['propose_cart_quantity', 'propose_cancel_order', 'propose_custom_request'];
  const off = toolsFor(['BUYER_REPRESENTATIVE']);
  const on = toolsFor(['BUYER_REPRESENTATIVE'], true);
  assert.ok(proposals.every((t) => !off.includes(t as never) && on.includes(t as never)));
  assert.ok(proposals.every((t) => !toolsFor(['NASJ_FINANCE'], true).includes(t as never)));
  assert.throws(
    () => config({ ASSISTANT_TOOLS_ENABLED: 'false', ASSISTANT_AGENT_ENABLED: 'true' }),
    /ASSISTANT_AGENT_ENABLED needs ASSISTANT_TOOLS_ENABLED/,
  );
});

test('a cart proposal is checked against the catalog and the minimum, and changes nothing', async () => {
  const outcome = await runTool(shop, actor, 'propose_cart_quantity', {
    product: 'prod-cups',
    quantity: 30,
  });
  assert.ok(outcome.ok);
  assert.deepEqual(outcome.action, {
    kind: 'set_cart_quantity',
    productId: 'prod-cups',
    product: 'Nabeul cups',
    quantity: 30,
    inCart: 10,
    pricePerPieceTnd: '12.500',
  });
  assert.ok(assistantActionSchema.safeParse(outcome.action).success);
  assert.deepEqual(
    await runTool(shop, actor, 'propose_cart_quantity', { product: 'prod-cups', quantity: 5 }),
    { ok: true, data: { proposed: false, reason: 'BELOW_MINIMUM', minQuantity: 20 } },
  );
  assert.deepEqual(
    await runTool(shop, actor, 'propose_cart_quantity', { product: 'nope', quantity: 30 }),
    { ok: false, code: 'NOT_FOUND' },
  );
});

test('only a waiting order can be proposed for cancelling', async () => {
  const outcome = await runTool(shop, actor, 'propose_cancel_order', {
    order: 'nsj-3',
    reason: 'We changed the event date',
  });
  assert.ok(outcome.ok);
  assert.deepEqual(outcome.action, {
    kind: 'cancel_order',
    orderId: 'id-NSJ-3',
    code: 'NSJ-3',
    title: 'Hand-painted mug',
    reason: 'We changed the event date',
  });
  const working = await runTool(shop, actor, 'propose_cancel_order', {
    order: 'NSJ-1',
    reason: 'Too late?',
  });
  assert.deepEqual(working, {
    ok: true,
    data: { proposed: false, reason: 'NOT_CANCELLABLE', code: 'NSJ-1' },
  });
  assert.equal(
    (await runTool(shop, actor, 'propose_cancel_order', { order: 'NSJ-3', reason: 'x' })).ok,
    false,
  );
});

test('a custom request proposal only carries checked text to the form', async () => {
  const input = {
    title: 'Wedding favours',
    description: 'Small blue and white bowls for 120 guests',
    quantity: 120,
    ideaId: 'cmidea0000000000000000001',
  };
  const outcome = await runTool(shop, actor, 'propose_custom_request', input);
  assert.ok(outcome.ok);
  assert.deepEqual(outcome.action, { kind: 'custom_request', ...input });
  assert.equal(
    (await runTool(shop, actor, 'propose_custom_request', { ...input, ideaId: '../x' })).ok,
    false,
  );
});

test('MCP hands the proposal to the worker next to what the model reads', async () => {
  const service = new AssistantMcpService(
    config({ ASSISTANT_AGENT_ENABLED: 'true' }),
    fakeDb({}),
    access(['BUYER_REPRESENTATIVE']),
    shop,
    uploadsFake,
  );
  const header = await bearer({
    ...grant,
    tools: toolsFor(['BUYER_REPRESENTATIVE'], true),
    requestId: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
  });
  const result = await rpc(service, header, 'tools/call', {
    name: 'propose_cancel_order',
    arguments: { order: 'NSJ-3', reason: 'Event moved' },
  });
  const body = JSON.parse(result.message.result.content[0].text);
  assert.equal(body.proposed, true);
  assert.equal(body.action.kind, 'cancel_order');
  // With agent mode off the same token offers no proposal tools.
  const off = mcp();
  const listed = await rpc(off, header, 'tools/list');
  const names = listed.message.result.tools.map((t: { name: string }) => t.name);
  assert.equal(names.includes('propose_cancel_order'), false);
  await service.onModuleDestroy();
  await off.onModuleDestroy();
});

// --- Work views for associations and staff --------------------------------------------------

const office = {
  ...market,
  counts: async () => ({ requests: 3, finance: 2, organizations: 1, orders: 0, cart: 0 }),
  myProducts: async () => [
    {
      name: 'Mug',
      craft: 'Pottery',
      status: 'APPROVED',
      price: '28.000',
      minQuantity: 20,
      leadTimeDays: 10,
      reviewNote: 'old note',
    },
    {
      name: 'Bowl',
      craft: 'Pottery',
      status: 'REJECTED',
      price: '30.000',
      minQuantity: 10,
      leadTimeDays: 12,
      reviewNote: 'Photo too dark',
    },
  ],
  women: async () => [
    {
      id: 'w1',
      name: 'Fatma B.',
      region: 'Nabeul',
      idNumber: '09876543',
      phone: '+216 20 000 000',
      skills: ['Pottery', 'Weaving'],
      craftIds: [],
      activeOrders: 1,
      owed: '150.000',
      paid: '0',
    },
    {
      id: 'w2',
      name: 'Salma K.',
      region: 'Nabeul',
      idNumber: '01234567',
      phone: '+216 21 000 000',
      skills: ['Pottery'],
      craftIds: [],
      activeOrders: 0,
      owed: '20.500',
      paid: '0',
    },
  ],
  payments: async () => [
    {
      orderId: 'o1',
      code: 'NSJ-7',
      associationName: 'Golden Thread',
      artisanId: 'w1',
      artisanName: 'Fatma B.',
      pay: '150.000',
      paidRecorded: true,
      paymentChecked: false,
      proofUrl: '/proof',
    },
    {
      orderId: 'o2',
      code: 'NSJ-8',
      associationName: 'Golden Thread',
      artisanId: 'w2',
      artisanName: 'Salma K.',
      pay: '90.000',
      paidRecorded: true,
      paymentChecked: true,
      proofUrl: '/proof',
    },
  ],
  productsForReview: async () => [
    {
      name: 'Cushion',
      craft: 'Embroidery',
      associationName: 'Golden Thread',
      price: '45.000',
      minQuantity: 5,
      status: 'PENDING_REVIEW',
      artisanPay: '20.000',
    },
    {
      name: 'Mug',
      craft: 'Pottery',
      associationName: 'Golden Thread',
      price: '28.000',
      minQuantity: 20,
      status: 'APPROVED',
    },
  ],
  organizations: async () => [
    {
      name: 'Dar Events',
      type: 'BUYER_BUSINESS',
      region: 'Tunis',
      createdAt: '2026-12-01T09:00:00.000Z',
      representativeName: 'Ali T.',
      contactEmail: 'ali@dar.tn',
      contactPhone: '+216 22 000 000',
      people: [{ name: 'Ali T.', email: 'ali@dar.tn', manager: true }],
    },
  ],
} as unknown as MarketService;

test('work tools go to the right personas only', () => {
  assert.ok(toolsFor(['NASJ_COORDINATOR']).includes('get_my_work'));
  assert.deepEqual(
    ['list_my_products', 'get_artisanes_summary'].map((t) =>
      toolsFor(['ASSOCIATION_COORDINATOR']).includes(t as never),
    ),
    [true, true],
  );
  assert.equal(toolsFor(['BUYER_REPRESENTATIVE']).includes('list_payments_to_check'), false);
  assert.ok(toolsFor(['NASJ_FINANCE']).includes('list_products_to_review'));
  assert.equal(toolsFor(['NASJ_FINANCE']).includes('list_organizations_to_review'), false);
  assert.ok(toolsFor(['NASJ_OPERATOR']).includes('list_organizations_to_review'));
  assert.equal(toolsFor(['NASJ_OPERATOR']).includes('get_artisanes_summary'), false);
  const both = toolsFor(['NASJ_FINANCE', 'NASJ_OPERATOR']);
  assert.equal(new Set(both).size, both.length, 'no tool twice');
});

test('work tools return counts and summaries without personal data', async () => {
  const run = async (name: Parameters<typeof runTool>[2]) => {
    const outcome = await runTool(office, actor, name, {});
    assert.ok(outcome.ok);
    return outcome.data as Record<string, unknown>;
  };
  assert.deepEqual(await run('get_my_work'), {
    requestsWaitingForYou: 3,
    financeChecksWaiting: 2,
    organizationsToReview: 1,
    ordersWaitingForYourAnswer: 0,
    cartLines: 0,
  });
  const products = (await run('list_my_products')).products as {
    status: string;
    reviewNote: string | null;
  }[];
  assert.deepEqual(
    products.map((p) => p.reviewNote),
    [null, 'Photo too dark'],
  );
  // Plain words, never internal status codes.
  assert.deepEqual(
    products.map((p) => p.status),
    ['In the catalog', 'Refused'],
  );
  assert.deepEqual(await run('get_artisanes_summary'), {
    artisanes: 2,
    byCraft: { Pottery: 2, Weaving: 1 },
    withActiveOrders: 1,
    payDueToArtisanesNotYetPaidTnd: '170.500',
  });
  assert.deepEqual(await run('list_payments_to_check'), {
    count: 1,
    payments: [{ order: 'NSJ-7', association: 'Golden Thread', payTnd: '150.000' }],
  });
  assert.equal((await run('list_products_to_review')).count, 1);
  assert.deepEqual((await run('list_organizations_to_review')).organizations, [
    { name: 'Dar Events', type: 'BUYER_BUSINESS', region: 'Tunis', appliedOn: '2026-12-01' },
  ]);
  const everything = JSON.stringify(
    await Promise.all(
      (
        [
          'get_artisanes_summary',
          'list_payments_to_check',
          'list_products_to_review',
          'list_organizations_to_review',
        ] as const
      ).map(run),
    ),
  );
  for (const secret of [
    'Fatma',
    'Salma',
    '09876543',
    '+216',
    '@dar.tn',
    'Ali T.',
    '/proof',
    'artisanPay',
  ])
    assert.equal(everything.includes(secret), false, secret);
});

// --- A woman artisan's own work ---------------------------------------------------------------

const herWork = {
  ...market,
  myWork: async () => ({
    name: 'Fatma B.',
    associationName: 'Golden Thread',
    owed: '150.000',
    paid: '90.000',
    orders: [
      {
        id: 'o1',
        code: 'NSJ-7',
        title: 'Woven baskets',
        quantity: 20,
        status: 'WORKING',
        neededBy: '2026-12-20',
        estimatedFinish: '2026-12-15',
        pay: '150.000',
        paidRecorded: false,
        paymentChecked: false,
      },
      {
        id: 'o2',
        code: 'NSJ-8',
        title: 'Mugs',
        quantity: 10,
        status: 'DELIVERED',
        neededBy: null,
        estimatedFinish: '2026-11-30',
        pay: '90.000',
        paidRecorded: true,
        paymentChecked: true,
      },
    ],
  }),
} as unknown as MarketService;

test('an artisane gets only her own work tool', () => {
  assert.deepEqual(toolsFor(['ARTISAN']), ['get_my_artisane_work']);
  assert.deepEqual(toolsFor(['ARTISAN'], true), ['get_my_artisane_work']);
  for (const persona of ['BUYER_REPRESENTATIVE', 'ASSOCIATION_COORDINATOR', 'NASJ_FINANCE'])
    assert.equal(toolsFor([persona]).includes('get_my_artisane_work'), false, persona);
});

test('her work tool gives plain steps and her pay, no internal codes', async () => {
  const outcome = await runTool(herWork, actor, 'get_my_artisane_work', {});
  assert.ok(outcome.ok);
  assert.deepEqual(outcome.data, {
    association: 'Golden Thread',
    paidToHerTnd: '90.000',
    notYetPaidTnd: '150.000',
    orders: [
      {
        code: 'NSJ-7',
        title: 'Woven baskets',
        quantity: 20,
        step: 'Being made',
        dateRequestedByBuyer: '2026-12-20',
        estimatedReadyDate: '2026-12-15',
        herPayTnd: '150.000',
        paid: false,
      },
      {
        code: 'NSJ-8',
        title: 'Mugs',
        quantity: 10,
        step: 'Delivered',
        dateRequestedByBuyer: null,
        estimatedReadyDate: null,
        herPayTnd: '90.000',
        paid: true,
      },
    ],
    moreOrders: 0,
  });
});
