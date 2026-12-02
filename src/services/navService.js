import { countWaitingConsultations } from "../repositories/statsRepository.js";
import { countUnresolvedCriticalCodes } from "../repositories/errorEventRepository.js";

// The Kesehatan error list shows 24 hours, so every code the badge counts can be found and checked there.

// The two sidebar numbers (brief, celah 7): the Belum ada kabar queue and the unchecked critical codes.
// The dashboard asks when the layout mounts and on every page change, without polling.
const getBadges = async () => {
  const ERROR_WINDOW_HOURS = 24;
  const consultationsWiting = await countWaitingConsultations();
  const criticalUnresolved =
    await countUnresolvedCriticalCodes(ERROR_WINDOW_HOURS);
  return {
    message: "Penanda menu berhasil diambil.",
    data: {
      consultations_waiting: consultationsWiting,
      critical_unresolved: criticalUnresolved,
    },
  };
};

export { getBadges };
