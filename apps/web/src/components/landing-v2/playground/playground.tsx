'use client';
import { Check, RotateCcw, X } from 'lucide-react';
import Image from 'next/image';
import Link from 'next/link';
import { useId, useReducer, useRef } from 'react';
import styles from '../landing-v2.module.css';
import { gsap, useGSAP } from '../motion/gsap';
import { MOTION, QUERIES } from '../motion/motion-config';
import { DEMO_CRAFTS, DEMO_MILESTONES, DEMO_QUANTITY } from './demo-data';
import {
  allocate,
  canReach,
  coveredPieces,
  declaredTotal,
  DEMO_STEPS,
  type DemoAction,
  type DemoState,
  demoReducer,
  formatTnd,
  getCraft,
  initialDemoState,
  NAME_MAX,
  quote,
  stepComplete,
  WEEKS,
} from './demo-state';

const STEP_LABELS: Record<(typeof DEMO_STEPS)[number], string> = {
  brief: 'Brief',
  capacity: 'Capacity',
  offers: 'Offers',
  quote: 'Quotation',
  production: 'Production',
  delivered: 'Delivered',
};

/**
 * A self-contained simulation of one NASJ order. State lives in this component only:
 * it never calls the API, never writes storage and never touches a real account.
 */
export function LandingPlayground() {
  const [state, dispatch] = useReducer(demoReducer, undefined, initialDemoState);
  const panel = useRef<HTMLDivElement>(null);
  const baseId = useId();
  const step = DEMO_STEPS[state.step];

  useGSAP(
    () => {
      const mm = gsap.matchMedia();
      mm.add(QUERIES.motion, () => {
        gsap.from('[data-panel-item]', {
          y: 14,
          duration: MOTION.duration.component,
          ease: MOTION.ease.out,
          stagger: 0.05,
        });
      });
      return () => mm.revert();
    },
    { scope: panel, dependencies: [state.step], revertOnUpdate: true },
  );

  const tabId = (index: number) => `${baseId}-tab-${index}`;
  const panelId = `${baseId}-panel`;

  const onTabKey = (event: React.KeyboardEvent<HTMLButtonElement>, index: number) => {
    const delta = event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0;
    if (!delta) return;
    event.preventDefault();
    const rtl = getComputedStyle(event.currentTarget).direction === 'rtl' ? -1 : 1;
    for (
      let next = index + delta * rtl;
      next >= 0 && next < DEMO_STEPS.length;
      next += delta * rtl
    ) {
      if (canReach(state, next)) {
        dispatch({ type: 'goTo', step: next });
        document.getElementById(tabId(next))?.focus();
        return;
      }
    }
  };

  return (
    <section id="playground" className={styles.playground} aria-labelledby="playground-title">
      <div className={styles.frame}>
        <div className={styles.sectionHead} data-reveal>
          <h2 id="playground-title" className={styles.heading}>
            Follow an order, end to end.
          </h2>
          <p className={styles.lead}>
            Plan a sample gift order and watch each step respond. It is a simulation that runs only
            in your browser: nothing is sent to NASJ and no real account, offer or payment is
            created.
          </p>
        </div>

        <div className={styles.playgroundShell} data-reveal>
          <div className={styles.playgroundTabs} role="tablist" aria-label="Order steps">
            {DEMO_STEPS.map((item, index) => {
              const reachable = canReach(state, index);
              const selected = index === state.step;
              return (
                <button
                  key={item}
                  id={tabId(index)}
                  type="button"
                  role="tab"
                  aria-selected={selected}
                  aria-controls={panelId}
                  tabIndex={selected ? 0 : -1}
                  aria-disabled={!reachable}
                  data-done={index < state.step && stepComplete(state, index) ? '' : undefined}
                  onClick={() => dispatch({ type: 'goTo', step: index })}
                  onKeyDown={(event) => onTabKey(event, index)}
                >
                  <span>{String(index + 1).padStart(2, '0')}</span>
                  {STEP_LABELS[item]}
                </button>
              );
            })}
          </div>

          <div
            ref={panel}
            id={panelId}
            role="tabpanel"
            aria-labelledby={tabId(state.step)}
            className={styles.playgroundPanel}
          >
            {step === 'brief' ? <BriefStep state={state} dispatch={dispatch} /> : null}
            {step === 'capacity' ? <CapacityStep state={state} dispatch={dispatch} /> : null}
            {step === 'offers' ? <OffersStep state={state} dispatch={dispatch} /> : null}
            {step === 'quote' ? <QuoteStep state={state} /> : null}
            {step === 'production' ? <ProductionStep state={state} dispatch={dispatch} /> : null}
            {step === 'delivered' ? <DeliveredStep state={state} dispatch={dispatch} /> : null}
          </div>

          <div className={styles.playgroundFooter}>
            <button
              type="button"
              className={styles.ghostButton}
              onClick={() => dispatch({ type: 'reset' })}
            >
              <RotateCcw size={16} aria-hidden="true" /> Reset
            </button>
            <span className={styles.sampleTag}>Simulation · fictional people and values</span>
            <div className={styles.playgroundNav}>
              <button
                type="button"
                className={styles.ghostButton}
                disabled={state.step === 0}
                onClick={() => dispatch({ type: 'back' })}
              >
                Back
              </button>
              {state.step < DEMO_STEPS.length - 1 ? (
                <button
                  type="button"
                  className={styles.btn}
                  disabled={!canReach(state, state.step + 1)}
                  onClick={() => dispatch({ type: 'next' })}
                >
                  Next: {STEP_LABELS[DEMO_STEPS[state.step + 1]]}
                </button>
              ) : (
                <Link className={styles.btn} href="/demo">
                  Open the full showroom
                </Link>
              )}
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}

interface StepProps {
  state: DemoState;
  dispatch: React.Dispatch<DemoAction>;
}

function BriefStep({ state, dispatch }: StepProps) {
  const id = useId();
  const craft = getCraft(state.craftId);
  return (
    <div className={styles.panelGrid}>
      <div className={styles.panelForm}>
        <fieldset className={styles.craftChoice} data-panel-item>
          <legend>Craft</legend>
          {DEMO_CRAFTS.map((item) => (
            <label key={item.id} data-checked={item.id === state.craftId ? '' : undefined}>
              <input
                type="radio"
                name={`${id}-craft`}
                value={item.id}
                checked={item.id === state.craftId}
                onChange={() => dispatch({ type: 'setCraft', craftId: item.id })}
              />
              <Image src={item.image} alt="" width={96} height={96} loading="lazy" />
              <span>{item.name}</span>
            </label>
          ))}
        </fieldset>
        <div className={styles.field} data-panel-item>
          <label htmlFor={`${id}-name`}>Project name</label>
          <input
            id={`${id}-name`}
            value={state.projectName}
            maxLength={NAME_MAX}
            aria-invalid={!stepComplete(state, 0)}
            aria-describedby={`${id}-name-hint`}
            onChange={(event) => dispatch({ type: 'setName', name: event.target.value })}
          />
          <span id={`${id}-name-hint`} className={styles.uiMeta}>
            Required, up to {NAME_MAX} characters.
          </span>
        </div>
        <div className={styles.field} data-panel-item>
          <label htmlFor={`${id}-qty`}>
            Quantity <output htmlFor={`${id}-qty`}>{state.quantity} pieces</output>
          </label>
          <input
            id={`${id}-qty`}
            type="range"
            min={DEMO_QUANTITY.min}
            max={DEMO_QUANTITY.max}
            step={DEMO_QUANTITY.step}
            value={state.quantity}
            onChange={(event) =>
              dispatch({ type: 'setQuantity', quantity: Number(event.target.value) })
            }
          />
        </div>
        <div className={styles.field} data-panel-item>
          <label htmlFor={`${id}-weeks`}>
            Delivery in <output htmlFor={`${id}-weeks`}>{state.deliveryWeeks} weeks</output>
          </label>
          <input
            id={`${id}-weeks`}
            type="range"
            min={WEEKS.min}
            max={WEEKS.max}
            value={state.deliveryWeeks}
            onChange={(event) => dispatch({ type: 'setWeeks', weeks: Number(event.target.value) })}
          />
        </div>
      </div>
      <div className={styles.preview} data-panel-item>
        <div className={styles.previewBody}>
          <p className={styles.uiLabel}>Request for quotation</p>
          <dl className={styles.previewFields}>
            <div>
              <dt>Project</dt>
              <dd>{state.projectName.trim() || '—'}</dd>
            </div>
            <div>
              <dt>Product</dt>
              <dd>{craft.product}</dd>
            </div>
            <div>
              <dt>Quantity</dt>
              <dd>{state.quantity} pieces</dd>
            </div>
            <div>
              <dt>Deadline</dt>
              <dd>In {state.deliveryWeeks} weeks</dd>
            </div>
          </dl>
        </div>
      </div>
    </div>
  );
}

function Coverage({ covered, needed, label }: { covered: number; needed: number; label: string }) {
  const share = Math.min(1, covered / needed);
  return (
    <div className={styles.coverage} data-panel-item data-short={covered < needed ? '' : undefined}>
      <span className={styles.uiMeter} aria-hidden="true">
        <span style={{ inlineSize: `${share * 100}%` }} />
      </span>
      <p aria-live="polite">
        {covered >= needed
          ? `${label}: all ${needed} pieces are covered.`
          : `${label}: ${covered} of ${needed} pieces covered.`}
      </p>
    </div>
  );
}

function CapacityStep({ state, dispatch }: StepProps) {
  const rows = allocate(state, false);
  const declared = declaredTotal(state.deliveryWeeks);
  const short = declared < state.quantity;
  // Largest orderable quantity that fits the declared capacity (rounded down, never up).
  const fits = Math.floor(declared / DEMO_QUANTITY.step) * DEMO_QUANTITY.step;
  return (
    <div>
      <p className={styles.panelIntro} data-panel-item>
        NASJ plans against what artisanes declared for {getCraft(state.craftId).name.toLowerCase()}{' '}
        in a {state.deliveryWeeks}-week window: {declared} pieces in total.
      </p>
      <table className={styles.demoTable} data-panel-item>
        <thead>
          <tr>
            <th scope="col">Artisane</th>
            <th scope="col">Association</th>
            <th scope="col">Declared</th>
            <th scope="col">Planned</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.artisane.id}>
              <th scope="row">{row.artisane.name}</th>
              <td>{row.artisane.association}</td>
              <td>{row.capacity}</td>
              <td>{row.pieces}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <Coverage
        covered={Math.min(declared, state.quantity)}
        needed={state.quantity}
        label="Capacity"
      />
      {short ? (
        <div className={styles.panelActions} data-panel-item>
          <p>Not enough declared capacity. NASJ would never over-commit an artisane.</p>
          <button
            type="button"
            className={styles.ghostButton}
            onClick={() => dispatch({ type: 'setWeeks', weeks: state.deliveryWeeks + 2 })}
            disabled={state.deliveryWeeks >= WEEKS.max}
          >
            Allow 2 more weeks
          </button>
          <button
            type="button"
            className={styles.ghostButton}
            onClick={() => dispatch({ type: 'setQuantity', quantity: fits })}
            disabled={fits < DEMO_QUANTITY.min}
          >
            Order {fits} pieces instead
          </button>
        </div>
      ) : null}
    </div>
  );
}

