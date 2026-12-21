/* Modal — a native <dialog> opened modally: focus is trapped, Esc closes, the page behind is inert. */

import { useEffect, useRef, type ReactNode } from 'react';

export interface ModalProps {
  title: ReactNode;
  onClose: () => void;
  children: ReactNode;
  width?: number;
}

export function Modal({ title, onClose, children, width = 560 }: ModalProps) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current;
    if (d && !d.open) d.showModal();
    // showModal focuses the first focusable element (the close button); start in the first field instead
    d?.querySelector<HTMLElement>('.modal__body input, .modal__body select, .modal__body textarea')?.focus();
    return () => { if (d?.open) d.close(); };
  }, []);
  return (
    <dialog ref={ref} className="ds-v2 modal" style={{ width }}
      onCancel={(e) => { e.preventDefault(); onClose(); }}
      // a click on the backdrop lands on the dialog element itself
      onMouseDown={(e) => { if (e.target === ref.current) onClose(); }}>
      <div className="modal__head">
        <div className="modal__title">{title}</div>
        <button type="button" className="modal__x" aria-label="Close" onClick={onClose}>×</button>
      </div>
      <div className="modal__body">{children}</div>
    </dialog>
  );
}
