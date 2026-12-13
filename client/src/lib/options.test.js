import { describe, it, expect } from 'vitest';
import { paymentMethodOptions, subcategoryOptions, accountOptions } from './options.js';

const config = {
  accounts: [
    { name: 'Checking', type: 'checking' },
    { name: 'Archived Card', type: 'credit_card', archived: true },
    { name: 'Visa', type: 'credit_card' },
    { name: 'Brokerage', type: 'brokerage' },
  ],
  paymentMethods: [{ name: 'Cash' }, { name: 'Old Cash', archived: true }],
  categories: { expense: [
    { name: 'Travel', subcategories: ['Airfare', 'Hotel'] },
    { name: 'Food', subcategories: ['Groceries'] },
  ] },
};

describe('expense filter options', () => {
  it('offers only active payment-enabled accounts and active payment methods', () => {
    const names = paymentMethodOptions(config).flatMap((group) => group.options.map((option) => option.value));
    expect(names.sort()).toEqual(['Cash', 'Checking', 'Visa'].sort());
  });

  it('returns subcategories only for the selected category', () => {
    expect(subcategoryOptions(config, 'Travel')).toEqual([
      { value: 'Airfare', label: 'Airfare' },
      { value: 'Hotel', label: 'Hotel' },
    ]);
    expect(subcategoryOptions(config, '')).toEqual([]);
  });
});


describe('account activity account options', () => {
  it('hides archived accounts by default and can include them with an archived label', () => {
    const active = accountOptions(config).flatMap((group) => group.options);
    expect(active.map((option) => option.value)).not.toContain('Archived Card');

    const all = accountOptions(config, { includeArchived: true }).flatMap((group) => group.options);
    expect(all).toContainEqual({ value: 'Archived Card', label: 'Archived Card (archived)' });
  });

  it('keeps the currently selected archived account available when the toggle is off', () => {
    const options = accountOptions(config, { keep: 'Archived Card' }).flatMap((group) => group.options);
    expect(options).toContainEqual({ value: 'Archived Card', label: 'Archived Card (archived)' });
  });
});
