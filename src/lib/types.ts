import type { ImageCrop } from "./imageCrop";

/* ---- Auth ---- */
/** `terms_agreement`: an account a first social sign-in created, whose owner
 *  has not yet accepted the signup agreements (the social signup's terms step).
 *  `phone_verification`: an older social account with no phone number, which
 *  verifies one by SMS next (the number sets the billing currency). */
export type NextStep = "terms_agreement" | "phone_verification" | "profile_registration" | "onboarding" | "home" | null;
export interface Membership {
  tier: "free" | "trial" | "premium";
  is_premium: boolean;
  expires_at: string | null;
  /** Always sent; optional here only so fixtures can omit it. */
  role?: "member" | "premium" | "tester" | "admin";
}
/**
 * A first social sign-in whose email matched no account: **no account exists
 * yet** and no session is issued. The phone step (`/signup/phone`) verifies a
 * number and sends it with `signup_token` to `POST /auth/signup/social/phone`,
 * which signs in to the account holding that number or only then creates one.
 */
export interface SocialSignupPending {
  signup_token: string;
  provider: SocialProvider;
  expires_in: number;
  next_step: "phone_verification";
}
/** What a social sign-in answers: a session, or the sign-up's phone step. */
export type SocialLoginResponse = TokenResponse | SocialSignupPending;
export interface TokenResponse {
  access_token: string;
  refresh_token: string;
  token_type: string;
  expires_in: number;
  user_id: string;
  is_new_user: boolean;
  membership: Membership;
  next_step: NextStep;
}
/** The signup agreements in the API's field names (lib/signupAgreements). */
export interface AgreementsBody {
  age_consent: boolean;
  terms_accepted: boolean;
  privacy_accepted: boolean;
  third_party_accepted: boolean;
  marketing_opt_in: boolean;
  service_notification_opt_in: boolean;
  ad_notification_opt_in: boolean;
}
/** POST /auth/signup/email. */
export interface SignupBody extends AgreementsBody {
  name: string;
  email: string;
  password: string;
  confirm_password: string;
  phone: string;
  phone_country: string;
  phone_verification_token: string;
  email_verification_token: string;
}
export interface SignupResponse {
  user_id: string;
  email: string;
  requires_login: boolean;
}
export interface VerificationStart {
  verification_id: string;
  expires_at: string;
  resend_available_at: string;
}
export interface VerificationConfirm {
  verification_token: string;
}
export type SocialProvider = "google" | "apple" | "kakao" | "facebook" | "line";

/** GET /auth/account/deletion-methods — how this account confirms a deletion. */
export interface AccountDeletionMethods {
  has_password: boolean;
  providers: SocialProvider[];
  /** Providers the server can re-authenticate (POST /auth/account/reauthentication). */
  web_providers: SocialProvider[];
}

/** POST /auth/account/reauthentication: the provider sign-in page to navigate to. */
export interface AccountReauthStart {
  authorization_url: string;
}

/**
 * DELETE /auth/account body: `password` for an account that has one;
 * otherwise a provider re-authentication — the single-use, two-minute
 * `reauth_code` from the server's round trip, valid only in the session that
 * started it, plus this browser's verifier.
 */
export type AccountDeletionBody =
  | { password: string }
  | { provider: SocialProvider; reauth_code: string; client_verifier: string };

/* ---- Me / profile ---- */
export type ProfileImageType = "CUSTOM" | "AVATAR" | "NONE";
export interface Me {
  user_id: string;
  /** `null` when the account has no real address (a social sign-up whose
   *  provider gave none): shown as not registered, never as a placeholder. */
  email: string | null;
  /** `false` when `email` is an address the server no longer accepts (an
   *  older account's, e.g. `user@localhost`): it still signs in, but the
   *  member is asked to replace it (InvalidEmailBanner). Older servers don't
   *  send it. */
  email_valid?: boolean;
  name: string;
  nickname: string | null;
  phone: string | null;
  /** ISO region picked with the phone number at sign-up: the account's
   *  country, fixed (a new number keeps its calling code). Older servers
   *  don't send it. */
  phone_country?: string | null;
  /** The member's own, optional nationality (Edit Profile); never derived
   *  from the phone. */
  nationality: string | null;
  profile_image_type: ProfileImageType;
  avatar_key: string | null;
  profile_image_url: string | null;
  /** True until a social-signup account accepts the signup agreements. */
  terms_agreement_pending?: boolean;
  /** True while a social-signup account has no phone number: it verifies one
   *  by SMS (after the terms) before using the app. */
  phone_verification_pending?: boolean;
  app_language: string;
  /** True once onboarding has been submitted. Gates the daily attendance
   *  check-in so attendance is never recorded mid-onboarding. */
  onboarding_completed: boolean;
  membership: Membership;
}
/** PATCH /users/me/profile: only what changed. */
export interface ProfileUpdateBody {
  nickname?: string;
  /** From POST /users/check-nickname; required with a new `nickname`. */
  nickname_check_token?: string;
  profile_image_type?: ProfileImageType;
  avatar_key?: string | null;
  profile_image_url?: string | null;
}
/** POST /users/me/profile. */
export interface ProfileBody extends ProfileUpdateBody {
  nickname: string;
  nickname_check_token: string;
  profile_image_type: ProfileImageType;
}
/** POST /onboarding/responses: the answers of the chosen purpose's steps. */
export interface OnboardingBody {
  purpose: "conversation" | "topik";
  push_opt_in: boolean;
  speaking_level?: string | null;
  daily_sentence_goal?: number;
  topik_target?: string | null;
  daily_question_goal?: number;
}
export interface NicknameCheck {
  nickname: string;
  available: boolean;
  check_token: string | null;
  expires_at: string | null;
}

