// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';
import MentionAutocomplete from '../MentionAutocomplete';

afterEach(cleanup);

const OPTIONS = [
  { user_id: 'u1', username: 'alice', name: 'Alice A' },
  { user_id: 'u2', username: 'bob', name: 'Bob B' },
  { user_id: 'u3', username: 'carol', name: 'Carol C' },
];

const options = () => [...document.querySelectorAll('[role="option"]')];
const selected = () => options().filter((o) => o.getAttribute('aria-selected') === 'true');

describe('MentionAutocomplete — keyboard picker', () => {
  it('renders one option per entry with the first selected', () => {
    render(<MentionAutocomplete options={OPTIONS} onSelect={() => {}} />);
    expect(options()).toHaveLength(3);
    expect(selected()).toHaveLength(1);
    expect(selected()[0].textContent).toContain('alice');
  });

  it('ArrowDown / ArrowUp move the selection and wrap around', () => {
    render(<MentionAutocomplete options={OPTIONS} onSelect={() => {}} />);
    expect(selected()[0].textContent).toContain('alice');

    fireEvent.keyDown(window, { key: 'ArrowDown' });
    expect(selected()[0].textContent).toContain('bob');

    fireEvent.keyDown(window, { key: 'ArrowUp' });
    expect(selected()[0].textContent).toContain('alice');

    // Wrap past the top to the last option.
    fireEvent.keyDown(window, { key: 'ArrowUp' });
    expect(selected()[0].textContent).toContain('carol');
  });

  it('Enter selects the active option', () => {
    const onSelect = vi.fn();
    render(<MentionAutocomplete options={OPTIONS} onSelect={onSelect} />);
    fireEvent.keyDown(window, { key: 'ArrowDown' });
    fireEvent.keyDown(window, { key: 'Enter' });
    expect(onSelect).toHaveBeenCalledWith(OPTIONS[1]);
    expect(onSelect).toHaveBeenCalledTimes(1);
  });

  it('Enter on a fresh open selects the first option', () => {
    const onSelect = vi.fn();
    render(<MentionAutocomplete options={OPTIONS} onSelect={onSelect} />);
    fireEvent.keyDown(window, { key: 'Enter' });
    expect(onSelect).toHaveBeenCalledWith(OPTIONS[0]);
  });

  it('clicking a row selects it', () => {
    const onSelect = vi.fn();
    render(<MentionAutocomplete options={OPTIONS} onSelect={onSelect} />);
    fireEvent.click(options()[2]);
    expect(onSelect).toHaveBeenCalledWith(OPTIONS[2]);
  });

  it('hovering a row moves the active selection', () => {
    render(<MentionAutocomplete options={OPTIONS} onSelect={() => {}} />);
    fireEvent.mouseEnter(options()[2]);
    expect(selected()[0].textContent).toContain('carol');
  });

  it('Escape calls onClose, and does NOT also select', () => {
    const onClose = vi.fn();
    const onSelect = vi.fn();
    render(<MentionAutocomplete options={OPTIONS} onSelect={onSelect} onClose={onClose} />);
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(onSelect).not.toHaveBeenCalled();
  });

  it('Escape bubbles when no onClose handler is supplied', () => {
    const onSelect = vi.fn();
    render(<MentionAutocomplete options={OPTIONS} onSelect={onSelect} />);
    expect(() => fireEvent.keyDown(window, { key: 'Escape' })).not.toThrow();
    expect(onSelect).not.toHaveBeenCalled();
  });

  it('shows loading content instead of the list when loading', () => {
    render(
      <MentionAutocomplete
        options={OPTIONS}
        loading
        loadingContent={<div>Searching…</div>}
        onSelect={() => {}}
      />
    );
    expect(screen.getByText('Searching…')).toBeTruthy();
    expect(options()).toHaveLength(0);
  });

  it('shows empty content when there are no options', () => {
    render(
      <MentionAutocomplete options={[]} emptyContent={<div>No people found</div>} onSelect={() => {}} />
    );
    expect(screen.getByText('No people found')).toBeTruthy();
  });

  it('resets the selection to the top when the option set changes', () => {
    const { rerender } = render(<MentionAutocomplete options={OPTIONS} onSelect={() => {}} />);
    fireEvent.keyDown(window, { key: 'ArrowDown' });
    expect(selected()[0].textContent).toContain('bob');

    rerender(<MentionAutocomplete options={OPTIONS.slice(0, 2)} onSelect={() => {}} />);
    expect(selected()[0].textContent).toContain('alice');
  });

  it('Enter with an empty list does not call onSelect', () => {
    const onSelect = vi.fn();
    render(<MentionAutocomplete options={[]} onSelect={onSelect} />);
    fireEvent.keyDown(window, { key: 'Enter' });
    expect(onSelect).not.toHaveBeenCalled();
  });
});