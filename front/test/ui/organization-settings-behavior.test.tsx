import { DEFAULT_ALERT_THRESHOLDS } from '@crm/back/contracts/alert-thresholds';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { organizationSchema, organizationSettingsInputSchema, type Organization } from '@crm/back/contracts/organization';
import { RpcClientError } from '@/api-clients/rpc-client';

const mocks = vi.hoisted(() => ({ read: vi.fn(), logo: vi.fn(), upload: vi.fn(), save: vi.fn(), success: vi.fn() }));
vi.mock('@/api-clients/settings', () => ({
    getOrganization: mocks.read, getOrganizationLogo: mocks.logo,
    uploadOrganizationLogo: mocks.upload, saveOrgSettings: mocks.save,
}));
vi.mock('sonner', () => ({ toast: { success: mocks.success } }));

import { OrganizationSettings } from '@/components/settings/OrganizationSettings';

const initial = organizationSchema.parse({
    ...DEFAULT_ALERT_THRESHOLDS,
    id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', name: 'Organização Sintética',
    revision: 0, updated_at: '2026-12-01T12:00:00.000Z', allow_sale_cancellation: true,
});

describe('single organization editor', () => {
    beforeEach(() => {
        vi.resetAllMocks();
        mocks.read.mockResolvedValue(initial);
        mocks.logo.mockResolvedValue(null);
        vi.stubGlobal('URL', class extends URL {
            static createObjectURL() { return 'blob:synthetic-logo'; }
            static revokeObjectURL() {}
        });
    });
    afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

    it('uploads the logo without saving identity, then submits all edits once and waits for server confirmation', async () => {
        const user = userEvent.setup();
        mocks.upload.mockResolvedValue({ id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb' });
        let confirmSave: (value: Organization) => void = () => { throw new Error('Save not started'); };
        mocks.save.mockReturnValue(new Promise<Organization>((resolve) => { confirmSave = resolve; }));
        const { container, unmount } = render(<OrganizationSettings />);
        const name = await screen.findByLabelText('Razão social ou nome fantasia');
        await user.clear(name);
        await user.type(name, 'Nova Marca Sintética');
        await user.type(screen.getByLabelText('E-mail institucional'), 'marca@example.invalid');
        fireEvent.change(screen.getByLabelText('Cor primária'), { target: { value: '#123456' } });
        fireEvent.change(screen.getByLabelText('Cor secundária'), { target: { value: '#654321' } });
        await user.upload(screen.getByLabelText('Logo da Organização'), new File(['logo'], 'logo.png', { type: 'image/png' }));
        expect(await screen.findByText(/Salve a Organização para aplicar/)).toBeInTheDocument();
        expect(mocks.save).not.toHaveBeenCalled();
        expect(screen.getByLabelText("Pedido aguardando nota fiscal")).toHaveValue(3);
        const stagnation = screen.getByLabelText("Oportunidade parada na mesma etapa");
        expect(stagnation).toHaveValue(14);
        await user.clear(stagnation);
        await user.type(stagnation, "21");
        const form = container.querySelector('form');
        if (!form) throw new Error('Organization form missing');
        fireEvent.submit(form);
        fireEvent.submit(form);
        expect(mocks.save).toHaveBeenCalledTimes(1);
        expect(mocks.save).toHaveBeenCalledWith(expect.objectContaining({
            opportunity_stagnation_days: 21,
            name: 'Nova Marca Sintética', support_email: 'marca@example.invalid',
            primary_color: '#123456', secondary_color: '#654321',
            logo_file_id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', revision: 0,
        }));
        const input = organizationSettingsInputSchema.parse(mocks.save.mock.calls[0][0]);
        expect(screen.getByRole('button', { name: 'Salvar Organização' })).toBeDisabled();
        expect(mocks.success).not.toHaveBeenCalled();
        const saved = { ...initial, ...input, revision: 1 };
        confirmSave(saved);
        await waitFor(() => expect(mocks.success).toHaveBeenCalledOnce());
        expect(screen.getByRole('button', { name: 'Salvar Organização' })).toBeEnabled();

        unmount();
        mocks.read.mockResolvedValue(saved);
        mocks.logo.mockResolvedValue({ download_url: 'https://storage.example.invalid/logo.png' });
        render(<OrganizationSettings />);
        expect(await screen.findByLabelText('Razão social ou nome fantasia')).toHaveValue(saved.name);
        expect(screen.getByLabelText('E-mail institucional')).toHaveValue(saved.support_email);
        expect(screen.getByLabelText('Cor primária')).toHaveValue(saved.primary_color);
        expect(screen.getByLabelText('Cor secundária')).toHaveValue(saved.secondary_color);
        expect(screen.getByRole('img', { name: 'Logo da Organização' })).toHaveAttribute('src', 'https://storage.example.invalid/logo.png');
        expect(screen.getByRole('switch')).toBeChecked();
    });

    it('retains edits and reports an error without success when persistence fails', async () => {
        const user = userEvent.setup();
        mocks.save.mockRejectedValue(new RpcClientError('CRM_CONFLICT'));
        render(<OrganizationSettings />);
        const name = await screen.findByLabelText('Razão social ou nome fantasia');
        await user.clear(name);
        await user.type(name, 'Marca não confirmada');
        await user.click(screen.getByRole('button', { name: 'Salvar Organização' }));
        expect(await screen.findByRole('alert')).toHaveTextContent('Os dados foram alterados');
        expect(name).toHaveValue('Marca não confirmada');
        expect(mocks.success).not.toHaveBeenCalled();
    });

    it('keeps the current logo when upload fails and does not save the organization', async () => {
        const user = userEvent.setup();
        mocks.upload.mockRejectedValue(new Error('Falha ao confirmar logo.'));
        render(<OrganizationSettings />);
        await screen.findByLabelText('Razão social ou nome fantasia');
        await user.upload(screen.getByLabelText('Logo da Organização'), new File(['logo'], 'logo.png', { type: 'image/png' }));
        expect(await screen.findByRole('alert')).toHaveTextContent('Falha ao confirmar logo.');
        expect(mocks.save).not.toHaveBeenCalled();
        expect(screen.queryByRole('img')).not.toBeInTheDocument();
    });

    it('shows a real load failure rather than an editable empty organization', async () => {
        mocks.read.mockRejectedValue(new RpcClientError('CRM_UNAUTHENTICATED'));
        render(<OrganizationSettings />);
        expect(await screen.findByRole('alert')).toHaveTextContent('Sessão inválida');
        expect(screen.queryByRole('button', { name: 'Salvar Organização' })).not.toBeInTheDocument();
        expect(screen.getByRole('button', { name: 'Tentar novamente' })).toBeEnabled();
    });
});
