import { LockScreen } from "./lock-screen";

/** The caregiver PIN screen (no caregiver content, ever). */
export function CaregiverLock({
  error,
  action = "/caregiver",
  next,
  turnstileSiteKey,
}: {
  error?: string;
  action?: string;
  next?: string;
  turnstileSiteKey?: string | null;
}) {
  return (
    <LockScreen
      title="Caregiver guide"
      description="Emergency contacts, kids' routines and house details. Enter the code we gave you to continue."
      action={action}
      next={next}
      error={error}
      turnstileSiteKey={turnstileSiteKey}
    />
  );
}
