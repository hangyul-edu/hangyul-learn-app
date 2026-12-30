import { createContext, useContext } from "react";
import type { FeatureAvailability } from "../lib/types";

/** What an API that does not say (an older one, or a failed request) is taken to offer. */
export const ALL_FEATURES: FeatureAvailability = { ai_chat: true, writing_grading: true, speech: true, tts: true };

/** Filled by components/FeaturesProvider; without one, everything is available. */
export const FeaturesContext = createContext<FeatureAvailability>(ALL_FEATURES);

/**
 * Which AI and voice features the server can serve at all. A screen offers no
 * control for one that is off — it could only fail — and keeps another way
 * through the exercise.
 */
export function useFeatures(): FeatureAvailability {
  return useContext(FeaturesContext);
}
