import { lazy, Suspense } from "react";
import type { ReactNode } from "react";
import {
  createBrowserRouter,
  createRoutesFromElements,
  Navigate,
  Outlet,
  Route,
  RouterProvider,
  useLocation,
} from "react-router-dom";
import { useAuth } from "./hooks/auth";
import { useAccountLanguage } from "./hooks/useAccountLanguage";
import { AppShell } from "./components/layout/AppShell";
import { ScreenFallback } from "./components/layout/ScreenFallback";
import { FriendRequestGate } from "./components/social/FriendRequestGate";
import { RealtimeSync } from "./components/RealtimeSync";
import { AttendanceGate } from "./components/AttendanceGate";
import { useDeviceTimezoneSync } from "./hooks/useDeviceTimezoneSync";
import { OfflineGate, OfflineScreen } from "./components/OfflineScreen";
import { loadStoredLanguage } from "./lib/language";
import { LINE_EMAIL_CONSENT_PATH, SOCIAL_PHONE_PATH, SOCIAL_TERMS_PATH, nextSetupPath } from "./hooks/loginFlow";
import { SOCIAL_SIGNUP_PHONE_PATH } from "./hooks/socialSignup";

// Loaded with the app: the shell and the screens a launch paints first.
import { Splash } from "./screens/Splash";
import { Welcome } from "./screens/Welcome";
import { Login } from "./screens/Login";
import { Home } from "./screens/Home";
import { LanguagePicker } from "./screens/LanguagePicker";

/*
 * Every other screen is fetched when first opened (React.lazy), so a launch
 * downloads the shell and its first screen rather than the whole app, and a
 * library only one screen needs (phone-number metadata, the policy texts,
 * the video and voice stacks) travels with that screen. The router starts
 * each navigation as a transition, so the screen on show stays until the
 * next one's code is in; <ScreenFallback> only covers a cold open of a lazy
 * address. The bottom-nav tabs are fetched ahead on idle (AppShell).
 */
