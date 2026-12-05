import { getBadges } from "../services/navService.js";
import { sendSuccess } from "../lib/respond.js";

// Nothing to check here: the endpoint takes no query, body or route parameter.
// req.admin (from requireAdmin) decides which content changes count as new.
const handleGetBadges = async (req, res) => {
  const result = await getBadges(req.admin.id);
  return sendSuccess(res, {
    message: result.message,
    data: result.data,
  });
};

export { handleGetBadges };
