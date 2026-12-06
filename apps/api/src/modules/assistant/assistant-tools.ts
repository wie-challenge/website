import { HttpException } from '@nestjs/common';
import { z } from 'zod';
import type {
  AssistantToolName,
  MarketOrderView,
  MarketProductView,
  MarketTotalsView,
} from '@nasj/contracts';
import type { Actor } from '../../common/identity.js';
import type { MarketService } from '../market/market.service.js';

// Nasouj read tools. Each one calls the same MarketService method the website uses, with
// the same Actor, so permissions and visibility are exactly the website's. Results are
// small projections made for the model: no billing details, no artisane names, ID numbers
// or pay, no staff names, no ratings, at most 10 items, long text cut short.

type Persona = string;
type Market = Pick<
  MarketService,
  'listProducts' | 'cart' | 'listOrders' | 'getOrder' | 'notifications'
>;

const cut = (text: string | null | undefined, max: number) =>
  !text ? null : text.length > max ? `${text.slice(0, max - 1)}…` : text;
const day = (iso: string | null | undefined) => (iso ? iso.slice(0, 10) : null);
const totals = (t: MarketTotalsView | null) =>
  t ? { subtotal: t.subtotal, tva: t.tva, stamp: t.stamp, total: t.total } : null;

const product = (p: MarketProductView) => ({
  id: p.id,
  name: p.name,
  craft: p.craft,
  pricePerPieceTnd: p.price,
  minQuantity: p.minQuantity,
  leadTimeDays: p.leadTimeDays,
  association: p.associationName ?? null,
  region: p.associationRegion ?? null,
  description: cut(p.description, 160),
});

const orderLine = (o: MarketOrderView) => ({
  id: o.id,
  code: o.code,
  kind: o.kind,
  title: cut(o.title, 80),
  status: o.status,
  priceStatus: o.priceStatus,
  // The date the buyer asked for, not an estimate.
  dateRequestedByBuyer: day(o.neededBy),
  createdAt: day(o.createdAt),
  total: o.totals?.total ?? null,
});

const orderDetail = (o: MarketOrderView) => ({
  ...orderLine(o),
  quantity: o.quantity,
  buyer: o.buyerName,
  association: o.associationName ?? null,
  qualityStatus: o.qualityStatus,
  // Set by the association; only meaningful while the order is being made.
  estimatedReadyDate: o.status === 'WORKING' ? day(o.estimatedFinish) : null,
  invoiceAvailable: o.invoiceAvailable,
  invoiceFinal: o.invoiceFinal,
  packed: o.packed,
  canRate: o.canRate,
  totals: totals(o.totals),
  items: o.items.slice(0, 10).map((i) => ({
    name: i.name,
    quantity: i.quantity,
    unitPriceTnd: i.unitPrice,
  })),
  // Most recent first; the actor (a person's name) is left out on purpose.
  timeline: o.events
    .slice(-6)
    .reverse()
    .map((e) => ({ status: e.status, title: e.title, note: cut(e.note, 160), at: day(e.at) })),
});

const orderRef = z
  .string()
  .trim()
  .min(1)
  .max(64)
  .regex(/^[A-Za-z0-9_-]+$/, 'Use the order code (like NSJ-12) or its id.');

export const toolInputs = {
  search_products: z
    .object({
      query: z.string().trim().max(80).optional().describe('Words to search in name/description'),
      craft: z.string().trim().max(60).optional().describe('Exact craft name, if known'),
    })
    .strict(),
  get_my_cart: z.object({}).strict(),
  list_my_orders: z
    .object({
      status: z
        .enum(['any', 'open', 'delivered', 'cancelled'])
        .default('any')
        .describe('open = not delivered and not cancelled'),
    })
    .strict(),
  get_order: z
    .object({ order: orderRef.describe('Order code such as NSJ-12, or the order id') })
    .strict(),
  list_my_notifications: z.object({}).strict(),
  draw_gift_idea: z
    .object({
      description: z
        .string()
        .trim()
        .min(3)
        .max(300)
        .describe('The handmade gift to draw, in English: craft, object, colours, materials'),
    })
    .strict(),
} satisfies Record<AssistantToolName, z.ZodType>;

