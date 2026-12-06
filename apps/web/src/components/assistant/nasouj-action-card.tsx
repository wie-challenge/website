'use client';
import { useState } from 'react';
import Link from 'next/link';
import type { AssistantAction } from '@nasj/contracts';
import { apiFetch } from '@/lib/api';
import type { NasoujLocale } from './nasouj-demo-replies';

// Agent mode: Nasouj only proposes. Nothing changes until the user presses Confirm, which calls
// the same endpoint as the website's own buttons, with the user's session and CSRF token.

type Copy = {
  note: string;
  confirm: string;
  dismiss: string;
  dismissed: string;
  working: string;
  failed: string;
  cartTitle: string;
  cartBody: (a: Extract<AssistantAction, { kind: 'set_cart_quantity' }>) => string;
  cartDone: string;
  cartLink: string;
  cancelTitle: (code: string) => string;
  cancelReason: string;
  cancelConfirm: string;
  cancelDone: (code: string) => string;
  orderLink: string;
  customTitle: string;
  customBody: (title: string, quantity: number) => string;
  customLink: string;
};

const copy: Record<NasoujLocale, Copy> = {
  en: {
    note: 'Nothing changes until you confirm.',
    confirm: 'Confirm',
    dismiss: 'Not now',
    dismissed: 'Not done.',
    working: 'Working…',
    failed: 'This did not work:',
    cartTitle: 'Put in your cart',
    cartBody: (a) =>
      `${a.quantity} × ${a.product}, ${a.pricePerPieceTnd} TND per piece before tax` +
      (a.inCart ? ` (now ${a.inCart} in your cart)` : ''),
    cartDone: 'Done. Your cart is updated.',
    cartLink: 'Open your cart',
    cancelTitle: (code) => `Cancel order ${code}`,
    cancelReason: 'Reason',
    cancelConfirm: 'Cancel this order',
    cancelDone: (code) => `Order ${code} is cancelled.`,
    orderLink: 'Open the order',
    customTitle: 'Start a custom request',
    customBody: (title, quantity) => `${title}, ${quantity} pieces. You add the photo and send it.`,
    customLink: 'Open the form',
  },
  fr: {
    note: 'Rien ne change tant que vous ne confirmez pas.',
    confirm: 'Confirmer',
    dismiss: 'Pas maintenant',
    dismissed: 'Non effectué.',
    working: 'En cours…',
    failed: 'Cela n’a pas fonctionné :',
    cartTitle: 'Mettre dans votre panier',
    cartBody: (a) =>
      `${a.quantity} × ${a.product}, ${a.pricePerPieceTnd} TND HT la pièce` +
      (a.inCart ? ` (actuellement ${a.inCart} dans votre panier)` : ''),
    cartDone: 'C’est fait. Votre panier est à jour.',
    cartLink: 'Ouvrir le panier',
    cancelTitle: (code) => `Annuler la commande ${code}`,
    cancelReason: 'Motif',
    cancelConfirm: 'Annuler cette commande',
    cancelDone: (code) => `La commande ${code} est annulée.`,
    orderLink: 'Ouvrir la commande',
    customTitle: 'Commencer une demande sur mesure',
    customBody: (title, quantity) =>
      `${title}, ${quantity} pièces. Vous ajoutez la photo et vous l’envoyez.`,
    customLink: 'Ouvrir le formulaire',
  },
  ar: {
    note: 'حتى شي ما يتبدّل كان ما تأكّدش.',
    confirm: 'أكّد',
    dismiss: 'موش توّا',
    dismissed: 'ما تعملش.',
    working: 'قاعد نخدم…',
    failed: 'ما نجحتش:',
    cartTitle: 'حطّ في السلة',
    cartBody: (a) =>
      `${a.quantity} × ${a.product}، ${a.pricePerPieceTnd} د.ت للقطعة بلا أداءات` +
      (a.inCart ? ` (توّا ${a.inCart} في السلة)` : ''),
    cartDone: 'تعمل. السلة متاعك تبدّلت.',
    cartLink: 'حلّ السلة',
    cancelTitle: (code) => `إلغاء الطلبية ${code}`,
    cancelReason: 'السبب',
    cancelConfirm: 'ألغي الطلبية هاذي',
    cancelDone: (code) => `الطلبية ${code} تلغات.`,
    orderLink: 'حلّ الطلبية',
    customTitle: 'ابدا طلب خاص',
    customBody: (title, quantity) => `${title}، ${quantity} قطعة. إنت تزيد التصويرة وتبعثها.`,
    customLink: 'حلّ الاستمارة',
  },
};

