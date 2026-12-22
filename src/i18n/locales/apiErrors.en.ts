/**
 * English wording for the server's errors (app-authored, in the product
 * voice). Typed against the Korean reference, so it covers the same codes and
 * reasons — see apiErrors.ko.ts.
 */
import type { ApiErrorCatalog } from "./apiErrors.ko";

export const apiErrorsEn: ApiErrorCatalog = {
  codes: {
    // Generic codes — reached when nothing more specific applies.
    validation_error: "Please check what you entered.",
    not_found: "We couldn't find what you asked for.",
    conflict: "That can't be done right now. Refresh the screen and try again.",
    forbidden: "You don't have access to this.",
    unauthorized: "Please sign in again.",
    rate_limited: "Too many requests. Please try again in a moment.",
    internal_error: "Something went wrong on our end. Please try again in a moment.",
    session_store_unavailable: "Something went wrong on our end. Please try again in a moment.",

    // Sign-in, sign-up and account
    invalid_credentials: "The email or password is incorrect.",
    invalid_refresh_token: "Your sign-in has expired. Please sign in again.",
    account_inactive: "This account can't be used.",
    account_temporarily_locked: "Too many sign-in attempts. Please try again later.",
    account_recovery_on_hold:
      "For {hold_hours} hours after a phone number change, that number can't be used to reset the password. Sign in with your current password or contact support.",
    agreement_required: "Please accept all the required terms.",
    terms_agreement_required: "Please accept the required terms first.",
    user_not_found: "We couldn't find the account.",
    email_already_registered: "This email is already registered. Sign in the way you signed up.",
    phone_already_registered: "This phone number is already registered to another account.",
    phone_country_locked: "You can only change to a number from the country you signed up with.",
    nickname_already_taken: "That nickname is already taken.",
    nickname_check_required: "Please check the nickname's availability again.",
    password_mismatch: "The passwords don't match.",
    weak_password: "Use 8–64 characters with letters, numbers and a special character.",
    password_reset_token_invalid: "The password reset has timed out. Please start again.",
    "timezone.invalid": "We couldn't read your time zone.",
    "auth.reauthentication_invalid": "Your identity check has expired. Please sign in again.",
    "auth.reauthentication_required": "Sign in again to confirm it's you.",
    "auth.reauthentication_stale": "It's been a while since you confirmed it's you. Please sign in again.",
    "auth.social_identity_mismatch": "That account isn't linked to this one. Sign in with the account you use here.",
    "auth.social_nonce_mismatch": "We couldn't confirm your sign-in. Please try again.",
    "auth.social_token_invalid": "We couldn't confirm your sign-in. Please try again.",
    "auth.social_provider_not_configured": "This sign-in option isn't available right now. Please use another one.",
    "auth.social_provider_unavailable": "We couldn't reach the sign-in service. Please try again in a moment.",

    // Verification codes
    phone_verification_failed: "We couldn't confirm the phone verification. Please verify again.",
    phone_verification_expired: "The code has expired. Please request a new one.",
    phone_number_invalid: "Please check the phone number, including its country code.",
    phone_number_undeliverable: "We can't send a code to this number. Check it or enter another number.",
    social_signup_expired: "Your sign-up timed out. Please sign in again from the start.",
    email_verification_failed: "We couldn't confirm the email verification. Please verify again.",
    email_verification_expired: "The code has expired. Please request a new one.",
    verification_delivery_failed: "We couldn't send the code. Please try again in a moment.",

    // Subscription and premium
    subscription_required: "This is for premium members.",
    subscription_not_found: "You don't have an active subscription.",
    "subscription.already_active": "You're already subscribed.",
    "subscription.trial_used": "The free trial can only be used once.",
    "subscription.no_default_method": "Please add a payment method first.",
    "subscription.method_unusable": "This payment method can't be charged. Please choose another.",
    "subscription.currency_mismatch": "This payment method can't be used for this plan.",
    "subscription.currency_not_offered": "This plan isn't sold in your billing currency.",
    "subscription.plan_not_available": "This plan is no longer offered.",
    "subscription.same_plan": "You're already on this plan.",
    "subscription.unknown_plan": "We couldn't find that plan.",
    "subscription.price_changed": "The price has changed. Review the new price and try again.",
    "subscription.payment_declined":
      "The payment was declined, so your subscription didn't start. Check your payment method or try another one.",
    "subscription.invalid_state_transition": "That can't be done with your subscription as it is now.",
    "subscription.not_cancelable": "Your subscription can't be canceled right now.",
    "subscription.reactivation_not_allowed": "Your subscription can't be restarted right now.",
    "plan.invalid": "The plan details aren't valid.",

    // Payments and billing
    "payment_method.not_found": "We couldn't find the payment method.",
    "payment_method.card_declined": "The card was declined. Please try another card.",
    "payment_method.card_not_supported": "This card isn't supported. Please try another card.",
    "payment_method.invalid_card_number": "Please check the card number.",
    "payment_method.invalid_card_expiry": "Please check the card's expiry date.",
    "payment_method.invalid_card_holder": "Please check the cardholder details.",
    "payment_method.currency_mismatch": "This payment method can't be used for your subscription.",
    "payment_method.unsupported_currency": "Cards can't be registered in this currency.",
    "payment_method.registration_not_offered": "This kind of payment method can't be added.",
    "payment_method.international_card_requires_direct_registration":
      "Add international cards from the international card screen.",
    "payment_method.cannot_delete_default_while_active":
      "You can't delete your default payment method while subscribed.",
    "payment_method.intent_expired": "Card registration timed out. Please start again.",
    "payment_method.intent_not_found": "We couldn't find this card registration. Please start again.",
    "payment_method.invalid_intent_state": "This card registration can't continue. Please start again.",
    "payment_method.invalid_auth_key": "We couldn't confirm the card registration. Please start again.",
    "payment_method.invalid_return_url": "We couldn't start card registration. Please try again.",
    "payment_method.provider_not_available": "This payment method isn't available right now.",
    "payment_method.provider_not_configured": "This payment method isn't available right now.",
    "payment_method.provider_unavailable": "We couldn't reach the payment service. Please try again in a moment.",
    "payment_method.refund_refused": "We couldn't process the refund. Please contact support.",
    "billing.invoice_not_found": "We couldn't find that payment.",
    "billing.payment_not_found": "We couldn't find that payment.",
    "billing.cannot_retry_paid": "This has already been paid.",
    "billing.invoice_not_retryable": "This payment can't be retried.",
    "billing.charge_in_progress": "Your payment is being processed. Please check again in a few minutes.",
    "billing.charge_not_due": "There's nothing to pay right now.",
    "billing.retry_limit_reached": "You can't retry the payment right now. Please try again later.",
    "billing.retry_needs_new_method": "Add a different payment method, then try again.",
    "billing.key_management_unavailable": "We couldn't process the payment. Please try again in a moment.",
    "billing.payment_not_refundable": "This payment can't be refunded.",
    "billing.refund_exceeds_invoice": "The refund is more than the amount paid.",

    // Coupons
    coupon_code_invalid: "That isn't a valid coupon code.",
    coupon_not_found: "We couldn't find that coupon.",
    coupon_already_redeemed: "This coupon has already been used.",
    coupon_revoked: "This coupon is no longer valid.",
    coupon_expired: "This coupon has expired.",
    coupon_subscription_active:
      "Coupons can't be registered during a subscription. Register it after your current subscription ends.",

    // Learning sessions
    "session.not_found": "We couldn't find this lesson.",
    "session.not_active": "This lesson has already ended.",
    "session.revision_not_found": "We couldn't find this lesson. Please start again.",
    "session.activities_open": "Some questions aren't done yet. Answer or skip them before you finish.",
    "session.activity_not_found": "We couldn't find this question.",
    "session.no_audio": "This question has no audio to play.",
    "session.activity_closed": "This question is already done.",
    "session.activity_replaced": "This question is no longer part of this lesson.",
    "session.activity_withdrawn": "This question was removed because of an error. It won't be scored.",
    "session.attempts_exhausted": "You have no attempts left for this question.",
    "session.content_missing": "We couldn't load the lesson content.",
    "session.dedup_key_reused": "We couldn't process that. Please try again.",
    "session.no_eligible_content": "There's no content for your level here yet.",
    "session.no_stored_hint": "This question has no hint. Ask the tutor instead.",
    "session.ungradable": "We couldn't score that answer. Please try again.",
    "session.voice_empty": "We couldn't hear you. Please try again a little louder.",
    "session.voice_unsupported": "This question can't be answered by voice.",
    "tutor.bad_question": "Ask in 1–{max} characters.",
    "tutor.turn_limit": "You can ask the tutor up to {limit} questions here.",
    "tutor.turn_not_found": "We couldn't find that conversation.",
    "tutor.content_withdrawn": "This question was removed because of an error, so the tutor can't explain it.",
    lecture_not_watched: "Watch the whole lecture to complete it.",
    video_not_ready: "This video can't play yet. Please try again in a moment.",
    video_hosting_error: "We couldn't load the video. Please try again in a moment.",

    // Speech and audio
    "speech.no_speech": "We couldn't hear you. Speak a little louder, closer to the mic.",
    "speech.too_long": "That recording is too long. Please keep it under {seconds} {seconds|second|seconds}.",
    "speech.unsupported_audio": "We couldn't read the recording. Please record again.",
    "speech.realtime_unavailable": "Live speech recognition isn't reachable. Record and send instead.",
    "speech.session_not_found": "That speech session wasn't found. Please start again.",
    "speech.purpose_unknown": "That speech session type isn't valid.",
    "speech.transcript_not_found": "We couldn't find what you said. Please speak again.",
    "speech.transcript_used": "That answer was already submitted. Please speak again.",
    "speech.transcript_expired": "That recognition is too old. Please speak again.",
    "speech.transcript_invalid": "That recognition result isn't valid. Please speak again.",
    "speech.take_mismatch": "That recognition belongs to another recording. Please speak again.",
    "speech.take_required": "Please reload the app and speak again.",
    "speech.client_outdated": "Reload the app to use live speech recognition.",
    "speech.agent_unauthorized": "The speech recognition worker failed to authenticate.",
    "speech.agent_not_configured": "The speech recognition worker isn't configured.",
    speech_recognition_unavailable: "We couldn't recognize the recording. Please try again.",
    pronunciation_assessment_unavailable: "We can't score pronunciation right now. Please try again.",
    audio_unavailable: "The audio is being prepared. Please try again in a moment.",

    // Level assessment
    "proficiency.already_placed": "You're already at or above this level.",
    "proficiency.at_maximum": "This is the highest level. Keep practising to stay there.",
    "proficiency.audio_too_large": "The recording is too large.",
    "proficiency.bad_exam_level": "Choose TOPIK I or TOPIK II.",
    "proficiency.bad_level": "Choose a level from 1 to 10.",
    "proficiency.bad_mode": "Please choose the assessment type again.",
    "proficiency.bad_support": "Please choose the kind of help again.",
    "proficiency.bad_turn": "Choose a line to answer.",
    "proficiency.empty_answer": "Type or record an answer first.",
    "proficiency.item_not_found": "We couldn't find this question.",
    "proficiency.mock_content_unavailable": "There aren't enough questions for a mock exam yet.",
    "proficiency.mock_time_up": "Time is up for this mock exam, so answers can't change. Submit it to see your result.",
    "proficiency.no_audio": "This question has no audio.",
    "proficiency.no_delayed_check_due": "Your review check isn't due yet.",
    "proficiency.no_unseen_tasks": "There are no new assessment tasks at this level.",
    "proficiency.nothing_to_check": "There's nothing more to check at this level.",
    "proficiency.session_closed": "This assessment has ended.",
    "proficiency.session_expired": "This assessment has expired. Please start a new one.",
    "proficiency.session_not_found": "We couldn't find this assessment.",
    "proficiency.task_not_found": "We couldn't find this question.",
    "proficiency.task_submitted": "You've already submitted this.",
    "proficiency.tasks_unfinished": "Finish every question before completing.",
    "proficiency.turn_order": "Answer the lines in order.",
    "proficiency.turns_missing": "Answer every line before finishing.",
    "proficiency.voice_empty": "We couldn't hear you. Please record again.",
    "proficiency.voice_required": "This assessment needs spoken answers.",

    // AI features
    ai_content_rejected: "The AI couldn't make suitable content. Please try again.",
    "llm.content_filtered": "The AI can't respond to that. Please try something else.",
    "llm.budget_exceeded": "AI features aren't available right now. Please try again later.",
    "llm.rate_limited": "The AI is busy. Please try again in a moment.",
    "llm.quota_exceeded": "AI features aren't available right now. Please try again later.",
    "llm.empty_reply": "The AI didn't respond. Please try again.",
    "llm.provider_error": "The AI didn't respond. Please try again.",
    "llm.provider_unavailable": "The AI didn't respond. Please try again in a moment.",
    "llm.model_unavailable": "AI features aren't available right now. Please try again later.",
    "llm.not_configured": "AI features aren't available right now. Please try again later.",
    "llm.auth_failed": "AI features aren't available right now. Please try again later.",
    "llm.bad_request": "The AI didn't respond. Please try again.",
  },

  reasons: {
    // Verification
    code_incorrect: "The code is incorrect.",
    challenge_not_found: "Please request a new code.",
    resend_cooldown: "You can request a new code in {retry_after_seconds} {retry_after_seconds|second|seconds}.",
    verification_hourly_limit: "Too many verification requests. Please try again in an hour.",
    verification_daily_limit: "Too many codes were sent here today. Please try again tomorrow.",
    verification_network_limit: "Too many code requests from your network. Please try again in a little while.",
    verification_account_limit: "Too many code requests from your account. Please try again in a little while.",

    // Finding friends by phone number (contact suggestions, phone search)
    contact_lookup_daily_limit: "You've looked up a lot of phone numbers today. Please try again tomorrow.",
    contact_lookup_monthly_limit:
      "You've reached this month's limit for finding friends by phone number. Please try again later.",
    contact_lookup_device_limit: "Too many phone numbers were looked up on this device. Please try again later.",
    contact_lookup_network_limit: "Too many phone numbers were looked up from your network. Please try again later.",
    contact_lookup_locked:
      "Finding friends by phone number is paused after unusually many lookups. You can still invite friends with your link.",

    // Account
    current_password: "Your current password is incorrect.",
    no_password: "This account signs in with a social account and has no password.",
    server_reauthentication_required:
      "To delete your account, sign in again with the linked account to confirm it's you.",
    no_match_email_phone: "No account matches this email and phone number.",
    no_match_name_phone: "No account matches this name and phone number.",
    deleted: "This account was deleted.",
    suspended: "This account has been suspended. Please contact support.",
    inactive: "This account can't be used.",
    last_super_admin:
      "This is the admin portal's last super admin account, so it can't be deleted. Make another admin a super admin first.",
    provider_already_linked:
      "Your existing account already has another sign-in from this service. Sign in the way you usually do.",
    contact_recently_changed:
      "This was added to an account too recently to link a sign-in for the next 72 hours. Sign in the way you usually do.",
    nickname_characters:
      "This nickname has characters that can't be used. Remove line breaks and invisible characters.",
    image_required: "Please choose a photo.",
    image_too_large: "Photos can be up to {max_mb} MB.",
    image_type: "Only JPG, PNG, WebP and HEIC photos can be uploaded.",

    // Friends and league
    friend_self: "You can't send a friend request to yourself.",
    user_unknown: "We couldn't find that user.",
    already_friends: "You're already friends.",
    friend_request_pending: "You've already sent a friend request.",
    friend_request_incoming: "They already sent you a friend request. Accept it instead.",
    season_not_settled: "This league's results aren't in yet.",

    // Coupons
    coupon_daily_limit: "You can try up to {limit} coupon codes in 24 hours. Please try again later.",

    // Learning
    answer_required: "Please enter an answer.",
    answer_too_long: "Answers can be up to {max} characters.",
    answer_too_short: "Please write at least {min} characters.",
    audio_required: "Please record first.",
    audio_too_large: "The recording is unreadable or too large. Please record again.",
    audio_too_long: "That recording is too long. Please keep it under {seconds} {seconds|second|seconds}.",
    daily_goal_premium: "A free trial or subscription is needed to raise your daily goal.",
    lesson_incomplete: "Finish the lesson to create practice questions.",
    topik_no_writing: "TOPIK I (levels 1–2) has no writing section. Choose listening or reading.",
    listening_audio_unavailable: "There are no listening questions with audio for you right now. Try reading instead.",

    // AI
    ai_daily_limit: "You can ask up to {limit} questions today. Upgrade to Premium for unlimited questions.",
    content_blocked: "That contains something we can't send. Please change it and try again.",
    off_task_prompt:
      "That can't be used for sentence recommendations. Describe the sentences you'd like to practise (e.g. expressions I can use at university).",
    prompt_too_long: "Requests can be up to {max} characters.",
  },
};
