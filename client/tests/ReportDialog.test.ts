// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { reportDialog } from '../src/ui/ReportDialog';

const $ = <T extends HTMLElement>(selector: string): T => document.querySelector<T>(`.report-dialog ${selector}`)!;

afterEach(() => { document.body.innerHTML = ''; });

it('is a dialog around a form, not a form with that role', () => {
  reportDialog('Oskar', () => true);
  expect(document.querySelector('[role="dialog"] > form')).not.toBeNull();
  expect(document.querySelector('form[role]')).toBeNull();
});

describe('reportDialog', () => {
  it('needs a reason before it can be sent, and keeps the text when it could not go out', () => {
    const send = vi.fn(() => false);
    reportDialog('Oskar', send);
    expect($<HTMLButtonElement>('.confirm-ok').disabled).toBe(true);
    const spam = $<HTMLInputElement>('input[value="spam"]');
    spam.checked = true;
    spam.dispatchEvent(new Event('change', { bubbles: true }));
    expect($<HTMLButtonElement>('.confirm-ok').disabled).toBe(false);
    $<HTMLTextAreaElement>('textarea').value = '  gold ads ';
    document.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    expect(send).toHaveBeenCalledWith({ reason: 'spam', details: 'gold ads' });
    expect($('.report-error').hidden).toBe(false);
    expect($<HTMLTextAreaElement>('textarea').value).toContain('gold ads');

    send.mockReturnValue(true);
    document.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    expect(document.querySelector('.report-dialog')).toBeNull();
  });

  it('sends nothing on Cancel', () => {
    const send = vi.fn(() => true);
    reportDialog('Oskar', send);
    $('.confirm-cancel').click();
    expect(send).not.toHaveBeenCalled();
    expect(document.querySelector('.report-dialog')).toBeNull();
  });
});
