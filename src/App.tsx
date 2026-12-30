import { lazy, Suspense, useState } from "react";
import type { ComponentType, ReactNode } from "react";
import {
  createBrowserRouter,
  createRoutesFromElements,
  Navigate,
  Outlet,
  Route,
  RouterProvider,
  useLocation,
} from "react-router-dom";
import { clearChunkReloadMark } from "./lib/chunkReload";
import { rememberReturnPath } from "./lib/returnPath";
import { useAuth } from "./hooks/auth";
import { useAccountLanguage } from "./hooks/useAccountLanguage";
import { AppShell } from "./components/layout/AppShell";
import { ScreenFallback } from "./components/layout/ScreenFallback";
import { FriendRequestGate } from "./components/social/FriendRequestGate";
import { FeaturesProvider } from "./components/FeaturesProvider";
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
import { RETIRED_SCREENS } from "./retiredScreens";
import { NativePromptHost } from "./native/NativePromptHost";
import { NativePushBridge } from "./native/NativePushBridge";

/*
 * Every other screen is fetched when first opened (React.lazy), so a launch
 * downloads the shell and its first screen rather than the whole app, and a
 * library only one screen needs (phone-number metadata, the policy texts,
 * the video and voice stacks) travels with that screen. The router starts
 * each navigation as a transition, so the screen on show stays until the
 * next one's code is in; <ScreenFallback> only covers a cold open of a lazy
 * address. The bottom-nav tabs are fetched ahead on idle (AppShell).
 */
/** A screen fetched on first open; a successful fetch also clears the
 * stale-chunk reload mark (lib/chunkReload), so a later stale chunk may
 * reload the tab again. */
function lazyScreen<M extends Record<K, ComponentType>, K extends string>(load: () => Promise<M>, name: K) {
  return lazy(() =>
    load().then((m) => {
      clearChunkReloadMark();
      return { default: m[name] };
    }),
  );
}

const AuthComplete = lazyScreen(() => import("./screens/AuthComplete"), "AuthComplete");
const Signup = lazyScreen(() => import("./screens/Signup"), "Signup");
const Forgot = lazyScreen(() => import("./screens/Forgot"), "Forgot");
const SetupProfile = lazyScreen(() => import("./screens/SetupProfile"), "SetupProfile");
const Onboarding = lazyScreen(() => import("./screens/Onboarding"), "Onboarding");
const Saved = lazyScreen(() => import("./screens/Saved"), "Saved");
const League = lazyScreen(() => import("./screens/League"), "League");
const LeagueHistory = lazyScreen(() => import("./screens/LeagueHistory"), "LeagueHistory");
const LeagueResult = lazyScreen(() => import("./screens/LeagueResult"), "LeagueResult");
const Social = lazyScreen(() => import("./screens/Social"), "Social");
const InviteLanding = lazyScreen(() => import("./screens/InviteLanding"), "InviteLanding");
const Notifications = lazyScreen(() => import("./screens/Notifications"), "Notifications");
const Subscription = lazyScreen(() => import("./screens/Subscription"), "Subscription");
const SubscriptionPurchase = lazyScreen(() => import("./screens/SubscriptionPurchase"), "SubscriptionPurchase");
const Profile = lazyScreen(() => import("./screens/Profile"), "Profile");
const EditProfile = lazyScreen(() => import("./screens/EditProfile"), "EditProfile");
const Settings = lazyScreen(() => import("./screens/Settings"), "Settings");
const LanguageSettings = lazyScreen(() => import("./screens/LanguageSettings"), "LanguageSettings");
const Account = lazyScreen(() => import("./screens/Account"), "Account");
const ChangePassword = lazyScreen(() => import("./screens/AccountChanges"), "ChangePassword");
const ChangePhone = lazyScreen(() => import("./screens/AccountChanges"), "ChangePhone");
const ChangeEmail = lazyScreen(() => import("./screens/AccountChanges"), "ChangeEmail");
const Faq = lazyScreen(() => import("./screens/Faq"), "Faq");
const FaqDetail = lazyScreen(() => import("./screens/FaqDetail"), "FaqDetail");
const NoticeList = lazyScreen(() => import("./screens/NoticeList"), "NoticeList");
const NoticeDetail = lazyScreen(() => import("./screens/NoticeDetail"), "NoticeDetail");
const CourseRedirect = lazyScreen(() => import("./screens/Courses"), "CourseRedirect");
const SeriesPage = lazyScreen(() => import("./screens/Courses"), "SeriesPage");
const LectureHome = lazyScreen(() => import("./screens/LectureHome"), "LectureHome");
const Lecture = lazyScreen(() => import("./screens/Lecture"), "Lecture");
const Practice = lazyScreen(() => import("./screens/Practice"), "Practice");
const SpeakPractice = lazyScreen(() => import("./screens/SpeakPractice"), "SpeakPractice");
const PersonalizedSettings = lazyScreen(() => import("./screens/PersonalizedSettings"), "PersonalizedSettings");
const TrackSettings = lazyScreen(() => import("./screens/TrackSettings"), "TrackSettings");
const Personalized = lazyScreen(() => import("./screens/Personalized"), "Personalized");
const SessionConversation = lazyScreen(() => import("./screens/SessionConversation"), "SessionConversation");
const SessionTopik = lazyScreen(() => import("./screens/SessionTopik"), "SessionTopik");
const SessionReview = lazyScreen(() => import("./screens/SessionReview"), "SessionReview");
const PaymentMethods = lazyScreen(() => import("./screens/PaymentMethods"), "PaymentMethods");
const Streak = lazyScreen(() => import("./screens/Streak"), "Streak");
const LearningManagement = lazyScreen(() => import("./screens/LearningManagement"), "LearningManagement");
const Policy = lazyScreen(() => import("./screens/Policy"), "Policy");
const PolicyList = lazyScreen(() => import("./screens/Policy"), "PolicyList");
const FindEmailResult = lazyScreen(() => import("./screens/FindEmailResult"), "FindEmailResult");
const FindEmailNoMatch = lazyScreen(() => import("./screens/FindEmailNoMatch"), "FindEmailNoMatch");
const ResetPassword = lazyScreen(() => import("./screens/ResetPassword"), "ResetPassword");
const SocialSignupTerms = lazyScreen(() => import("./screens/SocialSignupTerms"), "SocialSignupTerms");
const LineEmailConsent = lazyScreen(() => import("./screens/LineEmailConsent"), "LineEmailConsent");

