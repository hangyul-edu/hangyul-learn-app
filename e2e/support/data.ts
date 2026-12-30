/**
 * What the mocked API answers. Every body is checked against
 * contract/api-contract.json as it is served, so a field that is missing,
 * renamed or of another type fails the test that uses it.
 */

export const me = (over: Record<string, unknown> = {}) => ({
  user_id: "user_1",
  email: "mina@example.com",
  email_valid: true,
  name: "Mina",
  nickname: "Mina",
  phone: "+821012345678",
  phone_country: "KR",
  nationality: null,
  profile_image_type: "NONE",
  avatar_key: null,
  profile_image_url: null,
  terms_agreement_pending: false,
  phone_verification_pending: false,
  app_language: "en",
  onboarding_completed: true,
  membership: { tier: "free", is_premium: false, expires_at: null, role: "member" },
  ...over,
});

/** A profile straight after sign-up: no nickname, no onboarding yet. */
export const newMe = () => me({ nickname: null, onboarding_completed: false });

export const tokens = (over: Record<string, unknown> = {}) => ({
  access_token: "access-1",
  refresh_token: "refresh-1",
  token_type: "bearer",
  expires_in: 1800,
  user_id: "user_1",
  is_new_user: false,
  membership: { tier: "free", is_premium: false, expires_at: null, role: "member" },
  next_step: "home",
  ...over,
});

const inMinutes = (n: number) => new Date(Date.now() + n * 60_000).toISOString();

export const verification = (id: string) => ({
  verification_id: id,
  expires_at: inMinutes(3),
  resend_available_at: inMinutes(1),
});

const track = (category: string, name: string, current: number) => ({
  track_id: `track_${category}`,
  category,
  name,
  level: 2,
  goal: { target: 2, current, achieved: current >= 2 },
});

export const dashboard = (over: Record<string, unknown> = {}) => ({
  streak_days: 3,
  tracks: [track("conversation", "Conversation", 0), track("topik", "TOPIK", 0)],
  paywall_required: true,
  studied_today: true,
  ...over,
});

export const subscription = (over: Record<string, unknown> = {}) => ({
  status: "none",
  plan_id: null,
  plan_name: null,
  current_period_end: null,
  expires_at: null,
  cancel_at_period_end: false,
  trial_started: false,
  trial_available: true,
  in_trial: false,
  plan_currency: null,
  renewal_amount_cents: null,
  interval: null,
  next_billing_at: null,
  provider: null,
  coupon_backed: false,
  ...over,
});

const plan = (plan_id: string, interval: string, total: number, monthly: number) => ({
  plan_id,
  name: "Hangyul Premium",
  price_cents: total,
  promo_price_cents: null,
  new_member_price_cents: null,
  new_member_price: false,
  currency: "KRW",
  interval,
  badge: null,
  original_total_cents: total,
  current_total_cents: total,
  original_monthly_cents: monthly,
  current_monthly_cents: monthly,
  discount_percent: 0,
});

export const offers = (trialAvailable: boolean) => ({
  currency: "KRW",
  new_member: false,
  plans: [plan("plan_year", "year", 118_800, 9_900), plan("plan_month", "month", 14_900, 14_900)],
  trial: { available: trialAvailable, days: 7 },
});

export const card = {
  method_id: "pm_1",
  kind: "card",
  provider: "toss_card",
  status: "active",
  is_default: true,
  display_name: "Shinhan 1234",
  issuer: "Shinhan",
  masked_card_number: "****1234",
  card_region: "domestic",
  billing_currency: "KRW",
};

export const paymentMethods = (methods: object[]) => ({
  methods,
  registration: { currency: "KRW", card_region: "domestic" },
});

const activity = (n: number, answered: boolean) => ({
  activity_id: `act_${n}`,
  position: n,
  phase: "practice",
  review_kind: "none",
  status: answered ? "completed" : "pending",
  content_version_id: `cv_${n}`,
  bookmarked: false,
  hints_used: 0,
  answer_revealed: false,
  attempts: [],
  content: {
    answer_format: "single_choice",
    material_kind: "text",
    topik_section: "reading",
    topik_question_type: null,
    prompt: `Question number ${n}`,
    prompt_translation: null,
    content_html: `<p>Passage ${n}</p>`,
    image_url: null,
    choices: ["사과", "바나나", "포도", "딸기"],
    choice_keys: ["1", "2", "3", "4"],
    blanks: [],
  },
  reveal: null,
});