function OffersStep({ state, dispatch }: StepProps) {
  const rows = allocate(state, false);
  return (
    <div>
      <p className={styles.panelIntro} data-panel-item>
        Each association brings the offer to its artisanes. Decide for each of them, as she would.
      </p>
      <ul className={styles.offerList}>
        {rows.map((row) => {
          const decision = state.decisions[row.artisane.id];
          return (
            <li key={row.artisane.id} data-panel-item data-decision={decision}>
              <span>
                <strong>{row.artisane.name}</strong>
                <span className={styles.uiMeta}>
                  {row.artisane.association} · up to {row.capacity} pieces
                </span>
              </span>
              <span className={styles.offerButtons}>
                <button
                  type="button"
                  aria-pressed={decision === 'accepted'}
                  aria-label={`Accept for ${row.artisane.name}`}
                  onClick={() =>
                    dispatch({ type: 'decide', artisaneId: row.artisane.id, decision: 'accepted' })
                  }
                >
                  <Check size={14} aria-hidden="true" /> Accept
                </button>
                <button
                  type="button"
                  aria-pressed={decision === 'declined'}
                  aria-label={`Decline for ${row.artisane.name}`}
                  onClick={() =>
                    dispatch({ type: 'decide', artisaneId: row.artisane.id, decision: 'declined' })
                  }
                >
                  <X size={14} aria-hidden="true" /> Decline
                </button>
              </span>
            </li>
          );
        })}
      </ul>
      <Coverage covered={coveredPieces(state, true)} needed={state.quantity} label="Accepted" />
    </div>
  );
}

