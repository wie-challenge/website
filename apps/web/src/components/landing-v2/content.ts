// Landing copy in one place. The site has no i18n system yet; when one is added, this file is
// the single source to move into translation catalogues. Every product claim here is backed by
// the implemented prototype (see README "Capability claims").

export const NAV_LINKS = [
  { id: 'story', label: 'How it works' },
  { id: 'capabilities', label: 'Platform' },
  { id: 'crafts', label: 'Crafts' },
  { id: 'playground', label: 'Try it' },
  { id: 'nasouj', label: 'Nasouj' },
  { id: 'partners', label: 'Partners' },
] as const;

export const HERO = {
  eyebrow: 'Corporate gifting, made by hand in Tunisia',
  // Existing approved headline, kept verbatim.
  title: 'Meaningful gifts.\nGreater impact.',
  lead: 'NASJ connects companies with rural women artisans and the associations and cooperatives that support them, turning employee gifts, event gifts and CSR budgets into work and visibility for handmade craft.',
  primary: { label: 'Browse the catalog', href: '/catalog' },
  secondary: { label: 'See how it works', href: '#story' },
} as const;

export interface StoryChapter {
  id: string;
  number: string;
  kicker: string;
  title: string;
  text: string;
}

export const STORY_INTRO = {
  title: 'Many hands. One creation.',
  text: 'Follow one gift set from a company’s brief to a finished, traceable piece made by hand.',
};

export const STORY: readonly StoryChapter[] = [
  {
    id: 'imagine',
    number: '01',
    kicker: 'Imagine',
    title: 'Every gift begins with a brief.',
    text: 'A company describes the product, the quantity, the destination and the date. NASJ turns it into a structured request for quotation.',
  },
  {
    id: 'match',
    number: '02',
    kicker: 'Match',
    title: 'Find the hands that can make it.',
    text: 'Artisanes declare how many pieces they can make, for which craft and in which period. NASJ plans against that declared capacity instead of guessing.',
  },
  {
    id: 'choose',
    number: '03',
    kicker: 'Choose',
    title: 'One design, chosen with care.',
    text: 'Start from catalog examples and specifications and settle the piece. Associations then bring the offer to their artisanes, and each one accepts or declines for herself.',
  },
  {
    id: 'create',
    number: '04',
    kicker: 'Create',
    title: 'Craft, with clarity at every step.',
    text: 'Material handovers, cumulative production and quality checks are recorded, so everyone sees where the order stands.',
  },
  {
    id: 'deliver',
    number: '05',
    kicker: 'Deliver',
    title: 'From a brief to something real.',
    text: 'The company confirms what arrived. A QR page tells the story behind each piece and the hands that made it.',
  },
];

export const CRAFTS = [
  {
    name: 'Embroidery',
    status: 'Starting craft',
    text: 'The first production journey NASJ is built around.',
    image: '/landing/embroidery.jpg',
    alt: 'A hand stitching gold thread onto fabric',
  },
  {
    name: 'Textile weaving',
    status: 'Joining',
    text: 'Patterned textiles, the craft our name comes from.',
    image: '/marketplace/kilim.jpg',
    alt: 'A flat-woven kilim with geometric patterns',
  },
  {
    name: 'Basket making',
    status: 'Joining',
    text: 'Natural fibres, shaped by hand.',
    image: '/marketplace/colour-baskets.jpg',
    alt: 'Colourful woven baskets',
  },
  {
    name: 'Pottery',
    status: 'Joining',
    text: 'Handmade ceramics.',
    image: '/marketplace/clay-vase.jpg',
    alt: 'A handmade clay vase',
  },
  {
    name: 'Other crafts',
    status: 'Planned',
    text: 'More crafts will join as the network grows.',
    image: '/landing/workshop.jpg',
    alt: 'A workshop with embroidered fabric on a wooden table',
  },
] as const;

export const FAQ = [
  {
    q: 'Is NASJ live?',
    a: 'NASJ is a working prototype. It is shown with fictional organizations and sample data.',
  },
  {
    q: 'Do artisanes have to accept every order?',
    a: 'No. Every offer is voluntary. Each artisane sees the work, the pay and the terms, and accepts or declines for herself.',
  },
  {
    q: 'How is capacity decided?',
    a: 'Artisanes declare it themselves: how many pieces, for which craft and in which period. It is never inferred from wearable or health data.',
  },
  {
    q: 'How do companies see prices?',
    a: 'You receive a quotation in Tunisian dinars and review it in full before you commit.',
  },
  {
    q: 'Are payments real?',
    a: 'Not yet. Settlement in the prototype is simulated and clearly labelled. Real contracts and banking are outside the current prototype.',
  },
  {
    q: 'Which crafts are available?',
    a: 'Embroidery is the starting craft. Textile weaving, basket making and pottery are joining, and more crafts will follow as the network grows.',
  },
] as const;

export const TRUST = [
  {
    title: 'Consent first',
    text: 'Associations act for an artisane only within the consent and permissions she has given.',
  },
  {
    title: 'Her choice',
    text: 'Offers are voluntary. Declining is always an option, and a declined offer releases its reservation.',
  },
  {
    title: 'A record that stays',
    text: 'Production, quality and handovers are recorded, and access is kept in an append-only audit.',
  },
  {
    title: 'Honest money',
    text: 'Simulated settlement is labelled as simulated. Nothing pretends to be a verified payment.',
  },
] as const;
