import assert from 'node:assert/strict';
import { test } from 'node:test';
import { closeFoodSeason, hasFoodSurplus, recordFoodEaten, recordFoodProduced } from '../src/sim/growth';
import type { Clan } from '../src/sim/types';

const clan = (food: number) => ({ stockpile: { food } }) as unknown as Clan;

test('growth needs safe stores and a surplus (or a year of food laid by)', () => {
  const c = clan(10);
  assert.equal(hasFoodSurplus(c, 10), false, 'one food per head is not enough to grow');
  c.stockpile.food = 50;
  recordFoodProduced(c, 20);
  recordFoodEaten(c, 30);
  closeFoodSeason(c);
  assert.equal(c.lastSeasonSurplus, -10);
  assert.equal(hasFoodSurplus(c, 10), false, 'a hungry season stops growth');
  recordFoodProduced(c, 40);
  recordFoodEaten(c, 30);
  closeFoodSeason(c);
  assert.equal(hasFoodSurplus(c, 10), true);
  const rich = clan(400);
  rich.lastSeasonSurplus = -5;
  assert.equal(hasFoodSurplus(rich, 10), true, 'full granaries carry a lean season');
});
