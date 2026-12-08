'use client';
import type { MarketMyWorkView, MarketOrderStatus } from '@nasj/contracts';
import { useT } from '@/i18n/client';
import { msg } from '@/i18n/config';
import { ResourceState, Workspace, useResource } from '../workspace-ui';
import { money } from './market-ui';
import styles from './market.module.css';

// A woman artisan's own page: her orders and her pay, nothing else. It follows the language
// chosen for the site (formal Arabic, French or English; user decision, 8 Dec 2026).
// Keep the words short and plain.
const step: Record<MarketOrderStatus, string> = {
  SENT: msg('New request'),
  AWAITING_APPROVAL: msg('Waiting for approval'),
  WORKING: msg('Work in progress'),
  AT_NASJ: msg('Handed to NASJ'),
  ON_THE_WAY: msg('On its way to the company'),
  DELIVERED: msg('Delivered'),
  CANCELLED: msg('Cancelled'),
};

export function ArtisaneWork() {
  const t = useT();
  const work = useResource<MarketMyWorkView>('/api/v1/market/my-work');
  const data = work.data;
  return (
    <div className={styles.myWork}>
      <Workspace title={t('My work')} description={t('The orders you work on and your pay.')}>
        <ResourceState {...work} retry={work.reload} />
        {data && (
          <>
            <p className={styles.workHello}>
              {t('Hello {name}', { name: data.name })}
              {data.associationName && (
                <span className={styles.muted}> · {data.associationName}</span>
              )}
            </p>
            <div className={styles.workTotals}>
              <div className={`panel ${styles.workTotal}`}>
                <span>{t('Not paid yet')}</span>
                <strong>{money(data.owed, t)}</strong>
              </div>
              <div className={`panel ${styles.workTotal}`}>
                <span>{t('Paid')}</span>
                <strong>{money(data.paid, t)}</strong>
              </div>
            </div>
            {data.orders.length === 0 ? (
              <div className={styles.empty}>
                <p>
                  {t('You have no work right now. Your association will tell you when there is.')}
                </p>
              </div>
            ) : (
              <ul className={styles.workList}>
                {data.orders.map((order) => (
                  <li key={order.id} className={`panel ${styles.workCard}`}>
                    <div className={styles.workHead}>
                      <h2>{order.title}</h2>
                      <span
                        className={`${styles.badge} ${
                          order.status === 'DELIVERED'
                            ? styles.badgeGreen
                            : order.status === 'CANCELLED'
                              ? styles.badgeRed
                              : ''
                        }`}
                      >
                        {t(step[order.status])}
                      </span>
                    </div>
                    <dl className={styles.workFacts}>
                      <div>
                        <dt>{t('Quantity')}</dt>
                        <dd>{order.quantity}</dd>
                      </div>
                      {order.status === 'WORKING' && order.estimatedFinish && (
                        <div>
                          <dt>{t('Finish by')}</dt>
                          <dd dir="ltr">{order.estimatedFinish}</dd>
                        </div>
                      )}
                      <div>
                        <dt>{t('Your pay')}</dt>
                        <dd>{money(order.pay, t)}</dd>
                      </div>
                      <div>
                        <dt>{t('Payment')}</dt>
                        <dd>{order.paidRecorded ? t('Paid') : t('Not yet')}</dd>
                      </div>
                    </dl>
                    <p className={styles.muted} dir="ltr">
                      {order.code}
                    </p>
                  </li>
                ))}
              </ul>
            )}
          </>
        )}
      </Workspace>
    </div>
  );
}
