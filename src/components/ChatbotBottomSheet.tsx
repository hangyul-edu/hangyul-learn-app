import { useEffect, useRef, useState } from "react";
import { useTranslation } from "../i18n";
import { aiApi } from "../api/endpoints";
import { ChatSheetView } from "./ChatSheetView";
import { errorMessage } from "../lib/http";
import { isApiCode } from "../lib/studySession";
import { aiDailyLimit, useAiLimitNotice } from "../lib/aiQuestionLimit";
import type { ChatContext, ChatMessage } from "../lib/types";
import { useEffectEvent } from "../hooks/useEffectEvent";

/**
 * Page-level 물어보기 chatbot, opened from the floating button on the
 * Personalized Learning and Lecture pages. It shares the exact sheet UI
 * (ChatSheetView) with the in-session AskAiSheet, but runs a general (or
 * page-context-anchored) conversation rather than one tied to a study item.
 *
 * Each page renders its own instance, so a Lecture conversation and a
 * Personalized Learning conversation never mix. Reopening within the same
 * mount restores the conversation (state is kept while mounted).
 */
/** The local opening line (not a server message), in the language active
 *  when the sheet mounts. */
function greeting(text: string): ChatMessage {
  return { message_id: "__greeting__", role: "assistant", content: text, created_at: "" };
}

export function ChatbotBottomSheet({
  open,
  source,
  context,
  onClose,
}: {
  open: boolean;
  /** Which page opened the sheet; marked on the sheet as `data-source`. */
  source: "lecture" | "personalized_learning";
  /** Optional structured context (e.g. { kind: "lecture", lecture_id }). */
  context?: ChatContext;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const [messages, setMessages] = useState<ChatMessage[]>([greeting(t("misc.askAnything"))]);
  const [convId, setConvId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  // No AI on the server: asking again could only be refused again.
  const [aiOff, setAiOff] = useState(false);
  const [draft, setDraft] = useState("");
  const [sending, setSending] = useState(false);
  const limitNotice = useAiLimitNotice();
  const started = useRef(false);
  const alive = useRef(true);

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  async function start() {
    setError(null);
    try {
      const res = await aiApi.startConversation(context ? { context } : {});
      if (!alive.current) return;
      setConvId(res.conversation.conversation_id);
      if (res.first_assistant_message) {
        setMessages([greeting(t("misc.askAnything")), res.first_assistant_message]);
      }
    } catch (e) {
      if (!alive.current) return;
      setError(errorMessage(e));
      setAiOff(isApiCode(e, "llm.not_configured"));
    }
  }

  // Create the conversation the first time the sheet opens (once per mount).
  const startOnFirstOpen = useEffectEvent(() => void start());
  useEffect(() => {
    if (open && !started.current) {
      started.current = true;
      startOnFirstOpen();
    }
  }, [open]);

  async function send() {
    const text = draft.trim();
    if (!text || sending || !convId) return; // guards empty + duplicate submits
    setSending(true);
    setError(null);
    try {
      const res = await aiApi.sendMessage(convId, text);
      if (!alive.current) return;
      setDraft("");
      setMessages((m) => [...m, res.user_message, res.assistant_message]);
    } catch (e) {
      // Keep the draft so the user can retry without re-typing (no duplicate).
      if (!alive.current) return;
      // The day's free questions are used up: the notice says so, not an error.
      const limit = aiDailyLimit(e);
      if (limit != null) limitNotice.show(limit);
      else setError(errorMessage(e));
    } finally {
      if (alive.current) setSending(false);
    }
  }

  if (!open) return null;

  return (
    <ChatSheetView
      messages={messages}
      loading={false}
      errorText={error}
      onRetry={convId || aiOff ? undefined : start}
      draft={draft}
      sending={sending}
      canSend={convId != null}
      onDraft={setDraft}
      onSend={() => void send()}
      onClose={onClose}
      dataSource={source}
      limitNotice={limitNotice.limit}
    />
  );
}
