import logger from "../lib/logger.js";
import ERROR_CODES from "../lib/errorCodes.js";
import { mediaConfig } from "../config/mediaConfig.js";
import {
  extensionFor,
  save,
  remove,
  freeBytes,
  FileTooLargeError,
} from "../lib/mediaStorage.js";
import {
  markMediaStored,
  markMediaStatus,
  sumContactMediaBytesSince,
} from "../repositories/messageRepository.js";
import { reportError } from "./errorReporter.js";

// Downloads the files customers send, after the bot has replied (brief tahap 5 section 3).
// Its own queue, separate from the reply queue: at most MAX_PARALLEL files at once, so a burst
// of videos cannot eat the RAM of a small VPS, and a slow download never delays a reply.

const log = logger.child({ component: "media" });

const MAX_PARALLEL = 2;
const DOWNLOAD_TIMEOUT_MS = 60 * 1000;
const QUOTA_WINDOW_HOURS = 24;

const queue = [];
let running = 0;

// The stream from fetchStream, or a rejection when signal aborts first. Baileys takes no
// AbortSignal for the request itself, so a stuck request is abandoned here, and a stream that
// still arrives afterwards is destroyed at once.
const untilAborted = (promise, signal) => {
  const aborted = new Promise((resolve, reject) => {
    if (signal.aborted) {
      reject(signal.reason);
      return;
    }
    signal.addEventListener("abort", () => reject(signal.reason), {
      once: true,
    });
  });
  // The timeout also fires after a download that finished in time. Without this catch that late
  // rejection would be unhandled, and an unhandled rejection stops the whole bot process.
  aborted.catch(() => {});
  promise
    .then((stream) => {
      if (signal.aborted) {
        stream?.destroy?.();
      }
    })
    .catch(() => {});
  return Promise.race([promise, aborted]);
};

// The checks before any byte is fetched, in the brief's order. Returns the status to store
// instead of downloading, or null when the download may go ahead.
const refusalFor = async (job) => {
  const reportedSize = job.media?.sizeBytes ?? null;
  if (reportedSize !== null && reportedSize > mediaConfig.maxSizeBytes) {
    return "too_large";
  }
  const usedToday = await sumContactMediaBytesSince(
    job.messageId,
    QUOTA_WINDOW_HOURS,
  );
  if (usedToday + (reportedSize ?? 0) > mediaConfig.maxPerContactDayBytes) {
    return "over_quota";
  }
  const disk = await freeBytes();
  if (disk.free < mediaConfig.minFreeBytes) {
    // Critical: a full disk also stops PostgreSQL. Stored and merged per 10 minutes.
    reportError(
      log,
      {
        code: ERROR_CODES.MEDIA_DISK_LOW,
        conversationId: job.conversationId,
        messageId: job.messageId,
        free_bytes: disk.free,
      },
      "Disk space for media is below MEDIA_MIN_FREE_MB",
    );
    return "skipped_low_disk";
  }
  return null;
};

// One file: check, download within the time limit, store, and record the outcome.
// Every outcome is written to the row; nothing is thrown.
const downloadOne = async (job) => {
  try {
    const refusal = await refusalFor(job);
    if (refusal) {
      await markMediaStatus(job.messageId, refusal);
      log.info(
        { message_id: job.messageId, media_status: refusal },
        "Media not stored",
      );
      return;
    }
    const signal = AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS);
    const stream = await untilAborted(job.fetchStream(), signal);
    const file = await save(
      stream,
      extensionFor(job.media?.mime),
      mediaConfig.maxSizeBytes,
      signal,
    );
    const stored = await markMediaStored(
      job.messageId,
      file.key,
      file.sizeBytes,
    );
    if (!stored) {
      // The row left 'pending' meanwhile (the sweeper marked it failed): keep no orphan file
      await remove(file.key);
      return;
    }
    log.info(
      { message_id: job.messageId, size_bytes: file.sizeBytes },
      "Media stored",
    );
  } catch (error) {
    const status = error instanceof FileTooLargeError ? "too_large" : "failed";
    if (status === "failed") {
      reportError(
        log,
        {
          err: error,
          code: ERROR_CODES.MEDIA_DOWNLOAD_FAILED,
          conversationId: job.conversationId,
          messageId: job.messageId,
        },
        "Media download failed",
      );
    }
    try {
      await markMediaStatus(job.messageId, status);
    } catch (markError) {
      // The sweeper turns a row stuck in 'pending' into 'failed' after 15 minutes
      log.warn(
        { err: markError, message_id: job.messageId },
        "Could not record media status",
      );
    }
  }
};

const pump = () => {
  while (running < MAX_PARALLEL && queue.length > 0) {
    const job = queue.shift();
    running += 1;
    // downloadOne never throws; the catch is only a last guard for the queue itself
    downloadOne(job)
      .finally(() => {
        running -= 1;
        pump();
      })
      .catch((error) => log.error({ err: error }, "Media queue error"));
  }
};

// job: { messageId, conversationId, media: { mime, sizeBytes }, fetchStream() -> Promise<stream> }
const enqueueMediaDownload = (job) => {
  queue.push(job);
  pump();
};

// For tests: resolves when the queue is empty and nothing is running
const whenIdle = async () => {
  while (running > 0 || queue.length > 0) {
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
};

export { enqueueMediaDownload, whenIdle, MAX_PARALLEL };
