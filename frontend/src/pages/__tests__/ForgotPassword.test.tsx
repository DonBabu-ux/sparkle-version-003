// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup, act, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

const apiPost = vi.fn();
const showError = vi.fn();

vi.mock('../../api/api', () => ({ default: { post: (...a: unknown[]) => apiPost(...a) } }));
vi.mock('../../utils/toast', () => ({ showError: (...a: unknown[]) => showError(...a) }));

import ForgotPassword from '../ForgotPassword';

function renderPage() {
  render(
    <MemoryRouter>
      <ForgotPassword />
    </MemoryRouter>,
  );
}

const submitForm = () => fireEvent.submit(document.querySelector('form') as HTMLFormElement);

beforeEach(() => {
  apiPost.mockReset();
  showError.mockReset();
  apiPost.mockResolvedValue({ data: { success: true } });
});

afterEach(cleanup);

describe('ForgotPassword — requesting a code', () => {
  it('sends the trimmed, lowercased email', async () => {
    renderPage();
    await act(async () => {
      fireEvent.change(screen.getByPlaceholderText('you@university.edu'), { target: { value: '  Kim@Uni.EDU  ' } });
    });
    await act(async () => { submitForm(); });

    expect(apiPost).toHaveBeenCalledWith('/auth/forgot-password', { email: 'kim@uni.edu' });
    await waitFor(() => expect(screen.getByText(/we've sent password reset instructions/i)).toBeTruthy());
  });

  it('refuses an empty email before calling the API', async () => {
    renderPage();
    await act(async () => {
      fireEvent.change(screen.getByPlaceholderText('you@university.edu'), { target: { value: '   ' } });
    });
    await act(async () => { submitForm(); });

    expect(apiPost).not.toHaveBeenCalled();
    expect(showError).toHaveBeenCalledWith('Please enter your email address.');
  });

  it('does not reveal whether the address exists', async () => {
    renderPage();
    await act(async () => {
      fireEvent.change(screen.getByPlaceholderText('you@university.edu'), { target: { value: 'nobody@uni.edu' } });
    });
    await act(async () => { submitForm(); });

    // Success and "no such account" look identical — the wording says "if an
    // account exists", which is the point.
    await waitFor(() => expect(screen.getByText(/If an account exists for this email/i)).toBeTruthy());
  });

  it('reports a failure and stays on the form', async () => {
    apiPost.mockRejectedValue({ response: { data: { message: 'Too many requests. Try again shortly.' } } });
    renderPage();
    await act(async () => {
      fireEvent.change(screen.getByPlaceholderText('you@university.edu'), { target: { value: 'kim@uni.edu' } });
    });
    await act(async () => { submitForm(); });

    await waitFor(() => expect(showError).toHaveBeenCalledWith('Too many requests. Try again shortly.'));
    expect(screen.getByPlaceholderText('you@university.edu')).toBeTruthy();
  });
});