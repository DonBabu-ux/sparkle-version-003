// @vitest-environment jsdom
import { describe, it, expect, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup, act } from '@testing-library/react';
import { DialogHost } from '../DialogHost';
import { confirmDialog, promptDialog, useDialogStore } from '../../../store/dialogStore';

afterEach(() => {
  cleanup();
  // The dialog store is a module singleton; without this a dialog left open
  // by one test keeps rendering into the next.
  useDialogStore.getState().dismiss();
});

describe('DialogHost — confirm dialogs', () => {
  it('clicking Confirm resolves the promise true', async () => {
    const p = confirmDialog('Delete this post?');
    render(<DialogHost />);
    expect(screen.getByText('Delete this post?')).toBeTruthy();

    act(() => { fireEvent.click(screen.getByText('Confirm')); });
    await expect(p).resolves.toBe(true);
  });

  it('clicking Cancel resolves false', async () => {
    const p = confirmDialog('Delete this post?');
    render(<DialogHost />);

    act(() => { fireEvent.click(screen.getByText('Cancel')); });
    await expect(p).resolves.toBe(false);
  });

  it('clicking the backdrop resolves false, clicking inside does not', async () => {
    const p = confirmDialog('Delete this post?');
    const { container } = render(<DialogHost />);

    // The backdrop is the outermost fixed container; the dialog is its child.
    const backdrop = container.firstElementChild;
    expect(backdrop).toBeTruthy();

    act(() => { fireEvent.click(screen.getByText('Delete this post?')); });
    expect(useDialogStore.getState().pending).toBeTruthy();

    act(() => { fireEvent.click(backdrop); });
    await expect(p).resolves.toBe(false);
  });

  it('Escape resolves false', async () => {
    const p = confirmDialog('Delete this post?');
    render(<DialogHost />);
    act(() => { fireEvent.keyDown(window, { key: 'Escape' }); });
    await expect(p).resolves.toBe(false);
  });

  it('honours a custom confirm label', async () => {
    const p = confirmDialog('Terminate account?', { confirmLabel: 'Terminate', danger: true });
    render(<DialogHost />);
    expect(screen.getByText('Terminate')).toBeTruthy();
    act(() => { fireEvent.click(screen.getByText('Terminate')); });
    await expect(p).resolves.toBe(true);
  });
});

describe('DialogHost — prompt dialogs', () => {
  it('submits the typed value on Confirm', async () => {
    const p = promptDialog('Group name', { defaultValue: 'Study Group' });
    render(<DialogHost />);

    const input = screen.getByRole('textbox') as HTMLInputElement;
    expect(input.value).toBe('Study Group');

    act(() => { fireEvent.change(input, { target: { value: 'New Group' } }); });
    act(() => { fireEvent.click(screen.getByText('OK')); });
    await expect(p).resolves.toBe('New Group');
  });

  it('Cancel resolves null, discarding what was typed', async () => {
    const p = promptDialog('Group name');
    render(<DialogHost />);

    act(() => { fireEvent.change(screen.getByRole('textbox'), { target: { value: 'draft' } }); });
    act(() => { fireEvent.click(screen.getByText('Cancel')); });
    await expect(p).resolves.toBeNull();
  });

  it('Escape resolves null', async () => {
    const p = promptDialog('Group name');
    render(<DialogHost />);
    act(() => { fireEvent.keyDown(window, { key: 'Escape' }); });
    await expect(p).resolves.toBeNull();
  });

  it('Enter in the input submits the value', async () => {
    const p = promptDialog('Group name');
    render(<DialogHost />);

    const input = screen.getByRole('textbox') as HTMLInputElement;
    act(() => { fireEvent.change(input, { target: { value: 'Typed Name' } }); });
    act(() => { fireEvent.keyDown(input, { key: 'Enter' }); });
    await expect(p).resolves.toBe('Typed Name');
  });

  it('the backdrop resolves null for a prompt', async () => {
    const p = promptDialog('Group name');
    const { container } = render(<DialogHost />);
    act(() => { fireEvent.click(container.firstElementChild); });
    await expect(p).resolves.toBeNull();
  });
});