function QuoteStep({ state }: { state: DemoState }) {
  const q = quote(state);
  const craft = getCraft(state.craftId);
  return (
    <div className={styles.panelGrid}>
      <dl className={styles.quoteLines} data-panel-item>
        <div>
          <dt>
            Artisan work · {state.quantity} × {craft.product.toLowerCase()}
          </dt>
          <dd>{formatTnd(q.labour)}</dd>
        </div>
        <div>
          <dt>Materials</dt>
          <dd>{formatTnd(q.materials)}</dd>
        </div>
        <div>
          <dt>Coordination</dt>
          <dd>{formatTnd(q.coordination)}</dd>
        </div>
        <div className={styles.quoteTotal}>
          <dt>Total</dt>
          <dd>{formatTnd(q.total)}</dd>
        </div>
        <div>
          <dt>Per piece</dt>
          <dd>{formatTnd(q.perPiece)}</dd>
        </div>
      </dl>
      <p className={styles.panelIntro} data-panel-item>
        Every amount here is illustrative and does not reflect NASJ pricing. In the product, the
        company reviews the real quotation in dinars before committing.
      </p>
    </div>
  );
}

function Milestones({ state }: { state: DemoState }) {
  return (
    <ol className={styles.milestones}>
      {DEMO_MILESTONES.map((label, index) => (
        <li
          key={label}
          data-panel-item
          data-state={
            index <= state.milestone ? 'done' : index === state.milestone + 1 ? 'next' : 'todo'
          }
        >
          <span aria-hidden="true">
            {index <= state.milestone ? <Check size={14} /> : index + 1}
          </span>
          {label}
          <span className={styles.srOnly}>{index <= state.milestone ? ', done' : ', not yet'}</span>
        </li>
      ))}
    </ol>
  );
}

