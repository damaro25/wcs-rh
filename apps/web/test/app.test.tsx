import { fireEvent, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { App } from '../src/App';
import { ApiError } from '../src/api';
import { fakeGateway, renderWithProviders, sessionUser } from './render';

describe('App', () => {
  it('shows the login form when there is no session', async () => {
    renderWithProviders(<App />, fakeGateway());
    expect(await screen.findByRole('button', { name: 'Se connecter' })).toBeInTheDocument();
  });

  it('logs in and lands on the dashboard', async () => {
    const gateway = fakeGateway({ login: vi.fn().mockResolvedValue(sessionUser()) });
    renderWithProviders(<App />, gateway);
    fireEvent.change(await screen.findByLabelText(/Identifiant/), { target: { value: ' drh ' } });
    fireEvent.change(screen.getByLabelText(/Mot de passe/), { target: { value: 'Simandou-2026' } });
    fireEvent.click(screen.getByRole('button', { name: 'Se connecter' }));
    expect(await screen.findByText('Bonjour Mariama Diallo')).toBeInTheDocument();
    expect(gateway.login).toHaveBeenCalledWith('drh', 'Simandou-2026');
  });

  it('translates API errors on failed login', async () => {
    const gateway = fakeGateway({
      login: vi
        .fn()
        .mockRejectedValue(new ApiError(401, 'INVALID_CREDENTIALS', 'auth.invalidCredentials')),
    });
    renderWithProviders(<App />, gateway);
    fireEvent.change(await screen.findByLabelText(/Identifiant/), { target: { value: 'x' } });
    fireEvent.change(screen.getByLabelText(/Mot de passe/), { target: { value: 'y' } });
    fireEvent.click(screen.getByRole('button', { name: 'Se connecter' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Identifiant ou mot de passe incorrect.',
    );
  });

  it('forces a password change before anything else', async () => {
    const gateway = fakeGateway({
      restoreSession: vi.fn().mockResolvedValue(sessionUser({ mustChangePassword: true })),
    });
    renderWithProviders(<App />, gateway);
    expect(await screen.findByText('Choisissez un nouveau mot de passe')).toBeInTheDocument();
  });

  it('hides menu entries the role cannot use', async () => {
    const gateway = fakeGateway({
      restoreSession: vi.fn().mockResolvedValue(
        sessionUser({
          role: 'EMPLOYEE',
          permissions: ['employee:read:self'],
          displayName: 'Ibrahima Bah',
        }),
      ),
    });
    renderWithProviders(<App />, gateway);
    await screen.findByText('Bonjour Ibrahima Bah');
    expect(screen.queryByText('Utilisateurs')).not.toBeInTheDocument();
    expect(screen.queryByText("Journal d'audit")).not.toBeInTheDocument();
  });

  it('logs out', async () => {
    const gateway = fakeGateway({ restoreSession: vi.fn().mockResolvedValue(sessionUser()) });
    renderWithProviders(<App />, gateway);
    fireEvent.click(await screen.findByRole('button', { name: 'Se déconnecter' }));
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Se connecter' })).toBeInTheDocument(),
    );
    expect(gateway.logout).toHaveBeenCalled();
  });
});
