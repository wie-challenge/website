import { request } from './http.js';

export function dhmad(origin) {
  request(origin, '/api/v1/payments/provider/status', 'dhmad', {
    valid: (res) =>
      res.json('enabled') === false &&
      res.json('realPayoutsEnabled') === false &&
      res.json('provider') === 'mock',
  });
}
