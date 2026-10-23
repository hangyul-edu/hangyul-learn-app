import { useQuery } from "@tanstack/react-query";
import { useParams } from "react-router-dom";
import { useTranslation } from "../i18n";
import { supportApi } from "../api/endpoints";
import { errorMessage, isNotFound, retryUnlessNotFound } from "../lib/http";
import { EmptyState, ErrorState } from "../components/ui/states";
import { FaqHeader } from "../components/faq/FaqPieces";
import { SupportChatButton } from "../components/faq/SupportChatButton";
import { Markdown } from "../lib/markdown";

export function FaqDetail() {
  const { t, language } = useTranslation();
  const { faqId = "" } = useParams();

  // Load the full FAQ by its stable id — the detail page is self-sufficient
  // (direct link / refresh / deep link work), it never relies on route state.
  const faq = useQuery({
    // Language is part of the key so switching it re-fetches this FAQ in the
    // newly selected language instead of showing the cached one.
    queryKey: ["faq", faqId, language],
    queryFn: () => supportApi.faq(faqId, language),
    enabled: !!faqId,
    retry: retryUnlessNotFound,
  });

  const notFound = isNotFound(faq.error);

  return (
    <div className="faq faq--detail">
      <FaqHeader />

      <div className="faq__scroll">
        <div className="faq__detail">
          {faq.isLoading ? (
            <FaqDetailSkeleton />
          ) : notFound ? (
            <EmptyState emoji="🗑️" title={t("faq.notFoundTitle")} text={t("faq.notFoundBody")} />
          ) : faq.isError ? (
            <ErrorState message={errorMessage(faq.error)} onRetry={() => faq.refetch()} />
          ) : faq.data ? (
            <>
              <h2 className="faq__detail-q">
                <span className="faq__detail-q-prefix" aria-hidden="true">
                  Q.
                </span>
                <span>{faq.data.question}</span>
              </h2>
              <Markdown
                text={faq.data.answer}
                className="faq__answer"
                blocks={{ p: "faq__answer-p", list: "faq__answer-list" }}
              />
            </>
          ) : null}
        </div>
      </div>

      <SupportChatButton />
    </div>
  );
}

function FaqDetailSkeleton() {
  return (
    <div className="faq__detail-skeleton" aria-hidden="true">
      <div className="skeleton faq__sk-line faq__sk-line--long" />
      <div className="skeleton faq__sk-line faq__sk-line--short" />
      <div className="skeleton faq__sk-body" />
    </div>
  );
}