/* ---- Dashboard ---- */
export interface DashboardTrackGoal {
  target: number;
  current: number;
  achieved: boolean;
}
export interface DashboardTrack {
  track_id: string;
  category: string;
  name: string;
  level: number;
  goal: DashboardTrackGoal;
}
export interface DashboardSummary {
  streak_days: number;
  tracks: DashboardTrack[];
  paywall_required: boolean;
  /** Whether the user has done any qualifying learning today (drives the sun). */
  studied_today: boolean;
}

/** Response from POST /learning/activity — recording a qualifying view. */
export interface DailyLearningActivity {
  studied_today: boolean;
}

/* ---- Sentences ---- */
/** Answer-free descriptor of a fill-in-the-blank slot: no answer, and no
 * offset or exact length (the sentence it would index is not sent). */
export interface SentenceBlank {
  index: number;
  blank_id: string;
  /** Coarse, clamped width of the blank — never the answer's exact length. */
  display_width_em?: number | null;
  /** Leading answer characters revealed via hints so far (empty until requested). */
  revealed_text: string;
}
export interface Sentence {
  sentence_id: string;
  /** The whole sentence. Null on a fill-in-the-blank item until it is graded:
   * the server withholds it (it answers the blank) and the app fills it in
   * from the attempt's `completed_sentence`. A lecture's speaking card always
   * gets it. */
  korean: string | null;
  /** Sentence-with-blank to render (contains `___`); when null, show `korean`. */
  display_text?: string | null;
  blanks?: SentenceBlank[];
  translation: string;
  /** Null on a fill-in-the-blank item (it spells out the blank). */
  romanization?: string | null;
  bookmarked?: boolean;
}
/** Result of a fill-in-the-blank answer submission (answer revealed post-attempt). */
export interface BlankAttempt {
  attempt_id: string;
  is_correct: boolean;
  normalized_answer: string;
  transcription?: string | null;
  completed_sentence: string;
  correct_answer: string;
  /** Correct only: the learner's own words in the blank, as typed or heard —
   * an accepted variant stays the variant, never `correct_answer`. */
  said_answer?: string | null;
  points_earned: number;
  daily_progress?: SpeechAttempt["daily_progress"];
}
export interface BlankHint {
  revealed_text: string;
}
/** Whether the microphone can be streamed live (LiveKit + STT agent), and which recognizer transcribes. */
/** Which AI and voice features the server has a provider for; false means its endpoints answer 503. */
export interface FeatureAvailability {
  ai_chat: boolean;
  writing_grading: boolean;
  speech: boolean;
  /** Generated sentence audio. Recorded listening clips are not part of it. */
  tts: boolean;
}
export interface SpeechAvailability {
  realtime_available: boolean;
  /** Absent from an API that predates it. */
  features?: FeatureAvailability;
}
export interface SpeechProviderInfo {
  provider: string;
  model?: string;
  requested?: string;
  reason?: string;
  is_fallback?: boolean;
}
/** A live speech session: the LiveKit room to join and the token for it. */
export interface SpeechSessionOpened {
  session_id: string;
  room: string;
  url: string;
  token: string;
  identity: string;
  data_topic: string;
  expires_at: string;
  provider: SpeechProviderInfo;
  agent_online: boolean;
  protocol: number;
}
export interface PracticeTranscription {
  text: string;
  provider: string;
  model: string;
  latency_ms: number;
  audio_duration_ms: number;
  no_speech: boolean;
}
export interface SpeechAttempt {
  attempt_id: string;
  correct: boolean;
  transcription: string;
  pronunciation_score: number;
  feedback_code: string;
  points_earned?: number;
  tips?: string[];
  daily_progress?: { track_id: string; target: number; current: number; achieved: boolean } | null;
  /** A blank answered correctly: what the learner put in it (their words),
   * and the key's phrase — listed apart on the solved card when it differs.
   * Never sent by POST /sentences/{id}/speech-attempts: the app fills both
   * when it maps a blank or study attempt onto this shape (`blankToSpeech`,
   * `studyToSpeech`).
   * @apiContractIgnore filled in by the app */
  said_answer?: string | null;
  /** @apiContractIgnore filled in by the app */
  expected_answer?: string | null;
}
export interface SavedSentenceItem {
  sentence_id: string;
  korean: string;
  translation: string;
}
export interface SavedSentencesPage {
  items: SavedSentenceItem[];
  next_cursor: string | null;
  has_more: boolean;
  counts: { total: number; favorite: number; auto_wrong: number; both: number };
}

