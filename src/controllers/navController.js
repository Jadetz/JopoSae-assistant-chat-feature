import { getBadges } from "../services/navService.js";
import { sendSuccess } from "../lib/respond.js";

// Nothing to check here: the endpoint takes no query, body or route parameter.
const handleGetBadges = async (req, res) => {
  const result = await getBadges();
  return sendSuccess(res, {
    message: result.message,
    data: result.data,
  });
};

export { handleGetBadges };
