// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup, act, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

const navigateMock = vi.fn();
vi.mock('react-router-dom', async (io) => ({
  ...(await io<typeof import('react-router-dom')>()),
  useNavigate: () => navigateMock,
}));

// AnimatePresence mode="wait" never mounts the next slide under jsdom, so the
// carousel would appear frozen.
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

import MarketplaceSafety from '../MarketplaceSafety';

const SLIDES = [
  'Secure Payments', 'Safe Meetups', 'Verify the Item',
  'In-App Messaging', 'User Verification', 'Documentation',
];

const nextSlide = () => document.querySelector('svg.lucide-chevron-right')?.closest('button') as HTMLButtonElement;
const prevSlide = () => document.querySelector('svg.lucide-chevron-left')?.closest('button') as HTMLButtonElement;

function renderPage() {
  render(
    <MemoryRouter>
      <MarketplaceSafety />
    </MemoryRouter>,
  );
}

async function loaded() {
  renderPage();
  await waitFor(() => expect(screen.getByText('Secure Payments')).toBeTruthy());
}

beforeEach(() => {
  navigateMock.mockReset();
});

afterEach(cleanup);

describe('MarketplaceSafety — the safety carousel', () => {
  it('opens on the first safety step', async () => {
    await loaded();
    expect(screen.getByText('Secure Payments')).toBeTruthy();
  });

  it('walks forward through every step', async () => {
    await loaded();
    for (const title of SLIDES.slice(1)) {
      await act(async () => { fireEvent.click(nextSlide()); });
      await waitFor(() => expect(screen.getByText(title)).toBeTruthy());
    }
  });

  it('moves back again', async () => {
    await loaded();
    await act(async () => { fireEvent.click(nextSlide()); });
    await waitFor(() => expect(screen.getByText('Safe Meetups')).toBeTruthy());

    await act(async () => { fireEvent.click(prevSlide()); });
    await waitFor(() => expect(screen.getByText('Secure Payments')).toBeTruthy());
  });

  it('locks both ends instead of running off the carousel', async () => {
    await loaded();
    expect((prevSlide() as HTMLButtonElement).disabled).toBe(true);
    expect((nextSlide() as HTMLButtonElement).disabled).toBe(false);

    // Walk to the last step.
    for (let i = 1; i < SLIDES.length; i += 1) {
      await act(async () => { fireEvent.click(nextSlide()); });
    }
    await waitFor(() => expect(screen.getByText('Documentation')).toBeTruthy());

    expect((nextSlide() as HTMLButtonElement).disabled).toBe(true);
    // Clicking it anyway changes nothing.
    await act(async () => { fireEvent.click(nextSlide()); });
    expect(screen.getByText('Documentation')).toBeTruthy();
  });

  it('the back control leaves the page', async () => {
    await loaded();
    await act(async () => { fireEvent.click(screen.getAllByRole('button')[0]); });
    expect(navigateMock).toHaveBeenCalledWith(-1);
  });
});