/** What a chat is about (POST /ai/conversations): `kind` and that kind's id. */
export interface ChatContext {
  kind: "sentence" | "quiz" | "quiz_attempt" | "speech_attempt" | "lecture";
  sentence_id?: string;
  quiz_id?: string;
  attempt_id?: string;
  speech_attempt_id?: string;
  lecture_id?: string;
  reason?: "explain_mistake" | "explain_item";
}
/** One AI chat message (POST /ai/conversations…). */
export interface ChatMessage {
  message_id: string;
  role: "user" | "assistant" | "system";
  content: string;
  created_at: string;
}

/** One TOPIK problem-type option (GET /recommendations/topik-question-types). */
export interface TopikQuestionType {
  code: string;
  section: string;
  number_label: string;
  title_en: string;
  title_ko: string;
}

/* ---- Quizzes (real shape: material + answer) ---- */
export type AnswerFormat = "single_choice" | "short_answer" | "free_response";
export interface QuizChoice {
  key: string;
  text: string;
}
export interface QuizBlank {
  label: string;
}
export interface QuizMaterial {
  kind: string;
  html: string | null;
  image_url: string | null;
  /** Present for listening questions. The server sends only `duration_ms`;
   *  the playable URL comes from `quizApi.audio` (never `url` here). */
  audio: { duration_ms: number } | null;
}
export interface QuizAnswerConfig {
  format: AnswerFormat;
  choices: QuizChoice[];
  blanks: QuizBlank[];
  /** Character limits for writing answers (free_response). */
  min_length?: number | null;
  max_length?: number | null;
  scoring_criteria?: string[];
  max_score?: number | null;
}
/** Discriminated question type the client renders on (server-derived). */
export type TopikQuestionFormat =
  | "reading_multiple_choice"
  | "listening_multiple_choice"
  | "writing_fill_blanks"
  | "writing_data_response"
  | "writing_opinion_essay";
export interface Quiz {
  quiz_id: string;
  /** Server-derived discriminator; present on all quiz payloads. */
  question_type?: TopikQuestionFormat;
  prompt: string;
  prompt_translation?: string | null;
  level: number;
  material: QuizMaterial;
  answer: QuizAnswerConfig;
  hint?: string | null;
  topik_section?: string | null;
  topik_question_type?: string | null;
  bookmarked?: boolean;
  is_favorited?: boolean;
}
/** Criteria-based grading result for a writing answer (nested under `writing`). */
export interface QuizWritingResult {
  score: number;
  max_score: number;
  grammar_issues: string[];
  suggestions: string[];
  corrected_text?: string | null;
}
/** The answer part of a quiz attempt (lib/quizAnswer). */
export interface QuizAnswerBody {
  answer?: string;
  blank_answers?: { label: string; text: string }[];
}
/** POST /quizzes/{id}/attempts. */
export interface QuizAttemptBody extends QuizAnswerBody {
  elapsed_ms?: number;
  source?: "custom" | "review" | "lecture";
  client_request_id?: string;
  learning_session_id?: string;
  review_session_id?: string;
}
export interface QuizAttemptResult {
  attempt_id: string;
  /** True/False for a graded selection question; null/absent for writing
   * (scored via `writing`). */
  correct?: boolean | null;
  /** Present for a graded writing answer — score + structured feedback. */
  writing?: QuizWritingResult | null;
  correct_answer?: string | null;
  explanation?: string | null;
  xp_earned?: number;
  points_earned?: number;
  /** Server-authoritative daily-goal snapshot after this attempt. `current` =
   * correctly-completed questions today, `target` = the daily goal. The
   * authoritative source for the session's x/N counter + progress bar. */
  daily_progress?: { target: number; current: number; achieved: boolean } | null;
  /** True only when THIS attempt newly credited the daily goal (a correct
   * custom answer not already completed). False for wrong answers, writing,
   * reviews, and duplicate correct submissions. `daily_progress.current`
   * advanced iff this is true. */
  completed_now?: boolean;
}

