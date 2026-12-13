import { describe, expect, it } from 'vitest';
import { proposalDocumentColors, proposalDocumentPrimitives } from '@crm/back/contracts/proposal-document-colors';

describe('Commercial proposal paper palette defaults', () => {
    it('preserves the approved paper defaults and readable ink without browser dark mode', () => {
        expect(proposalDocumentColors).toEqual({
            primary: '#1e3a5f',
            accent: '#E31837',
            text: '#374151',
            textLight: '#64748b',
            textMuted: '#9ca3af',
            border: '#e5e7eb',
            borderLight: '#f1f5f9',
            bgLight: '#f8f9fa',
            bgLighter: '#f3f4f6',
            white: '#ffffff',
            black: '#111827',
            green: '#059669',
            emerald: '#16a34a',
            purple: '#7c3aed',
            cyan: '#0891b2',
            amber: '#b45309',
            yellowLight: '#fef3c7',
            yellowBorder: '#fde68a',
        });
        expect(proposalDocumentPrimitives.paperWhite).toBe('#ffffff');
    });
});
