// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';
import { useState } from 'react';
import { ThreeStateToggle } from '../ThreeStateToggle';

afterEach(cleanup);

describe('ThreeStateToggle', () => {
  it('emits null for the Default option', () => {
    const onChange = vi.fn();
    render(<ThreeStateToggle value={null} onChange={onChange} labels={{ default: 'Default' }} />);
    fireEvent.click(screen.getByText('Default'));
    expect(onChange).toHaveBeenCalledWith(null);
  });

  it('emits true for Allow and false for Do not allow', () => {
    const onChange = vi.fn();
    render(<ThreeStateToggle value={null} onChange={onChange} />);
    fireEvent.click(screen.getByText('Allow'));
    expect(onChange).toHaveBeenCalledWith(true);
    fireEvent.click(screen.getByText("Don't allow"));
    expect(onChange).toHaveBeenCalledWith(false);
    expect(onChange).toHaveBeenCalledTimes(2);
  });

  it('reflects the controlled value in the selected styling', () => {
    const { rerender } = render(<ThreeStateToggle value={null} onChange={() => {}} />);
    const allowBtn = screen.getByText('Allow');
    const denyBtn = screen.getByText("Don't allow");
    const selectedClass = 'font-bold';

    rerender(<ThreeStateToggle value={true} onChange={() => {}} />);
    expect(allowBtn.className).toContain(selectedClass);
    expect(denyBtn.className).not.toContain(selectedClass);

    rerender(<ThreeStateToggle value={false} onChange={() => {}} />);
    expect(denyBtn.className).toContain(selectedClass);
    expect(allowBtn.className).not.toContain(selectedClass);
  });

  it('works as a real controlled component round-trip', () => {
    const Harness = () => {
      const [v, setV] = useState(null);
      return <ThreeStateToggle value={v} onChange={setV} labels={{ default: 'Default' }} />;
    };
    render(<Harness />);
    fireEvent.click(screen.getByText('Allow'));
    expect(screen.getByText('Allow').className).toContain('font-bold');
    fireEvent.click(screen.getByText('Default'));
    expect(screen.getByText('Allow').className).not.toContain('font-bold');
    fireEvent.click(screen.getByText("Don't allow"));
    expect(screen.getByText("Don't allow").className).toContain('font-bold');
  });

  it('supports custom labels', () => {
    render(
      <ThreeStateToggle
        value={null}
        onChange={() => {}}
        labels={{ default: 'Auto', on: 'Always', off: 'Never' }}
      />
    );
    expect(screen.getByText('Always')).toBeTruthy();
    expect(screen.getByText('Never')).toBeTruthy();
  });

  it('does not fire onChange while disabled', () => {
    const onChange = vi.fn();
    render(<ThreeStateToggle value={null} onChange={onChange} disabled />);
    fireEvent.click(screen.getByText('Allow'));
    expect(onChange).not.toHaveBeenCalled();
  });
});