/* ---- Courses / Lectures ---- */
/** Lightweight lecture card returned by every list endpoint. Lectures carry
 *  no level — any user can open any lecture — and list items never include
 *  checkpoint schedules or playback positions (those come from the detail
 *  and play endpoints when a lecture is opened). */
export interface Lecture {
  lecture_id: string;
  track_id: string;
  course_id: string | null;
  /** The series it belongs to — where the player returns after the lesson. */
  series_id?: string | null;
  /** In the requested app language where the admin wrote one, else English. */
  description?: string;
  title: string;
  /** Always `video`: practice is attached to a lecture as checkpoints. */
  kind: "video";
  duration_seconds: number;
  thumbnail_url: string | null;
  topik_question_type: string | null;
  completed: boolean;
  /** True when the caller has any playback progress — drives the resume marker. */
  started: boolean;
  access: "free" | "premium";
}
/** speaking_exercise → the conversation modal; multiple_choice / short_answer → the TOPIK modal. */
export type CheckpointInteractionType = "speaking_exercise" | "multiple_choice" | "short_answer";
export interface LectureCheckpoint {
  checkpoint_id: string;
  interaction_type: CheckpointInteractionType;
  at_second: number;
}
/** GET /lectures/{id}/checkpoints/{cid}/interaction — exactly one payload is set. */
export interface CheckpointInteraction extends LectureCheckpoint {
  lecture_id: string;
  sentence: Sentence | null;
  question: Quiz | null;
}
/** Full detail from GET /lectures/{id}: adds checkpoints + caller playback. */
export interface LectureDetail extends Lecture {
  checkpoints: LectureCheckpoint[];
  /** `watched_seconds`: how much of the video the server counts as watched
   *  (its watched segments' total) — completion needs the whole duration. */
  my_playback: { last_position_seconds: number; watched_seconds: number; completed: boolean } | null;
}
export interface Course {
  course_id: string;
  track_id: string;
  title: string;
  description: string | null;
  cover_image_url: string | null;
  lesson_count: number;
  completed_lesson_count: number;
  lessons?: Lecture[];
  /** The course's series in order (COU-001's row); series without lessons are left out. */
  series?: SeriesSummary[];
}

/** A series' level as its COU-001 card shows it, set in the admin. */
export type SeriesLevel = "beginner" | "intermediate" | "advanced";

/** A series card on the course list (COU-001). */
export interface SeriesSummary {
  series_id: string;
  course_id: string;
  title: string;
  description: string;
  /** The series' own key art — the card and the COU-002 header. */
  thumbnail_url: string | null;
  /** The card's level chip; null (or absent from an older server) = no chip. */
  level?: SeriesLevel | null;
  lesson_count: number;
  completed_lesson_count: number;
  started: boolean;
  has_free_lesson: boolean;
}

/** Where 바로 학습하기 opens: the lesson watched most recently, and where it stopped. */
export interface ResumeTarget {
  lecture_id: string;
  position_seconds: number;
}

/** One series with every lesson (COU-002). */
export interface SeriesDetail extends SeriesSummary {
  track_id: string;
  course_title: string;
  lessons: Lecture[];
  resume: ResumeTarget | null;
}

/** TOPIK part/section — the canonical value used across generation + the
 *  question-type dropdown (backend `section`). */
export type TopikSection = "listening" | "reading" | "writing";

export interface Banner {
  banner_id: string;
  image_url: string;
  /** The part of the image the admin chose to show; null = centred cover. */
  image_crop?: ImageCrop | null;
  alt_text: string;
  action_url: string | null;
}

/* ---- Payment / billing ---- */
export type MethodKind = "card" | "toss_pay" | "naver_pay";
/** `toss_intl_card` = an overseas-issued card registered through the app's own form. */
export type MethodProvider = "toss_card" | "toss_intl_card" | "toss_pay" | "naver_pay";
/** Where a card was issued: `domestic` (Korean, Toss window) or `international` (app form). */
export type CardRegion = "domestic" | "international";
export interface PaymentMethod {
  method_id: string;
  kind: MethodKind;
  provider: MethodProvider;
  status: "active" | "inactive" | "revoked";
  is_default: boolean;
  display_name: string;
  issuer?: string | null;
  masked_card_number?: string | null;
  /** Cards only; null for wallets. */
  card_region?: CardRegion | null;
  /** The only currency this method can be charged in (e.g. "USD"); null = no restriction tracked. */
  billing_currency?: string | null;
}
/** The one kind of payment method a member may register: a domestic card
 *  (plus the Korean wallets) when billed in KRW — a +82 phone number — else
 *  an overseas card in `currency`. A live subscription's currency wins. */
