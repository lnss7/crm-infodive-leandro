import { describe, expect, it } from 'vitest';
import { isCommissionEligible, isCommissionPayable } from '../src/domain/commission-eligibility';

const paid = { status: 'paid' };
const open = { status: 'pending' };

describe('commission eligibility (Story 13.7)', () => {
    it('is eligible only when the first Installment is paid, whatever is still open', () => {
        expect(isCommissionEligible([])).toBe(false);
        expect(isCommissionEligible([open, paid])).toBe(false);
        expect(isCommissionEligible([{ status: 'partial' }, open])).toBe(false);
        expect(isCommissionEligible([paid, open, open])).toBe(true);
    });

    it('waits for the Distributor to pay Infodive when the Distributor bills', () => {
        const base = { billing_entity: 'distributor' as const };
        expect(isCommissionPayable({ ...base, status: 'cliente_pagou' }, [paid])).toBe(false);
        expect(isCommissionPayable({ ...base, status: 'distribuidor_pagou' }, [paid, open])).toBe(true);
        expect(isCommissionPayable({ ...base, status: 'distribuidor_pagou' }, [open])).toBe(false);
    });

    it('needs only the customer payment when Infodive bills directly', () => {
        const base = { billing_entity: 'infodive' as const };
        expect(isCommissionPayable({ ...base, status: 'entregue' }, [paid])).toBe(false);
        expect(isCommissionPayable({ ...base, status: 'cliente_pagou' }, [paid])).toBe(true);
        expect(isCommissionPayable({ ...base, status: 'distribuidor_pagou' }, [paid])).toBe(true);
        expect(isCommissionPayable({ ...base, status: 'cliente_pagou' }, [open])).toBe(false);
    });

    it('never makes a paid commission payable again', () => {
        expect(isCommissionPayable({ billing_entity: 'infodive', status: 'comissao_paga' }, [paid])).toBe(false);
    });
});
