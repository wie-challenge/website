// Fictional, deterministic sample data for the landing-page playground.
// Nothing here is read from or written to the NASJ API. Amounts are illustrative only.

export type DemoCraftId = 'embroidery' | 'weaving' | 'baskets' | 'pottery';

export interface DemoCraft {
  id: DemoCraftId;
  name: string;
  product: string;
  /** Illustrative artisan pay per piece, in millimes (1 TND = 1000 millimes). */
  labourPerPiece: number;
  /** Illustrative materials per piece, in millimes. */
  materialsPerPiece: number;
  image: string;
}

export interface DemoArtisane {
  id: string;
  name: string;
  association: string;
  village: string;
  /** Pieces she declared she can make in the delivery window. */
  declaredPieces: number;
}

export const DEMO_CRAFTS: readonly DemoCraft[] = [
  {
    id: 'embroidery',
    name: 'Embroidery',
    product: 'Embroidered pouch',
    labourPerPiece: 28_000,
    materialsPerPiece: 9_500,
    image: '/landing/embroidery.jpg',
  },
  {
    id: 'weaving',
    name: 'Textile weaving',
    product: 'Woven table runner',
    labourPerPiece: 42_000,
    materialsPerPiece: 14_000,
    image: '/marketplace/kilim-runner.jpg',
  },
  {
    id: 'baskets',
    name: 'Basket making',
    product: 'Palm-fibre basket',
    labourPerPiece: 24_000,
    materialsPerPiece: 6_000,
    image: '/marketplace/colour-baskets.jpg',
  },
  {
    id: 'pottery',
    name: 'Pottery',
    product: 'Glazed bowl',
    labourPerPiece: 22_000,
    materialsPerPiece: 7_500,
    image: '/marketplace/blue-bowl.jpg',
  },
];

/** Fictional artisanes. Names and villages are invented for the demonstration. */
export const DEMO_ARTISANES: readonly DemoArtisane[] = [
  {
    id: 'a1',
    name: 'Artisane A',
    association: 'Association Al Amal (fictional)',
    village: 'Village 1',
    declaredPieces: 30,
  },
  {
    id: 'a2',
    name: 'Artisane B',
    association: 'Association Al Amal (fictional)',
    village: 'Village 1',
    declaredPieces: 20,
  },
  {
    id: 'a3',
    name: 'Artisane C',
    association: 'Coopérative Nour (fictional)',
    village: 'Village 2',
    declaredPieces: 25,
  },
  {
    id: 'a4',
    name: 'Artisane D',
    association: 'Coopérative Nour (fictional)',
    village: 'Village 2',
    declaredPieces: 15,
  },
];

/** Illustrative NASJ coordination share applied to labour + materials, in basis points. */
export const DEMO_COORDINATION_BPS = 1500;

export const DEMO_QUANTITY = { min: 10, max: 120, step: 10, initial: 50 } as const;

export const DEMO_MILESTONES = [
  'Materials handed over',
  'In production',
  'Quality checked',
  'Shipped',
  'Receipt confirmed',
] as const;
