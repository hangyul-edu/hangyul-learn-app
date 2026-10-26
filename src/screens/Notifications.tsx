import { useEffect, useMemo, useRef, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { useQueryClient } from "@tanstack/react-query";
import { SkeletonList } from "../components/ui/states";
import { notifApi } from "../api/endpoints";
import { GROUP_LABEL_KEYS, bucketKey, bucketLabel, relativeTime } from "../lib/notifications";
import { useTranslation, type TranslationKey } from "../i18n";
import type { NotificationGroup, NotificationItem } from "../lib/types";
import { DetailHeader } from "../components/DetailHeader";
import { Spinner } from "../components/ui/Spinner";
import { useLoadMoreSentinel } from "../hooks/useLoadMoreSentinel";
import { uniqueBy } from "../lib/collections";
import { isSocialLink } from "../lib/friendRequestPrompts";
import { USER_EVENT, subscribeUserEvents } from "../lib/userEvents";
import { QUERY_KEYS } from "../api/queries";
import { useEffectEvent } from "../hooks/useEffectEvent";

const notificationId = (n: NotificationItem) => n.notification_id;

/* -------------------------------- config -------------------------------- */
type Filter = "all" | NotificationGroup;
const FILTERS: { v: Filter; l: TranslationKey; dot: string | null }[] = [
  { v: "all", l: "notifications.all", dot: null },
  { v: "learning", l: "notifications.learning", dot: "#f6c945" }, // yellow
  { v: "announcement", l: "notifications.notice", dot: "#a8e0b0" }, // pale green
  { v: "social", l: "notifications.social", dot: "#c9c2ef" }, // pale lavender
];
/* Badge fills/inks straight from cp_list_not (766:48573 / 48613 / 48657). */
const BADGE_BG: Record<NotificationGroup, string> = {
  learning: "#ffc420",
  announcement: "#e9f3dd",
  social: "#edecff",
};
const BADGE_FG: Record<NotificationGroup, string> = {
  learning: "#876300",
  announcement: "#133b07",
  social: "#0f0216",
};

// Pending "mark all read on leave" timer, coordinated at module scope so a
// StrictMode remount can cancel the fake-unmount's scheduled read-all.
let leaveReadAllTimer: ReturnType<typeof setTimeout> | null = null;

/** One page of the inbox, its sections flattened (they are regrouped by day here). */
async function fetchPage(filter: Filter, cursor?: string) {
  const page = await notifApi.list({ group: filter === "all" ? undefined : filter, cursor });
  return { items: (page.sections ?? []).flatMap((s) => s.items), next: page.next_cursor ?? null };
}

/* -------------------------------- screen -------------------------------- */
export function Notifications() {
  const { t } = useTranslation();
  const loc = useLocation();
  const nav = useNavigate();
  const qc = useQueryClient();
  const entry = (loc.state as { filter?: Filter } | null) ?? null;

  // Cards are informational, except a friend notification, which opens the
  // friend screens at its link. A friend request's link is the Received
  // Requests tab naming the request (`/social?tab=received&request=<id>`):
  // the Social screen hands that id to the FriendRequestGate, which raises
  // the request's sheet (LEG-021) over the tab, or shows a notice there when
  // the request is no longer pending. A request accepted links to the
  // Friends tab.
  const [filter, setFilter] = useState<Filter>(entry?.filter ?? "all");
  const [items, setItems] = useState<NotificationItem[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [status, setStatus] = useState<"loading" | "ready" | "error">("loading");
  const [more, setMore] = useState<"idle" | "loading" | "error" | "done">("idle");
  const [reloadTick, setReloadTick] = useState(0);

  const seqRef = useRef(0);
  const moreLoadingRef = useRef(false);
  const scrollRef = useRef<HTMLDivElement>(null);
  const sentinel = useRef<HTMLDivElement>(null);

  // Back to an empty, loading list: the first load, a filter change, a retry.
  function startReload() {
    setStatus("loading");
    setItems([]);
    setCursor(null);
    setMore("idle");
    setReloadTick((n) => n + 1);
  }

  // Reload page 1 on filter change / retry. Guards against stale responses so a
  // slow request for an old filter can never overwrite the current one.
  useEffect(() => {
    const mySeq = ++seqRef.current;
    if (scrollRef.current) scrollRef.current.scrollTop = 0;
    (async () => {
      try {
        const page = await fetchPage(filter, undefined);
        if (mySeq !== seqRef.current) return;
        setItems(uniqueBy(page.items, notificationId));
        setCursor(page.next);
        setMore(page.next ? "idle" : "done");
        setStatus("ready");
      } catch {
        if (mySeq === seqRef.current) setStatus("error");
      }
    })();
    // `reloadTick` is the retry: the same filter, read again.
  }, [filter, reloadTick]);

  // A notification that arrives while the inbox is open (realtime stream), or
  // a reconnection that may have missed some, re-reads the first page in the
  // background, merged on top of what is loaded: resetting like a filter
  // change blanked the list to a skeleton, dropped every older page the
  // learner had scrolled through and jumped back to the top. The loaded
  // cursor still continues from the oldest item shown. A list that is not
  // showing yet (loading, error) just loads again.
  const refreshFirstPage = useEffectEvent(() => {
    if (status !== "ready") {
      startReload();
      return;
    }
    const mySeq = seqRef.current;
    (async () => {
      try {
        const page = await fetchPage(filter, undefined);
        if (mySeq !== seqRef.current) return;
        setItems((prev) => uniqueBy([...page.items, ...prev], notificationId));
      } catch {
        /* keep the list as it is; the next event or visit re-reads it */
      }
    })();
  });
  useEffect(
    () =>
      subscribeUserEvents((event) => {
        if (event.type === USER_EVENT.notificationCreated || event.type === USER_EVENT.resync) refreshFirstPage();
      }),
    [],
  );

  async function loadMore() {
    if (moreLoadingRef.current || cursor == null) return;
    moreLoadingRef.current = true;
    const mySeq = seqRef.current;
    setMore("loading");
    try {
      const page = await fetchPage(filter, cursor);
      if (mySeq !== seqRef.current) return;
      setItems((prev) => uniqueBy([...prev, ...page.items], notificationId)); // append + dedupe by id
      setCursor(page.next);
      setMore(page.next ? "idle" : "done");
    } catch {
      if (mySeq === seqRef.current) setMore("error"); // keep existing items visible
    } finally {
      moreLoadingRef.current = false;
    }
  }

  useLoadMoreSentinel(
    sentinel,
    { enabled: more === "idle", onHit: () => void loadMore(), rootRef: scrollRef, rootMargin: "300px" },
    `${more}:${cursor}:${items.length}`,
  );

  // Mark everything read when the user LEAVES the page — NOT on enter — so the
  // unread highlight stays visible for the whole visit (product policy: there is
  // no per-item read). Scheduling via a module-level timer makes this safe under
  // React StrictMode's dev-only mount→unmount→mount double-invoke: the fake
  // unmount schedules the read-all, the immediate remount CANCELS it, so the
  // server is only marked read on a genuine leave. Otherwise the remount would
  // re-fetch the list as already-read and wipe the highlight.
  useEffect(() => {
    if (leaveReadAllTimer !== null) {
      clearTimeout(leaveReadAllTimer);
      leaveReadAllTimer = null;
    }
    return () => {
      leaveReadAllTimer = setTimeout(() => {
        leaveReadAllTimer = null;
        qc.setQueryData(QUERY_KEYS.notifUnread, { has_unread: false }); // clear bell dot
        notifApi
          .readAll()
          .catch(() => {
            /* best-effort */
          })
          .finally(() => qc.invalidateQueries({ queryKey: QUERY_KEYS.notifUnread }));
      }, 0);
    };
  }, [qc]);

  // Group the loaded (server-ordered, newest-first) items into date buckets,
  // recomputed only when the item list changes.
  const groups = useMemo(() => {
    const now = new Date();
    const out: { key: string; label: string; items: NotificationItem[] }[] = [];
    for (const n of items) {
      const key = bucketKey(n.created_at, now);
      const last = out[out.length - 1];
      if (last && last.key === key) last.items.push(n);
      else out.push({ key, label: bucketLabel(n.created_at, t, now), items: [n] });
    }
    return out;
  }, [items, t]);

  const filtered = filter !== "all";
  const emptyTitle = t(filtered ? "notifications.emptyFiltered" : "notifications.emptyAll");

  return (
    <div className="screen ntf">
      <DetailHeader title={t("notifications.title")} />

      <div className="ntf__filters" role="tablist" aria-label={t("notifications.categoriesA11y")}>
        {FILTERS.map((f) => {
          const active = filter === f.v;
          return (
            <button
              key={f.v}
              role="tab"
              aria-selected={active}
              aria-label={t("notifications.filterA11y", { name: t(f.l) })}
              className={`ntf__chip ${active ? "is-active" : ""}`}
              onClick={() => {
                if (filter === f.v) return;
                startReload();
                setFilter(f.v);
              }}
            >
              {!active && f.dot && <span className="ntf__chip-dot" style={{ background: f.dot }} aria-hidden="true" />}
              {t(f.l)}
            </button>
          );
        })}
      </div>

      <div className="ntf__scroll" ref={scrollRef}>
        {status === "loading" ? (
          <div className="ntf__pad">
            <SkeletonList rows={5} height={84} />
          </div>
        ) : status === "error" ? (
          <div className="ntf__state">
            <span>{t("notifications.loadError")}</span>
            <button className="ntf__retry" onClick={startReload}>
              {t("common.retry")}
            </button>
          </div>
        ) : items.length === 0 ? (
          <div className="ntf__empty">
            <p className="ntf__empty-title">{emptyTitle}</p>
          </div>
        ) : (
          <div className="ntf__list">
            {groups.map((g) => (
              <section className="ntf__group" key={g.key} aria-label={g.label}>
                <h2 className="ntf__date">{g.label}</h2>
                <ul className="ntf__cards" role="list">
                  {g.items.map((n) => (
                    <li key={n.notification_id}>
                      {(() => {
                        const label = t("notifications.cardA11y", {
                          newFlag: n.read ? "" : t("notifications.newPrefix"),
                          group: t(GROUP_LABEL_KEYS[n.group]),
                          readState: t(n.read ? "notifications.read" : "notifications.unread"),
                          title: n.title,
                          body: n.body ?? "",
                          time: relativeTime(n.created_at, t),
                        });
                        const content = (
                          <>
                            <div className="ntf__card-top">
                              <span
                                className="ntf__badge"
                                style={{ background: BADGE_BG[n.group], color: BADGE_FG[n.group] }}
                              >
                                {t(GROUP_LABEL_KEYS[n.group])}
                              </span>
                              <span className="ntf__time">{relativeTime(n.created_at, t)}</span>
                            </div>
                            <div className="ntf__card-text">
                              <div className="ntf__card-title">{n.title}</div>
                              {n.body && <div className="ntf__card-body">{n.body}</div>}
                            </div>
                          </>
                        );
                        const cls = `ntf__card ${n.read ? "is-read" : "is-unread"}`;
                        // A friend notification opens the friend screens; every
                        // other card is informational only (no tap, no navigation).
                        return isSocialLink(n.deep_link) ? (
                          <button
                            type="button"
                            className={`${cls} ntf__card--tap`}
                            aria-label={label}
                            onClick={() => nav(n.deep_link as string)}
                          >
                            {content}
                          </button>
                        ) : (
                          <div className={cls} role="article" aria-label={label}>
                            {content}
                          </div>
                        );
                      })()}
                    </li>
                  ))}
                </ul>
              </section>
            ))}
            <div className="ntf__foot" ref={sentinel}>
              {more === "loading" ? (
                <Spinner size={20} stroke={2} />
              ) : more === "error" ? (
                <button
                  className="ntf__retry"
                  onClick={() => {
                    setMore("idle");
                    void loadMore();
                  }}
                >
                  {t("notifications.loadMore")}
                </button>
              ) : null}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