const AuthComplete = lazy(() => import("./screens/AuthComplete").then((m) => ({ default: m.AuthComplete })));
const Signup = lazy(() => import("./screens/Signup").then((m) => ({ default: m.Signup })));
const Forgot = lazy(() => import("./screens/Forgot").then((m) => ({ default: m.Forgot })));
const SetupProfile = lazy(() => import("./screens/SetupProfile").then((m) => ({ default: m.SetupProfile })));
const Onboarding = lazy(() => import("./screens/Onboarding").then((m) => ({ default: m.Onboarding })));
const Saved = lazy(() => import("./screens/Saved").then((m) => ({ default: m.Saved })));
const League = lazy(() => import("./screens/League").then((m) => ({ default: m.League })));
const LeagueHistory = lazy(() => import("./screens/LeagueHistory").then((m) => ({ default: m.LeagueHistory })));
const LeagueResult = lazy(() => import("./screens/LeagueResult").then((m) => ({ default: m.LeagueResult })));
const Social = lazy(() => import("./screens/Social").then((m) => ({ default: m.Social })));
const InviteLanding = lazy(() => import("./screens/InviteLanding").then((m) => ({ default: m.InviteLanding })));
const Notifications = lazy(() => import("./screens/Notifications").then((m) => ({ default: m.Notifications })));
const Subscription = lazy(() => import("./screens/Subscription").then((m) => ({ default: m.Subscription })));
const SubscriptionPurchase = lazy(() =>
  import("./screens/SubscriptionPurchase").then((m) => ({ default: m.SubscriptionPurchase })),
);
const Profile = lazy(() => import("./screens/Profile").then((m) => ({ default: m.Profile })));
const EditProfile = lazy(() => import("./screens/EditProfile").then((m) => ({ default: m.EditProfile })));
const Settings = lazy(() => import("./screens/Settings").then((m) => ({ default: m.Settings })));
const LanguageSettings = lazy(() =>
  import("./screens/LanguageSettings").then((m) => ({ default: m.LanguageSettings })),
);
const Account = lazy(() => import("./screens/Account").then((m) => ({ default: m.Account })));
const ChangePassword = lazy(() => import("./screens/AccountChanges").then((m) => ({ default: m.ChangePassword })));
const ChangePhone = lazy(() => import("./screens/AccountChanges").then((m) => ({ default: m.ChangePhone })));
const ChangeEmail = lazy(() => import("./screens/AccountChanges").then((m) => ({ default: m.ChangeEmail })));
const Faq = lazy(() => import("./screens/Faq").then((m) => ({ default: m.Faq })));
const FaqDetail = lazy(() => import("./screens/FaqDetail").then((m) => ({ default: m.FaqDetail })));
const NoticeList = lazy(() => import("./screens/NoticeList").then((m) => ({ default: m.NoticeList })));
const NoticeDetail = lazy(() => import("./screens/NoticeDetail").then((m) => ({ default: m.NoticeDetail })));
const CourseRedirect = lazy(() => import("./screens/Courses").then((m) => ({ default: m.CourseRedirect })));
const SeriesPage = lazy(() => import("./screens/Courses").then((m) => ({ default: m.SeriesPage })));
const LectureHome = lazy(() => import("./screens/LectureHome").then((m) => ({ default: m.LectureHome })));
const Lecture = lazy(() => import("./screens/Lecture").then((m) => ({ default: m.Lecture })));
const Practice = lazy(() => import("./screens/Practice").then((m) => ({ default: m.Practice })));
const SpeakPractice = lazy(() => import("./screens/SpeakPractice").then((m) => ({ default: m.SpeakPractice })));
const PersonalizedSettings = lazy(() =>
  import("./screens/PersonalizedSettings").then((m) => ({ default: m.PersonalizedSettings })),
);
const TrackSettings = lazy(() => import("./screens/TrackSettings").then((m) => ({ default: m.TrackSettings })));
const Personalized = lazy(() => import("./screens/Personalized").then((m) => ({ default: m.Personalized })));
const SessionConversation = lazy(() =>
  import("./screens/SessionConversation").then((m) => ({ default: m.SessionConversation })),
);
const SessionTopik = lazy(() => import("./screens/SessionTopik").then((m) => ({ default: m.SessionTopik })));
const SessionReview = lazy(() => import("./screens/SessionReview").then((m) => ({ default: m.SessionReview })));
const PaymentMethods = lazy(() => import("./screens/PaymentMethods").then((m) => ({ default: m.PaymentMethods })));
const Streak = lazy(() => import("./screens/Streak").then((m) => ({ default: m.Streak })));
const LearningManagement = lazy(() =>
  import("./screens/LearningManagement").then((m) => ({ default: m.LearningManagement })),
);
const Policy = lazy(() => import("./screens/Policy").then((m) => ({ default: m.Policy })));
const PolicyList = lazy(() => import("./screens/Policy").then((m) => ({ default: m.PolicyList })));
const FindEmailResult = lazy(() => import("./screens/FindEmailResult").then((m) => ({ default: m.FindEmailResult })));
const FindEmailNoMatch = lazy(() =>
  import("./screens/FindEmailNoMatch").then((m) => ({ default: m.FindEmailNoMatch })),
);
const ResetPassword = lazy(() => import("./screens/ResetPassword").then((m) => ({ default: m.ResetPassword })));
const SocialSignupTerms = lazy(() =>
  import("./screens/SocialSignupTerms").then((m) => ({ default: m.SocialSignupTerms })),
);
const LineEmailConsent = lazy(() =>
  import("./screens/LineEmailConsent").then((m) => ({ default: m.LineEmailConsent })),
);

