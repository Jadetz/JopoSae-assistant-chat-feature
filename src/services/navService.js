import { countWaitingConsultations } from "../repositories/statsRepository.js";
import { countUnresolvedCriticalCodes } from "../repositories/errorEventRepository.js";
import { countNewContentChanges } from "./contentService.js";
import { countActiveConversations } from "../repositories/conversationRepository.js";

// The Kesehatan error list shows 24 hours, so every code the badge counts can be found and checked there.

// The sidebar numbers (brief, celah 7): the Belum ada kabar queue, the unchecked critical codes,
// and (stage 4) the changes to FAQ and Layanan that this admin has not seen yet.
// The dashboard asks when the layout mounts and on every page change, without polling.
const getBadges = async (adminId) => {
  const ERROR_WINDOW_HOURS = 24;
  const consultationsWiting = await countWaitingConsultations();
  const criticalUnresolved =
    await countUnresolvedCriticalCodes(ERROR_WINDOW_HOURS);
  const newChanges = await countNewContentChanges(adminId);
  const activeConversations = await countActiveConversations();
  return {
    message: "Penanda menu berhasil diambil.",
    data: {
      consultations_waiting: consultationsWiting,
      critical_unresolved: criticalUnresolved,
      faq_new: newChanges.faq,
      service_new: newChanges.service,
      active_conversations: activeConversations,
    },
  };
};

export { getBadges };
