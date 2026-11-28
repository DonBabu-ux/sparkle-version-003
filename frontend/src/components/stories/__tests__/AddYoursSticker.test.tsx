// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup, act } from '@testing-library/react';

// AnimatePresence in this component uses mode="wait", which in jsdom waits on
// an exit animation that never completes, so the prompt branch never mounts.
// Rendering children directly under a fragment keeps the tests on behaviour.
vi.mock('framer-motion', async () => {
  const React = await import('react');
  const strip = (props: Record<string, unknown>) => {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(props)) {
      if (['initial', 'animate', 'exit', 'transition', 'variants', 'whileHover', 'whileTap',
        'whileFocus', 'whileDrag', 'whileInView', 'layout', 'layoutId', 'drag', 'dragConstraints',
        'dragElastic', 'dragMomentum', 'onDragStart', 'onDragEnd', 'onDrag', 'viewport'].includes(k)) continue;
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
  return {
    motion,
    AnimatePresence,
    MotionConfig: ({ children }: { children?: React.ReactNode }) => children,
    useMotionValue: () => ({ set() {}, get() {} }),
    useTransform: () => ({ get() {}, set() {} }),
    animate: () => ({ stop() {} }),
  };
});

const respondMock = vi.fn();
const showError = vi.fn();
const showSuccess = vi.fn();

vi.mock('../../../services/storyStickerApi', () => ({
  storyStickerApi: { respond: (...a: unknown[]) => respondMock(...a) },
}));

vi.mock('../../../utils/toast', () => ({
  showError: (...a: unknown[]) => showError(...a),
  showSuccess: (...a: unknown[]) => showSuccess(...a),
}));

const AddYoursSticker = (await import('../AddYoursSticker')).default;

const CONFIG = { prompt: 'Add yours', responses_count: 1200, avatars: ['a1', 'a2', 'a3'] };
// The prompt heading and the CTA button both read "Add yours", so target the
// only button in the closed state.
const cta = () => screen.getByRole('button');
const sendBtn = () => screen.getByRole('button', { name: /Send/i });
const cancelBtn = () => screen.getByRole('button', { name: /Cancel/i });
const openPrompt = () => act(() => { fireEvent.click(cta()); });

afterEach(() => {
  cleanup();
  respondMock.mockReset();
  showError.mockReset();
  showSuccess.mockReset();
});

describe('AddYoursSticker — gated response flow', () => {
  it('opens the prompt when the sticker has both ids', () => {
    render(<AddYoursSticker config={CONFIG} stickerId="st-1" storyId="s-1" />);
    openPrompt();
    expect(screen.getByRole('textbox')).toBeTruthy();
  });

  it('does NOT open the prompt without a story id, but still reports the interaction', () => {
    const onInteract = vi.fn();
    render(<AddYoursSticker config={CONFIG} stickerId="st-1" onInteract={onInteract} />);
    act(() => { fireEvent.click(cta()); });
    expect(screen.queryByRole('textbox')).toBeNull();
    expect(onInteract).toHaveBeenCalledWith({ action: 'respond' });
  });

  it('send stays disabled until something is typed', async () => {
    render(<AddYoursSticker config={CONFIG} stickerId="st-1" storyId="s-1" />);
    await act(async () => { fireEvent.click(cta()); });
    expect((sendBtn() as HTMLButtonElement).disabled).toBe(true);
    // Whitespace alone is not a response either — the button trims.
    await act(async () => {
      fireEvent.change(screen.getByRole('textbox'), { target: { value: '   ' } });
    });
    expect((sendBtn() as HTMLButtonElement).disabled).toBe(true);
    await act(async () => {
      fireEvent.change(screen.getByRole('textbox'), { target: { value: ' ' } });
    });
    await act(async () => {
      fireEvent.change(screen.getByRole('textbox'), { target: { value: 'hi' } });
    });
    expect((sendBtn() as HTMLButtonElement).disabled).toBe(false);
  });

  it('submits the response with story and sticker ids', async () => {
    respondMock.mockResolvedValue({ status: 'success' });
    const onInteract = vi.fn();
    render(<AddYoursSticker config={CONFIG} stickerId="st-1" storyId="s-1" onInteract={onInteract} />);
    await act(async () => { fireEvent.click(cta()); });
    await act(async () => {
      fireEvent.change(screen.getByRole('textbox'), { target: { value: 'my take' } });
    });
    await act(async () => { fireEvent.click(sendBtn()); });

    expect(respondMock).toHaveBeenCalledWith('s-1', 'st-1', 'my take');
    expect(onInteract).toHaveBeenCalledWith({ action: 'respond', content: 'my take' });
    expect(screen.queryByRole('textbox')).toBeNull();
  });

  it('Enter in the textarea submits', async () => {
    respondMock.mockResolvedValue({ status: 'success' });
    render(<AddYoursSticker config={CONFIG} stickerId="st-1" storyId="s-1" />);
    await act(async () => { fireEvent.click(cta()); });
    await act(async () => {
      fireEvent.change(screen.getByRole('textbox'), { target: { value: 'enter send' } });
    });
    await act(async () => {
      fireEvent.keyDown(screen.getByRole('textbox'), { key: 'Enter', shiftKey: false });
    });
    expect(respondMock).toHaveBeenCalledWith('s-1', 'st-1', 'enter send');
  });

  it('Shift+Enter does not submit', async () => {
    respondMock.mockResolvedValue({ status: 'success' });
    render(<AddYoursSticker config={CONFIG} stickerId="st-1" storyId="s-1" />);
    await act(async () => { fireEvent.click(cta()); });
    await act(async () => {
      fireEvent.change(screen.getByRole('textbox'), { target: { value: 'newline' } });
    });
    await act(async () => {
      fireEvent.keyDown(screen.getByRole('textbox'), { key: 'Enter', shiftKey: true });
    });
    expect(respondMock).not.toHaveBeenCalled();
    expect(screen.getByRole('textbox')).toBeTruthy();
  });

  it('keeps the prompt open and reports an error when the request fails', async () => {
    respondMock.mockRejectedValue(new Error('offline'));
    render(<AddYoursSticker config={CONFIG} stickerId="st-1" storyId="s-1" />);
    await act(async () => { fireEvent.click(cta()); });
    await act(async () => {
      fireEvent.change(screen.getByRole('textbox'), { target: { value: 'lost' } });
    });
    await act(async () => { fireEvent.click(sendBtn()); });

    expect(showError).toHaveBeenCalledWith('Could not send your response');
    expect(screen.getByRole('textbox')).toBeTruthy();
  });

  it('cancel clears the draft and closes', async () => {
    render(<AddYoursSticker config={CONFIG} stickerId="st-1" storyId="s-1" />);
    await act(async () => { fireEvent.click(cta()); });
    await act(async () => {
      fireEvent.change(screen.getByRole('textbox'), { target: { value: 'scratch' } });
    });
    await act(async () => { fireEvent.click(cancelBtn()); });
    expect(screen.queryByRole('textbox')).toBeNull();
    // Reopening starts from an empty draft, not the abandoned one.
    await act(async () => { fireEvent.click(cta()); });
    expect((screen.getByRole('textbox') as HTMLTextAreaElement).value).toBe('');
  });

  it('formats a four-figure response count as 1.2k', () => {
    render(<AddYoursSticker config={CONFIG} stickerId="st-1" storyId="s-1" />);
    expect(screen.getByText('1.2k members')).toBeTruthy();
  });

  it('omits the count overlay when there are no responses', () => {
    render(<AddYoursSticker config={{ prompt: 'Add yours', avatars: [] }} stickerId="st-1" storyId="s-1" />);
    expect(screen.queryByText(/members/i)).toBeNull();
  });
});