export const studySession = () => ({
  session_id: "ses_1",
  track: "topik",
  status: "active",
  current_revision: 1,
  learner_band: 2,
  topik_section: "reading",
  topik_question_type: null,
  shortfall_reason: null,
  shortfall_message: null,
  started_at: new Date().toISOString(),
  activities: [activity(1, false), activity(2, false)],
});

export const studyAttempt = (attempt_no: number, correct: boolean, current: number) => ({
  attempt_no,
  correct,
  replayed: false,
  activity_status: correct ? "completed" : "attempted",
  evidence_policy: "graded",
  reveal: correct ? { answer_key: { correct_answer: "1" }, explanations: [] } : null,
  daily_progress: { track_id: "track_topik", target: 2, current, achieved: current >= 2 },
  completed_now: correct,
  points_earned: correct ? 10 : 0,
  transcription: null,
  said_answer: null,
});

export const lesson = {
  lecture_id: "lec_1",
  track_id: "track_topik",
  course_id: "crs_1",
  series_id: "srs_1",
  title: "Ordering at a cafe",
  description: "Say what you want",
  kind: "video",
  duration_seconds: 120,
  thumbnail_url: null,
  topik_question_type: null,
  completed: false,
  started: false,
  access: "free",
};
export const series = {
  series_id: "srs_1",
  course_id: "crs_1",
  title: "Everyday Korean",
  description: "Short scenes",
  thumbnail_url: null,
  level: "beginner",
  lesson_count: 1,
  completed_lesson_count: 0,
  started: false,
  has_free_lesson: true,
};
export const courses = {
  items: [
    {
      course_id: "crs_1",
      track_id: "track_topik",
      title: "First steps",
      description: null,
      cover_image_url: null,
      lesson_count: 1,
      completed_lesson_count: 0,
      series: [series],
    },
  ],
  next_cursor: null,
  has_more: false,
};

export const quiz = (n: number) => ({
  quiz_id: `quiz_${n}`,
  question_type: "reading_multiple_choice",
  prompt: `Lesson question ${n}`,
  prompt_translation: null,
  level: 2,
  material: { kind: "text", html: null, image_url: null, audio: null },
  answer: {
    format: "single_choice",
    choices: [
      { key: "1", text: "커피" },
      { key: "2", text: "우유" },
    ],
    blanks: [],
    min_length: null,
    max_length: null,
    scoring_criteria: [],
    max_score: null,
  },
  hint: null,
  topik_section: "reading",
  topik_question_type: null,
  bookmarked: false,
  is_favorited: false,
});

export const quizAttempt = (correct: boolean) => ({
  attempt_id: "att_1",
  correct,
  writing: null,
  correct_answer: correct ? "1" : null,
  explanation: null,
  xp_earned: 0,
  points_earned: correct ? 10 : 0,
  daily_progress: null,
  completed_now: correct,
});

/** Which AI and voice features the server offers. */
export const availability = (on: boolean) => ({
  realtime_available: false,
  features: { ai_chat: on, writing_grading: on, speech: on, tts: on },
});

/** The reads behind the shell and the main screens, for a signed-in member. */
export const memberDefaults = (): Record<string, unknown> => ({
  "GET /users/me": me(),
  "GET /settings/me/language": { app_language: "en" },
  "PUT /users/me/timezone": { changed: false },
  "POST /attendance/check-in": {
    checked_in_today: true,
    consecutive_days: 3,
    last_checkin_date: "2026-12-31",
    points_awarded: 0,
  },
  "GET /dashboard/summary": dashboard(),
  "GET /speech/availability": availability(true),
  "GET /notifications/unread": { has_unread: false },
  "GET /friends/requests/received": { requests: [], count: 0 },
  "GET /subscriptions/me": subscription(),
  "GET /support/channel-talk/identity": { member_hash: "hash" },
  "GET /payment-methods": paymentMethods([]),
  "GET /billing/recovery": {
    recovery_required: false,
    can_retry_immediately: false,
    retry_blocked_reason: null,
    retry_available_at: null,
    outstanding_invoice_id: null,
    failure_class: null,
    failure_code: null,
    next_automatic_retry_at: null,
    plan_id: null,
    plan_name: null,
  },
  "GET /billing/invoices": { invoices: [], next_cursor: null },
  "GET /home-cards": { banners: [] },
  "GET /courses": courses,
  "GET /dashboard/streak": { current: 3, best: 5, total_days: 9 },
});
