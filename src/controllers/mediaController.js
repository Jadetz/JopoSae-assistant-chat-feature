import { sendServiceResult } from "../lib/respond.js";
import { mediaConfig } from "../config/mediaConfig.js";
import {
  getMediaFile,
  deleteMedia,
  previewCleanup,
  runCleanup,
} from "../services/mediaService.js";

// Headers on every media file (KEPUTUSAN 29): the browser must not guess the type, must not run
// anything inside the file, may not embed it on another site, and asks again before reusing a
// cached copy (ETag), so a deleted file does not come back from the cache.
const MEDIA_HEADERS = Object.freeze({
  "X-Content-Type-Options": "nosniff",
  "Content-Security-Policy": "default-src 'none'; sandbox",
  "Cross-Origin-Resource-Policy": "same-site",
  "Cache-Control": "private, no-cache",
});

// GET /api/media/:messageId. Failures answer JSON like every endpoint; a broken <img> only needs
// the 404. sendFile reads the key under root MEDIA_DIR and handles Range and ETag itself.
const handleGetMedia = async (req, res) => {
  const result = await getMediaFile(req.params.messageId);
  if (!result.success) {
    return sendServiceResult(res, result);
  }
  const { key, contentType, inline, downloadName } = result.data;
  const disposition = inline
    ? "inline"
    : `attachment; filename="${downloadName.ascii}"; filename*=UTF-8''${downloadName.utf8}`;
  const headers = {
    ...MEDIA_HEADERS,
    "Content-Type": contentType,
    "Content-Disposition": disposition,
  };
  return res.sendFile(
    key,
    { root: mediaConfig.dir, dotfiles: "deny", headers },
    (error) => {
      // A row says stored but the file is gone (deleted by hand): the same 404 as a missing row
      if (error && !res.headersSent) {
        sendServiceResult(res, {
          success: false,
          statusCode: 404,
          message: "Mohon maaf, file media tidak ditemukan.",
        });
      }
    },
  );
};

// DELETE /api/media/:messageId: owner and engineer alike (KEPUTUSAN 31)
const handleDeleteMedia = async (req, res) => {
  const result = await deleteMedia(req.params.messageId, req.admin.id);
  return sendServiceResult(res, result);
};

// POST /api/media/cleanup/preview: counts only, nothing changes
const handlePreviewCleanup = async (req, res) => {
  const result = await previewCleanup(req.body);
  return sendServiceResult(res, result);
};

// POST /api/media/cleanup: owner and engineer alike. Who did it comes from the session.
const handleRunCleanup = async (req, res) => {
  const result = await runCleanup(req.body, req.admin.id);
  return sendServiceResult(res, result);
};

export {
  handleGetMedia,
  handleDeleteMedia,
  handlePreviewCleanup,
  handleRunCleanup,
};
