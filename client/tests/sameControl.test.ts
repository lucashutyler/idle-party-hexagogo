import { beforeEach, describe, expect, it } from 'vitest';
import { setHtml } from '../src/ui/render';

describe('focus across a repaint', () => {
  let root: HTMLElement;
  beforeEach(() => {
    document.body.innerHTML = '<div id="root"></div>';
    root = document.getElementById('root')!;
  });

  const paint = (html: string, focus?: string) => {
    setHtml(root, html);
    if (focus) root.querySelector<HTMLElement>(focus)!.focus();
  };

  it('stays on the same control when its row changes and moves', () => {
    paint('<button data-id="1">One</button><button data-id="2">Two</button>', '[data-id="2"]');
    paint('<button data-id="2">Two, ready</button><button data-id="1">One</button>');
    expect((document.activeElement as HTMLElement).dataset.id).toBe('2');
  });

  it('tells plain buttons apart by their words', () => {
    paint('<button>Buy</button><button>Sell</button>', 'button:last-child');
    paint('<p>5 gold</p><button>Buy</button><button>Sell</button>');
    expect(document.activeElement?.textContent).toBe('Sell');
  });

  it('never lands on another control when that one has gone', () => {
    paint('<button>Buy</button><button>Sell</button>', 'button:last-child');
    paint('<button>Buy</button>');
    expect(document.activeElement).toBe(document.body);
  });
});
