/**
 * Addresses of retired screens, and the screen that does their job now.
 *
 * The old Learn hub (/learn) and its screens were replaced by 맞춤 학습
 * (/recommend) and lectures, and the old billing page by the payment history
 * on 구독 관리. Their addresses still arrive from notifications sent before
 * (stored deep links, pushes already on a phone) and from bookmarks, so each
 * opens its successor rather than falling through to home.
 */
export const RETIRED_SCREENS: readonly (readonly [path: string, to: string])[] = [
  ["/learn", "/recommend"],
  ["/learn/conversation", "/recommend?track=conversation"],
  ["/learn/topik", "/recommend?track=topik"],
  ["/quiz/:quizId", "/recommend?track=topik"],
  ["/exams/*", "/recommend?track=topik"],
  ["/recommend/sentences", "/recommend?track=conversation"],
  // The AI tutor is the chatbot inside lectures.
  ["/ai", "/courses"],
  // Payment history is listed on 구독 관리.
  ["/account/billing", "/subscription"],
  // League notifications once linked /leagues/{season}/{group}, an address
  // the app never had; the league screen shows the member's current league.
  ["/leagues/*", "/league"],
];
