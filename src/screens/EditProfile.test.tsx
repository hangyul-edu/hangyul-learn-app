import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { RouterProvider, createMemoryRouter } from "react-router-dom";
import { InLanguage } from "../test/InLanguage";
import { ToastProvider } from "../hooks/ToastProvider";
import type { Me } from "../lib/types";

/* ------------------------------ mocks ---------------------------------- */
const setMe = vi.fn();
const mockMe: Me = {
  user_id: "u1",
  email: "a@b.co",
  name: "홍길동",
  nickname: "곰돌이",
  phone: null,
  nationality: null,
  profile_image_type: "NONE",
  avatar_key: null,
  profile_image_url: null,
  app_language: "ko",
  onboarding_completed: true,
  membership: { tier: "free", is_premium: false, expires_at: null },
};
vi.mock("../hooks/auth", () => ({ useAuth: () => ({ me: mockMe, setMe }) }));
vi.mock("../api/endpoints", () => ({
  userApi: {
    checkNickname: vi.fn(),
    uploadImage: vi.fn(),
    updateProfile: vi.fn(),
    updateNationality: vi.fn(),
  },
}));

import { userApi } from "../api/endpoints";
import { EditProfile } from "./EditProfile";

const api = userApi as unknown as Record<string, ReturnType<typeof vi.fn>>;

function renderEdit() {
  const router = createMemoryRouter(
    [
      // Edit Profile is reached from the More/Profile page and leaves back to it.
      { path: "/profile", element: <div>PROFILE_SCREEN</div> },
      { path: "/edit", element: <EditProfile /> },
    ],
    { initialEntries: ["/profile", "/edit"], initialIndex: 1 },
  );
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  render(
    // Assertions below are written against the Korean design frames.
    <InLanguage language="ko">
      <QueryClientProvider client={qc}>
        <ToastProvider>
          <RouterProvider router={router} />
        </ToastProvider>
      </QueryClientProvider>
    </InLanguage>,
  );
}

const backBtn = () => screen.getByRole("button", { name: "뒤로 가기" });
const modal = () => screen.queryByRole("alertdialog");

beforeEach(() => vi.clearAllMocks());

/* ------------------------------ tests ---------------------------------- */
describe("EditProfile unsaved-changes guard", () => {
  it("leaves immediately when there are no changes", async () => {
    renderEdit();
    await userEvent.click(backBtn());
    expect(await screen.findByText("PROFILE_SCREEN")).toBeInTheDocument();
    expect(modal()).not.toBeInTheDocument();
  });

  it("shows the confirmation modal (correct copy) when leaving with a nickname change", async () => {
    renderEdit();
    const input = screen.getByLabelText("닉네임");
    await userEvent.type(input, "2"); // 곰돌이 → 곰돌이2
    await userEvent.click(backBtn());
    const dlg = await screen.findByRole("alertdialog");
    expect(dlg).toBeInTheDocument();
    expect(screen.getByText("프로필 변경을 종료할까요?")).toBeInTheDocument();
    expect(screen.getByText("저장하지 않고 나가면 변경사항이 사라져요")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "취소" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "나가기" })).toBeInTheDocument();
    expect(screen.queryByText("PROFILE_SCREEN")).not.toBeInTheDocument();
  });

  it("취소 keeps the user on the screen with edits intact", async () => {
    renderEdit();
    const input = screen.getByLabelText("닉네임") as HTMLInputElement;
    await userEvent.type(input, "2");
    await userEvent.click(backBtn());
    await screen.findByRole("alertdialog");
    await userEvent.click(screen.getByRole("button", { name: "취소" }));
    await waitFor(() => expect(modal()).not.toBeInTheDocument());
    expect(screen.queryByText("PROFILE_SCREEN")).not.toBeInTheDocument();
    expect(input.value).toBe("곰돌이2"); // edits preserved
  });

  it("나가기 discards changes and navigates away", async () => {
    renderEdit();
    await userEvent.type(screen.getByLabelText("닉네임"), "2");
    await userEvent.click(backBtn());
    await screen.findByRole("alertdialog");
    await userEvent.click(screen.getByRole("button", { name: "나가기" }));
    expect(await screen.findByText("PROFILE_SCREEN")).toBeInTheDocument();
  });

  it("reverting a change back to the original clears the dirty state", async () => {
    renderEdit();
    const input = screen.getByLabelText("닉네임");
    await userEvent.type(input, "2");
    await userEvent.type(input, "{backspace}"); // back to 곰돌이
    await userEvent.click(backBtn());
    expect(await screen.findByText("PROFILE_SCREEN")).toBeInTheDocument();
    expect(modal()).not.toBeInTheDocument();
  });

  it("selecting a default character makes the screen dirty", async () => {
    renderEdit();
    const chars = screen.getAllByRole("radio");
    await userEvent.click(chars[0]);
    await userEvent.click(backBtn());
    expect(await screen.findByRole("alertdialog")).toBeInTheDocument();
  });

  it("does not prompt after a successful save", async () => {
    api.updateProfile.mockResolvedValue({ ...mockMe });
    renderEdit();
    // A character change enables Save without a nickname re-check.
    await userEvent.click(screen.getAllByRole("radio")[0]);
    await userEvent.click(screen.getByRole("button", { name: "저장하기" }));
    await waitFor(() => expect(api.updateProfile).toHaveBeenCalledTimes(1));
    // AME-006 (2231:24627) confirms the save with a modal; navigation happens
    // when the user acknowledges it, so the unsaved-changes guard must not fire
    // either before or after that.
    expect(await screen.findByText("프로필이 변경됐습니다")).toBeInTheDocument();
    expect(modal()).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "확인" }));
    expect(await screen.findByText("PROFILE_SCREEN")).toBeInTheDocument();
    expect(modal()).not.toBeInTheDocument();
  });
});

