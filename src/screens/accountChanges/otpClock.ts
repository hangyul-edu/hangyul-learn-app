import { useEffect, useState } from "react";

/**
 * The clock of a requested code: seconds left before it expires and before a
 * resend is allowed, both recomputed from the server's timestamps (so they
 * survive re-renders and backgrounding) rather than decremented blindly. It
 * stops once the code is confirmed (`token`), so no timer is left ticking.
 */
export function useOtpClock({
  vid,
  expiresAt,
  resendAt,
  token,
}: {
  vid: string | null;
  expiresAt: string | null;
  resendAt: string | null;
  token: string | null;
}) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!vid || !expiresAt || token) return;
    const tick = () => setNow(Date.now());
    // The clock was stopped since the last code: catch up at once, then every second.
    const catchUp = setTimeout(tick, 0);
    const timer = setInterval(tick, 1000);
    return () => {
      clearTimeout(catchUp);
      clearInterval(timer);
    };
  }, [vid, expiresAt, token]);

  const remaining = expiresAt ? Math.max(0, Math.floor((new Date(expiresAt).getTime() - now) / 1000)) : 0;
  const resendIn = resendAt ? Math.max(0, Math.floor((new Date(resendAt).getTime() - now) / 1000)) : 0;
  return { remaining, resendIn, expired: !!vid && remaining <= 0 && !token };
}
