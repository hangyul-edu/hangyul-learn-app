import { expect, ok, refuse, test } from "./support/app";
import {
  availability,
  dashboard,
  lesson,
  me,
  quiz,
  quizAttempt,
  series,
  studyAttempt,
  studySession,
} from "./support/data";

test("a TOPIK session from Home: wrong, right, next, the result", async ({ page, api, openSignedIn }) => {
  let done = 0;
  const attempts: Record<string, number> = {};
  api
    .on("GET /recommendations/topik-question-types", ok({ section: "reading", items: [] }))
    .on("POST /study-sessions", ok(studySession()))
    .on("POST /study-sessions/{session_id}/activities/{activity_id}/present", ok())
    .on("POST /study-sessions/{session_id}/activities/{activity_id}/attempts", ({ path, body }) => {
      attempts[path] = (attempts[path] ?? 0) + 1;
      const correct = body?.answer === "1";
      if (correct) done += 1;
      return ok(studyAttempt(attempts[path], correct, done));
    })
    .on("POST /study-sessions/{session_id}/activities/{activity_id}/tutor", refuse(503, "ai_unavailable"))
    .on("POST /study-sessions/{session_id}/complete", ok(studySession()))
    .on("POST /learning/activity", ok({ studied_today: true }, 201))
    .on("POST /learning/sessions", ok({ session_id: "ses_1", session_type: "sentence", duration_seconds: 5 }, 201))
    .on("GET /dashboard/summary", () => ok(dashboard()));
  await openSignedIn("/home");
  await page.getByRole("tab", { name: /TOPIK/ }).click();
  await page.getByRole("button", { name: "Start Now" }).click();
  const part = page.getByRole("dialog");
  await part.getByRole("radio", { name: "Reading" }).click();
  await part.getByRole("button", { name: "Start studying the Reading part" }).click();

  await expect(page).toHaveURL(/\/session\/topik$/);
  await expect(page.getByText("Question number 1")).toBeVisible();
  const submit = page.getByRole("button", { name: "Submit" });
  await expect(submit).toBeDisabled();
  await page.getByRole("radio", { name: /바나나/ }).click();
  await submit.click();
  await expect(page.getByRole("radio", { name: /바나나/ })).toHaveClass(/is-wrong/);
  await page.getByRole("radio", { name: /사과/ }).click();
  await submit.click();
  await page.getByRole("button", { name: "Next", exact: true }).click();

  await expect(page.getByText("Question number 2")).toBeVisible();
  await page.getByRole("radio", { name: /사과/ }).click();
  await submit.click();
  await page.getByRole("button", { name: "Done", exact: true }).click();
  const result = page.getByRole("dialog");
  await expect(result).toContainText("You solved 2 questions");
  await expect(result).toContainText("20");
  await result.getByRole("button", { name: "Confirm" }).click();
  await expect(page).toHaveURL(/\/home$/);
  await expect.poll(() => api.callsTo("POST /learning/sessions").length).toBe(1);
});

test("Classes: a series, its lesson, and the lesson's questions to the end", async ({ page, api, openSignedIn }) => {
  const premium = { tier: "premium", is_premium: true, expires_at: null, role: "premium" };
  api
    .on("GET /users/me", ok(me({ membership: premium })))
    .on("GET /dashboard/summary", ok(dashboard({ paywall_required: false })))
    .on(
      "GET /series/{series_id}",
      ok({ ...series, track_id: "track_topik", course_title: "First steps", lessons: [lesson], resume: null }),
    )
    .on("GET /lectures/{lecture_id}", ok({ ...lesson, checkpoints: [], my_playback: null }))
    .on("GET /lectures/{lecture_id}/play", refuse(503, "video_unavailable"))
    .on(
      "POST /lectures/{lecture_id}/practice",
      ok({ practice_set_id: "set_1", items: [quiz(1), quiz(2)], count: 2 }, 201),
    )
    .on("POST /quizzes/{quiz_id}/attempts", ({ body }) => ok(quizAttempt(body?.answer === "1"), 201))
    .on("POST /learning/activity", ok({ studied_today: true }, 201))
    .on("POST /learning/sessions", ok({ session_id: "ses_1", session_type: "lecture", duration_seconds: 5 }, 201));
  await openSignedIn("/courses");
  await page.getByRole("button", { name: /Everyday Korean/ }).click();
  await expect(page).toHaveURL(/\/series\/srs_1$/);
  await page.getByRole("button", { name: "Ordering at a cafe", exact: true }).click();
  await expect(page).toHaveURL(/\/lectures\/lec_1$/);
  await expect(page.getByText("Couldn't load the video.")).toBeVisible();

  await page.goto("/lectures/lec_1/practice");
  await page.getByRole("dialog").getByRole("button", { name: /start/ }).click(); // five questions
  for (const n of [1, 2]) {
    await expect(page.getByText(`Lesson question ${n}`)).toBeVisible();
    await page.getByRole("radio", { name: /커피/ }).click();
    await page.getByRole("button", { name: "Submit" }).click();
    await page.getByRole("button", { name: n === 1 ? "Next" : "Done", exact: true }).click();
  }
  await expect(page.getByText("Lesson question 2")).toHaveCount(0);
  expect(api.callsTo("POST /quizzes/{quiz_id}/attempts").map((c) => c.body?.source)).toEqual(["custom", "custom"]);
});