export function RequireAuth({ children }: { children: ReactNode }) {
  const { status, me, retryStartup } = useAuth();
  const loc = useLocation();
  // The member was using this screen: a sign-out (or a session that ended)
  // from here is not a link to come back to at the next sign-in, which may
  // even be someone else's.
  const [wasMember, setWasMember] = useState(false);
  if (status === "signed-in" && !wasMember) setWasMember(true);
  if (status === "booting") return <Splash />;
  if (status === "unreachable") return <OfflineScreen onRetry={retryStartup} />;
  if (status === "signed-out") {
    // Resumed once sign-in finishes (useLoginFlow / onboarding).
    if (!wasMember) rememberReturnPath(loc.pathname + loc.search);
    return <Navigate to="/welcome" replace />;
  }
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
  // …and only then: registration is the first-time step (POST /users/me/profile
  // would overwrite the saved profile and restart onboarding). A member with a
  // profile changes it on /profile/edit; an old address or Back lands them on
  // whatever step is next instead.
  if (me?.nickname && loc.pathname === "/setup/profile") return <Navigate to={nextSetupPath(me)} replace />;
  // …then onboarding. Sign-in routes there (nextSetupPath), but a cold start
  // on a stored session would otherwise skip it and never record attendance.
  if (me && !me.onboarding_completed && !onTerms && !loc.pathname.startsWith("/setup"))
    return <Navigate to="/setup/onboarding" replace />;
  return <>{children}</>;
}

export function RequireGuest({ children }: { children: ReactNode }) {
  const { status, retryStartup } = useAuth();
  // Signed in on this very screen: the login flow (useLoginFlow) is already on
  // its way to the setup step or the link opened before signing in. Sending
  // the member Home from here as well would overtake it and lose that link.
  const [wasGuest, setWasGuest] = useState(false);
  if (status === "signed-out" && !wasGuest) setWasGuest(true);
  if (status === "booting") return <Splash />;
  // A stored session that could not be checked: not a guest, not yet signed in.
  if (status === "unreachable") return <OfflineScreen onRetry={retryStartup} />;
  if (status === "signed-in" && !wasGuest) return <Navigate to="/home" replace />;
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
      {/* The native apps' permission dialog and push wiring (inert on the web). */}
      <NativePromptHost />
      <NativePushBridge />
    </div>
  );
}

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
      <FeaturesProvider>
        <RouterProvider router={router} />
      </FeaturesProvider>
      {/* App-root daily attendance: fires the check-in once per signed-in
          session and shows the completion modal for a fresh, points-awarding
          check-in (overlays whatever screen is active). */}
      <AttendanceGate />
    </OfflineGate>
  );
}
