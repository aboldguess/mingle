/**
 * Shown after we "send" a link while the server has no email set up: the link went to the
 * server log instead. Tells the person running the server exactly what to type.
 */
export function EmailOffNote() {
  return (
    <div className="small muted email-off-note">
      This server isn't sending email yet, so the link went to the server's log instead of your inbox.{' '}
      <strong>Running this server?</strong> In the Mingle folder, type <code>./mingle email links</code> to see the link,
      and <code>./mingle email setup</code> to start sending real email (step-by-step guide: <code>docs/EMAIL_SETUP.md</code>).
      Otherwise, ask whoever runs it.
    </div>
  );
}
