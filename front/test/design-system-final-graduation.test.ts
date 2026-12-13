import { describe, expect, it } from 'vitest';
import { proposalDocumentBand, proposalDocumentPrimitives } from '@crm/back/contracts/proposal-document-colors';
import {
    organizationBrandDefaults,
    dealRoomDefaultThemeColor,
    pipelineStageDefaultColor,
} from '../src/design-system/domain-visual-defaults';

describe('Domain and print-document color defaults', () => {
    it('preserves editable domain color defaults and print-specific exact color/gradient values', () => {
        expect(organizationBrandDefaults).toEqual({ primary: '#3b82f6', secondary: '#1e293b' });
        expect(dealRoomDefaultThemeColor).toBe('#0f62fe');
        expect(pipelineStageDefaultColor).toBe('#888888');
        expect(proposalDocumentPrimitives.paperWhite).toBe('#ffffff');
        expect(proposalDocumentPrimitives.trueBlack).toBe('#000000');
        expect(proposalDocumentBand('#E31837', '#1e3a5f')).toBe(
            'linear-gradient(90deg, #E31837 0%, #1e3a5f 100%)',
        );
    });
});