export function RequireAuth({ children }: { children: ReactNode }) {
  const { status, me, retryStartup } = useAuth();
  const loc = useLocation();
  if (status === "booting") return <Splash />;
  if (status === "unreachable") return <OfflineScreen onRetry={retryStartup} />;
  if (status === "signed-out") return <Navigate to="/welcome" replace state={{ from: loc.pathname }} />;
  // An older social account without a phone number verifies one before
  // anything else, straight after sign-in (the server reports the step until
  // a number is saved). A first social sign-in verifies its number before any
  // account exists, on its own route (SOCIAL_SIGNUP_PHONE_PATH).
  const onPhone = loc.pathname === SOCIAL_PHONE_PATH;
  if (me?.phone_verification_pending && !onPhone) return <Navigate to={SOCIAL_PHONE_PATH} replace />;
  if (me && !me.phone_verification_pending && onPhone) return <Navigate to={nextSetupPath(me)} replace />;
  // A first social login that has not accepted the signup agreements → the
  // terms step comes next (the server enforces it too). Not while the phone
  // step is showing: it comes first, and sending it to the terms would bounce
  // straight back here.
  const onTerms = loc.pathname === SOCIAL_TERMS_PATH;
  if (me?.terms_agreement_pending && !onTerms && !onPhone) return <Navigate to={SOCIAL_TERMS_PATH} replace />;
  if (me && !me.terms_agreement_pending && onTerms) return <Navigate to={nextSetupPath(me)} replace />;
  // Signed in but profile never set up → force profile setup.
  if (me && !me.nickname && !onTerms && !loc.pathname.startsWith("/setup"))
    return <Navigate to="/setup/profile" replace />;
  // …then onboarding. Sign-in routes there (nextSetupPath), but a cold start
  // on a stored session would otherwise skip it and never record attendance.
  if (me && !me.onboarding_completed && !onTerms && !loc.pathname.startsWith("/setup"))
    return <Navigate to="/setup/onboarding" replace />;
  return <>{children}</>;
}

function RequireGuest({ children }: { children: ReactNode }) {
  const { status, retryStartup } = useAuth();
  if (status === "booting") return <Splash />;
  // A stored session that could not be checked: not a guest, not yet signed in.
  if (status === "unreachable") return <OfflineScreen onRetry={retryStartup} />;
  if (status === "signed-in") return <Navigate to="/home" replace />;
  // First launch: AME-001 asks which language to start in before anything else.
  // Once a choice is stored (or the user is signed in and takes it from their
  // profile) this never fires again.
  if (loadStoredLanguage() === null) return <Navigate to="/setup/language" replace />;
  return <>{children}</>;
}

/** Root layout — the phone frame; nested routes render into the outlet. */
function AppFrame() {
  return (
    <div className="app-frame">
      <Suspense fallback={<ScreenFallback />}>
        <Outlet />
      </Suspense>
      {/* Raises an incoming friend request's sheet over whichever screen is
          showing (deferred inside lectures and learning sessions); inside the
          router so it knows the screen. */}
      <FriendRequestGate />
    </div>
  );
}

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

/** Opens `to`, keeping the old address's query and fragment (`to`'s own
 * parameters win), so a tracked or parameterised old link loses nothing. */
export function RetiredRedirect({ to }: { to: string }) {
  const { search, hash } = useLocation();
  const [pathname, own = ""] = to.split("?");
  const params = new URLSearchParams(search);
  new URLSearchParams(own).forEach((value, key) => params.set(key, value));
  const query = params.toString();
  return <Navigate to={{ pathname, search: query ? `?${query}` : "", hash }} replace />;
}