test("a failed dashboard says so and loads on retry", async ({ page, api, openSignedIn }) => {
  let down = true;
  api.on("GET /dashboard/summary", () => (down ? refuse(500, "internal_error") : ok(dashboard())));
  await openSignedIn("/home");
  const retry = page.getByRole("button", { name: /retry|again/i });
  await expect(retry).toBeVisible({ timeout: 20_000 });
  down = false;
  await retry.click();
  await expect(page.getByText("3-Day Streak")).toBeVisible();
});

test("changing the language changes the app, the account and the next launch", async ({ page, api, openSignedIn }) => {
  let language = "en";
  api
    .on("GET /users/me", () => ok(me({ app_language: language })))
    .on("PUT /settings/me/language", ({ body }) => {
      language = String(body?.app_language);
      return ok({ app_language: language });
    });
  await openSignedIn("/settings/language");
  await expect(page.getByRole("heading", { name: "Language" })).toBeVisible();
  await page.getByRole("radio", { name: /한국어/ }).click();
  await page.getByRole("button", { name: "Save language setting" }).click();
  await expect(page.locator("html")).toHaveAttribute("lang", "ko");
  await page.goto("/home");
  await expect(page.getByText("연속 학습 3일째")).toBeVisible();
});

test("with every AI and voice feature off, each kind of study still runs to its end", async ({
  page,
  api,
  openSignedIn,
}) => {
  test.setTimeout(120_000);
  const premium = { tier: "premium", is_premium: true, expires_at: null, role: "premium" };
  const text = { korean: null, romanization: null, translation: "Nice to meet you.", bookmarked: false };
  const blank = { index: 0, blank_id: "b1", display_width_em: 4, revealed_text: "" };
  const spoken = { ...text, sentence_id: "sen_1", korean: "반갑습니다.", display_text: null, blanks: [] };
  const typed = { ...text, sentence_id: "sen_2", display_text: "잘 ___ 있어요.", blanks: [blank] };
  const tracks = dashboard().tracks.map((track) => ({ ...track, level: 4 }));
  const checkpoint = { checkpoint_id: "cp_1", at_second: 5 };
  const essay = {
    ...quiz(1),
    prompt: "Write your opinion",
    topik_section: "writing",
    answer: { ...quiz(1).answer, format: "free_response", choices: [], min_length: 1, max_length: 50 },
  };
  api
    .on("GET /speech/availability", ok(availability(false)))
    .on("GET /users/me", ok(me({ membership: premium })))
    .on("GET /dashboard/summary", ok(dashboard({ paywall_required: false, tracks })))
    .on("GET /recommendations/topik-question-types", ok({ section: "reading", items: [] }))
    .on("POST /study-sessions", refuse(409, "session.no_eligible_content"))
    .on(
      "POST /recommendations/sentences",
      ok({ items: [spoken, typed], level: 2, prompt: null, quota: { daily_limit: null }, track_id: "t" }, 201),
    )
    .on(
      "POST /sentences/{sentence_id}/blank-attempts",
      ok(
        {
          attempt_id: "att_1",
          is_correct: true,
          normalized_answer: "지내고",
          correct_answer: "지내고",
          completed_sentence: "잘 지내고 있어요.",
          points_earned: 10,
          daily_progress: null,
          said_answer: null,
          transcription: null,
        },
        201,
      ),
    )
    .on("GET /lectures/{lecture_id}", ok({ ...lesson, checkpoints: [], my_playback: null }))
    .on("GET /lectures/{lecture_id}/play", refuse(409, "video_not_ready"))
    .on(
      "GET /lectures/{lecture_id}/speak-practice",
      ok({ lecture_id: "lec_1", items: [{ ...checkpoint, sentence_id: "sen_1" }] }),
    )
    .on(
      "GET /lectures/{lecture_id}/checkpoints/{checkpoint_id}/interaction",
      ok({
        ...checkpoint,
        lecture_id: "lec_1",
        interaction_type: "speaking_exercise",
        sentence: spoken,
        question: null,
      }),
    )
    .on(
      "POST /lectures/{lecture_id}/practice",
      ok({ practice_set_id: "set_1", items: [essay, quiz(2)], count: 2 }, 201),
    )
    .on("POST /quizzes/{quiz_id}/attempts", ok(quizAttempt(true), 201))
    .on("POST /learning/activity", ok({ studied_today: true }, 201))
    .on("POST /learning/sessions", ok({ session_id: "ses_1", session_type: "sentence", duration_seconds: 5 }, 201));
  api.on("POST /recommendations/questions", ({ body }) =>
    ok(
      {
        items: [quiz(1)],
        level: 4,
        quota: { daily_limit: null },
        returned_count: 1,
        section: String(body?.section),
        topik_question_type: null,
        track_id: "track_topik",
      },
      201,
    ),
  );
  const chatbot = page.getByRole("button", { name: /chatbot/i });

  // Conversation: a sentence that can only be spoken is passed, a blank is typed.
  await openSignedIn("/session/conversation");
  await expect(page.getByText(/Speaking can't be checked yet/)).toBeVisible();
  await page.getByRole("button", { name: "Next", exact: true }).click();
  await expect(page.getByText(/Please type your answer/)).toBeVisible();
  await page.getByRole("textbox", { name: "Word for the blank" }).fill("지내고");
  await page.keyboard.press("Enter");
  await page.getByRole("button", { name: "Session complete" }).click();
  await page.getByRole("button", { name: "Confirm" }).click();
  await expect(page).toHaveURL(/\/home$/);

  // TOPIK: writing is not available yet; another part runs to its result.
  await page.getByRole("tab", { name: /TOPIK/ }).click();
  await page.getByRole("button", { name: "Start Now" }).click();
  const part = page.getByRole("dialog");
  await expect(part.getByRole("radio", { name: "Writing" })).toBeDisabled();
  await expect(part.getByText("Writing isn't available yet.")).toBeVisible();
  await part.getByRole("radio", { name: "Reading" }).click();
  await part.getByRole("button", { name: "Start studying the Reading part" }).click();
  await page.getByRole("radio", { name: /커피/ }).click();
  await page.getByRole("button", { name: "Submit" }).click();
  await page.getByRole("button", { name: "Done", exact: true }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Confirm" }).click();
  await expect(page).toHaveURL(/\/home$/);

  // A lesson with no video says so, without a retry; no chatbot over it.
  await page.goto("/lectures/lec_1");
  await expect(page.getByText("This video isn't available yet.")).toBeVisible();
  await expect(chatbot).toHaveCount(0);

  // Its speaking practice ends; its writing question is passed with the text kept.
  await page.goto("/lectures/lec_1/speak");
  await expect(page.getByText("Audio isn't available yet.")).toBeVisible();
  await page.getByRole("button", { name: "Done", exact: true }).click();
  await expect(page).toHaveURL(/\/lectures\/lec_1$/);
  await page.goto("/lectures/lec_1/practice");
  await page.getByRole("dialog").getByRole("button", { name: /start/ }).click();
  const answer = page.getByRole("textbox");
  await answer.fill("제 생각은");
  await expect(page.getByText(/Writing can't be scored yet/)).toBeVisible();
  await expect(answer).toHaveValue("제 생각은");
  await expect(chatbot).toHaveCount(0);
  await page.getByRole("button", { name: "Next", exact: true }).click();
  await page.getByRole("radio", { name: /커피/ }).click();
  await page.getByRole("button", { name: "Submit" }).click();
  await page.getByRole("button", { name: "Done", exact: true }).click();
  await expect(page).toHaveURL(/\/lectures\/lec_1$/);
  expect(api.callsTo("POST /quizzes/{quiz_id}/attempts")).toHaveLength(2);
});