export interface MethodRegistration {
  currency: string;
  card_region: CardRegion;
}
/** GET /payment-methods. */
export interface PaymentMethodList {
  methods: PaymentMethod[];
  registration?: MethodRegistration;
}
export interface Money {
  amount_cents: number;
  currency: string;
}
/** Stable payment failure categories the backend reports (FailureClass). */
export type PaymentFailureClass =
  | "insufficient_funds"
  | "card_expired"
  | "method_revoked"
  | "declined_generic"
  | "provider_outage"
  /** The plan's currency no longer matches the card's; no retry can fix it. */
  | "currency_mismatch"
  /** The stored billing key could not be decrypted; nothing was charged and
   *  the method must be registered again. */
  | "billing_key_unreadable"
  | "unknown";
/** Consolidated failed-automatic-payment recovery state (GET /billing/recovery). */
export interface PaymentRecovery {
  recovery_required: boolean;
  /** True when POST /billing/invoices/{id}/retry would be accepted now. */
  can_retry_immediately: boolean;
  /** Why not, when false during recovery (see lib/paymentRecovery retryBlockedKey). */
  retry_blocked_reason?: string | null;
  /** When a retry is allowed again (cooldown / daily_limit). */
  retry_available_at?: string | null;
  outstanding_invoice_id?: string | null;
  failure_class?: PaymentFailureClass | string | null;
  failure_code?: string | null;
  next_automatic_retry_at?: string | null;
  plan_id?: string | null;
  plan_name?: string | null;
}
export interface Invoice {
  invoice_id: string;
  plan_name: string;
  total: Money;
  status: string;
  period_start: string;
  period_end: string;
  paid_at: string | null;
  /** How much of `total` was paid back, in its minor units (0 = none; equal to
   *  the total once `status` is `refunded`). Older APIs omit it. */
  refunded_cents?: number;
}

/* ---- Gamification ---- */
export interface PointsBalance {
  season_points: number;
}
export interface LeaguePosition {
  season_id: string;
  tier: string;
  tier_label: string;
  dormant: boolean;
  group_id?: string | null;
  rank: number | null;
  band?: "promote" | "maintain" | "demote" | null;
  season_points: number;
  last_activity_at?: string | null;
  promote_cutoff_rank?: number | null;
  demote_cutoff_rank?: number | null;
}
export interface LeagueSeason {
  season_id: string;
  name?: string;
  timezone?: string;
  starts_at: string;
  ends_at: string;
  is_current?: boolean;
}
export interface RankingEntry {
  rank: number;
  user_id: string;
  nickname?: string | null;
  profile_image_type?: ProfileImageType;
  avatar_key?: string | null;
  profile_image_url?: string | null;
  // null on a friend-league row for someone never seated in a league.
  tier?: string | null;
  group_id?: string;
  points: number;
  outcome?: string | null;
  /** Friend league only: the medal the server awarded this row — `gold` /
   *  `silver` / `bronze` for rank 1–3 (tied ranks share one), `null` below
   *  that or without points. Drawn as sent, never derived from `rank`. */
  medal?: FriendLeagueMedal | null;
}
export type FriendLeagueMedal = "gold" | "silver" | "bronze";
export interface RankingResponse {
  season_id: string;
  group_id?: string | null;
  updated_at?: string;
  entries: RankingEntry[];
  me?: RankingEntry | null;
}

/** GET /leagues/current/rankings: no medals (those are the friend league's). */
export type LeagueRankingResponse = Omit<RankingResponse, "entries" | "me"> & {
  entries: Omit<RankingEntry, "medal">[];
  me?: Omit<RankingEntry, "medal"> | null;
};
/** GET /leagues/friends/rankings: one board, so no groups and no outcomes. */
export type FriendRankingResponse = Omit<RankingResponse, "entries" | "me" | "group_id"> & {
  entries: Omit<RankingEntry, "group_id" | "outcome">[];
  me?: Omit<RankingEntry, "group_id" | "outcome"> | null;
};

/* ---- League history (calendar-quarter grouping over weekly records) ---- */
export type LeagueQuarter = "spring" | "summer" | "fall" | "winter";
export interface LeagueHistorySeason {
  season_id: string; // e.g. "2026-spring"
  year: number;
  quarter: LeagueQuarter;
  label: string; // e.g. "2026 봄 시즌"
  starts_at: string;
  ends_at: string;
  is_current: boolean;
}
export interface LeagueHistorySeasonsResponse {
  seasons: LeagueHistorySeason[];
  default_season_id: string;
}
export interface LeagueHistoryItem {
  league_week_id: string; // weekly season id, e.g. "2026-W18"
  season_id: string; // the calendar quarter it belongs to
  week_start: string; // ISO date (Monday)
  week_end: string; // ISO date (Sunday)
  is_current: boolean;
  rank: number | null;
  points: number;
  tier: string;
  tier_label: string;
  outcome?: string | null;
}
export interface LeagueHistoryResponse {
  season: LeagueHistorySeason;
  items: LeagueHistoryItem[];
  next_cursor: string | null;
}