const router = createBrowserRouter(
  createRoutesFromElements(
    <Route element={<AppFrame />}>
      {/* Public */}
      {/* First-run language chooser — sits ahead of every guest screen. */}
      <Route path="/setup/language" element={<LanguagePicker />} />
      <Route
        path="/welcome"
        element={
          <RequireGuest>
            <Welcome />
          </RequireGuest>
        }
      />
      <Route
        path="/login"
        element={
          <RequireGuest>
            <Login />
          </RequireGuest>
        }
      />
      <Route
        path="/signup"
        element={
          <RequireGuest>
            <Signup />
          </RequireGuest>
        }
      />
      <Route
        path={LINE_EMAIL_CONSENT_PATH}
        element={
          <RequireGuest>
            <LineEmailConsent />
          </RequireGuest>
        }
      />
      <Route
        path="/forgot"
        element={
          <RequireGuest>
            <Forgot />
          </RequireGuest>
        }
      />
      <Route
        path="/reset-password"
        element={
          <RequireGuest>
            <ResetPassword />
          </RequireGuest>
        }
      />
      {/* Social-login callback landing — swaps the one-time code for tokens.
            Unguarded so the exchange can set the session without a guard race. */}
      <Route path="/auth/complete" element={<AuthComplete />} />

      {/* Legal documents — viewable by guests and signed-in users */}
      <Route path="/policy" element={<PolicyList />} />
      <Route path="/policy/:doc" element={<Policy />} />

      {/* Find-email success result (masked email via navigation state) */}
      <Route
        path="/find-email/result"
        element={
          <RequireGuest>
            <FindEmailResult />
          </RequireGuest>
        }
      />

      {/* Find-email account-not-found result */}
      <Route
        path="/find-email/no-match"
        element={
          <RequireGuest>
            <FindEmailNoMatch />
          </RequireGuest>
        }
      />

      {/* Social signup's terms step: after a first social login, before the profile. */}
      <Route
        path={SOCIAL_TERMS_PATH}
        element={
          <RequireAuth>
            <SocialSignupTerms />
          </RequireAuth>
        }
      />

      {/* Setup (authenticated, outside tab shell) */}
      {/* A first social sign-in's phone step: no account (and no session) yet. */}
      <Route path={SOCIAL_SIGNUP_PHONE_PATH} element={<ChangePhone mode="signup" />} />
      <Route
        path={SOCIAL_PHONE_PATH}
        element={
          <RequireAuth>
            <ChangePhone mode="setup" />
          </RequireAuth>
        }
      />
      <Route
        path="/setup/profile"
        element={
          <RequireAuth>
            <SetupProfile />
          </RequireAuth>
        }
      />
      <Route
        path="/setup/onboarding"
        element={
          <RequireAuth>
            <Onboarding />
          </RequireAuth>
        }
      />

      {/* Main app with bottom-nav shell (the five bottom-nav tab roots, plus /social) */}
      <Route
        element={
          <RequireAuth>
            <AppShell />
          </RequireAuth>
        }
      >
        <Route path="/home" element={<Home />} />
        <Route path="/courses" element={<LectureHome />} />
        <Route path="/recommend" element={<Personalized />} />
        <Route path="/league" element={<League />} />
        <Route path="/social" element={<Social />} />
        <Route path="/profile" element={<Profile />} />
      </Route>

      {/* Detail screens (authenticated, full-screen) */}
      {RETIRED_SCREENS.map(([path, to]) => (
        <Route key={path} path={path} element={<RetiredRedirect to={to} />} />
      ))}
      <Route
        path="/series/:seriesId"
        element={
          <RequireAuth>
            <SeriesPage />
          </RequireAuth>
        }
      />
      {/* Older links to a course open its first series. */}
      <Route
        path="/courses/:courseId"
        element={
          <RequireAuth>
            <CourseRedirect />
          </RequireAuth>
        }
      />
      <Route
        path="/recommend/settings"
        element={
          <RequireAuth>
            <PersonalizedSettings />
          </RequireAuth>
        }
      />
      <Route
        path="/recommend/settings/:category"
        element={
          <RequireAuth>
            <TrackSettings />
          </RequireAuth>
        }
      />
      <Route
        path="/session/conversation"
        element={
          <RequireAuth>
            <SessionConversation />
          </RequireAuth>
        }
      />
      <Route
        path="/session/topik"
        element={
          <RequireAuth>
            <SessionTopik />
          </RequireAuth>
        }
      />
      <Route
        path="/review/question/:quizId"
        element={
          <RequireAuth>
            <SessionReview />
          </RequireAuth>
        }
      />
      <Route
        path="/review/sentence/:sentenceId"
        element={
          <RequireAuth>
            <SessionConversation />
          </RequireAuth>
        }
      />
      <Route
        path="/lectures/:lectureId"
        element={
          <RequireAuth>
            <Lecture />
          </RequireAuth>
        }
      />
      <Route
        path="/lectures/:lectureId/practice"
        element={
          <RequireAuth>
            <Practice />
          </RequireAuth>
        }
      />
      <Route
        path="/lectures/:lectureId/speak"
        element={
          <RequireAuth>
            <SpeakPractice />
          </RequireAuth>
        }
      />
      <Route
        path="/account/payment"
        element={
          <RequireAuth>
            <PaymentMethods />
          </RequireAuth>
        }
      />
      <Route
        path="/saved"
        element={
          <RequireAuth>
            <Saved />
          </RequireAuth>
        }
      />
      <Route
        path="/league/history"
        element={
          <RequireAuth>
            <LeagueHistory />
          </RequireAuth>
        }
      />
      <Route
        path="/league/result"
        element={
          <RequireAuth>
            <LeagueResult />
          </RequireAuth>
        }
      />
      {/* My Points lives in the League section (top + bottom nav). */}
      <Route path="/points" element={<Navigate to="/league?tab=points" replace />} />
      <Route
        path="/streak"
        element={
          <RequireAuth>
            <Streak />
          </RequireAuth>
        }
      />
      <Route
        path="/learning-management"
        element={
          <RequireAuth>
            <LearningManagement />
          </RequireAuth>
        }
      />
      <Route
        path="/notifications"
        element={
          <RequireAuth>
            <Notifications />
          </RequireAuth>
        }
      />
      <Route
        path="/subscription"
        element={
          <RequireAuth>
            <Subscription />
          </RequireAuth>
        }
      />
      <Route
        path="/subscription/start"
        element={
          <RequireAuth>
            <SubscriptionPurchase />
          </RequireAuth>
        }
      />
      <Route
        path="/profile/edit"
        element={
          <RequireAuth>
            <EditProfile />
          </RequireAuth>
        }
      />
      <Route
        path="/settings"
        element={
          <RequireAuth>
            <Settings />
          </RequireAuth>
        }
      />
      <Route
        path="/settings/language"
        element={
          <RequireAuth>
            <LanguageSettings />
          </RequireAuth>
        }
      />
      <Route
        path="/account"
        element={
          <RequireAuth>
            <Account />
          </RequireAuth>
        }
      />
      <Route
        path="/account/password"
        element={
          <RequireAuth>
            <ChangePassword />
          </RequireAuth>
        }
      />
      <Route
        path="/account/phone"
        element={
          <RequireAuth>
            <ChangePhone />
          </RequireAuth>
        }
      />
      <Route
        path="/account/email"
        element={
          <RequireAuth>
            <ChangeEmail />
          </RequireAuth>
        }
      />
      <Route
        path="/faq"
        element={
          <RequireAuth>
            <Faq />
          </RequireAuth>
        }
      />
      <Route
        path="/faq/:faqId"
        element={
          <RequireAuth>
            <FaqDetail />
          </RequireAuth>
        }
      />
      <Route
        path="/more/notices"
        element={
          <RequireAuth>
            <NoticeList />
          </RequireAuth>
        }
      />
      <Route
        path="/more/notices/:noticeId"
        element={
          <RequireAuth>
            <NoticeDetail />
          </RequireAuth>
        }
      />
      <Route
        path="/friend/invite/:token"
        element={
          <RequireAuth>
            <InviteLanding />
          </RequireAuth>
        }
      />

      <Route path="*" element={<Navigate to="/home" replace />} />
    </Route>,
  ),
);

/** Keeps the app in the signed-in account's language (hooks/useAccountLanguage). */
function LanguageSync() {
  useAccountLanguage();
  return null;
}

/** Keeps the server on the device's timezone — the clock for every daily
 * boundary (see hooks/useDeviceTimezoneSync). */
function TimezoneSync() {
  useDeviceTimezoneSync();
  return null;
}

export function App() {
  return (
    <OfflineGate>
      <LanguageSync />
      <TimezoneSync />
      {/* The member's realtime event stream: bell, friend lists, the
          friend-request gate and the league lifecycle update as the server
          announces changes (components/RealtimeSync). */}
      <RealtimeSync />
      <RouterProvider router={router} />
      {/* App-root daily attendance: fires the check-in once per signed-in
          session and shows the completion modal for a fresh, points-awarding
          check-in (overlays whatever screen is active). */}
      <AttendanceGate />
    </OfflineGate>
  );
}