describe("EditProfile nickname limit", () => {
  const EMOJI = "\u{1F600}"; // one code point, two UTF-16 units
  const LEGACY = "오래된닉네임".repeat(5) + "abcdefghij"; // 40: the portal's old limit
  const saved = mockMe.nickname;
  const input = () => screen.getByLabelText("닉네임") as HTMLInputElement;
  const save = () => document.querySelector<HTMLButtonElement>(".setupp__submit")!;
  const checkBtn = () => screen.getByRole("button", { name: "닉네임 변경 확인" });

  afterEach(() => {
    mockMe.nickname = saved;
  });

  async function replaceWith(value: string) {
    await userEvent.clear(input());
    await userEvent.click(input());
    await userEvent.paste(value);
  }

  it("carries no maxLength, which would count an emoji twice", () => {
    renderEdit();
    expect(input()).not.toHaveAttribute("maxLength");
  });

  it.each([
    ["ascii", "n"],
    ["korean", "가"],
    ["astral", EMOJI],
  ])("saves 20 characters and refuses 21, paste kept whole: %s", async (_, unit) => {
    api.checkNickname.mockResolvedValue({ available: true, check_token: "tok" });
    api.updateProfile.mockResolvedValue(mockMe);
    renderEdit();

    await replaceWith(unit.repeat(21));
    expect(input()).toHaveValue(unit.repeat(21));
    expect(screen.getByText("20자 이하로 입력해 주세요.")).toBeInTheDocument();
    expect(checkBtn()).toBeDisabled();
    expect(save()).toBeDisabled();
    expect(api.checkNickname).not.toHaveBeenCalled();

    await replaceWith(unit.repeat(20));
    expect(screen.queryByText("20자 이하로 입력해 주세요.")).not.toBeInTheDocument();
    await userEvent.click(checkBtn());
    await screen.findByText("사용가능한 닉네임입니다.");
    expect(api.checkNickname).toHaveBeenCalledWith(unit.repeat(20));
    await userEvent.click(save());
    await waitFor(() =>
      expect(api.updateProfile).toHaveBeenCalledWith(
        expect.objectContaining({ nickname: unit.repeat(20), nickname_check_token: "tok" }),
      ),
    );
  });

  it("loads a nickname over the limit whole and saves another change without it", async () => {
    mockMe.nickname = LEGACY;
    api.updateProfile.mockResolvedValue(mockMe);
    renderEdit();
    expect(input()).toHaveValue(LEGACY);
    expect(screen.queryByText("20자 이하로 입력해 주세요.")).not.toBeInTheDocument();

    await userEvent.click(screen.getByRole("radio", { name: "초록 학사모 귤 캐릭터" }));
    expect(save()).toBeEnabled();
    await userEvent.click(save());
    await waitFor(() => expect(api.updateProfile).toHaveBeenCalledTimes(1));
    expect(api.updateProfile.mock.calls[0][0]).not.toHaveProperty("nickname");
  });

  it("says a nickname over the limit is the current one, without asking the server", async () => {
    mockMe.nickname = LEGACY;
    renderEdit();
    await userEvent.click(checkBtn());
    expect(screen.getByText("현재 사용 중인 닉네임이에요.")).toBeInTheDocument();
    expect(api.checkNickname).not.toHaveBeenCalled();
  });

  it("holds an edit of a nickname over the limit to the limit, and undoing it clears that", async () => {
    mockMe.nickname = LEGACY;
    renderEdit();
    await userEvent.type(input(), "{Backspace}");
    expect(screen.getByText("20자 이하로 입력해 주세요.")).toBeInTheDocument();
    expect(save()).toBeDisabled();
    await userEvent.type(input(), "j");
    expect(screen.queryByText("20자 이하로 입력해 주세요.")).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole("radio", { name: "초록 학사모 귤 캐릭터" }));
    expect(save()).toBeEnabled();
  });

  it("does not take a decomposed copy of the saved nickname for a change", async () => {
    mockMe.nickname = "곰돌이";
    renderEdit();
    await replaceWith("곰돌이".normalize("NFD"));
    await userEvent.click(checkBtn());
    expect(screen.getByText("현재 사용 중인 닉네임이에요.")).toBeInTheDocument();
  });
});