/* ---- My Points (per weekly-league point ledger) ---- */
export type PointsReason =
  | "attendance"
  | "attendance_streak_bonus"
  | "sentence_complete"
  | "lecture_complete"
  | "saved_sentence_review"
  | "level_up_bonus";
export interface PointTransaction {
  event_id: string;
  reason: PointsReason | string;
  amount: number;
  occurred_at: string;
  /** Safe display context: {kind, streak_days} | {item_type} | {track} | {level}. */
  detail: Record<string, unknown> | null;
}
export interface PointsHistoryResponse {
  items: PointTransaction[];
  next_cursor: string | null;
}

/* ---- League lifecycle (entry flow) ---- */
export type LeagueLifecycleState =
  | "RESULT_UNVIEWED"
  /** The member's week has ended and the server's settlement sweep has not
   *  closed it yet: no result exists, so the client polls until one does. */
  | "RESULT_SETTLING"
  | "RESULT_VIEWED_WAITING_NEXT_LEAGUE"
  | "NEW_LEAGUE_AVAILABLE_NOT_JOINED"
  | "ACTIVE_LEAGUE"
  | "WAITING_FOR_ALLOCATION"
  | "NO_ELIGIBLE_LEAGUE";
export type LeagueResultOutcome = "promoted" | "retained" | "demoted";
export interface LeagueResultSummary {
  season_id: string;
  resulting_tier: string;
  resulting_tier_label: string;
  final_rank: number | null;
  total_participants: number;
  outcome: LeagueResultOutcome;
  promote_cutoff_rank: number;
  viewed: boolean;
}
export interface LeagueLifecycleResponse {
  state: LeagueLifecycleState;
  previous_result: LeagueResultSummary | null;
  next_season_starts_at: string | null;
}
/** `GET /leagues/status`: the League screen's three reads in one. Each field
 *  is exactly what `/leagues/me`, `/leagues/current` and `/leagues/lifecycle`
 *  answer on their own; `me` is always present (a member without a seat is
 *  `dormant: true`, never missing). */
export interface LeagueStatus {
  me: LeaguePosition;
  season: LeagueSeason;
  lifecycle: LeagueLifecycleResponse;
}

/* ---- Friends ---- */
export interface Friend {
  user_id: string;
  nickname: string | null;
  profile_image_url?: string | null;
  avatar_key?: string | null;
  profile_image_type?: ProfileImageType;
}
export interface FriendRequest {
  request_id: string;
  user_id: string;
  nickname: string | null;
  profile_image_url?: string | null;
  avatar_key?: string | null;
  profile_image_type?: ProfileImageType;
  created_at?: string;
  /** Server-formatted relative label (English); the client re-formats per locale. */
  relative_time?: string;
}
export interface FriendListResponse {
  friends: Friend[];
  count: number;
}
export interface FriendRequestsResponse {
  requests: FriendRequest[];
  count: number;
}

/** The caller's relationship to a discovered user — drives the row CTA. */
export type FriendRelationship = "none" | "friends" | "request_sent" | "request_received";

/** A safe, discovery-time view of a user (phone search / recommendation / invite). */
export interface RecommendedUser {
  user_id: string;
  nickname: string | null;
  profile_image_type?: ProfileImageType;
  profile_image_url?: string | null;
  avatar_key?: string | null;
  relationship: FriendRelationship;
  /** Pending request id for request_sent (cancel) / request_received (accept). */
  request_id?: string | null;
}
export interface ContactRecommendationsResponse {
  recommendations: RecommendedUser[];
}
export interface PhoneSearchResult {
  user: RecommendedUser | null;
}
export interface FriendInvitationResponse {
  token: string;
  expires_at?: string | null;
}
export interface ResolvedInvitationResponse {
  inviter: RecommendedUser;
  is_self: boolean;
}

/* ---- Notifications ---- */
export type NotificationGroup = "learning" | "announcement" | "social";
export interface NotificationItem {
  notification_id: string;
  category: string;
  /** UI bucket the server derives from category: learning / announcement / social. */
  group: NotificationGroup;
  title: string;
  body?: string | null;
  read: boolean;
  created_at: string;
  deep_link?: string | null;
}
export interface NotificationSection {
  key?: string;
  label: string;
  items: NotificationItem[];
}

/** GET/PUT /notifications/settings. The API answers more switches than the
 *  screen shows; a save sends back the whole object it read. */
export interface NotificationSettings {
  service_notifications: boolean;
  marketing: boolean;
}

