import { useEffect, useRef, useState } from "react";
import { useTranslation } from "../i18n";
import { aiApi, studyApi } from "../api/endpoints";
import { ChatSheetView } from "./ChatSheetView";
import { errorMessage } from "../lib/http";
import { aiDailyLimit, useAiLimitNotice } from "../lib/aiQuestionLimit";
import { isApiCode } from "../lib/studySession";
import { randomUuid } from "../lib/uuid";
import type { ChatContext, ChatMessage, TutorAnswer } from "../lib/types";
import { useEffectEvent } from "../hooks/useEffectEvent";

export interface AskContext {
  /** Which study artefact the conversation is anchored to. `sentence`/`quiz`
   *  = free questions about the current item; `*_attempt` = explain the wrong
   *  answer (auto-explained). */
  contextKind: "sentence" | "quiz" | "quiz_attempt" | "speech_attempt" | "study_activity";
  /** The matching *_id for contextKind (the activity id for `study_activity`). */
  contextId: string;
  /** `study_activity` only: the adaptive session the activity belongs to. */
  sessionId?: string;
  /** When true the server leads with a contextual explanation (incorrect answer). */
  autoExplain: boolean;
  /** Show the "무엇이든 물어봐" bubble (incorrect-answer state). */
  bubble: boolean;
}

/**
 * Context-anchored AI chat bottom sheet, opened from the session's AI mascot.
 *
 * - Before an incorrect answer it anchors to the current sentence/quiz so the
 *   user can freely ask about it (empty thread, they type first).
 * - After a server-confirmed incorrect answer it anchors to the attempt with
 *   `auto_assistant_reply`, so the first assistant message is the explanation.
 *
 * The conversation is kept in memory for the current context (the backend
 * chatbot is session-scoped with no history retrieval), so reopening restores
 * it. Mounted per context id — a new item/attempt gets a fresh sheet, and late
 * responses are ignored after unmount, preventing cross-item bleed.
 *
 * An adaptive-session activity (`study_activity`) talks to the grounded tutor
 * instead: each question is one tutor turn on the exact item shown. The server
 * decides the mode — hints only while the item is open, explanations after —
 * so the sheet just relays; an incorrect answer opens with a hint request.
 */
export function AskAiSheet({ open, context, onClose }: { open: boolean; context: AskContext; onClose: () => void }) {
  if (context.contextKind === "study_activity") return <TutorSheet open={open} context={context} onClose={onClose} />;
  return <ChatbotAskSheet open={open} context={context} onClose={onClose} />;
}

function ChatbotAskSheet({ open, context, onClose }: { open: boolean; context: AskContext; onClose: () => void }) {
  const { t } = useTranslation();
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [convId, setConvId] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [initError, setInitError] = useState<{ text: string; retry: boolean } | null>(null);
  const [sendError, setSendError] = useState<string | null>(null);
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

  const ID_FIELD: Record<Exclude<AskContext["contextKind"], "study_activity">, keyof ChatContext> = {
    sentence: "sentence_id",
    quiz: "quiz_id",
    quiz_attempt: "attempt_id",
    speech_attempt: "speech_attempt_id",
  };

  async function startThread() {
    if (context.autoExplain) setLoading(true);
    setInitError(null);
    const kind = context.contextKind as keyof typeof ID_FIELD;
    const ctx: ChatContext = {
      kind,
      [ID_FIELD[kind]]: context.contextId,
      reason: context.autoExplain ? "explain_mistake" : "explain_item",
    };
    try {
      let res;
      try {
        res = await aiApi.startConversation({ context: ctx, auto_assistant_reply: context.autoExplain });
      } catch (e) {
        // The day's free questions are used up, so the automatic explanation
        // is refused: say so, and open the chat without it.
        const limit = aiDailyLimit(e);
        if (limit == null || !alive.current) throw e;
        limitNotice.show(limit);
        res = await aiApi.startConversation({ context: ctx, auto_assistant_reply: false });
      }
      if (!alive.current) return;
      setConvId(res.conversation.conversation_id);
      if (res.first_assistant_message) setMessages([res.first_assistant_message]);
    } catch (e) {
      if (!alive.current) return;
      const off = isApiCode(e, "llm.not_configured"); // asking again could only be refused again
      setInitError({ text: off ? errorMessage(e) : t("misc.explanationError"), retry: !off });
    } finally {
      if (alive.current) setLoading(false);
    }
  }

  // Create the thread on the first open (once per context).
  const startOnFirstOpen = useEffectEvent(() => void startThread());
  useEffect(() => {
    if (open && !started.current) {
      started.current = true;
      startOnFirstOpen();
    }
  }, [open]);

  async function send() {
    const text = draft.trim();
    if (!text || sending || !convId) return;
    setSending(true);
    setSendError(null);
    try {
      const res = await aiApi.sendMessage(convId, text);
      if (!alive.current) return;
      setDraft("");
      setMessages((m) => [...m, res.user_message, res.assistant_message]);
    } catch (e) {
      // Keep the draft so the learner can send it again without re-typing.
      if (!alive.current) return;
      const limit = aiDailyLimit(e);
      if (limit != null) limitNotice.show(limit);
      else setSendError(errorMessage(e));
    } finally {
      if (alive.current) setSending(false);
    }
  }

  if (!open) return null;

  return (
    <ChatSheetView
      messages={messages}
      loading={loading}
      errorText={initError?.text ?? sendError}
      // Retry restarts a thread that failed to open; a failed send is retried
      // by sending the kept draft again.
      onRetry={initError?.retry ? startThread : undefined}
      draft={draft}
      sending={sending}
      canSend={convId != null}
      onDraft={setDraft}
      onSend={() => void send()}
      onClose={onClose}
      dataSource="session"
      limitNotice={limitNotice.limit}
    />
  );
}

