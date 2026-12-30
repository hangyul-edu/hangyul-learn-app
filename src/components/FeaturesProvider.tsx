import { useEffect, useMemo, type ReactNode } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { speechApi } from "../api/endpoints";
import { QUERY_KEYS } from "../api/queries";
import { useAuth } from "../hooks/auth";
import { ALL_FEATURES, FeaturesContext } from "../hooks/features";
import { onFeatureUnavailable } from "../lib/http";

const HOUR_MS = 60 * 60_000;

/**
 * Reads which AI and voice features this server offers, once per sign-in, and
 * again when the app comes back to the front, after an hour, and when an
 * endpoint answers that its feature is off.
 */
export function FeaturesProvider({ children }: { children: ReactNode }) {
  const signedIn = useAuth().status === "signed-in";
  const qc = useQueryClient();
  const { data } = useQuery({
    queryKey: QUERY_KEYS.features,
    queryFn: speechApi.availability,
    enabled: signedIn,
    staleTime: HOUR_MS,
    refetchInterval: HOUR_MS,
    refetchOnWindowFocus: "always",
  });
  useEffect(() => onFeatureUnavailable(() => void qc.invalidateQueries({ queryKey: QUERY_KEYS.features })), [qc]);

  const features = useMemo(() => ({ ...ALL_FEATURES, ...data?.features }), [data]);
  return <FeaturesContext.Provider value={features}>{children}</FeaturesContext.Provider>;
}
