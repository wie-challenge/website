'use client';
import { Check, QrCode, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import styles from './landing-v2.module.css';
import { formatTnd } from './playground/demo-state';

/** Moves a soft spotlight with the pointer. CSS only reads the two custom properties. */
function trackSpotlight(event: PointerEvent) {
  const tile = (event.target as HTMLElement).closest<HTMLElement>('[data-tile]');
  if (!tile) return;
  const box = tile.getBoundingClientRect();
  tile.style.setProperty('--spot-x', `${event.clientX - box.left}px`);
  tile.style.setProperty('--spot-y', `${event.clientY - box.top}px`);
}

export function LandingCapabilities() {
  const [offer, setOffer] = useState<'pending' | 'accepted' | 'declined'>('pending');
  const [made, setMade] = useState(48);
  const grid = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const element = grid.current;
    if (!element || !window.matchMedia('(hover: hover)').matches) return;
    element.addEventListener('pointermove', trackSpotlight, { passive: true });
    return () => element.removeEventListener('pointermove', trackSpotlight);
  }, []);

  return (
    <section id="capabilities" className={styles.capabilities} aria-labelledby="capabilities-title">
      <div className={styles.frame}>
        <div className={styles.sectionHead} data-reveal>
          <h2 id="capabilities-title" className={styles.heading}>
            One workspace for every thread of the order.
          </h2>
          <p className={styles.lead}>
            What the prototype already does, shown with sample values you can play with.
          </p>
        </div>

        <div ref={grid} className={styles.bento} data-reveal-group>
          <article className={`${styles.tile} ${styles.tileWide}`} data-tile>
            <h3>Quotations in dinars</h3>
            <p>Companies review the full quotation before they commit.</p>
            <dl className={styles.quoteLines}>
              <div>
                <dt>Artisan work · 120 pieces</dt>
                <dd>{formatTnd(3_360_000)}</dd>
              </div>
              <div>
                <dt>Materials</dt>
                <dd>{formatTnd(1_140_000)}</dd>
              </div>
              <div>
                <dt>Coordination</dt>
                <dd>{formatTnd(675_000)}</dd>
              </div>
              <div className={styles.quoteTotal}>
                <dt>Total</dt>
                <dd>{formatTnd(5_175_000)}</dd>
              </div>
            </dl>
            <span className={styles.sampleTag}>Illustrative amounts</span>
          </article>

          <article className={styles.tile} data-tile>
            <h3>Declared capacity</h3>
            <p>Artisanes say how many pieces they can make, per craft and period.</p>
            <div className={styles.miniBars} aria-hidden="true">
              {[62, 40, 85, 28, 54].map((value, index) => (
                <span key={`bar-${index.toString()}`} style={{ blockSize: `${value}%` }} />
              ))}
            </div>
          </article>

          <article className={styles.tile} data-tile>
            <h3>Voluntary offers</h3>
            <p>Every offer can be accepted or declined. Try it.</p>
            <div className={styles.offerDemo}>
              <span className={styles.uiMeta}>Artisane B · 20 pouches · 6 weeks</span>
              <div className={styles.offerButtons}>
                <button
                  type="button"
                  aria-pressed={offer === 'accepted'}
                  onClick={() => setOffer('accepted')}
                >
                  <Check size={14} aria-hidden="true" /> Accept
                </button>
                <button
                  type="button"
                  aria-pressed={offer === 'declined'}
                  onClick={() => setOffer('declined')}
                >
                  <X size={14} aria-hidden="true" /> Decline
                </button>
              </div>
              <p className={styles.offerResult} aria-live="polite">
                {offer === 'pending'
                  ? 'Waiting for her decision.'
                  : offer === 'accepted'
                    ? 'Accepted. Her 20 pieces join the plan.'
                    : 'Declined. Her reservation is released, with no penalty.'}
              </p>
            </div>
          </article>

          <article className={styles.tile} data-tile>
            <h3>Production and quality</h3>
            <p>Progress is cumulative, and every batch is checked.</p>
            <div className={styles.productionDemo}>
              <span className={styles.uiMeter} aria-hidden="true">
                <span style={{ inlineSize: `${(made / 120) * 100}%` }} />
              </span>
              <span aria-live="polite">{made} of 120 made</span>
              <button
                type="button"
                className={styles.ghostButton}
                onClick={() => setMade((value) => (value >= 120 ? 0 : Math.min(120, value + 24)))}
              >
                {made >= 120 ? 'Start again' : 'Record a batch'}
              </button>
            </div>
          </article>

          <article className={styles.tile} data-tile>
            <h3>A story in every piece</h3>
            <p>Each delivery links to a public page about who made it and how.</p>
            <QrCode className={styles.tileIcon} size={64} aria-hidden="true" />
          </article>

          <article className={`${styles.tile} ${styles.tileClay}`} data-tile>
            <h3>Settlement, simulated</h3>
            <p>
              Payments in the prototype are simulated and labelled that way. No real money moves,
              and nothing is shown as a verified settlement.
            </p>
          </article>
        </div>
      </div>
    </section>
  );
}
