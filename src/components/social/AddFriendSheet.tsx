/**
 * Add Friend bottom sheet (Incoming Friend Request is its neighbour file,
 * re-exported here).
 *
 * It renders inside the shared `Sheet` (dimmed backdrop, slide-up, rounded
 * top, safe-area aware, hardware-back to close). All data comes from the real
 * friend APIs; nothing is hardcoded. API + cache coordination lives here — the
 * avatar/button primitives stay presentational.
 */
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "../../i18n";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Sheet } from "../ui/Modal";
import { Button } from "../ui/kit";
import { CountrySelect } from "../ui/CountrySelect";
import { SkeletonList } from "../ui/states";
import { RankAvatar } from "../brand/RankBits";
import { friendApi } from "../../api/endpoints";
import { useRefreshSocial } from "../../api/queries";
import { useBusyKeys } from "../../hooks/useBusyKeys";
import { useToast } from "../../hooks/toast";
import { ApiError, errorMessage } from "../../lib/http";
import { memberName } from "../../lib/format";
import {
  DEFAULT_PHONE_COUNTRY,
  applyPhoneInput,
  hashPhone,
  isLikelyPhone,
  phoneExample,
  registeredPhoneCountry,
} from "../../lib/phone";
import { getContactPhoneHashes, inBatches } from "../../lib/contacts";
import { publicWebOrigin } from "../../lib/config";
import { useAuth } from "../../hooks/auth";
import { ensureNativePermission, nativePermissionState } from "../../native/permissions";
import { isNativeApp } from "../../native/shell";
import type { NativePermissionState } from "../../native/shell";
import { Share } from "@capacitor/share";
import type { RecommendedUser } from "../../lib/types";
import { InfoBox, SearchIcon, SheetHeader } from "./sheetParts";
import { CancelRequestDialog } from "./CancelRequestDialog";

export { IncomingFriendRequestSheet } from "./IncomingFriendRequestSheet";

/* ------------------------------ localization ---------------------------- */
/** Add-friend sheet copy, bound to the active language (`addFriend.*`). */
function useAddCopy() {
  const { t } = useTranslation();
  return {
    title: t("addFriend.title"),
    close: t("addFriend.close"),
    infoAcceptance: t("addFriend.infoAcceptance"),
    infoVisibility: t("addFriend.infoVisibility"),
    searchLabel: t("addFriend.searchLabel"),
    searchAria: t("addFriend.searchAria"),
    search: t("addFriend.search"),
    suggested: t("addFriend.suggested"),
    suggestedSub: t("addFriend.suggestedSub"),
    noRecommendations: t("addFriend.noRecommendations"),
    findFromContacts: t("addFriend.findFromContacts"),
    invite: t("addFriend.invite"),
    inviteAria: t("addFriend.inviteAria"),
    sendRequest: t("addFriend.sendRequest"),
    cancelRequest: t("addFriend.cancelRequest"),
    accept: t("addFriend.accept"),
    friendsLabel: t("addFriend.friendsLabel"),
    notFoundTitle: t("addFriend.notFoundTitle"),
    notFoundSub: t("addFriend.notFoundSub"),
    requestSent: t("addFriend.requestSent"),
    requestCancelled: t("addFriend.requestCancelled"),
    linkCopied: t("addFriend.linkCopied"),
    linkCopyFailed: t("addFriend.linkCopyFailed"),
    ctaState: (name: string, rel: string) =>
      t(
        rel === "friends"
          ? "addFriend.ctaFriends"
          : rel === "request_sent"
            ? "addFriend.ctaRequestSent"
            : rel === "request_received"
              ? "addFriend.ctaRequestReceived"
              : "addFriend.ctaCanRequest",
        { name },
      ),
  };
}

/**
 * Numbers the phone searches; editing the number starts a new run too. An
 * answer that comes back under an older run is about a number no longer in
 * the field.
 */
function useSearchRuns() {
  const latest = useRef(0);
  return { next: () => ++latest.current, latest: () => latest.current };
}