/* ---- Subscriptions ---- */
export interface Plan {
  plan_id: string;
  name: string;
  /** List (original) price for the billing interval, in cents. */
  price_cents: number;
  /** Discounted (current) price for the billing interval, in cents. Null = no
   *  discount (current === original). */
  promo_price_cents?: number | null;
  /** What new members pay instead, in cents; null = the regular price. */
  new_member_price_cents?: number | null;
  /** True when the current values below are this member's new-member price. */
  new_member_price?: boolean;
  currency?: string;
  interval: "month" | "year";
  /** The promotional ribbon on the card, by app language, written and
   *  published in the admin console; null when none is published. */
  badge?: { ko: string; en: string } | null;

  // Server-computed presentation values (see SubscriptionPlan on the backend),
  // always sent; the screen renders them as they are.
  /** List charge for one billing interval, in cents. */
  original_total_cents: number;
  /** Current (discounted) charge for one billing interval, in cents. */
  current_total_cents: number;
  /** List price per month, in cents (yearly ÷ 12). */
  original_monthly_cents: number;
  /** Current price per month, in cents (yearly ÷ 12). */
  current_monthly_cents: number;
  /** Whole-percent saving of the current price vs. the list price. */
  discount_percent: number;
}
/** POST /subscriptions/coupons/redeem — the grant a coupon code produced. */
export interface CouponRedemption {
  coupon_id: string;
  code: string;
  plan_name: string;
  duration_days: number;
  /** The pass starts at redemption: a coupon is only accepted from a member
   *  who is not subscribed (409 `coupon_subscription_active` otherwise). */
  effective_start_at: string;
  effective_end_at: string;
}
/** GET /subscriptions/offers — what the purchase screen offers this member:
 *  one plan per interval (the new-member price where it applies) and the
 *  member's one free trial, the same length on every plan. */
export interface Offers {
  /** The member's billing currency, which every plan below is priced and
   *  charged in: KRW for a +82 phone number, USD otherwise. */
  currency: string;
  plans: Plan[];
  new_member: boolean;
  trial: { available: boolean; days: number };
}
/** What the purchase screen showed for a checkout, sent so the server can
 *  refuse a stale price instead of charging it. */
export interface CheckoutQuote {
  currency?: string;
  quoted_amount_cents?: number;
}
/** GET /subscriptions/me. It carries no premium flag: derive a live
 *  subscription from `status` (lib/subscription). Premium *gating* is the
 *  dashboard's `paywall_required`, which also covers tester/admin roles. */
export interface MySubscription {
  /** Effective status, incl. the derived `trial_ending` (a trial's last 72h). */
  status: string;
  plan_id?: string | null;
  /** Display name of the plan in force; null without a plan. */
  plan_name?: string | null;
  current_period_end?: string | null;
  /** When access ends if nothing renews it. Later than current_period_end
   *  while a failed renewal is retried or in grace. */
  expires_at?: string | null;
  cancel_at_period_end?: boolean;
  /** True once this account has ever started the free trial. */
  trial_started?: boolean;
  /** Server-authoritative free-trial eligibility: one trial per person, so it
   *  is false when the person trialled on an account they withdrew before
   *  signing up again, even though this account's trial_started is false. */
  trial_available?: boolean;
  in_trial?: boolean;
  /** Currency the next renewal is billed in ("KRW" / "USD"). It follows the
   *  phone number's country from the next billing date; null without a plan. */
  plan_currency?: string | null;
  /** What each renewal charges, in minor units of `plan_currency`. */
  renewal_amount_cents?: number | null;
  interval?: "month" | "year" | null;
  next_billing_at?: string | null;
  provider?: string | null;
  /** True when the current period is covered by a coupon grant, not a payment. */
  coupon_backed?: boolean;
}
/** POST /subscriptions/cancel `reason` — the survey's choices, as the server
 *  names them. Free text for "other" goes in `reason_text`. */
export type CancellationReason = "too_expensive" | "low_usage" | "missing_features" | "using_other_service" | "other";

/* ---- Settings ---- */
export interface CategoryPref {
  category: string;
  level: number;
  max_level: number;
  daily_goal: number;
  order: number;
}
export interface LearningPreferences {
  categories: CategoryPref[];
  /** Highest daily_goal the caller may pick; null = unlimited (premium/trial/tester/admin). */
  daily_goal_limit?: number | null;
}

/* ---- Learning session finalize (POST /learning/sessions) ---- */
export interface SessionFinalizeResult {
  session_id: string;
  session_type: string;
  duration_seconds: number;
}

/* ---- Learning analytics ---- */
export interface RecQuota {
  daily_limit: number | null;
}
export interface StreakCalendarResp {
  current_streak: number;
  month: {
    year: number;
    month: number;
    days: { date: string; studied: boolean }[];
  };
}
/* ---- Learning Management dashboard ---- */
export type ManagementPeriod = "7d" | "1m" | "3m" | "1y";
export interface ManagementBucket {
  key: string;
  start_date: string;
  study_seconds: number;
  conversation_sentence_count: number;
  topik_question_count: number;
  is_current: boolean;
}
export interface ManagementStats {
  period: ManagementPeriod;
  has_any_eligible_learning_record: boolean;
  /** Conversation and TOPIK are separate metrics — the API has no combined total. */
  today: {
    study_seconds: number;
    conversation_sentence_count: number;
    topik_question_count: number;
  };
  buckets: ManagementBucket[];
}

