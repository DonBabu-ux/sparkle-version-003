// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';
import { OtpInput } from '../components/ui/OtpInput';
import { getOrCreateInstallationId, getDeviceDisplayName } from '../utils/deviceIdentity';

afterEach(() => {
  cleanup();
});

describe('OtpInput', () => {
  it('renders 6 digit inputs with one-time-code autocomplete on first input', () => {
    render(<OtpInput value="" onChange={() => {}} />);
    const inputs = screen.getAllByRole('textbox');
    expect(inputs).toHaveLength(6);
    expect(inputs[0].getAttribute('autocomplete')).toBe('one-time-code');
    expect(inputs[0].getAttribute('inputmode')).toBe('numeric');
  });

  it('distributes a full 6-digit paste across all inputs', () => {
    const onChange = vi.fn();
    const onComplete = vi.fn();
    render(<OtpInput value="" onChange={onChange} onComplete={onComplete} />);
    const inputs = screen.getAllByRole('textbox');

    fireEvent.paste(inputs[0], {
      clipboardData: { getData: () => '482910' },
    });

    expect(onChange).toHaveBeenCalledWith('482910');
    expect(onComplete).toHaveBeenCalledWith('482910');
  });

  it('distributes multi-digit Android autofill input via onChange', () => {
    const onChange = vi.fn();
    render(<OtpInput value="" onChange={onChange} />);
    const inputs = screen.getAllByRole('textbox');

    fireEvent.change(inputs[0], { target: { value: '918273' } });
    expect(onChange).toHaveBeenCalledWith('918273');
  });
});

describe('deviceIdentity', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it('persists a single installation ID across repeated calls', () => {
    const id1 = getOrCreateInstallationId();
    const id2 = getOrCreateInstallationId();
    expect(id1).toBeTruthy();
    expect(id1.length).toBeGreaterThanOrEqual(16);
    expect(id1).toBe(id2);
  });

  it('returns a human-readable device display name', () => {
    const name = getDeviceDisplayName();
    expect(typeof name).toBe('string');
    expect(name.length).toBeGreaterThan(2);
  });
});
