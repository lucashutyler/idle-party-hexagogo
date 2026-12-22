/** Open a modal overlay containing the given content. Returns the overlay element. */
export interface ModalHandle {
  overlay: HTMLDivElement;
  body: HTMLDivElement;
  close: () => void;
  /** Closes as the × does: only if `canClose` agrees. */
  requestClose: () => void;
}

export function openModal(opts: {
  title: string;
  bodyHtml: string;
  width?: string;
  onClose?: () => void;
  /** Asked before ×, Escape or a click beside the window closes it. */
  canClose?: () => boolean;
}): ModalHandle {
  const overlay = document.createElement('div');
  overlay.className = 'admin-modal-overlay';

  const modal = document.createElement('div');
  modal.className = 'admin-modal';
  if (opts.width) modal.style.maxWidth = opts.width;

  modal.innerHTML = `
    <div class="admin-modal-header">
      <h3 class="admin-modal-title">${opts.title}</h3>
      <button class="admin-modal-close" type="button" aria-label="Close">×</button>
    </div>
    <div class="admin-modal-body">${opts.bodyHtml}</div>
  `;

  overlay.appendChild(modal);
  document.body.appendChild(overlay);
  document.body.classList.add('admin-modal-open');

  const close = () => {
    window.removeEventListener('keydown', onKey);
    overlay.remove();
    document.body.classList.remove('admin-modal-open');
    opts.onClose?.();
  };

  const requestClose = () => {
    if (opts.canClose?.() ?? true) close();
  };

  overlay.addEventListener('click', (e) => {
    if (e.target === overlay) requestClose();
  });
  modal.querySelector('.admin-modal-close')?.addEventListener('click', requestClose);

  // Close on Escape
  const onKey = (e: KeyboardEvent) => {
    if (!overlay.isConnected) window.removeEventListener('keydown', onKey);
    else if (e.key === 'Escape') requestClose();
  };
  window.addEventListener('keydown', onKey);

  const body = modal.querySelector<HTMLDivElement>('.admin-modal-body')!;
  return { overlay, body, close, requestClose };
}

export function closeAllModals(): void {
  document.querySelectorAll('.admin-modal-overlay').forEach(el => el.remove());
  document.body.classList.remove('admin-modal-open');
}