/* ---- Attendance ---- */
/** Response of POST /attendance/check-in. `checked_in_today === true` means the
 * call was a no-op (already checked in earlier today); `false` means it recorded
 * a fresh check-in and awarded `points_awarded` points. */
export interface AttendanceCheckIn {
  checked_in_today: boolean;
  consecutive_days: number;
  last_checkin_date: string;
  points_awarded: number;
}

/** `PUT /users/me/timezone` — whether the call changed the stored zone. */
export interface TimezoneSync {
  changed: boolean;
}

/* ---- Support ---- */
export interface Faq {
  faq_id: string;
  category: string;
  /** Already localized to `locale` by the server. */
  question: string;
  answer: string;
  /** The locale actually served. Differs from the requested one when the FAQ
   *  has no translation in it and the server fell back. */
  locale: string;
}
/** Identity the client feeds to the ChannelTalk SDK: `member_hash` signs the
 * member's `user_id`. Present only when the backend has a verification secret
 * configured; otherwise the user is identified without verification. */
export interface ChannelTalkIdentity {
  member_hash: string | null;
}
/** Notice list-row shape — summary fields only (no body). Title is already
 * localized server-side to the requested language (with fallback). */
export interface NoticeSummary {
  notice_id: string;
  title: string;
  /** Locale actually served (may differ from the requested one via fallback). */
  locale: string;
  pinned?: boolean;
  published_at?: string | null;
  /** Server-managed, per-user recency flag — never derived on the client. */
  is_new?: boolean;
}

/** Notice detail — the full notice, including the localized Markdown body. */
export interface Notice extends NoticeSummary {
  /** Authored as Markdown; rendered with a safe Markdown renderer. */
  body: string;
}

/* ---- Adaptive study sessions (/study-sessions) ---- */
export type StudyTrack = "conversation" | "topik";
export interface StudyReveal {
  answer_key: {
    correct_answer?: string | null;
    korean?: string | null;
    blanks?: { index?: number; label?: string; answer?: string | null; variants?: string[] | null }[];
  } & Record<string, unknown>;
  explanations: { kind: string; choice_key: string | null; language: string; body: string }[];
}
export interface StudyActivity {
  activity_id: string;
  position: number;
  phase: string;
  review_kind: string;
  status: "pending" | "presented" | "attempted" | "completed" | "skipped" | "withdrawn" | "replaced" | string;
  content_version_id: string;
  /** In the learner's bookmarks, or will be once the answer is known (a
   * bookmark taken on an open activity is held by the server until then). */
  bookmarked: boolean;
  hints_used: number;
  answer_revealed: boolean;
  attempts: { attempt_no: number; correct: boolean | null; graded_at: string }[];
  /** Public payload — never the answer before it is allowed. */
  content: Record<string, unknown>;
  reveal: StudyReveal | null;
}
export interface StudySession {
  session_id: string;
  track: StudyTrack;
  status: "active" | "completed" | "abandoned" | "expired" | string;
  current_revision: number;
  learner_band: number;
  topik_section: string | null;
  topik_question_type: string | null;
  shortfall_reason: string | null;
  shortfall_message: { ko: string; en: string } | null;
  started_at: string;
  activities: StudyActivity[];
}
export interface StudyAttemptResult {
  attempt_no: number;
  correct: boolean | null;
  replayed: boolean;
  activity_status: string;
  evidence_policy: string;
  reveal: StudyReveal | null;
  daily_progress: { track_id: string; target: number; current: number; achieved: boolean } | null;
  completed_now: boolean;
  points_earned: number;
  /** What was heard, for a spoken answer — the stored transcript, verbatim. */
  transcription?: string | null;
  /** A correct sentence blank: the learner's own words in it (see BlankAttempt). */
  said_answer?: string | null;
}
export interface StudyCustomization {
  customization_id: string;
  status:
    | "applied"
    | "needs_clarification"
    | "rejected"
    | "conflicted"
    | "cancelled"
    | "undone"
    | "processing"
    | string;
  operation: string | null;
  fallback_step: string | null;
  unmet_constraints: string[];
  message: { ko: string; en: string } | null;
  session: StudySession;
}
export interface TutorAnswer {
  turn_id: string;
  mode: "hint_only" | "explain" | string;
  route: string;
  answer: string;
  cited_sentence: string | null;
  examples: string[];
  turns_left: number;
  replayed: boolean;
}
