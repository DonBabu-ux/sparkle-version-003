// @vitest-environment jsdom
import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { LivePrivacySheet } from '../LivePrivacySheet';

describe('Batch 4 LivePrivacySheet', () => {
  it('renders Everyone, Followers, Nobody options and saves selected visibility', () => {
    const onSave = vi.fn();
    render(
      <LivePrivacySheet
        open={true}
        visibility="everyone"
        applyToFuture={true}
        onSave={onSave}
        onClose={vi.fn()}
      />
    );

    expect(screen.getByText('Everyone')).toBeTruthy();
    expect(screen.getByText('Followers')).toBeTruthy();
    expect(screen.getByText('Nobody')).toBeTruthy();

    fireEvent.click(screen.getByText('Followers'));
    fireEvent.click(screen.getByText('Save visibility'));
    expect(onSave).toHaveBeenCalledWith('followers', true);
  });
});