function ProductionStep({ state, dispatch }: StepProps) {
  const atShipped = state.milestone >= DEMO_MILESTONES.length - 2;
  return (
    <div className={styles.panelGrid}>
      <Milestones state={state} />
      <div className={styles.panelActions} data-panel-item>
        <p aria-live="polite">
          {state.milestone < 0
            ? 'Production has not started.'
            : `Latest update: ${DEMO_MILESTONES[state.milestone]}.`}
        </p>
        <button
          type="button"
          className={styles.btn}
          disabled={atShipped}
          onClick={() => dispatch({ type: 'advanceMilestone' })}
        >
          Record: {DEMO_MILESTONES[Math.min(state.milestone + 1, DEMO_MILESTONES.length - 2)]}
        </button>
      </div>
    </div>
  );
}

function DeliveredStep({ state, dispatch }: StepProps) {
  const received = state.milestone >= DEMO_MILESTONES.length - 1;
  const makers = allocate(state, true).filter((row) => row.pieces > 0);
  return (
    <div className={styles.panelGrid}>
      <Milestones state={state} />
      <div className={styles.panelActions} data-panel-item>
        {received ? (
          <div className={styles.previewTrace}>
            <p>
              <strong>The story behind “{state.projectName.trim()}”</strong>
              <span>
                {state.quantity} pieces made by hand by {makers.length} artisanes:{' '}
                {makers.map((row) => `${row.artisane.name} (${row.pieces})`).join(', ')}.
              </span>
            </p>
          </div>
        ) : (
          <>
            <p>The shipment has arrived. Confirm what you received.</p>
            <button
              type="button"
              className={styles.btn}
              onClick={() => dispatch({ type: 'advanceMilestone' })}
            >
              Confirm receipt
            </button>
          </>
        )}
      </div>
    </div>
  );
}
