import React, { useEffect, useRef } from 'react';

export function ReasonField() {
  return <label>Reason for change<textarea name="reason" minLength={3} maxLength={300} rows={2} required
    placeholder="Describe the scheduling reason" /></label>;
}

export function ChangeReason({ message, pending, onConfirm, onCancel }) {
  const heading = useRef(null);
  useEffect(() => { heading.current?.focus(); }, []);
  return <section className="panel impact-preview" aria-labelledby="reason-heading">
    <div>
      <h2 id="reason-heading" ref={heading} tabIndex={-1}>{message}</h2>
      <p className="muted">Your reason will appear in the change history.</p>
    </div>
    <form className="editor-form" onSubmit={event => {
      event.preventDefault();
      const reason = new FormData(event.currentTarget).get('reason').trim();
      onConfirm(reason);
    }}>
      <fieldset className="change-fields" disabled={pending}>
        <ReasonField />
        <div className="editor-actions">
          <button type="button" className="secondary" onClick={onCancel}>Cancel</button>
          <button type="submit">Confirm change</button>
        </div>
      </fieldset>
    </form>
  </section>;
}
