import { test } from 'node:test';
import assert from 'node:assert/strict';
import { returnMoney } from './salefix';
import { oldGoldValuePaise } from './sale';

test('fully paid bill: the whole value can be refunded', () => {
  assert.deepEqual(returnMoney(700_000, 0, 0, 0), { total: 700_000, maxRefund: 700_000 });
});

test('part-paid bill: the unpaid balance is cleared before any refund', () => {
  assert.deepEqual(returnMoney(700_000, 0, 0, 530_000), { total: 700_000, maxRefund: 170_000 });
});

test('nothing paid: nothing to refund', () => {
  assert.equal(returnMoney(700_000, 0, 0, 900_000).maxRefund, 0);
});

test('an existing deposit does not raise the refund above the return value', () => {
  assert.equal(returnMoney(700_000, 0, 0, -100_000).maxRefund, 700_000);
});

test('round-off and deduction both move the value given back', () => {
  assert.deepEqual(returnMoney(1_236_035, -35, 50_000, 0), { total: 1_186_000, maxRefund: 1_186_000 });
});

test('old gold with a tested purity is valued on its fine weight', () => {
  // 10 g at 87.5% = 8.75 g fine, at ₹6,600/g fine = ₹57,750
  assert.equal(oldGoldValuePaise(10_000_000, 660_000, 8750), 5_775_000);
});

test('old gold without a purity keeps the older weight × rate value', () => {
  assert.equal(oldGoldValuePaise(2_000_000, 550_000), 1_100_000);
});
