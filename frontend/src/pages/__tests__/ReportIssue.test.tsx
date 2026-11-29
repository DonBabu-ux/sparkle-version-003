// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup, act, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

const apiPost = vi.fn();
const showError = vi.fn();

vi.mock('../../api/api', () => ({ default: { post: (...a: unknown[]) => apiPost(...a) } }));
vi.mock('../../utils/toast', () => ({ showError: (...a: unknown[]) => showError(...a) }));

import ReportIssue from '../ReportIssue';

function renderPage() {
  render(
    <MemoryRouter>
      <ReportIssue />
    </MemoryRouter>,
  );
}

const submitForm = () => fireEvent.submit(document.querySelector('form') as HTMLFormElement);

const fillRequired = async () => {
  await act(async () => { fireEvent.change(screen.getAllByRole('combobox')[0], { target: { value: 'Home Feed and Posts' } }); });
  await act(async () => { fireEvent.change(screen.getByPlaceholderText('e.g. Cannot post comment on Moment or video upload stalls'), { target: { value: 'Video upload stalls at 99%' } }); });
  await act(async () => { fireEvent.change(screen.getByPlaceholderText('Explain exactly what happens and under what conditions...'), { target: { value: 'The upload progress bar reaches 99 percent and then stops forever on campus wifi.' } }); });
};

beforeEach(() => {
  apiPost.mockReset();
  showError.mockReset();
  apiPost.mockResolvedValue({ data: { success: true, ticketId: 'T-4242' } });
});

afterEach(cleanup);

describe('ReportIssue — validation', () => {
  it('refuses to submit without a category, a real title and a real description', async () => {
    renderPage();
    await act(async () => { submitForm(); });

    await waitFor(() => expect(screen.getByText('Please choose a category.')).toBeTruthy());
    expect(screen.getByText(/Please enter a descriptive title/)).toBeTruthy();
    expect(screen.getByText(/Please describe the problem in detail/)).toBeTruthy();
    expect(apiPost).not.toHaveBeenCalled();
  });

  it('a title that is too short is rejected on its own', async () => {
    renderPage();
    await act(async () => { fireEvent.change(screen.getAllByRole('combobox')[0], { target: { value: 'Home Feed and Posts' } }); });
    await act(async () => { fireEvent.change(screen.getByPlaceholderText('e.g. Cannot post comment on Moment or video upload stalls'), { target: { value: 'bad' } }); });
    await act(async () => { submitForm(); });

    await waitFor(() => expect(screen.getByText(/at least 5 characters/)).toBeTruthy());
    expect(apiPost).not.toHaveBeenCalled();
  });

  it('a description that is too short is rejected on its own', async () => {
    renderPage();
    await act(async () => { fireEvent.change(screen.getAllByRole('combobox')[0], { target: { value: 'Home Feed and Posts' } }); });
    await act(async () => { fireEvent.change(screen.getByPlaceholderText('e.g. Cannot post comment on Moment or video upload stalls'), { target: { value: 'Upload stalls' } }); });
    await act(async () => { fireEvent.change(screen.getByPlaceholderText('Explain exactly what happens and under what conditions...'), { target: { value: 'too short' } }); });
    await act(async () => { submitForm(); });

    await waitFor(() => expect(screen.getByText(/at least 20 characters/)).toBeTruthy());
    expect(apiPost).not.toHaveBeenCalled();
  });
});

describe('ReportIssue — submitting', () => {
  it('assembles the structured report and shows the ticket reference', async () => {
    renderPage();
    await fillRequired();
    await act(async () => { fireEvent.change(screen.getByPlaceholderText(/Go to Feed/), { target: { value: '1. Open Feed' } }); });
    await act(async () => { fireEvent.change(screen.getByPlaceholderText('What should have occurred?'), { target: { value: 'The upload finishes' } }); });
    await act(async () => { fireEvent.change(screen.getByPlaceholderText('What actually took place?'), { target: { value: 'It stalls at 99%' } }); });
    await act(async () => { submitForm(); });

    expect(apiPost).toHaveBeenCalledWith('/support/tickets', expect.objectContaining({
      subject: 'Video upload stalls at 99%',
      category: 'technical',
      priority: 'medium',
      issueCategory: 'Home Feed and Posts',
    }));
    const description = apiPost.mock.calls[0][1].description as string;
    expect(description).toContain('Steps to Reproduce:\n1. Open Feed');
    expect(description).toContain('Expected Behaviour:\nThe upload finishes');
    expect(description).toContain('Actual Behaviour:\nIt stalls at 99%');

    await waitFor(() => expect(screen.getByText('Issue Reported')).toBeTruthy());
    expect(screen.getByText('T-4242')).toBeTruthy();
  });

  it('leaves the optional sections out of the description when they are blank', async () => {
    renderPage();
    await fillRequired();
    await act(async () => { submitForm(); });

    const description = apiPost.mock.calls[0][1].description as string;
    expect(description).toContain('Category: Home Feed and Posts');
    expect(description).not.toContain('Steps to Reproduce');
    expect(description).not.toContain('Expected Behaviour');
  });

  it('reports a server-side rejection', async () => {
    apiPost.mockRejectedValue({ response: { data: { error: 'Too many reports today' } } });
    renderPage();
    await fillRequired();
    await act(async () => { submitForm(); });

    await waitFor(() => expect(showError).toHaveBeenCalledWith('Too many reports today'));
    // Still on the form, with the answers intact.
    expect(screen.getByPlaceholderText('Explain exactly what happens and under what conditions...')).toBeTruthy();
  });

  it('reports a response that did not create the ticket', async () => {
    apiPost.mockResolvedValue({ data: { success: false, error: 'Category unavailable' } });
    renderPage();
    await fillRequired();
    await act(async () => { submitForm(); });

    await waitFor(() => expect(showError).toHaveBeenCalledWith('Category unavailable'));
    expect(screen.queryByText('Issue Reported')).toBeNull();
  });
});