'use client';
import type { MarketMyWorkView, MarketOrderStatus } from '@nasj/contracts';
import { ResourceState, Workspace, useResource } from '../workspace-ui';
import styles from './market.module.css';

// A woman artisan's own page, in Tunisian Derja: her orders and her pay, nothing else.
// Words checked with Tunisian speakers; keep them short and plain.
const step: Record<MarketOrderStatus, string> = {
  SENT: 'طلب جديد',
  AWAITING_APPROVAL: 'تستنى في الموافقة',
  WORKING: 'الخدمة جارية',
  AT_NASJ: 'تسلّمت لـ NASJ',
  ON_THE_WAY: 'في الطريق للشركة',
  DELIVERED: 'توصلت',
  CANCELLED: 'تلغات',
};

export function ArtisaneWork() {
  const work = useResource<MarketMyWorkView>('/api/v1/market/my-work');
  const data = work.data;
  return (
    <div dir="rtl" lang="ar" className={styles.myWork}>
      <Workspace title="خدمتي" description="الكوموندات اللي تخدمي فيهم والفلوس متاعك.">
        <ResourceState {...work} retry={work.reload} />
        {data && (
          <>
            <p className={styles.workHello}>
              عسلامة {data.name}
              {data.associationName && (
                <span className={styles.muted}> · {data.associationName}</span>
              )}
            </p>
            <div className={styles.workTotals}>
              <div className={`panel ${styles.workTotal}`}>
                <span>مازال ما تخلصتش</span>
                <strong dir="ltr">{data.owed} TND</strong>
              </div>
              <div className={`panel ${styles.workTotal}`}>
                <span>تخلصت</span>
                <strong dir="ltr">{data.paid} TND</strong>
              </div>
            </div>
            {data.orders.length === 0 ? (
              <div className={styles.empty}>
                <p>ما عندك حتى خدمة توّا. الجمعية متاعك تعلمك كي يكون فما.</p>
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
                        {step[order.status]}
                      </span>
                    </div>
                    <dl className={styles.workFacts}>
                      <div>
                        <dt>الكمية</dt>
                        <dd>{order.quantity}</dd>
                      </div>
                      {order.status === 'WORKING' && order.estimatedFinish && (
                        <div>
                          <dt>تكمل قبل</dt>
                          <dd dir="ltr">{order.estimatedFinish}</dd>
                        </div>
                      )}
                      <div>
                        <dt>فلوسك</dt>
                        <dd dir="ltr">{order.pay} TND</dd>
                      </div>
                      <div>
                        <dt>الخلاص</dt>
                        <dd>{order.paidRecorded ? 'تخلصت' : 'مازال'}</dd>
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
