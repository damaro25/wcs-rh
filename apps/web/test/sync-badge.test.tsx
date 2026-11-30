import { fireEvent, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { SyncStatusBadge } from '../src/components/SyncStatusBadge';
import type { DesktopBridge, DesktopSyncStatus } from '../src/desktop/bridge';
import { fakeGateway, renderWithProviders } from './render';

function installBridge(status: DesktopSyncStatus) {
  const bridge = {
    sync: {
      status: vi.fn().mockResolvedValue(status),
      syncNow: vi.fn().mockResolvedValue({ ...status, state: 'synced', pending: 0 }),
      acknowledge: vi.fn().mockResolvedValue(true),
    },
  } as unknown as DesktopBridge;
  window.wcsDesktop = bridge;
  return bridge;
}

afterEach(() => {
  delete window.wcsDesktop;
});

describe('SyncStatusBadge', () => {
  it('stays hidden in the browser', () => {
    renderWithProviders(<SyncStatusBadge />, fakeGateway());
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
  });

  it('shows pending work and refused entries, and syncs on demand', async () => {
    const bridge = installBridge({
      state: 'pending',
      pending: 3,
      lastSyncAt: '2026-12-01T08:00:00.000Z',
      attention: [
        {
          opId: 'op1',
          result: 'rejected',
          label: 'WCS-0001 · CAMARA Aïssatou',
          fields: ['phone'],
          error: 'errors.forbidden',
          createdAt: '2026-12-01T07:00:00.000Z',
        },
      ],
    });
    renderWithProviders(<SyncStatusBadge />, fakeGateway());
    expect(await screen.findByText('3 opération(s) en attente')).toBeInTheDocument();
    fireEvent.click(screen.getByText('1 saisie(s) à revoir'));
    expect(await screen.findByText('WCS-0001 · CAMARA Aïssatou')).toBeInTheDocument();
    expect(
      screen.getByText("Refusée par le serveur : Vous n'avez pas accès à cette page."),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'J’ai compris' }));
    await waitFor(() => expect(bridge.sync.acknowledge).toHaveBeenCalledWith('op1'));
    fireEvent.click(screen.getByRole('button', { name: 'Synchroniser maintenant' }));
    await waitFor(() => expect(bridge.sync.syncNow).toHaveBeenCalled());
    expect(await screen.findByText('Synchronisé')).toBeInTheDocument();
  });
});
