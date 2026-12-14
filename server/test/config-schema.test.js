import test from 'node:test';
import assert from 'node:assert/strict';
import { validateCategories } from '../src/configSchema.js';

test('category validation preserves reimbursement exclusion setting', () => {
  const result = validateCategories({
    expense: [
      { name: 'Travel', subcategories: ['Airfare'], excludeFromCore: false, excludeFromReimbursements: true },
      { name: 'Groceries', subcategories: ['Food'], excludeFromReimbursements: false },
    ],
    activity: [],
  });
  assert.deepEqual(result.errors, []);
  assert.equal(result.value.expense[0].excludeFromReimbursements, true);
  assert.equal(result.value.expense[1].excludeFromReimbursements, false);
});

test('budget validation preserves the separate investment plan', async () => {
  const { validateBudgets } = await import('../src/configSchema.js');
  const result = validateBudgets({
    2026: {
      items: [{ category: 'Housing', annual: 12000, kind: 'fixed' }],
      investmentItems: [
        { accountType: 'brokerage', annual: 2400 },
        { accountType: 'roth_ira', annual: 7000 },
      ],
    },
  });
  assert.deepEqual(result.errors, []);
  assert.deepEqual(result.value['2026'].investmentItems, [
    { accountType: 'brokerage', annual: 2400 },
    { accountType: 'roth_ira', annual: 7000 },
  ]);
});

test('automatic transfers validate active account routes and normalize schedule', async () => {
  const { validateAutomaticTransfers } = await import('../src/configSchema.js');
  const accounts = [{ name: 'Checking' }, { name: 'Savings' }, { name: 'Old', archived: true }];
  const result = validateAutomaticTransfers([{
    id: 'rule-1', name: 'Monthly savings', from: 'Checking', to: 'Savings',
    amount: 250.5, day: 31, startMonth: '2026-01', active: true,
  }], accounts);
  assert.deepEqual(result.errors, []);
  assert.equal(result.value[0].day, 28);
  assert.equal(result.value[0].amount, 250.5);
  assert.equal(validateAutomaticTransfers([{
    name: 'Invalid', from: 'Checking', to: 'Old', amount: 10, startMonth: '2026-01',
  }], accounts).errors.length, 1);
});