/* ----------------------------- Add Friend ------------------------------- */
export function AddFriendSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  const copy = useAddCopy();
  const toast = useToast();
  const qc = useQueryClient();
  const refreshSocial = useRefreshSocial();

  // Selected country as an ISO code (flag+chevron picker); E.164
  // normalization/hashing reads the country's rules from it.
  const [country, setCountry] = useState<string>(DEFAULT_PHONE_COUNTRY);
  const [phone, setPhone] = useState("");
  const [searchState, setSearchState] = useState<"idle" | "searching" | "error">("idle");
  const [result, setResult] = useState<RecommendedUser | "none" | null>(null);
  const searches = useSearchRuns();
  const { busy, run } = useBusyKeys();
  const [sharing, setSharing] = useState(false);
  const { t } = useTranslation();
  // A member without a nickname (the server never sends a non-friend's
  // account name) is shown by the default name, as elsewhere in social.
  const shownName = (u: RecommendedUser) => memberName(u, t);
  const [cancelTarget, setCancelTarget] = useState<RecommendedUser | null>(null);
  async function confirmCancel() {
    const target = cancelTarget;
    if (!target?.request_id) return;
    await act(target.user_id, () => friendApi.cancel(target.request_id!), copy.requestCancelled);
    setCancelTarget(null);
  }

  // Contacts saved without a country code are dialled in the country of the
  // member's own number, so that is what they are normalised against.
  const { me } = useAuth();
  const contactsCountry = registeredPhoneCountry(null, me?.phone) ?? DEFAULT_PHONE_COUNTRY;
  const recs = useQuery({
    queryKey: ["friend-recommendations"],
    queryFn: async () =>
      recommendFromContacts(
        await getContactPhoneHashes(contactsCountry),
        qc.getQueryData<ContactSuggestions>(["friend-recommendations"])?.recommendations ?? [],
      ),
    enabled: open,
    staleTime: Infinity,
  });

  // Native apps: the address book is read only once the member allows it,
  // from the button below the empty suggestions — never on opening the sheet.
  // null on the web (no address book) and while the state is being read.
  const [contactsAccess, setContactsAccess] = useState<NativePermissionState | null>(null);
  useEffect(() => {
    if (!open) return;
    let live = true;
    void nativePermissionState("contacts").then((state) => {
      if (live) setContactsAccess(state);
    });
    return () => {
      live = false;
    };
  }, [open]);
  const offerContacts = contactsAccess !== null && contactsAccess !== "granted" && contactsAccess !== "limited";
  async function connectContacts() {
    const allowed = await ensureNativePermission("contacts");
    setContactsAccess(await nativePermissionState("contacts"));
    if (allowed) qc.invalidateQueries({ queryKey: ["friend-recommendations"] });
  }

  // Prefetch the (idempotent) invitation token as soon as the sheet opens and
  // keep it cached, so tapping "친구 신청 링크 보내기" copies instantly instead of
  // waiting on a round-trip. Reused across taps until the sheet is discarded.
  const invite = useQuery({
    queryKey: ["friend-invitation-token"],
    queryFn: friendApi.createInvitation,
    enabled: open,
    staleTime: Infinity,
  });

  async function act(userId: string, fn: () => Promise<unknown>, done: string) {
    const runAtStart = searches.latest();
    const ran = await run(userId, async () => {
      try {
        await fn();
        // The cp_G_03_toast bar at the bottom of the screen, as after every
        // friend action (Social's accept / reject / cancel / remove).
        toast.show(done, "notice");
      } catch (e) {
        toast.error(errorMessage(e));
      }
    });
    if (!ran) return;
    refreshSocial();
    qc.invalidateQueries({ queryKey: ["friend-recommendations"] });
    // The shown result's relationship changed, unless the number did meanwhile.
    if (result && result !== "none" && searches.latest() === runAtStart) void runSearch();
  }

  async function runSearch() {
    if (!isLikelyPhone(phone) || searchState === "searching") return;
    const thisRun = searches.next();
    setSearchState("searching");
    setResult(null);
    try {
      const res = await friendApi.searchPhone(await hashPhone(country, phone));
      if (thisRun !== searches.latest()) return;
      setResult(res.user ?? "none");
      setSearchState("idle");
    } catch (e) {
      if (thisRun !== searches.latest()) return;
      setSearchState("error");
      toast.error(errorMessage(e));
    }
  }

  /** The result belonged to the number as searched; editing it (or its country)
   * drops that search and brings the suggestions back until the next one. */
  function resetSearch() {
    searches.next();
    setSearchState("idle");
    setResult(null);
  }

  async function shareInvite() {
    if (sharing) return;
    setSharing(true);
    try {
      // Prefer the prefetched token; only fall back to a fetch if it isn't ready.
      const token = invite.data?.token ?? (await friendApi.createInvitation()).token;
      // The website's address, also in the native apps, whose own origin is
      // the WebView's and opens nothing for the friend.
      const url = `${publicWebOrigin()}/friend/invite/${token}`;
      // The apps hand the link to the system share sheet — the button says
      // "send" — where the member picks a messenger; on the web it is copied.
      if (isNativeApp()) {
        await Share.share({ url }).catch((e: unknown) => {
          // Closing the sheet is not a failure.
          if (!/cancel/i.test(String((e as Error)?.message ?? e))) throw e;
        });
        return;
      }
      await navigator.clipboard.writeText(url);
      // Icon-less dark confirmation snackbar (repeat taps restart, never stack).
      toast.show(copy.linkCopied, "default", { icon: false });
    } catch (e) {
      // Log the real error; show the user a generic retry message.
      console.error("Failed to copy the friend invitation link", e);
      toast.error(copy.linkCopyFailed);
    } finally {
      setSharing(false);
    }
  }

  const cta = (u: RecommendedUser) => {
    const label = shownName(u);
    switch (u.relationship) {
      case "none":
        return {
          text: copy.sendRequest,
          onClick: () => act(u.user_id, () => friendApi.request(u.user_id), copy.requestSent),
        };
      case "request_sent":
        // Confirmed first (CancelRequestDialog), never cancelled on the first tap.
        return { text: copy.cancelRequest, onClick: () => u.request_id && setCancelTarget(u) };
      case "request_received":
        return {
          text: copy.accept,
          primary: true,
          onClick: () =>
            u.request_id &&
            act(
              u.user_id,
              () => friendApi.accept(u.request_id!),
              t("friends.toastAccepted", { name: memberName(u, t) }),
            ),
        };
      case "friends":
        return { text: copy.friendsLabel, muted: true, onClick: undefined };
    }
    return { text: label, onClick: undefined };
  };

  const recommendations = recs.data?.recommendations ?? [];
  // The lookups' budget ran out (or they are paused): why, in the member's language.
  const limitNotice = recs.data?.limited ? errorMessage(recs.data.limited) : null;

  return (
    <Sheet open={open} onClose={onClose} bare contained label={copy.title}>
      <div className="afs">
        <SheetHeader title={copy.title} closeLabel={copy.close} onClose={onClose} />
        <InfoBox lines={[copy.infoAcceptance, copy.infoVisibility]} />

        {/* Phone search — cp_D_01_inputFields (2382:25193): a Caption 2 label
            4px above the row, then the country selector and the input. */}
        <p className="afs__field-label">{copy.searchLabel}</p>
        <div className="afs__search">
          <CountrySelect
            value={country}
            onChange={(next) => {
              setCountry(next);
              resetSearch();
            }}
            className="afs__dial"
          />
          <div className={`afs__phone-field ${phone ? "is-filled" : ""}`}>
            <input
              className="afs__phone"
              inputMode="tel"
              type="tel"
              aria-label={copy.searchAria}
              placeholder={phoneExample(country)}
              value={phone}
              onChange={(e) => {
                // A pasted "+44 …" moves the picker to that country.
                const next = applyPhoneInput(country, e.target.value);
                setCountry(next.country);
                setPhone(next.input);
                resetSearch();
              }}
              onKeyDown={(e) => e.key === "Enter" && runSearch()}
            />
            <button
              className="afs__search-btn"
              aria-label={copy.search}
              disabled={!isLikelyPhone(phone) || searchState === "searching"}
              onClick={runSearch}
            >
              <SearchIcon />
            </button>
          </div>
        </div>

        {/* Phone search result / not-found */}
        {/* Not found — 2382:24916 KO / 2382:24973 EN: the message card, then the
            bottom Friend Request button shown disabled. */}
        {result === "none" && (
          <>
            <div className="afs__notfound" role="status">
              <p className="afs__notfound-title">{copy.notFoundTitle}</p>
              <p className="afs__notfound-sub">{copy.notFoundSub}</p>
            </div>
            <Button block disabled>
              {copy.sendRequest}
            </Button>
          </>
        )}
        {/* LEG-020 (1816:25317): the card holds only the avatar and name; its
            action is the sheet's bottom button, in the invite link's slot
            (the suggestions and invite are hidden while a result shows). */}
        {result && result !== "none" && (
          <>
            <div className="afs__result" aria-label={copy.ctaState(shownName(result), result.relationship)}>
              <RankAvatar entry={result} size={60} />
              <div className="afs__result-name">{shownName(result)}</div>
              {result.relationship === "friends" && <div className="afs__friends-tag">{copy.friendsLabel}</div>}
            </div>
            {result.relationship !== "friends" && (
              <Button
                block
                variant={cta(result).muted ? "secondary" : "primary"}
                loading={busy.has(result.user_id)}
                onClick={cta(result).onClick}
              >
                {cta(result).text}
              </Button>
            )}
          </>
        )}

        {/* Contact recommendations — LEG-020 (1816:25317): a search result
            takes their place rather than stacking above them. */}
        {result === null && (
          <div className="afs__section">
            <div className="afs__section-head">
              <h3 className="afs__section-title">{copy.suggested}</h3>
              <p className="afs__section-sub">{copy.suggestedSub}</p>
            </div>
            {recs.isLoading && !recs.data ? (
              <div className="afs__recs">
                <SkeletonList rows={2} height={60} />
              </div>
            ) : recommendations.length === 0 ? (
              <>
                <div className="afs__panel afs__panel--empty">
                  <p className="afs__panel-title">{copy.noRecommendations}</p>
                </div>
                {offerContacts && (
                  <Button block variant="secondary" onClick={connectContacts}>
                    {copy.findFromContacts}
                  </Button>
                )}
              </>
            ) : (
              <ul className="afs__recs" role="list">
                {recommendations.map((u) => {
                  const action = cta(u);
                  return (
                    <li key={u.user_id} className="afs__rec" aria-label={copy.ctaState(shownName(u), u.relationship)}>
                      <RankAvatar entry={u} size={44} />
                      <span className="afs__rec-name">{shownName(u)}</span>
                      {u.relationship === "friends" ? (
                        <span className="afs__friends-tag afs__friends-tag--pill">{copy.friendsLabel}</span>
                      ) : (
                        <button
                          className={`afs__rec-cta ${action.primary ? "afs__rec-cta--primary" : ""}`}
                          disabled={busy.has(u.user_id)}
                          onClick={action.onClick}
                        >
                          {action.text}
                        </button>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
            {limitNotice && (
              <p className="afs__section-sub afs__limit" role="status">
                {limitNotice}
              </p>
            )}
          </div>
        )}

        {/* Invite link — shown when there is nothing better to suggest */}
        {result === null && !recs.isLoading && recommendations.length === 0 && (
          <Button block loading={sharing} onClick={shareInvite} aria-label={copy.inviteAria}>
            {copy.invite}
          </Button>
        )}
      </div>
      {/* Inside the sheet so it stacks above it and shares its frame. */}
      <CancelRequestDialog
        name={cancelTarget ? memberName(cancelTarget, t) : null}
        busy={cancelTarget ? busy.has(cancelTarget.user_id) : false}
        onBack={() => setCancelTarget(null)}
        onConfirm={confirmCancel}
      />
    </Sheet>
  );
}

interface ContactSuggestions {
  recommendations: RecommendedUser[];
  /** The `429` that stopped the batches: the budget ran out or the lookups
   *  are paused. Shown, never retried. */
  limited: ApiError | null;
}

const isRateLimited = (e: unknown): e is ApiError => e instanceof ApiError && e.status === 429;

/**
 * Suggestions for the address book's hashes. The API takes at most 500 per
 * call and answers at most two people per call, so a larger book is sent in
 * batches until two distinct people are found. No hashes (the web, or no
 * access) is still one call, which answers with nobody.
 *
 * The lookups are budgeted (distinct numbers per account, install and
 * network; numbers already sent are free). A `429` ends the batches without
 * a retry — retrying cannot make room — keeping whoever the earlier batches
 * found, or else the suggestions already on screen (`previous`), and saying
 * why.
 */
async function recommendFromContacts(hashes: string[], previous: RecommendedUser[]): Promise<ContactSuggestions> {
  const batches = inBatches(hashes);
  const found = new Map<string, RecommendedUser>();
  let limited: ApiError | null = null;
  for (const batch of batches.length ? batches : [[]]) {
    try {
      for (const user of (await friendApi.recommendations(batch)).recommendations) {
        if (!found.has(user.user_id)) found.set(user.user_id, user);
      }
    } catch (e) {
      if (!isRateLimited(e)) throw e;
      limited = e;
      break;
    }
    if (found.size >= 2) break;
  }
  const recommendations = found.size || !limited ? [...found.values()] : previous;
  // One call's answer is shown as the server gave it; across batches, two.
  return { recommendations: batches.length > 1 ? recommendations.slice(0, 2) : recommendations, limited };
}
