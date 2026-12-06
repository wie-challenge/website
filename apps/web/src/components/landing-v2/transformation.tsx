'use client';
import { useId, useState } from 'react';
import styles from './landing-v2.module.css';

const SCATTERED = [
  { text: '“Can you do 120 by March?”', x: 8, y: 10, r: -4 },
  { text: 'Price per piece?', x: 52, y: 6, r: 3 },
  { text: 'Voice note · 0:48', x: 30, y: 30, r: -2 },
  { text: 'Who has the gold thread?', x: 60, y: 36, r: 5 },
  { text: 'quantities_v3_final.xlsx', x: 6, y: 52, r: 2 },
  { text: '“She can only do 20 this month”', x: 40, y: 60, r: -5 },
  { text: 'Delivery address?', x: 66, y: 74, r: 2 },
  { text: 'Photo of sample (blurry)', x: 12, y: 78, r: -3 },
];

const ORGANISED = [
  ['Request', '120 embroidered pouches · Tunis · 6 weeks'],
  ['Capacity', '135 pieces declared across 3 groups'],
  ['Offers', '4 accepted · 1 declined'],
  ['Quotation', 'Reviewed in dinars before commitment'],
  ['Production', '90 made · 72 quality checked'],
  ['Delivery', 'Receipt confirmed · QR story ready'],
] as const;

/**
 * Before and after, in one frame. The range input is the whole control, so it works with
 * keyboard, touch and screen readers with no custom gesture code.
 */
export function LandingTransformation() {
  const [split, setSplit] = useState(50);
  const id = useId();
  return (
    <section className={styles.transform} aria-labelledby="transform-title">
      <div className={styles.frame}>
        <div className={styles.sectionHead} data-reveal>
          <h2 id="transform-title" className={styles.heading}>
            From scattered threads to one order.
          </h2>
          <p className={styles.lead}>
            Custom orders for handmade gifts often live in chats, calls and spreadsheets. NASJ keeps
            the request, the people and the progress in one place.
          </p>
        </div>

        <div
          className={styles.compare}
          style={{ '--split': `${split}%` } as React.CSSProperties}
          data-reveal
        >
          <div className={styles.compareBefore}>
            <p className={styles.compareTag}>Without a shared workspace</p>
            <ul aria-label="Without a shared workspace">
              {SCATTERED.map((chip) => (
                <li
                  key={chip.text}
                  style={
                    {
                      insetInlineStart: `${chip.x}%`,
                      insetBlockStart: `${chip.y}%`,
                      '--tilt': `${chip.r}deg`,
                    } as React.CSSProperties
                  }
                >
                  {chip.text}
                </li>
              ))}
            </ul>
          </div>
          <div className={styles.compareAfter}>
            <p className={styles.compareTag}>With NASJ</p>
            <dl>
              {ORGANISED.map(([term, detail]) => (
                <div key={term}>
                  <dt>{term}</dt>
                  <dd>{detail}</dd>
                </div>
              ))}
            </dl>
          </div>
          <span className={styles.compareHandle} aria-hidden="true" />
          <label htmlFor={id} className={styles.srOnly}>
            Compare without and with NASJ
          </label>
          <input
            id={id}
            className={styles.compareRange}
            type="range"
            min={0}
            max={100}
            value={split}
            aria-valuetext={`${split}% showing NASJ`}
            onChange={(event) => setSplit(Number(event.target.value))}
          />
        </div>
        <p className={styles.sampleTagDark}>Sample data</p>
      </div>
    </section>
  );
}