/** Where the custom request form opens, filled in (read by CustomOrder in buyer.tsx). */
export function customRequestHref(a: Extract<AssistantAction, { kind: 'custom_request' }>) {
  const query = new URLSearchParams({
    title: a.title,
    description: a.description,
    quantity: String(a.quantity),
    ...(a.ideaId ? { idea: a.ideaId } : {}),
  });
  return `/custom-request?${query}`;
}

type State = 'open' | 'working' | 'done' | 'dismissed' | 'failed';

export function NasoujActionCard({
  action,
  locale,
}: {
  action: AssistantAction;
  locale: NasoujLocale;
}) {
  const t = copy[locale];
  const [state, setState] = useState<State>('open');
  const [problem, setProblem] = useState('');

  async function confirm() {
    if (state !== 'open' && state !== 'failed') return;
    setState('working');
    setProblem('');
    try {
      if (action.kind === 'set_cart_quantity')
        await apiFetch(`/api/v1/market/cart/${encodeURIComponent(action.productId)}`, {
          method: 'PUT',
          body: { quantity: action.quantity },
        });
      else if (action.kind === 'cancel_order')
        await apiFetch(`/api/v1/market/orders/${encodeURIComponent(action.orderId)}/cancel`, {
          method: 'POST',
          body: { reason: action.reason },
        });
      setState('done');
    } catch (error) {
      setProblem(error instanceof Error ? error.message : '');
      setState('failed');
    }
  }

  const title =
    action.kind === 'set_cart_quantity'
      ? t.cartTitle
      : action.kind === 'cancel_order'
        ? t.cancelTitle(action.code)
        : t.customTitle;
  return (
    <section className="nasouj-action" aria-label={title} dir="auto" lang={locale}>
      <strong>{title}</strong>
      {action.kind === 'set_cart_quantity' && <p>{t.cartBody(action)}</p>}
      {action.kind === 'cancel_order' && (
        <p>
          {action.title}
          <br />
          {t.cancelReason}: {action.reason}
        </p>
      )}
      {action.kind === 'custom_request' && (
        <>
          <p>{t.customBody(action.title, action.quantity)}</p>
          <Link className="nasouj-action-confirm" href={customRequestHref(action)}>
            {t.customLink}
          </Link>
        </>
      )}
      {action.kind !== 'custom_request' && state === 'done' && (
        <p role="status">
          {action.kind === 'set_cart_quantity' ? t.cartDone : t.cancelDone(action.code)}{' '}
          <Link href={action.kind === 'set_cart_quantity' ? '/cart' : `/orders/${action.orderId}`}>
            {action.kind === 'set_cart_quantity' ? t.cartLink : t.orderLink}
          </Link>
        </p>
      )}
      {state === 'dismissed' && <p role="status">{t.dismissed}</p>}
      {state === 'failed' && (
        <p role="alert">
          {t.failed} {problem}
        </p>
      )}
      {action.kind !== 'custom_request' &&
        (state === 'open' || state === 'working' || state === 'failed') && (
          <>
            <small>{t.note}</small>
            <div className="nasouj-action-buttons">
              <button
                type="button"
                className="nasouj-action-confirm"
                disabled={state === 'working'}
                onClick={() => void confirm()}
              >
                {state === 'working'
                  ? t.working
                  : action.kind === 'cancel_order'
                    ? t.cancelConfirm
                    : t.confirm}
              </button>
              <button
                type="button"
                className="nasouj-action-dismiss"
                disabled={state === 'working'}
                onClick={() => setState('dismissed')}
              >
                {t.dismiss}
              </button>
            </div>
          </>
        )}
    </section>
  );
}
