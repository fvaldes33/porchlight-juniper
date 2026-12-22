/** The editor's shape before it exists (SSR, the lazy chunk loading): no jump when it arrives. */
export function BodyEditorFrame() {
  return (
    <div aria-hidden="true">
      <div className="h-10 border-b border-input bg-muted/40" />
      <div className="min-h-40" />
    </div>
  );
}
