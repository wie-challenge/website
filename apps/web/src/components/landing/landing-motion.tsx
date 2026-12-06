'use client';

import { useGSAP } from '@gsap/react';
import { gsap } from 'gsap';
import { ScrollTrigger } from 'gsap/ScrollTrigger';

gsap.registerPlugin(ScrollTrigger, useGSAP);

/** Motion is decorative only: content is server-rendered in its final position. */
export function LandingMotion() {
  useGSAP(() => {
    const root = document.querySelector<HTMLElement>('[data-landing]');
    if (!root || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;

    const context = gsap.context(() => {
      gsap
        .timeline({ defaults: { ease: 'power2.out' } })
        .from(root.querySelectorAll('[data-hero-copy] > *'), {
          y: 12,
          duration: 0.55,
          stagger: 0.08,
        })
        .from(root.querySelector('[data-hero-arch]'), { y: 12, duration: 0.65 }, '-=0.45');

      gsap.utils.toArray<HTMLElement>('[data-reveal]').forEach((element) => {
        gsap.from(element, {
          y: 18,
          duration: 0.65,
          ease: 'power2.out',
          immediateRender: false,
          scrollTrigger: { trigger: element, start: 'top 88%', once: true },
        });
      });
    }, root);

    return () => context.revert();
  }, []);

  return null;
}
