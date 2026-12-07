'use client';
import { useState } from 'react';
import Link from 'next/link';
import type { AssistantAction, IdentityContext } from '@nasj/contracts';
import { apiFetch } from '@/lib/api';
import { loadGiftIdea, sendCustomRequest } from '../market/market-ui';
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
  customWithIdea: (title: string, quantity: number) => string;
  customSend: string;
  customDone: string;
  customEdit: string;
  noCompany: string;
  ideaGone: string;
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
    customWithIdea: (title, quantity) =>
      `${title}, ${quantity} pieces, with the gift idea picture as its photo. NASJ sends you a price before any work starts.`,
    customSend: 'Send the request',
    customDone: 'Your custom request was sent. NASJ will send you a price.',
    customEdit: 'Change it in the form',
    noCompany: 'An approved company account is required.',
    ideaGone:
      'The picture is no longer available (it is kept 24 hours). Open the form to add a photo.',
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
    customWithIdea: (title, quantity) =>
      `${title}, ${quantity} pièces, avec l’image de l’idée cadeau comme photo. NASJ vous envoie un prix avant le début du travail.`,
    customSend: 'Envoyer la demande',
    customDone: 'Votre demande sur mesure est envoyée. NASJ vous enverra un prix.',
    customEdit: 'Modifier dans le formulaire',
    noCompany: 'Un compte entreprise approuvé est nécessaire.',
    ideaGone:
      'L’image n’est plus disponible (gardée 24 heures). Ouvrez le formulaire pour ajouter une photo.',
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
    customWithIdea: (title, quantity) =>
      `${title}، ${quantity} قطعة، والتصويرة اللي رسمها نسوج هي تصويرة الطلب. NASJ تبعثلك السوم قبل ما تبدا الخدمة.`,
    customSend: 'ابعث الطلب',
    customDone: 'الطلب الخاص متاعك تبعث. NASJ باش تبعثلك السوم.',
    customEdit: 'بدّل في الاستمارة',
    noCompany: 'لازمك حساب شركة مقبول.',
    ideaGone: 'التصويرة ما عادش موجودة (تتخبّى 24 ساعة). حلّ الاستمارة وزيد تصويرة.',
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
  const [orderId, setOrderId] = useState('');
  // With a drawn picture, Confirm sends the request; without one the buyer adds a photo.
  const sends = action.kind !== 'custom_request' || Boolean(action.ideaId);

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
      else if (action.ideaId) {
        const context = await apiFetch<IdentityContext>('/api/v1/me/context');
        const company = context.organizations.find(
          (org) => org.type === 'BUYER_BUSINESS' && org.approvalStatus === 'APPROVED',
        );
        if (!company) throw new Error(t.noCompany);
        const file = await loadGiftIdea(action.ideaId);
        if (!file) throw new Error(t.ideaGone);
        const order = await sendCustomRequest(company.id, {
          title: action.title,
          description: action.description,
          quantity: action.quantity,
          file,
        });
        setOrderId(order.id);
      }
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
      {action.kind === 'custom_request' && !action.ideaId && (
        <>
          <p>{t.customBody(action.title, action.quantity)}</p>
          <Link className="nasouj-action-confirm" href={customRequestHref(action)}>
            {t.customLink}
          </Link>
        </>
      )}
      {action.kind === 'custom_request' && action.ideaId && (
        <p>
          {t.customWithIdea(action.title, action.quantity)}
          {state !== 'done' && (
            <>
              {' '}
              <Link href={customRequestHref(action)}>{t.customEdit}</Link>
            </>
          )}
        </p>
      )}
      {state === 'done' && action.kind === 'custom_request' && (
        <p role="status">
          {t.customDone} <Link href={`/orders/${orderId}`}>{t.orderLink}</Link>
        </p>
      )}
      {state === 'done' && action.kind !== 'custom_request' && (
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
      {sends && (state === 'open' || state === 'working' || state === 'failed') && (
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
                  : action.kind === 'custom_request'
                    ? t.customSend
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