/** One chat line built locally (the tutor has no conversation resource). */
function line(role: ChatMessage["role"], content: string): ChatMessage {
  return { message_id: randomUuid(), role, content, created_at: new Date().toISOString() };
}

function tutorReply(res: TutorAnswer): string {
  const parts = [res.answer];
  if (res.cited_sentence) parts.push(`“${res.cited_sentence}”`);
  if (res.examples.length) parts.push(res.examples.map((e) => `· ${e}`).join("\n"));
  return parts.join("\n\n");
}

/** The tutor's question limit (`MAX_QUESTION_CHARS`, tutor/domain/policy.py); longer is `422 tutor.bad_question`. */
const TUTOR_MAX_QUESTION_CHARS = 500;

function TutorSheet({ open, context, onClose }: { open: boolean; context: AskContext; onClose: () => void }) {
  const { t, language } = useTranslation();
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [draft, setDraft] = useState("");
  const [sending, setSending] = useState(false);
  const [turnsLeft, setTurnsLeft] = useState<number | null>(null);
  const limitNotice = useAiLimitNotice();
  const started = useRef(false);
  const alive = useRef(true);
  // The idempotency key of the question last sent: asking the same question
  // again (a retry after a lost response) reuses it, so the server replays
  // its answer instead of counting a second question.
  const pendingRequest = useRef<{ question: string; id: string } | null>(null);

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  /** `automatic`: the app's own hint request, not one of the learner's
   *  daily free questions (the server still refuses it once they're spent). */
  async function ask(question: string, automatic = false): Promise<boolean> {
    if (pendingRequest.current?.question !== question) pendingRequest.current = { question, id: randomUuid() };
    try {
      const res = await studyApi.askTutor(context.sessionId!, context.contextId, {
        question,
        client_request_id: pendingRequest.current.id,
        language: language === "ko" ? "ko" : "en",
        ...(automatic ? { automatic: true } : {}),
      });
      if (pendingRequest.current?.question === question) pendingRequest.current = null;
      if (!alive.current) return false;
      setMessages((m) => [...m, line("user", question), line("assistant", tutorReply(res))]);
      setTurnsLeft(res.turns_left);
      setError(null);
      return true;
    } catch (e) {
      if (!alive.current) return false;
      const limit = aiDailyLimit(e);
      if (limit != null) {
        limitNotice.show(limit);
        return false;
      }
      setError(
        isApiCode(e, "tutor.turn_limit")
          ? t("session.tutorLimit")
          : isApiCode(e, "tutor.content_withdrawn")
            ? t("session.tutorWithdrawn")
            : isApiCode(e, "tutor.bad_question")
              ? t("session.tutorTooLong", { max: TUTOR_MAX_QUESTION_CHARS })
              : isApiCode(e, "llm.not_configured")
                ? errorMessage(e)
                : t("misc.explanationError"),
      );
      if (isApiCode(e, "tutor.turn_limit")) setTurnsLeft(0);
      return false;
    }
  }

  // An incorrect answer opens with a hint request, as the chatbot opened with
  // an explanation; otherwise the learner asks first.
  async function autoAsk() {
    setLoading(true);
    await ask(t("session.tutorAutoQuestion"), true);
    if (alive.current) setLoading(false);
  }

  const askOnFirstOpen = useEffectEvent(() => {
    if (context.autoExplain) void autoAsk();
  });
  useEffect(() => {
    if (open && !started.current) {
      started.current = true;
      askOnFirstOpen();
    }
  }, [open]);

  async function send() {
    const text = draft.trim();
    // Not while the automatic hint is still coming: one question at a time.
    if (!text || sending || loading || turnsLeft === 0) return;
    setSending(true);
    // Keep the draft on failure so the learner can retry without re-typing.
    if (await ask(text)) setDraft("");
    if (alive.current) setSending(false);
  }

  if (!open) return null;

  return (
    <ChatSheetView
      messages={messages}
      loading={loading}
      errorText={error}
      onRetry={messages.length === 0 && context.autoExplain ? () => void autoAsk() : undefined}
      draft={draft}
      sending={sending}
      canSend={turnsLeft !== 0 && !loading}
      onDraft={setDraft}
      onSend={() => void send()}
      onClose={onClose}
      dataSource="session"
      maxLength={TUTOR_MAX_QUESTION_CHARS}
      limitNotice={limitNotice.limit}
    />
  );
}