describe("EditProfile nickname check", () => {
  it("ignores a check that answers for a nickname edited since", async () => {
    // Regression: a late "available" for the OLD value still armed Save with a
    // token the server binds to that old nickname, so saving then failed.
    let answer!: (v: unknown) => void;
    api.checkNickname.mockReturnValue(new Promise((r) => (answer = r)));
    renderEdit();
    const input = screen.getByLabelText("닉네임");
    await userEvent.type(input, "2"); // 곰돌이2
    await userEvent.click(screen.getByRole("button", { name: "닉네임 변경 확인" }));
    await userEvent.type(input, "3"); // 곰돌이23 — edited mid-check
    answer({ nickname: "곰돌이2", available: true, check_token: "tok-old" });

    await waitFor(() => expect(screen.getByRole("button", { name: "닉네임 변경 확인" })).toBeEnabled());
    expect(screen.queryByText("사용가능한 닉네임입니다.")).not.toBeInTheDocument();
    expect(document.querySelector<HTMLButtonElement>(".setupp__submit")).toBeDisabled();
  });
});

describe("EditProfile nationality", () => {
  // The member's own, optional answer — saved on its own endpoint, apart
  // from the phone number's country.
  const saveBtn = () => document.querySelector<HTMLButtonElement>(".setupp__submit")!;

  beforeEach(() => {
    mockMe.nickname = "곰돌이";
    mockMe.phone = "+821012345678";
    mockMe.phone_country = "KR";
    mockMe.nationality = null;
  });
  afterEach(() => {
    mockMe.phone = null;
    delete mockMe.phone_country;
    mockMe.nationality = null;
  });

  it("picks a nationality and saves only it, with PATCH /users/me", async () => {
    api.updateNationality.mockResolvedValue({ ...mockMe, nationality: "JP" });
    renderEdit();
    expect(screen.getByText("국적 (선택)")).toBeInTheDocument();
    expect(saveBtn()).toBeDisabled();
    await userEvent.click(screen.getByRole("button", { name: "국가 선택, 현재 선택 안 함" }));
    // The nationality list has no calling codes: it is not a phone picker.
    expect(document.querySelector(".country-select__dial")).toBeNull();
    await userEvent.type(screen.getByRole("searchbox", { name: "국가명 또는 국가번호 검색" }), "일본");
    await userEvent.click(screen.getByRole("button", { name: /일본/ }));
    expect(screen.getByText("일본")).toBeInTheDocument();

    expect(saveBtn()).toBeEnabled();
    await userEvent.click(saveBtn());
    await waitFor(() => expect(api.updateNationality).toHaveBeenCalledWith("JP"));
    expect(api.updateProfile).not.toHaveBeenCalled();
    expect(setMe).toHaveBeenCalledWith(expect.objectContaining({ nationality: "JP", phone_country: "KR" }));
    expect(await screen.findByText("프로필이 변경됐습니다")).toBeInTheDocument();
  });

  it("clears a nationality with null", async () => {
    mockMe.nationality = "US";
    api.updateNationality.mockResolvedValue({ ...mockMe, nationality: null });
    renderEdit();
    expect(screen.getByText("미국")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "국적 지우기" }));
    expect(screen.getByRole("button", { name: "국가 선택, 현재 선택 안 함" })).toBeInTheDocument();
    await userEvent.click(saveBtn());
    await waitFor(() => expect(api.updateNationality).toHaveBeenCalledWith(null));
    expect(api.updateProfile).not.toHaveBeenCalled();
  });

  it("counts as an unsaved change", async () => {
    mockMe.nationality = "US";
    renderEdit();
    await userEvent.click(screen.getByRole("button", { name: "국적 지우기" }));
    await userEvent.click(backBtn());
    expect(await screen.findByRole("alertdialog")).toBeInTheDocument();
  });
});
