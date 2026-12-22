// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from 'vitest';
import { reportDialog } from '../src/ui/ReportDialog';

const $ = <T extends HTMLElement>(selector: string): T => document.querySelector<T>(`.report-dialog ${selector}`)!;

afterEach(() => { document.body.innerHTML = ''; });

describe('reportDialog', () => {
  it('needs a reason before it can be sent', async () => {
    const result = reportDialog('Oskar');
    expect($<HTMLButtonElement>('.confirm-ok').disabled).toBe(true);
    const spam = $<HTMLInputElement>('input[value="spam"]');
    spam.checked = true;
    spam.dispatchEvent(new Event('change', { bubbles: true }));
    expect($<HTMLButtonElement>('.confirm-ok').disabled).toBe(false);
    $<HTMLTextAreaElement>('textarea').value = '  gold ads ';
    document.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    expect(await result).toEqual({ reason: 'spam', details: 'gold ads' });
    expect(document.querySelector('.report-dialog')).toBeNull();
  });

  it('sends nothing on Cancel', async () => {
    const result = reportDialog('Oskar');
    $('.confirm-cancel').click();
    expect(await result).toBeNull();
  });
});
