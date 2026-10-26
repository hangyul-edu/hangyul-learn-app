import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "../../i18n";
import { Sheet } from "../ui/Modal";
import { Button } from "../ui/kit";
import { SkeletonList } from "../ui/states";
import { RankAvatar } from "../brand/RankBits";
import { friendApi } from "../../api/endpoints";
import { useRefreshSocial } from "../../api/queries";
import { useToast } from "../../hooks/toast";
import { errorMessage } from "../../lib/http";
import { memberName } from "../../lib/format";
import { InfoBox, SheetHeader } from "./sheetParts";
import icClose from "../../assets/brand/ic-sheet-close.svg";

/** Incoming friend-request sheet copy (`incomingRequest.*`). */
function useIncomingCopy() {
  const { t } = useTranslation();
  return {
    title: t("incomingRequest.title"),
    close: t("incomingRequest.close"),
    infoRequested: (name: string) => t("incomingRequest.infoRequested", { name }),
    infoVisibility: t("incomingRequest.infoVisibility"),
    reject: t("incomingRequest.reject"),
    accept: t("incomingRequest.accept"),
    loadError: t("incomingRequest.loadError"),
    retry: t("common.retry"),
    accepted: (name: string) => t("incomingRequest.accepted", { name }),
    rejected: t("incomingRequest.rejected"),
  };
}

/**
 * A friend request someone sent: who, and 거절 / 수락 — Figma LEG-021
 * (3096:30318). The sheet (438:8534) is a white-to-#FFF8F1 gradient with 16px
 * top corners, no grip; the header is Body 5 with the frame's own 2px X
 * (438:8535); the info box and the 138-tall card are both r8; 거절 is
 * cp_C_01_primaryBtn on Gray 4 and 수락 on Brand 1, 160 wide each with 15
 * between. Raised by `FriendRequestGate` when a request arrives and from the
 * Received tab's rows.
 */
export function IncomingFriendRequestSheet({
  requestId,
  open,
  onClose,
}: {
  requestId: string | null;
  open: boolean;
  onClose: () => void;
}) {
  const copy = useIncomingCopy();
  const { t } = useTranslation();
  const toast = useToast();
  const refreshSocial = useRefreshSocial();
  const [busy, setBusy] = useState(false);

  const q = useQuery({
    queryKey: ["friend-request", requestId],
    queryFn: () => friendApi.getRequest(requestId as string),
    enabled: open && !!requestId,
  });
  const request = q.data;
  const requesterName = useMemo(() => (request ? memberName(request, t) : ""), [request, t]);

  async function respond(fn: () => Promise<unknown>, done: string, notice = false) {
    if (busy || !requestId) return;
    setBusy(true);
    try {
      await fn();
      // `notice`: the bottom notice (cp_G_03_toast) — "{name}님과 친구가
      // 되었어요!" after an accept, as Figma 1825:33388 / 1825:33392 show it.
      if (notice) toast.show(done, "notice");
      else toast.success(done);
      onClose();
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setBusy(false);
      refreshSocial();
    }
  }

  return (
    <Sheet open={open} onClose={onClose} bare contained label={copy.title} className="sheet--friend-request">
      <div className="afs afs--incoming">
        <SheetHeader
          title={copy.title}
          closeLabel={copy.close}
          onClose={onClose}
          closeIcon={<img src={icClose} alt="" aria-hidden="true" width={19} height={19} />}
        />

        {q.isLoading && !request ? (
          <div className="afs__recs">
            <SkeletonList rows={2} height={60} />
          </div>
        ) : q.error || !request ? (
          <div className="afs__panel afs__panel--empty">
            <p className="afs__panel-title">{copy.loadError}</p>
            <Button variant="secondary" size="sm" onClick={() => q.refetch()}>
              {copy.retry}
            </Button>
          </div>
        ) : (
          <>
            <InfoBox lines={[copy.infoRequested(requesterName), copy.infoVisibility]} />
            <div className="afs__result">
              {/* 438:8544 — the 60px disc with its 1px Gray 3 edge. */}
              <RankAvatar entry={request} size={60} />
              <div className="afs__result-name">{requesterName}</div>
            </div>
            <div className="afs__actions">
              {/* I438:8558;3180:58389 — cp_C_01_primaryBtn filled Gray 4. */}
              <Button
                variant="ghost"
                className="afs__reject"
                block
                disabled={busy}
                onClick={() => respond(() => friendApi.reject(requestId as string), copy.rejected, true)}
              >
                {copy.reject}
              </Button>
              <Button
                block
                loading={busy}
                onClick={() => respond(() => friendApi.accept(requestId as string), copy.accepted(requesterName), true)}
              >
                {copy.accept}
              </Button>
            </div>
          </>
        )}
      </div>
    </Sheet>
  );
}
