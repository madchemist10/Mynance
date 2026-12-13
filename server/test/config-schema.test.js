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
