import Image from 'next/image';
import Link from 'next/link';
import { nasoujArt } from '@/components/assistant/nasouj-assets';
import { Weave } from '@/components/brand';
import { NAV_LINKS } from './content';
import styles from './landing-v2.module.css';
import { Magnetic } from './motion/magnetic';
import { WeaveFallback } from './three/weave-fallback';

/** Closes the weaving narrative: the cloth from the hero, now finished. */
export function LandingClosing() {
  return (
    <section className={styles.closing} aria-labelledby="closing-title">
      <WeaveFallback className={styles.closingWeave} draw />
      <div className={`${styles.frame} ${styles.closingInner}`}>
        <div data-reveal>
          {/* Existing NASJ line, also used on the sign-in page. */}
          <h2 id="closing-title" className={styles.closingTitle}>
            Every thread
            <br />
            tells a story.
          </h2>
          <p className={styles.leadLight}>
            NASJ is a working prototype, shown with fictional organizations and sample data.
          </p>
        </div>
        <div className={styles.actions} data-reveal>
          <Magnetic>
            <Link className={styles.btnGold} href="/auth/register">
              Create an account
            </Link>
          </Magnetic>
          <Link className={styles.textLinkLight} href="/catalog">
            Browse the catalog
          </Link>
        </div>
      </div>
    </section>
  );
}

export function LandingFooter() {
  return (
    <footer className={styles.footer}>
      <Weave />
      <div className={`${styles.frame} ${styles.footerInner}`}>
        <div className={styles.footerBrand}>
          <Image src={nasoujArt.avatar} alt="" width={64} height={64} loading="lazy" />
          <p>
            Weaving Connections. Creating Impact. <span lang="ar">نسج</span>
          </p>
        </div>
        <nav aria-label="Footer">
          {NAV_LINKS.map((link) => (
            <a key={link.id} href={`#${link.id}`}>
              {link.label}
            </a>
          ))}
          <a href="#faq">FAQ</a>
          <Link href="/catalog">Catalog</Link>
          <Link href="/auth/login">Sign in</Link>
          <Link href="/auth/register">Create an account</Link>
        </nav>
      </div>
    </footer>
  );
}