export const toolDescriptions: Record<AssistantToolName, string> = {
  search_products:
    'Search approved NASJ catalog products. Returns up to 10 with price per piece in TND (excluding tax), minimum quantity and lead time.',
  get_my_cart:
    "Read the signed-in buyer's current cart: lines, totals (subtotal, TVA, stamp, total) and whether billing details are complete.",
  list_my_orders:
    'List the 10 most recent orders this user can see, with code, status and price status.',
  get_order:
    'Read one order this user can see: status, price status, items, totals, invoice availability and the latest timeline steps.',
  list_my_notifications: "Read the user's 10 most recent NASJ notifications and the unread count.",
  draw_gift_idea:
    'Draw one concept image of a handmade Tunisian gift the buyer describes, to help them imagine a custom order. Only when the buyer asks to see or imagine a gift. The image is shown to the buyer; it is not a product photo and not a promise of the result. At most once per message.',
};

// Server-side map: which personas may use which tool. The token's list is intersected with
// this, so a token can never grant more than the user's current personas allow.
const everyone: AssistantToolName[] = [
  'search_products',
  'list_my_orders',
  'get_order',
  'list_my_notifications',
];
export function toolsFor(personas: readonly Persona[]): AssistantToolName[] {
  return personas.includes('BUYER_REPRESENTATIVE')
    ? [...everyone, 'get_my_cart', 'draw_gift_idea']
    : everyone;
}

export type ToolOutcome =
  | { ok: true; data: unknown }
  | { ok: false; code: 'NOT_FOUND' | 'FORBIDDEN' | 'INVALID_INPUT' | 'UNAVAILABLE' };

const OPEN = new Set(['SENT', 'AWAITING_APPROVAL', 'WORKING', 'AT_NASJ', 'ON_THE_WAY']);

export async function runTool(
  market: Market,
  actor: Actor,
  name: AssistantToolName,
  rawInput: unknown,
): Promise<ToolOutcome> {
  const parsed = toolInputs[name].safeParse(rawInput ?? {});
  if (!parsed.success) return { ok: false, code: 'INVALID_INPUT' };
  // The worker runs this one itself and saves the image through /internal/gift-ideas.
  if (name === 'draw_gift_idea') return { ok: false, code: 'UNAVAILABLE' };
  try {
    switch (name) {
      case 'search_products': {
        const input = parsed.data as z.infer<typeof toolInputs.search_products>;
        const rows = await market.listProducts(actor, { q: input.query, craft: input.craft });
        return { ok: true, data: { count: rows.length, products: rows.slice(0, 10).map(product) } };
      }
      case 'get_my_cart': {
        const cart = await market.cart(actor);
        return {
          ok: true,
          data: {
            lines: cart.lines.slice(0, 10).map((l) => ({
              product: l.product.name,
              quantity: l.quantity,
              lineTotalTnd: l.lineTotal,
            })),
            lineCount: cart.lines.length,
            totals: totals(cart.totals),
            deliveries: cart.deliveries,
            billingComplete: cart.billing !== null,
          },
        };
      }
      case 'list_my_orders': {
        const { status } = parsed.data as z.infer<typeof toolInputs.list_my_orders>;
        const rows = (await market.listOrders(actor)).filter(
          (o) =>
            status === 'any' ||
            (status === 'open' && OPEN.has(o.status)) ||
            (status === 'delivered' && o.status === 'DELIVERED') ||
            (status === 'cancelled' && o.status === 'CANCELLED'),
        );
        return { ok: true, data: { count: rows.length, orders: rows.slice(0, 10).map(orderLine) } };
      }
      case 'get_order': {
        const { order } = parsed.data as z.infer<typeof toolInputs.get_order>;
        const code = /^nsj-\d+$/i.test(order) ? order.toUpperCase() : null;
        const found = code
          ? (await market.listOrders(actor)).find((o) => o.code === code)
          : await market.getOrder(actor, order);
        if (!found) return { ok: false, code: 'NOT_FOUND' };
        return { ok: true, data: orderDetail(found) };
      }
      case 'list_my_notifications': {
        const view = await market.notifications(actor);
        return {
          ok: true,
          data: {
            unread: view.unread,
            items: view.items.slice(0, 10).map((n) => ({
              title: cut(n.title, 120),
              at: day(n.at),
              unread: n.unread,
            })),
          },
        };
      }
    }
  } catch (error) {
    if (error instanceof HttpException) {
      const status = error.getStatus();
      if (status === 404) return { ok: false, code: 'NOT_FOUND' };
      if (status === 403) return { ok: false, code: 'FORBIDDEN' };
      if (status === 400) return { ok: false, code: 'INVALID_INPUT' };
    }
    return { ok: false, code: 'UNAVAILABLE' };
  }
}
