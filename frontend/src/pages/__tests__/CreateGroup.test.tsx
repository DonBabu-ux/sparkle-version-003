// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup, act, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

const apiPost = vi.fn();
const navigateMock = vi.fn();

vi.mock('../../api/api', () => ({ default: { post: (...a: unknown[]) => apiPost(...a) } }));
vi.mock('react-router-dom', async (importOriginal) => {
  const actual = await importOriginal<typeof import('react-router-dom')>();
  return { ...actual, useNavigate: () => navigateMock };
});

import CreateGroup from '../CreateGroup';

function renderPage() {
  render(
    <MemoryRouter>
      <CreateGroup />
    </MemoryRouter>,
  );
}

const submitForm = () => fireEvent.submit(document.querySelector('form') as HTMLFormElement);

beforeEach(() => {
  apiPost.mockReset();
  navigateMock.mockReset();
  apiPost.mockResolvedValue({ data: { success: true, id: 'g7' } });
});

afterEach(cleanup);

describe('CreateGroup — the form', () => {
  it('creates the circle and opens it', async () => {
    renderPage();
    await act(async () => { fireEvent.change(screen.getByPlaceholderText('e.g. Photography Club'), { target: { value: 'Photo Circle' } }); });
    await act(async () => { fireEvent.change(screen.getByPlaceholderText('What is this community about?'), { target: { value: 'Film photos' } }); });
    await act(async () => { submitForm(); });

    expect(apiPost).toHaveBeenCalledWith('/groups', expect.objectContaining({
      name: 'Photo Circle', description: 'Film photos', campus: 'main', category: 'general', is_public: true,
    }));
    await waitFor(() => expect(navigateMock).toHaveBeenCalledWith('/groups/g7'));
  });

  it('sends the campus and category that were chosen', async () => {
    renderPage();
    await act(async () => { fireEvent.change(screen.getByPlaceholderText('e.g. Photography Club'), { target: { value: 'X' } }); });
    await act(async () => { fireEvent.change(screen.getAllByRole('combobox')[0], { target: { value: 'north' } }); });
    await act(async () => { fireEvent.change(screen.getAllByRole('combobox')[1], { target: { value: 'tech' } }); });
    await act(async () => { submitForm(); });

    expect(apiPost).toHaveBeenCalledWith('/groups', expect.objectContaining({ campus: 'north', category: 'tech' }));
  });

  it('switching to private is sent with the circle', async () => {
    renderPage();
    await act(async () => { fireEvent.change(screen.getByPlaceholderText('e.g. Photography Club'), { target: { value: 'Secret Circle' } }); });
    expect(screen.getByText('Anyone can join and see posts')).toBeTruthy();

    await act(async () => { fireEvent.click(screen.getByText('Public Visibility').closest('div') as HTMLElement); });
    expect(screen.getByText('Membership requires approval')).toBeTruthy();

    await act(async () => { submitForm(); });
    expect(apiPost).toHaveBeenCalledWith('/groups', expect.objectContaining({ is_public: false }));
  });
});

describe('CreateGroup — failing', () => {
  it('shows the server message when creation is rejected', async () => {
    apiPost.mockRejectedValue({ response: { data: { error: 'A circle with that name exists' } }, isAxiosError: true });
    renderPage();
    await act(async () => { fireEvent.change(screen.getByPlaceholderText('e.g. Photography Club'), { target: { value: 'Dup' } }); });
    await act(async () => { submitForm(); });

    await waitFor(() => expect(screen.getByText('A circle with that name exists')).toBeTruthy());
    expect(navigateMock).not.toHaveBeenCalled();
  });

  it('falls back to a generic message for a non-server failure', async () => {
    apiPost.mockRejectedValue(new Error('offline'));
    renderPage();
    await act(async () => { fireEvent.change(screen.getByPlaceholderText('e.g. Photography Club'), { target: { value: 'Net' } }); });
    await act(async () => { submitForm(); });

    await waitFor(() => expect(screen.getByText('Failed to create circle. Please try again.')).toBeTruthy());
  });

  it('a response without success does not navigate anywhere', async () => {
    apiPost.mockResolvedValue({ data: { success: false } });
    renderPage();
    await act(async () => { fireEvent.change(screen.getByPlaceholderText('e.g. Photography Club'), { target: { value: 'Nope' } }); });
    await act(async () => { submitForm(); });

    expect(navigateMock).not.toHaveBeenCalled();
    // And the button is usable again for the retry.
    expect((screen.getByText('Create Circle') as HTMLButtonElement).disabled).toBe(false);
  });
});

describe('CreateGroup — the name is required', () => {
  it('cannot submit on a blank name', () => {
    renderPage();
    // Whitespace alone is still blank.
    expect((screen.getByText('Create Circle') as HTMLButtonElement).disabled).toBe(true);

    act(() => { fireEvent.change(screen.getByPlaceholderText('e.g. Photography Club'), { target: { value: '   ' } }); });
    expect((screen.getByText('Create Circle') as HTMLButtonElement).disabled).toBe(true);

    act(() => { fireEvent.change(screen.getByPlaceholderText('e.g. Photography Club'), { target: { value: 'Real Name' } }); });
    expect((screen.getByText('Create Circle') as HTMLButtonElement).disabled).toBe(false);
  });
});