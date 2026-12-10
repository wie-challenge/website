import { account } from './account';
import { auth } from './auth';
import { common } from './common';
import { errors } from './errors';
import { landing } from './landing';
import { market } from './market';
import { orders } from './orders';
import { shell } from './shell';
import type { Table } from './types';
import { ui } from './ui';
import { identity } from './identity';

/** Every translation table; add a new area's table here. */
export const tables: Record<string, Table> = {
  common,
  shell,
  ui,
  landing,
  auth,
  orders,
  market,
  errors,
  account,
  identity,
};
