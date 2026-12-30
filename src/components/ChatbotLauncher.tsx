import { useState } from "react";
import { createPortal } from "react-dom";
import { useFeatures } from "../hooks/features";
import { ChatbotBottomSheet } from "./ChatbotBottomSheet";
import chatbotFab from "../assets/brand/chatbot-fab.svg";

/**
 * The floating chatbot button (Figma 1825:29302) and the shared chatbot sheet
 * it opens in place — not a separate route. Used by Personalized Learning and
 * the Classes tab.
 *
 * `fabContainer` puts the button somewhere else in the page than the sheet:
 * Practice seats it on a rail below its review card (see `.plearn__fab-rail`)
 * so on a short screen it can never sit on the review buttons, while the sheet
 * stays outside the scroller. Until that element exists (`null`) the button is
 * not drawn; without the prop it is drawn here.
 *
 * Nothing at all while the server has no AI to answer.
 */
export function ChatbotLauncher({
  source,
  label,
  fabContainer,
}: {
  source: "lecture" | "personalized_learning";
  label: string;
  fabContainer?: HTMLElement | null;
}) {
  const [open, setOpen] = useState(false);
  const { ai_chat } = useFeatures();
  if (!ai_chat) return null;
  const fab = (
    <button className="plearn__fab" onClick={() => setOpen(true)} aria-label={label}>
      <img className="plearn__fab-art" src={chatbotFab} alt="" aria-hidden="true" />
    </button>
  );
  return (
    <>
      {fabContainer === undefined ? fab : fabContainer ? createPortal(fab, fabContainer) : null}
      <ChatbotBottomSheet open={open} source={source} onClose={() => setOpen(false)} />
    </>
  );
}
