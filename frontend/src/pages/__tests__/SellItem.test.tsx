// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup, act, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';

const apiGet = vi.fn();
const apiPost = vi.fn();
const apiPut = vi.fn();

const navigateMock = vi.fn();
vi.mock('react-router-dom', async (io) => ({
  ...(await io<typeof import('react-router-dom')>()),
  useNavigate: () => navigateMock,
}));

// AnimatePresence mode="wait" never mounts under jsdom; strip motion props.
vi.mock('framer-motion', async () => {
  const React = await import('react');
  const strip = (props: Record<string, unknown>) => {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(props)) {
      if (['initial', 'animate', 'exit', 'transition', 'variants', 'custom', 'whileHover',
        'whileTap', 'layout', 'layoutId', 'drag'].includes(k)) continue;
      out[k] = v;
    }
    return out;
  };
  const motion = new Proxy({}, {
    get: (_t, tag: string) =>
      React.forwardRef((props: Record<string, unknown>, ref: unknown) =>
        React.createElement(tag, { ref, ...strip(props) })),
  });
  const AnimatePresence = ({ children }: { children?: React.ReactNode }) =>
    React.createElement(React.Fragment, null, children);
  return { motion, AnimatePresence };
});

vi.mock('../../utils/fileValidation', () => ({
  validateFiles: () => ({ ok: true }),
  validateFile: () => ({ ok: true }),
}));

vi.mock('../../api/api', () => ({
  default: { get: (...a: unknown[]) => apiGet(...a), post: (...a: unknown[]) => apiPost(...a), put: (...a: unknown[]) => apiPut(...a) },
}));

import SellItem from '../SellItem';

function renderPage() {
  render(
    <MemoryRouter initialEntries={['/sell']}>
      <Routes>
        <Route path="/sell" element={<SellItem />} />
      </Routes>
    </MemoryRouter>,
  );
}

beforeEach(() => {
  apiGet.mockReset();
  apiPost.mockReset();
  apiPut.mockReset();
  navigateMock.mockReset();
  apiGet.mockResolvedValue({ data: {} });
  apiPost.mockResolvedValue({ data: { success: true, listing_id: 'l1' } });
});

afterEach(cleanup);

describe('SellItem', () => {
  it('shows the create listing heading', async () => {
    renderPage();
    expect(screen.getByText('Create listing')).toBeTruthy();
  });

  it('disables Post when title, price, category are empty', async () => {
    renderPage();
    expect((screen.getByText('Post') as HTMLButtonElement).disabled).toBe(true);
  });

  it('creates a listing on submit', async () => {
    renderPage();
    const title = screen.getByPlaceholderText('What are you selling?') as HTMLInputElement;
    const price = screen.getByPlaceholderText('Price') as HTMLInputElement;
    fireEvent.change(title, { target: { value: 'Used textbook' } });
    fireEvent.change(price, { target: { value: '1200' } });

    await act(async () => { fireEvent.click(screen.getByText('Select a category')); });
    await waitFor(() => expect(screen.getByText('Books')).toBeTruthy());
    await act(async () => { fireEvent.click(screen.getByText('Books')); });

    await act(async () => {
      fireEvent.submit(document.querySelector('form')!);
    });

    await waitFor(() => expect(apiPost).toHaveBeenCalled());
    expect(navigateMock).toHaveBeenCalledWith('/marketplace/listings/l1');
  });
});
