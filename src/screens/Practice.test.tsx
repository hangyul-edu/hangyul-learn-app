import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter, Route, Routes } from "react-router-dom";

const { start, lecture, audio, recordActivity, toastError } = vi.hoisted(() => ({
  toastError: vi.fn(),
  start: vi.fn(),
  lecture: vi.fn(),
  audio: vi.fn(),
  recordActivity: vi.fn(),
}));
// Signed in, the profile not loaded yet: access is left to the server.
vi.mock("../hooks/auth", () => ({ useAuth: () => ({ me: null }) }));
vi.mock("../api/endpoints", () => ({
  practiceApi: { start },
  learnApi: { lecture, recordActivity },
  quizApi: { audio, attempt: vi.fn(), bookmark: vi.fn(), unbookmark: vi.fn() },
}));
vi.mock("../hooks/toast", () => ({ useToast: () => ({ error: toastError, success: vi.fn(), show: vi.fn() }) }));

import { Practice } from "./Practice";
import { InLanguage } from "../test/InLanguage";
import { ApiError } from "../lib/http";

/** A listening question as the server sends it: the clip has no URL. */
const LISTENING = {
  quiz_id: "q1",
  prompt: "들은 내용과 같은 것을 고르십시오.",
  level: 3,
  topik_section: "listening",
  material: { kind: "audio", html: null, image_url: null, audio: { duration_ms: 12000 } },
  answer: { format: "single_choice", choices: [{ key: "1", text: "하나" }], blanks: [] },
};

beforeEach(() => {
  vi.clearAllMocks();
  lecture.mockResolvedValue({ lecture_id: "L1", title: "강의" });
  recordActivity.mockResolvedValue({});
  start.mockResolvedValue({ practice_set_id: "ps1", items: [LISTENING], count: 1 });
  audio.mockResolvedValue({ url: "https://cdn.example/clip.mp3" });
});

describe("Practice — listening clip", () => {
  it("fetches the signed clip URL on play", async () => {
    // Regression: the player read material.audio.url, which the server never
    // sends, so listening practice had no audio at all.
    render(
      <InLanguage language="ko">
        <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
          <MemoryRouter initialEntries={["/lectures/L1/practice"]}>
            <Routes>
              <Route path="/lectures/:lectureId/practice" element={<Practice />} />
            </Routes>
          </MemoryRouter>
        </QueryClientProvider>
      </InLanguage>,
    );
    await userEvent.click(await screen.findByRole("button", { name: "시작할게요!" }));
    await userEvent.click(await screen.findByRole("button", { name: "듣기 재생" }));
    await waitFor(() => expect(audio).toHaveBeenCalledWith("q1"));
    await waitFor(() =>
      expect(document.querySelector("audio")?.getAttribute("src")).toBe("https://cdn.example/clip.mp3"),
    );
  });
});

describe("Practice — writing below TOPIK II", () => {
  it("says writing starts at level 3 and goes back to the lesson", async () => {
    start.mockRejectedValue(
      new ApiError(422, "validation_error", "TOPIK I has no writing", { reason: "topik_no_writing" }),
    );
    render(
      <InLanguage language="ko">
        <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
          <MemoryRouter initialEntries={["/lectures/L1/practice"]}>
            <Routes>
              <Route path="/lectures/:lectureId/practice" element={<Practice />} />
              <Route path="/lectures/:lectureId" element={<p>lesson page</p>} />
            </Routes>
          </MemoryRouter>
        </QueryClientProvider>
      </InLanguage>,
    );
    await userEvent.click(await screen.findByRole("button", { name: "시작할게요!" }));
    expect(await screen.findByText("lesson page")).toBeInTheDocument();
    expect(toastError).toHaveBeenCalledWith(
      "쓰기 연습은 TOPIK 3급부터 할 수 있어요. TOPIK I(1~2급)에는 쓰기 영역이 없어요.",
    );
  });
});

describe("Practice — a listening lesson", () => {
  it("goes back to the lesson instead of leaving the count picker refusing every count", async () => {
    start.mockRejectedValue(
      new ApiError(422, "validation_error", "Listening practice needs audio", {
        reason: "listening_audio_unavailable",
      }),
    );
    render(
      <InLanguage language="ko">
        <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
          <MemoryRouter initialEntries={["/lectures/L1/practice"]}>
            <Routes>
              <Route path="/lectures/:lectureId/practice" element={<Practice />} />
              <Route path="/lectures/:lectureId" element={<p>lesson page</p>} />
            </Routes>
          </MemoryRouter>
        </QueryClientProvider>
      </InLanguage>,
    );
    await userEvent.click(await screen.findByRole("button", { name: "시작할게요!" }));
    expect(await screen.findByText("lesson page")).toBeInTheDocument();
    expect(toastError).toHaveBeenCalledTimes(1);
  });
});

describe("Practice — a lesson not watched to the end", () => {
  it("says to finish the lesson and goes back to it instead of refusing every count", async () => {
    // The server makes practice only for a completed lesson (403, reason
    // lesson_incomplete); the series page offers the notebook on every
    // TOPIK lesson, finished or not.
    start.mockRejectedValue(
      new ApiError(403, "forbidden", "Complete the lesson first", { reason: "lesson_incomplete" }),
    );
    render(
      <InLanguage language="ko">
        <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
          <MemoryRouter initialEntries={["/lectures/L1/practice"]}>
            <Routes>
              <Route path="/lectures/:lectureId/practice" element={<Practice />} />
              <Route path="/lectures/:lectureId" element={<p>lesson page</p>} />
            </Routes>
          </MemoryRouter>
        </QueryClientProvider>
      </InLanguage>,
    );
    await userEvent.click(await screen.findByRole("button", { name: "시작할게요!" }));
    expect(await screen.findByText("lesson page")).toBeInTheDocument();
    expect(toastError).toHaveBeenCalledWith("강의를 마친 뒤에 연습 문제를 만들 수 있어요.");
  });
});
