import { consultationConfig } from "../config/consultationConfig.js";
import { countConsultationsByAge } from "../repositories/consultationRepository.js";
import {
  findPeriodBounds,
  findConversationCounts,
  findCustomerCounts,
  countWaitingConsultations,
  findDailyCounts,
  findLastScreens,
  findConsultationsPerService,
  findRecentConsultations,
} from "../repositories/statsRepository.js";

// period = { name, days }, already checked by the controller.
// Every answer carries its window, so the dashboard can show which days the numbers cover.

// All Ringkasan cards except the chart, last screens and consultations, which have their own endpoints.
// generated_at = period_end: the moment the numbers were counted ("Data per 09.00 WIB").
const getSummary = async (period) => {
  const bounds = await findPeriodBounds(period.days);
  const conversations = await findConversationCounts(bounds.period_start);
  const customers = await findCustomerCounts(bounds.period_start);
  const consultationsWaiting = await countWaitingConsultations();
  // Like the waiting number: the queue right now, whatever the period
  const { late } = await countConsultationsByAge(
    consultationConfig.checkAfterMinutes,
    consultationConfig.lateAfterMinutes,
  );
  return {
    message: "Ringkasan berhasil diambil.",
    data: {
      period: period.name,
      period_start: bounds.period_start,
      period_end: bounds.period_end,
      generated_at: bounds.period_end,
      conversations,
      customers,
      consultations_waiting: consultationsWaiting,
      consultations_late: late,
    },
  };
};

const getDaily = async (period) => {
  const bounds = await findPeriodBounds(period.days);
  const days = await findDailyCounts(bounds.period_start);
  return {
    message: "Data per hari berhasil diambil.",
    data: {
      period: period.name,
      period_start: bounds.period_start,
      period_end: bounds.period_end,
      days,
    },
  };
};

const getLastScreens = async (period) => {
  const bounds = await findPeriodBounds(period.days);
  const screens = await findLastScreens(bounds.period_start);
  return {
    message: "Layar terakhir berhasil diambil.",
    data: {
      period: period.name,
      period_start: bounds.period_start,
      period_end: bounds.period_end,
      screens,
    },
  };
};

const getConsultationStats = async (period) => {
  const bounds = await findPeriodBounds(period.days);
  const perService = await findConsultationsPerService(bounds.period_start);
  const recent = await findRecentConsultations(bounds.period_start);
  return {
    message: "Data konsultasi berhasil diambil.",
    data: {
      period: period.name,
      period_start: bounds.period_start,
      period_end: bounds.period_end,
      per_service: perService,
      recent,
    },
  };
};

export { getSummary, getDaily, getLastScreens, getConsultationStats };
